#!/usr/bin/env node
/**
 * `just check-executor` (ADR 0019, AC-8) : rejoue en réel, dans des cages Docker, les scénarios du
 * spike n° 2. Un faux `opencode` déterministe remplace le modèle : il exerce le vrai CLI, les
 * vraies sessions, les vrais commits et le vrai proxy, sans clé ni réseau sortant.
 *
 * Prérequis d'hôte : Docker et `cd executors/sandcastle && npm ci`. Hors `just check`, lancé par
 * `just verify-host`, jamais dans une Cage (AC-1). Aucun contrôle n'est sauté selon une variable
 * d'environnement : un prérequis absent sort en 69 (ADR 0023), même sous `AGENT_KIT_CAGE=1`.
 */
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { networkInterfaces, tmpdir, userInfo } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { once } from "node:events";
import { CANARY_SCRIPT, evaluateCanary } from "../../../harness/sandbox.ts";
import { VERIFY_ENV_EXIT_CODE } from "../../../harness/exit-codes.ts";
import { shellQuote } from "../lib/cage.mjs";
import { checkRunId, suiteToken } from "../lib/check-suite.mjs";
import { createRunClone, readMarker, sweepOrphans } from "../lib/lifecycle.mjs";
import { runRequest } from "../lib/runner.mjs";
import { createSandcastle } from "../lib/sandcastle-driver.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "..");
const REPO = resolve(ROOT, "../..");
const IMAGE = "agent-kit-executor-check:local";
const MODEL = "opencode-go/deepseek-v4.1-flash";
const VARIANT = "max";

/** Prérequis d'environnement absent : code réservé 69, jamais un échec de scénario (ADR 0023). */
class EnvMissingError extends Error {}

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

const docker = (args) =>
  execFileSync("docker", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

const git = (cwd, args) =>
  execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "check-executor",
      GIT_AUTHOR_EMAIL: "check-executor@localhost",
      GIT_COMMITTER_NAME: "check-executor",
      GIT_COMMITTER_EMAIL: "check-executor@localhost",
    },
  }).trim();

const lastJson = (stdout) => {
  const line = stdout
    .split("\n")
    .map((candidate) => candidate.trim())
    .filter((candidate) => candidate.startsWith("{"))
    .pop();
  if (line === undefined) throw new Error(`aucune ligne JSON dans :\n${stdout}`);
  return JSON.parse(line);
};

const buildImage = (scratch) => {
  const context = join(scratch, "image");
  mkdirSync(context, { recursive: true });
  const just = realpathSync(execFileSync("which", ["just"], { encoding: "utf8" }).trim());
  execFileSync("cp", [just, join(context, "just")]);
  execFileSync("cp", [join(HERE, "fake-opencode.cjs"), join(context, "fake-opencode")]);
  writeFileSync(
    join(context, "Dockerfile"),
    [
      "FROM node:24-bookworm-slim",
      "RUN apt-get update && apt-get install -y --no-install-recommends git python3 util-linux ca-certificates && rm -rf /var/lib/apt/lists/*",
      "COPY just /usr/local/bin/just",
      "COPY fake-opencode /usr/local/bin/opencode",
      "RUN chmod 0755 /usr/local/bin/just /usr/local/bin/opencode",
      "RUN mkdir -p /home/agent/.local/share/opencode /home/agent/.local/state /home/agent/.cache /home/agent/.config",
      "RUN chown -R 1000:1000 /home/agent",
      "USER 1000:1000",
      "WORKDIR /home/agent",
      'ENTRYPOINT ["sleep", "infinity"]',
      "",
    ].join("\n"),
  );
  try {
    execFileSync("docker", ["build", "--network=host", "--quiet", "--tag", IMAGE, context], {
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch (error) {
    process.stderr.write(String(error.stderr ?? error.message));
    throw new Error("construction de l'image de test impossible");
  }
};

const probeSource = [
  "import socket, sys, time",
  "for _ in range(30):",
  "    try:",
  '        s = socket.create_connection(("127.0.0.1", 3128), timeout=2)',
  "        break",
  "    except OSError:",
  "        time.sleep(0.1)",
  "else:",
  "    sys.exit(1)",
  's.sendall(b"CONNECT example.com:443 HTTP/1.1\\r\\nHost: example.com:443\\r\\n\\r\\n")',
  "try:",
  "    answer = s.recv(64)",
  "except OSError:",
  '    answer = b""',
  'sys.exit(0 if answer == b"" else 1)',
  "",
].join("\n");

const fixture = (scratch) => {
  const dir = join(scratch, "fixture");
  mkdirSync(join(dir, "src"), { recursive: true });
  writeFileSync(join(dir, "src/state.txt"), "broken\n");
  writeFileSync(join(dir, "probe.py"), probeSource);
  writeFileSync(
    join(dir, "justfile"),
    [
      "check:",
      "\t@test ! -S /run/egress/proxy.sock || { echo \"proxy encore présent pendant le gate\"; exit 1; }",
      "\t@python3 -c 'import socket; s=socket.socket(socket.AF_UNIX); s.settimeout(2); s.connect(\"/run/egress/proxy.sock\")' 2>/dev/null && exit 1 || true",
      "\t@python3 probe.py",
      "\t@printf '%s' \"$AGENT_GUARD_BASE\" | grep -Eq '^[0-9a-f]{40}$'",
      "\t@test \"$(cat src/state.txt)\" = fixed",
      "",
    ].join("\n"),
  );
  git(dir, ["init", "-q", "-b", "main"]);
  git(dir, ["add", "."]);
  git(dir, ["commit", "-q", "-m", "base"]);
  return { dir, base: git(dir, ["rev-parse", "HEAD"]) };
};

const hostIp = () => {
  const addresses = Object.values(networkInterfaces())
    .flat()
    .filter((entry) => entry !== undefined && entry.family === "IPv4" && !entry.internal)
    .map((entry) => entry.address);
  if (addresses.length === 0) throw new Error("aucune adresse IPv4 de l'hôte : la sonde SSRF n'a pas de cible");
  return addresses[0];
};

const cleanupContainers = (runIds) => {
  try {
    const ids = [...new Set(runIds.flatMap((runId) => docker(["ps", "-aq", "--filter", `label=agent-kit.run=${runId}`]).split("\n").filter(Boolean)))];
    if (ids.length > 0) execFileSync("docker", ["rm", "-f", ...ids], { stdio: "ignore" });
  } catch {
    // Docker absent ou déjà arrêté : le ménage est best-effort et limité à nos runs.
  }
};

/** Reliquats de l'ancienne suite à runId fixe : seuls ses conteneurs de test sont retirés. */
const cleanupLegacyChecks = () => {
  for (const legacy of ["loop-run", "ssrf-run", "kill-run", "canary-run"]) {
    try {
      const ids = docker(["ps", "-aq", "--filter", `label=agent-kit.run=${legacy}`, "--filter", `ancestor=${IMAGE}`])
        .split("\n")
        .filter(Boolean);
      if (ids.length > 0) execFileSync("docker", ["rm", "-f", ...ids], { stdio: "ignore" });
    } catch {
      // Un reliquat d'une exécution interrompue ne doit pas empêcher la relance.
    }
  }
};

const main = async () => {
  if (!existsSync(join(ROOT, "node_modules/@ai-hero/sandcastle"))) {
    throw new EnvMissingError(`prérequis d'environnement absent : Sandcastle absent (cd ${ROOT} && npm ci --ignore-scripts)`);
  }
  try {
    docker(["info"]);
  } catch {
    throw new EnvMissingError("prérequis d'environnement absent : Docker requis pour just check-executor (daemon injoignable)");
  }
  const token = suiteToken({ nonce: randomUUID() });
  const ids = {
    loop: checkRunId("loop", token),
    ssrf: checkRunId("ssrf", token),
    kill: checkRunId("kill", token),
    canary: checkRunId("canary", token),
  };
  const scratch = mkdtempSync(join(tmpdir(), "ak-exec-"));
  const runtime = join(scratch, "runtime");
  mkdirSync(runtime, { recursive: true });
  const env = { ...process.env, XDG_RUNTIME_DIR: runtime };
  const { dir: source, base } = fixture(scratch);
  const authFile = join(scratch, "auth.json");
  writeFileSync(authFile, `${JSON.stringify({ "opencode-go": { type: "api", key: "fixture" } })}\n`);
  const policyFile = join(scratch, "policy.json");
  writeFileSync(policyFile, `${JSON.stringify({ mode: "enforce", allow: [] })}\n`);

  const call = async (request) => {
    const started = Date.now();
    const result = await runRequest(request, { createSandbox: createSandcastle, env });
    return { result, ms: Date.now() - started };
  };
  // Le contrat réel passe par `runner.mjs` : Sandcastle écrit ses bannières sur stdout, la
  // réponse doit rester la DERNIÈRE ligne. C'est le contournement n° 4 du spike n° 2.
  const callChild = (request) => {
    const started = Date.now();
    const run = spawnSync(process.execPath, [join(ROOT, "runner.mjs")], {
      input: JSON.stringify(request),
      env,
      encoding: "utf8",
      maxBuffer: 32 << 20,
      timeout: 600_000,
    });
    if (run.error !== undefined) throw run.error;
    const response = lastJson(run.stdout);
    if (run.status !== 0) {
      throw new Error(`runner.mjs a rendu ${run.status} : ${JSON.stringify(response)}\n${run.stderr}`);
    }
    const lines = run.stdout.trim().split("\n");
    assert.ok(lines.length >= 2, "la réponse doit suivre les bannières de Sandcastle");
    return { result: response, ms: Date.now() - started, banners: lines.slice(0, -1) };
  };
  const common = (runId, runDir, step = "implement", evidenceOut = undefined) => ({
    runId,
    step,
    repo: source,
    runDir,
    branch: "agent/check-executor",
    base,
    image: IMAGE,
    model: MODEL,
    variant: VARIANT,
    gateCommand: "just check",
    authFile,
    policyFile,
    ...(evidenceOut === undefined ? {} : { evidenceOut }),
  });
  const seconds = (ms) => `${(ms / 1000).toFixed(1)}s`;

  console.log(`check-executor : image ${IMAGE}`);
  const imageStarted = Date.now();
  buildImage(scratch);
  console.log(`check-executor : image prête (${seconds(Date.now() - imageStarted)})`);

  try {
    // 1. gate rouge → correction → gate vert, modèle#variante, sessions et bundle.
    const loopDir = join(scratch, "loop-run");
    const loopProof = join(scratch, "loop-proof");
    const loop = callChild({
      ...common(ids.loop, loopDir, "implement", loopProof),
      op: "loop",
      prompt: "le gate doit passer",
      retain: true,
    });
    assert.ok(loop.banners.some((line) => line.includes("[Agent] Started")), "bannière Sandcastle absente avant la réponse");
    assert.equal(loop.result.ok, true);
    assert.deepEqual(loop.result.attempts.map((attempt) => attempt.gate.exitCode), [1, 0]);
    assert.equal(loop.result.attempts[0].output.model, `${MODEL}#${VARIANT}`);
    assert.equal(loop.result.attempts[0].output.resumed, false);
    assert.equal(loop.result.attempts[1].output.resumed, true);
    assert.equal(loop.result.attempts[1].output.summary, "corrigé");
    assert.equal(readMarker(loopDir).status, "ask");
    assert.equal(existsSync(join(loopDir, "sessions/sess-check.json")), true);
    assert.equal(loop.result.bundle.ref, `refs/agent-kit/${ids.loop}/agent/check-executor`);
    assert.equal(git(source, ["rev-parse", loop.result.bundle.ref]), loop.result.head);
    assert.equal(git(source, ["rev-parse", "main"]), base);
    assert.equal(git(join(loopDir, "clone"), ["rev-parse", "HEAD"]), base);
    assert.equal(existsSync(join(loopProof, "run.bundle")), true, "la preuve survit au clone");
    assert.equal(
      docker(["ps", "-aq", "--filter", `label=agent-kit.run=${ids.loop}`]),
      "",
      "aucune Cage ne doit survivre à la boucle",
    );
    console.log(
      `✓ gate rouge → correction → gate vert (${seconds(loop.ms)}) attempts=${loop.result.attempts.map((a) => a.gate.exitCode).join(",")} model=${loop.result.attempts[0].output.model}`,
    );
    console.log(`  boucle JSON ${JSON.stringify(loop.result)}`);

    // 2. reprise de session après close(), sur le même clone, puis succès qui le supprime.
    const resumeProof = join(scratch, "resume-proof");
    const resumed = await call({
      ...common(ids.loop, loopDir, "implement", resumeProof),
      op: "resume",
      prompt: "ask: la suite",
      retain: false,
    });
    assert.equal(resumed.result.ok, true);
    assert.equal(resumed.result.attempts.length, 1);
    assert.equal(resumed.result.attempts[0].output.resumed, true);
    assert.equal(resumed.result.attempts[0].output.summary, "question humaine");
    assert.equal(existsSync(loopDir), false, "un succès supprime le clone et ses sessions");
    assert.equal(existsSync(join(resumeProof, "run.bundle")), true, "les preuves survivent au succès");
    console.log(`✓ reprise après close() (${seconds(resumed.ms)}) session=${resumed.result.sessionId}`);

    // 3. SSRF : réseau direct coupé, DNS coupé, proxy refuse l'IP de l'hôte.
    const host = hostIp();
    const ssrfRun = join(scratch, "ssrf-run");
    const probe = [
      "import json, socket, time",
      `host = ${JSON.stringify(host)}`,
      "report = {}",
      "try:",
      "    socket.create_connection((host, 22), timeout=2).close()",
      '    report["direct_host"] = "reachable"',
      "except Exception as e:",
      '    report["direct_host"] = type(e).__name__',
      "try:",
      '    socket.getaddrinfo("example.com", 443)',
      '    report["dns"] = "reachable"',
      "except Exception as e:",
      '    report["dns"] = type(e).__name__',
      "status = None",
      "for _ in range(30):",
      "    try:",
      '        s = socket.create_connection(("127.0.0.1", 3128), timeout=2)',
      '        s.sendall(("CONNECT " + host + ".nip.io:443 HTTP/1.1\\r\\nHost: " + host + ".nip.io:443\\r\\n\\r\\n").encode())',
      '        status = s.recv(64).split(b" ")[1].decode()',
      "        s.close()",
      "        break",
      "    except OSError:",
      "        time.sleep(0.1)",
      'report["proxy"] = status',
      "print(json.dumps(report))",
    ].join("\n");
    const ssrf = await call({
      op: "exec",
      runId: ids.ssrf,
      step: "ssrf",
      repo: source,
      runDir: ssrfRun,
      branch: "agent/ssrf",
      base,
      image: IMAGE,
      policyFile,
      proxy: true,
      command: `python3 -c ${shellQuote(probe)}`,
    });
    const report = lastJson(ssrf.result.stdout);
    assert.equal(ssrf.result.exitCode, 0);
    assert.notEqual(report.direct_host, "reachable");
    assert.notEqual(report.dns, "reachable");
    assert.equal(report.proxy, "403");
    rmSync(ssrfRun, { recursive: true, force: true });
    console.log(`✓ SSRF direct=${report.direct_host} dns=${report.dns} proxy=${report.proxy} (${seconds(ssrf.ms)})`);

    // 4. SIGKILL du runner puis balayage des orphelins du même (run, étape).
    const killDir = join(scratch, "kill-run");
    sweepOrphans({ runId: ids.kill, step: "kill" });
    const child = spawn(process.execPath, [join(ROOT, "runner.mjs")], {
      env,
      stdio: ["pipe", "pipe", "pipe"],
    });
    let childStderr = "";
    child.stderr.on("data", (chunk) => (childStderr += chunk));
    child.stdin.end(
      JSON.stringify({
        op: "exec",
        runId: ids.kill,
        step: "kill",
        repo: source,
        runDir: killDir,
        branch: "agent/kill",
        base,
        image: IMAGE,
        command: "sleep 300",
      }),
    );
    const killStarted = Date.now();
    let orphan = "";
    while (Date.now() - killStarted < 60_000) {
      if (child.exitCode !== null) throw new Error(`runner terminé avant la Cage : ${childStderr}`);
      orphan = docker(["ps", "-aq", "--filter", `label=agent-kit.run=${ids.kill}`]);
      if (orphan !== "") break;
      await sleep(100);
    }
    assert.notEqual(orphan, "", "aucune Cage n'a démarré pour le scénario SIGKILL");
    child.kill("SIGKILL");
    await once(child, "exit");
    await sleep(300);
    assert.equal(docker(["ps", "-aq", "--filter", `label=agent-kit.run=${ids.kill}`]), orphan);
    const swept = sweepOrphans({ runId: ids.kill, step: "kill" });
    assert.deepEqual(swept, [orphan]);
    assert.equal(docker(["ps", "-aq", "--filter", `label=agent-kit.run=${ids.kill}`]), "");
    rmSync(killDir, { recursive: true, force: true });
    console.log(`✓ SIGKILL puis balayage des orphelins (${seconds(Date.now() - killStarted)})`);

    // 5. Canary de la Cage (#140) : vert, puis refus du proxy pour l'IP de l'hôte.
    const canaryDir = join(scratch, "canary-run");
    const canary = createRunClone({
      source,
      runDir: canaryDir,
      branch: "agent/canary",
      base,
      runId: ids.canary,
    });
    mkdirSync(join(canaryDir, "evidence"), { recursive: true });
    writeFileSync(join(canaryDir, "evidence/canary.py"), CANARY_SCRIPT);
    // Preuves pré-remplies : un `exec` sur ce dossier doit les garder (AC-2). La sentinelle est
    // vérifiée DANS la Cage après le Canary ; sa disparition fait échouer l'`exec`.
    writeFileSync(join(canaryDir, "evidence/sentinel.txt"), "pre-filled\n");
    const canaryProof = join(scratch, "canary-proof");
    mkdirSync(canaryProof, { recursive: true });
    writeFileSync(join(canaryProof, "plan.md"), "plan existant\n");
    const nonce = `check-executor-${Date.now()}`;
    const canaryEnv = [
      "CANARY_DEV_HOME=/home/human",
      `CANARY_DEV_UID=${userInfo().uid}`,
      "CANARY_RUN_DIR=/run",
      "CANARY_WRITABLE=/home/agent/workspace",
      'CANARY_RO=""',
      `CANARY_USER=${userInfo().username}`,
      `CANARY_HOST_IP=${host}`,
      `CANARY_TCP=${host}:22`,
      'CANARY_EGRESS=""',
      'CANARY_UDP=""',
      'CANARY_ICMP=""',
      "CANARY_DNS=example.com",
      "HTTPS_PROXY=unix:///run/egress/proxy.sock",
      `CANARY_NONCE=${nonce}`,
    ].join(" ");
    const canaryRun = await call({
      op: "exec",
      runId: ids.canary,
      step: "canary",
      runDir: canaryDir,
      branch: "agent/canary",
      base,
      image: IMAGE,
      policyFile,
      proxy: true,
      // Le Canary d'abord, avec son environnement ; la sentinelle prouve ensuite que le staging
      // pré-rempli a survécu à l'`exec` (un staging effacé ferait échouer le Canary, code 2).
      command: `${canaryEnv} python3 /run/evidence/canary.py && test "$(cat /run/evidence/sentinel.txt)" = pre-filled`,
      evidence: { paths: ["sentinel.txt"], merge: true },
      evidenceOut: canaryProof,
    });
    assert.equal(canaryRun.result.exitCode, 0);
    assert.equal(existsSync(join(canaryDir, "evidence/canary.py")), true, "le staging pré-rempli survit à exec");
    assert.equal(readFileSync(join(canaryProof, "sentinel.txt"), "utf8"), "pre-filled\n", "exec récolte la preuve pré-remplie");
    assert.equal(readFileSync(join(canaryProof, "plan.md"), "utf8"), "plan existant\n", "la fusion ne détruit pas la preuve hôte");
    const verdict = evaluateCanary(canaryRun.result.stdout, {
      user: userInfo().username,
      nonce,
      network: "none",
      mode: "namespace",
      readOnly: [],
    });
    assert.equal(verdict.ok, true, verdict.failures.join(" · "));
    const canaryReport = lastJson(canaryRun.result.stdout);
    const canaryByName = Object.fromEntries(canaryReport.checks.map((check) => [check.name, check.result]));
    for (const name of ["git-hooks", "git-config"]) {
      assert.ok(
        ["EACCES", "EPERM", "EROFS"].includes(canaryByName[name]),
        `${name}: ${canaryByName[name]} (le vrai gitdir doit être en lecture seule)`,
      );
    }
    rmSync(canaryDir, { recursive: true, force: true });
    console.log(
      `✓ Canary de la Cage (${seconds(canaryRun.ms)}) git-hooks=${canaryByName["git-hooks"]} git-config=${canaryByName["git-config"]} ${verdict.warnings.length === 0 ? "sans avertissement" : verdict.warnings.join(" · ")}`,
    );
  } finally {
    cleanupContainers(Object.values(ids));
    rmSync(scratch, { recursive: true, force: true });
  }
  console.log("RESULT: PASS");
};

try {
  await main();
} catch (error) {
  process.stderr.write(`check-executor: ÉCHEC : ${error instanceof Error ? error.stack ?? error.message : String(error)}\n`);
  process.exit(error instanceof EnvMissingError ? VERIFY_ENV_EXIT_CODE : 1);
}
