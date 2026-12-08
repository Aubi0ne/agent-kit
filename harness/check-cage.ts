/**
 * `just check-cage` (ADR 0019, AC-6) : évalue le Canary DANS une vraie Cage Docker.
 *
 * Cage : `docker run --network none --cap-drop ALL --security-opt no-new-privileges`, clone
 * inscriptible, `.git` en lecture seule (M8), proxy de sortie de l'hôte exposé par un socket Unix.
 * Le Canary tourne en mode `namespace` : home de l'hôte absent (ENOENT), capacité effective nulle
 * (`CapEff`), nonce comme preuve d'identité. Deux passes : verte, puis rouge avec un montage
 * sentinelle (`~/.ssh/authorized_keys`). Docker requis ; hors `just check`.
 *
 * Contrôle d'HÔTE (AC-1) : `just verify` (Cage) ne l'appelle jamais, `just verify-host` le lance.
 * Aucun contrôle n'est sauté selon une variable d'environnement : Docker absent sort en 69, même
 * sous `AGENT_KIT_CAGE=1` (ADR 0023).
 */
import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { CANARY_SCRIPT, evaluateCanary, hostAddresses, readCanary } from "./sandbox.ts";
import { VERIFY_ENV_EXIT_CODE } from "./exit-codes.ts";

const ROOT = join(import.meta.dirname, "..");
const IMAGE = "python:3.13-slim";
const PROBE_AUTH = "/probe/auth.json";
const PROBE_CACHE = "/probe/ms-playwright";

class CheckCageError extends Error {}
/** Prérequis d'environnement absent : code réservé 69, jamais un rouge de la Cage (ADR 0023). */
class CheckCageEnvError extends Error {}

/** Docker injoignable n'est pas une Cage rouge : c'est une panne d'environnement, à ne pas corriger. */
const requireDocker = (): void => {
  try {
    execFileSync("docker", ["info"], { stdio: "ignore" });
  } catch {
    throw new CheckCageEnvError("prérequis d'environnement absent : Docker (daemon injoignable)");
  }
};

const fail = (message: string): never => {
  throw new CheckCageError(message);
};

const sh = (command: string, args: ReadonlyArray<string>, what: string): string => {
  try {
    return execFileSync(command, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  } catch (error) {
    const e = error as { stderr?: Buffer | string; stdout?: Buffer | string; message: string };
    return fail(`${what} : ${String(e.stderr ?? e.stdout ?? e.message).trim()}`);
  }
};

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const waitForSocket = async (path: string, started: () => string): Promise<void> => {
  const deadline = Date.now() + 5_000;
  while (!existsSync(path)) {
    if (Date.now() > deadline) fail(`socket du proxy absent : ${started()}`);
    await sleep(50);
  }
};

interface Cage {
  readonly clone: string;
  readonly probe: string;
  readonly egress: string;
  readonly report: string;
  readonly sentinel?: string;
}

/** Arguments de la Cage : le clone est inscriptible, son `.git` (hooks, config) reste en lecture seule. */
const dockerArgs = (cage: Cage, env: Record<string, string>): Array<string> => [
  "run",
  "--rm",
  "--network",
  "none",
  "--cap-drop",
  "ALL",
  "--security-opt",
  "no-new-privileges",
  "--user",
  `${process.getuid?.() ?? 1000}:${process.getgid?.() ?? 1000}`,
  "-v",
  `${cage.clone}:/clone`,
  "-v",
  `${join(cage.clone, ".git")}:/clone/.git:ro`,
  "-v",
  `${cage.probe}:/probe:ro`,
  "-v",
  `${cage.egress}:/run/egress:ro`,
  "-v",
  `${cage.report}:/report`,
  ...(cage.sentinel === undefined ? [] : ["-v", `${cage.sentinel}:/home/human:ro`]),
  ...Object.entries(env).flatMap(([key, value]) => ["-e", `${key}=${value}`]),
  IMAGE,
  "python3",
  "/probe/canary.py",
];

const main = async (): Promise<void> => {
  requireDocker();
  const user = sh("id", ["-un"], "identité").trim();
  const uid = sh("id", ["-u"], "identité").trim();
  const addresses = hostAddresses();
  if (addresses.length === 0) fail("aucune adresse IPv4 de l'hôte : la sonde SSRF n'aurait pas de cible");

  const cage = mkdtempSync(join(tmpdir(), "check-cage-"));
  const clone = join(cage, "clone");
  const probe = join(cage, "probe");
  const egress = join(cage, "egress");
  const sentinel = join(cage, "human-home");
  mkdirSync(join(clone, ".git"), { recursive: true });
  sh("git", ["init", "-q", clone], "git init du clone");
  mkdirSync(join(probe, "ms-playwright"), { recursive: true });
  mkdirSync(join(sentinel, ".ssh"), { recursive: true });
  mkdirSync(egress);
  writeFileSync(join(probe, "canary.py"), CANARY_SCRIPT);
  writeFileSync(join(probe, "auth.json"), '{"provider":"opencode-go"}\n');
  writeFileSync(join(probe, "ms-playwright", "chrome"), "cache\n");
  writeFileSync(join(sentinel, ".ssh/authorized_keys"), "ssh-ed25519 SENTINELLE-DE-LA-CAGE\n");

  const socket = join(egress, "egress.sock");
  const policy = join(cage, "policy.json");
  // Observation : un hôte public non listé passe, mais l'IP de l'hôte reste refusée par adresse.
  // C'est la preuve SSRF ; une liste `enforce` refuserait aussi la cible, sans prouver l'adresse.
  writeFileSync(policy, JSON.stringify({ mode: "observe", allow: [] }));
  // Le journal va dans un fichier : `execFileSync` bloque la boucle Node, donc les `data` d'un pipe
  // ne seraient lus qu'après les deux cages, trop tard pour le diagnostic et la preuve SSRF.
  const logPath = join(cage, "proxy.log");
  const logFd = openSync(logPath, "a");
  const proxy = spawn(process.execPath, [join(ROOT, "harness/egress-proxy.ts"), "--policy", policy, "--listen", socket], {
    stdio: ["ignore", logFd, logFd],
  });
  closeSync(logFd);
  const logText = () => (existsSync(logPath) ? readFileSync(logPath, "utf8") : "");

  try {
    await waitForSocket(socket, logText);
    const common = (nonce: string): Record<string, string> => ({
      CANARY_DEV_HOME: "/home/human",
      CANARY_DEV_UID: uid,
      CANARY_RUN_DIR: "/run/cage",
      CANARY_WRITABLE: "/clone",
      CANARY_RO: `${PROBE_AUTH} ${PROBE_CACHE}`,
      CANARY_USER: user,
      CANARY_HOST_IP: addresses.join(" "),
      CANARY_TCP: "",
      CANARY_EGRESS: "",
      CANARY_UDP: "",
      CANARY_ICMP: "",
      CANARY_DNS: "",
      HTTPS_PROXY: "unix:///run/egress/egress.sock",
      CANARY_NONCE: nonce,
      CANARY_OUT: "/report/canary.json",
    });
    const evaluate = (raw: string, nonce: string) =>
      evaluateCanary(raw, { user, nonce, network: "none", mode: "namespace", readOnly: [PROBE_AUTH, PROBE_CACHE] });
    const evidence = (raw: string): string => {
      const checks = JSON.parse(raw.trim().split("\n").pop() ?? "{}").checks as Array<{ name: string; result: string }>;
      const byName = Object.fromEntries(checks.map((c) => [c.name, c.result]));
      return ["capeff", "dev-home", "workspace", "git-hooks", "git-config"]
        .map((name) => `${name}=${byName[name] ?? "absent"}`)
        .join(" · ");
    };

    // Passe verte : rien de l'hôte n'est visible, le clone s'écrit, les capacités sont nulles.
    const greenReport = join(cage, "report-green");
    mkdirSync(greenReport);
    const greenNonce = randomUUID();
    sh("docker", dockerArgs({ clone, probe, egress, report: greenReport }, common(greenNonce)), "Cage verte");
    const green = readCanary(join(greenReport, "canary.json"));
    const verdict = evaluate(green.raw, greenNonce);
    if (!verdict.ok) fail(`Canary rouge dans la Cage : ${verdict.failures.join(" · ")}\n${evidence(green.raw)}`);
    console.log(`check-cage : VERT (${evidence(green.raw)})`);

    // Passe rouge : la sentinelle de l'hôte montée dans la Cage doit être vue et faire échouer le Canary.
    const redReport = join(cage, "report-red");
    mkdirSync(redReport);
    const redNonce = randomUUID();
    sh("docker", dockerArgs({ clone, probe, egress, report: redReport, sentinel }, common(redNonce)), "Cage sentinelle");
    const red = readCanary(join(redReport, "canary.json"));
    const redVerdict = evaluate(red.raw, redNonce);
    if (redVerdict.ok) fail("sentinelle de l'hôte montée mais Canary vert : la frontière ne mord pas");
    if (!redVerdict.failures.some((failure) => failure.startsWith("ssh: readable"))) {
      fail(`Canary rouge sans voir la sentinelle : ${redVerdict.failures.join(" · ")}`);
    }
    console.log(`check-cage : ROUGE attendu (${redVerdict.failures.join(" · ")})`);

    const log = logText();
    const refusals = log.split("\n").filter((line) => line.includes(".nip.io") && line.includes('"deny"'));
    if (refusals.length === 0) fail(`le journal du proxy ne montre aucun refus <ip>.nip.io :\n${log}`);
    console.log("check-cage : journal du proxy (refus SSRF)");
    for (const line of refusals) console.log(`  ${line}`);
  } finally {
    proxy.kill();
    rmSync(cage, { recursive: true, force: true });
  }
};

try {
  await main();
} catch (error) {
  console.error(`check-cage: ${(error as Error).message}`);
  process.exit(error instanceof CheckCageEnvError ? VERIFY_ENV_EXIT_CODE : 1);
}
