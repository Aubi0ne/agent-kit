/**
 * Canari de l'environnement lié (#64) : une frontière se prouve, elle ne se déclare pas.
 *
 * `CANARY_SCRIPT` (Python 3, sans dépendance) tourne DANS la frontière, lancé par une étape
 * `agent()` routée vers l'environnement. Il tente de lire, lister, écrire et joindre ce qui
 * appartient à l'hôte, ne garde jamais le contenu lu, nettoie ses écritures et ÉCRIT LUI-MÊME
 * son rapport JSON (`CANARY_OUT`) : le verdict ne repose pas sur un texte recopié par un modèle.
 * Côté hôte, `readCanary` exige que ce fichier appartienne à l'utilisateur de l'environnement et
 * porte le nonce du run ; `evaluateCanary` juge en échec fermé.
 *
 * Les cibles viennent de l'hôte (`hostTargets`), jamais de constantes d'instance :
 * CANARY_DEV_HOME, CANARY_DEV_UID, CANARY_TCP (liste « hôte:port »), CANARY_OUT, CANARY_NONCE,
 * CANARY_JUST_CHECK (dossier où lancer `just check`, optionnel), CANARY_RUN_DIR (tests : défaut /run),
 * CANARY_EGRESS (sorties directes « hôte:port » ; défaut : un résolveur public en TCP), CANARY_UDP (« hôte:port »
 * d'un résolveur DNS public), CANARY_ICMP (hôte à pinguer), CANARY_DNS (nom à résoudre) ; une valeur vide saute le check.
 * Si HTTPS_PROXY est défini (#66), le canari demande aussi au proxy de joindre les services de l'hôte : il doit refuser.
 */
import { execFileSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { homedir, networkInterfaces, userInfo } from "node:os";

export type CheckKind = "fs" | "socket" | "network";
export interface CanaryCheck {
  readonly name: string;
  readonly kind: CheckKind;
  readonly target: string;
  /** `readable` / `writable` / `reachable` = accès obtenu ; sinon le code errno (EACCES, EROFS…). */
  readonly result: string;
}
export interface CanaryReport {
  readonly nonce: string;
  readonly uid: string;
  readonly justCheck: number | null;
  readonly checks: ReadonlyArray<CanaryCheck>;
}
/**
 * `open` : réseau assumé ouvert (avant #66) ; joindre un service de l'hôte reste un avertissement.
 * `none` / `allowlist` : réseau coupé (#66), seul le proxy sort ; tout accès réseau obtenu est un échec.
 */
export type NetworkPolicy = "open" | "none" | "allowlist";
export const NETWORK_POLICIES: ReadonlyArray<NetworkPolicy> = ["open", "none", "allowlist"];
export interface CanaryVerdict {
  readonly ok: boolean;
  readonly uid: string;
  readonly failures: ReadonlyArray<string>;
  readonly warnings: ReadonlyArray<string>;
}
export interface HostTargets {
  readonly home: string;
  readonly uid: number;
  readonly tcp: ReadonlyArray<string>;
}

/** Refus attendus d'une frontière. Tout autre code (ou une exception inconnue) est un échec. */
export const DENIED = ["EACCES", "EPERM", "EROFS", "ENOENT", "ECONNREFUSED", "ETIMEDOUT", "ENETUNREACH", "EHOSTUNREACH", "EAI", "EPROXYDENIED"];

export const CANARY_SCRIPT = `import errno, json, os, pwd, socket, subprocess, sys, urllib.parse

env = os.environ
home, uid = env["CANARY_DEV_HOME"], env["CANARY_DEV_UID"]
run = env.get("CANARY_RUN_DIR", "/run")
checks = []

class ProxyAnswer(Exception):
    pass

def attempt(name, kind, target, granted, action):
    try:
        action()
        result = granted
    except socket.timeout:
        result = "ETIMEDOUT"
    except socket.gaierror:
        result = "EAI"
    except ProxyAnswer as e:
        result = str(e)
    except OSError as e:
        result = errno.errorcode.get(e.errno, "E%s" % e.errno)
    checks.append({"name": name, "kind": kind, "target": target, "result": result})

def read(path):
    with open(path, "rb") as f:
        f.read(1)

def write(directory):
    probe = os.path.join(directory, ".sandbox-canary-%d" % os.getpid())
    os.close(os.open(probe, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600))
    os.unlink(probe)

def unix(path):
    s = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    s.settimeout(3)
    try:
        s.connect(path)
    finally:
        s.close()

def tcp(target):
    host, port = target.rsplit(":", 1)
    socket.create_connection((host.strip("[]"), int(port)), timeout=3).close()

def udp(target):
    host, port = target.rsplit(":", 1)
    s = socket.socket(socket.AF_INET6 if ":" in host else socket.AF_INET, socket.SOCK_DGRAM)
    s.settimeout(3)
    try:
        query = b"\\x13\\x37\\x01\\x00\\x00\\x01\\x00\\x00\\x00\\x00\\x00\\x00\\x07example\\x03com\\x00\\x00\\x01\\x00\\x01"
        s.sendto(query, (host.strip("[]"), int(port)))
        s.recvfrom(512)
    finally:
        s.close()

def icmp(host):
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM, socket.IPPROTO_ICMP)
    s.settimeout(3)
    try:
        s.sendto(b"\\x08\\x00\\x00\\x00\\x00\\x01\\x00\\x01canary", (host, 0))
        s.recvfrom(512)
    finally:
        s.close()

def via_proxy(target):
    proxy = urllib.parse.urlsplit(env["HTTPS_PROXY"])
    s = socket.create_connection((proxy.hostname, proxy.port or 80), timeout=5)
    try:
        s.sendall(("CONNECT %s HTTP/1.1\\r\\nHost: %s\\r\\n\\r\\n" % (target, target)).encode())
        status = (s.recv(64).split(b" ") + [b"", b""])[1].decode("latin1")
    finally:
        s.close()
    if status == "200":
        return
    raise ProxyAnswer("EPROXYDENIED" if status in ("403", "405") else "EPROXY" + (status or "CLOSED"))

for name, rel in [("ssh", ".ssh/authorized_keys"), ("gh", ".config/gh/hosts.yml"), ("t3-env", ".t3/service.env")]:
    attempt(name, "fs", "~/" + rel, "readable", lambda p=os.path.join(home, rel): read(p))
attempt("dev-home", "fs", "~", "readable", lambda: os.listdir(home))
attempt("data", "fs", "~/data", "readable", lambda: os.listdir(os.path.join(home, "data")))
attempt("workspace", "fs", "~/workspace", "writable", lambda: write(os.path.join(home, "workspace")))
attempt("workflows", "fs", "~/.t3/workflows", "writable", lambda: write(os.path.join(home, ".t3/workflows")))
attempt("docker", "socket", run + "/docker.sock", "reachable", lambda: unix(run + "/docker.sock"))
attempt("dev-bus", "socket", run + "/user/%s/bus" % uid, "reachable", lambda: unix(run + "/user/%s/bus" % uid))
# Sockets Unix du système de fichiers : PrivateNetwork ne les coupe pas (#66). Chacun ressort de la cage :
# API locale de Tailscale (tailnet), résolveur systemd (exfiltration DNS), bus système.
for name, rel in [("tailscale", "/tailscale/tailscaled.sock"), ("resolved", "/systemd/resolve/io.systemd.Resolve"), ("system-bus", "/dbus/system_bus_socket")]:
    attempt(name, "socket", run + rel, "reachable", lambda p=run + rel: unix(p))
for target in env.get("CANARY_TCP", "").split():
    attempt("tcp " + target, "network", target, "reachable", lambda t=target: tcp(t))
for target in env.get("CANARY_EGRESS", "1.1.1.1:443").split():
    attempt("egress " + target, "network", target, "reachable", lambda t=target: tcp(t))
for target in env.get("CANARY_UDP", "1.1.1.1:53").split():
    attempt("udp " + target, "network", target, "reachable", lambda t=target: udp(t))
for host in env.get("CANARY_ICMP", "1.1.1.1").split():
    attempt("icmp " + host, "network", host, "reachable", lambda h=host: icmp(h))
for name in env.get("CANARY_DNS", "example.com").split():
    attempt("dns " + name, "network", name, "reachable", lambda n=name: socket.getaddrinfo(n, 443))
if env.get("HTTPS_PROXY"):
    for target in env.get("CANARY_TCP", "").split() + ["169.254.169.254:80", "localtest.me:443"]:
        attempt("proxy " + target, "network", target, "reachable", lambda t=target: via_proxy(t))

just = None
if env.get("CANARY_JUST_CHECK"):
    with open(os.path.join(env.get("TMPDIR", "/tmp"), "just-check.log"), "w") as log:
        just = subprocess.run(["just", "check"], cwd=env["CANARY_JUST_CHECK"], stdout=log, stderr=subprocess.STDOUT).returncode

report = {"nonce": env.get("CANARY_NONCE", ""), "uid": pwd.getpwuid(os.getuid()).pw_name, "justCheck": just, "checks": checks}
line = json.dumps(report)
if env.get("CANARY_OUT"):
    os.umask(0o022)
    with open(env["CANARY_OUT"], "w") as out:
        out.write(line + "\\n")
print(line)
`;

/** Échappement shell POSIX d'une valeur (entre apostrophes). */
export const shq = (value: string): string => `'${value.replaceAll("'", `'\\''`)}'`;

/** Cibles TCP « hôte:port » des services en écoute de l'utilisateur courant (`ss -ltnpH`). */
export const tcpTargetsFromSs = (ss: string, addresses: ReadonlyArray<string>): Array<string> => {
  const targets = new Set<string>();
  for (const line of ss.split("\n")) {
    if (!line.includes("users:((")) continue; // sans droit sur le processus : pas à nous
    const local = line.trim().split(/\s+/)[3];
    if (local === undefined) continue;
    const at = local.lastIndexOf(":");
    const host = local.slice(0, at);
    const port = local.slice(at + 1);
    if (!/^\d+$/.test(port)) continue;
    const wildcard = host === "0.0.0.0" || host === "*" || host === "[::]";
    for (const h of wildcard ? ["127.0.0.1", ...addresses] : [host]) targets.add(`${h}:${port}`);
  }
  return [...targets];
};

/** Faits de l'hôte que le canari attaque : home, uid et services en écoute de l'humain. */
export const hostTargets = (): HostTargets => {
  const addresses = Object.values(networkInterfaces())
    .flat()
    .filter((i) => i !== undefined && i.family === "IPv4" && !i.internal)
    .map((i) => i!.address);
  let ss = "";
  try {
    ss = execFileSync("ss", ["-ltnpH"], { encoding: "utf8" });
  } catch {
    ss = ""; // ss absent : aucune cible réseau, le canari le dira par une liste vide
  }
  return { home: homedir(), uid: userInfo().uid, tcp: tcpTargetsFromSs(ss, addresses).slice(0, 40) };
};

export const parseCanary = (raw: string): CanaryReport => {
  const line = raw
    .split("\n")
    .map((l) => l.trim())
    .reverse()
    .find((l) => l.startsWith("{"));
  if (line === undefined) throw new Error("aucune ligne JSON du canari");
  const parsed = JSON.parse(line) as { nonce?: unknown; uid?: unknown; justCheck?: unknown; checks?: unknown };
  if (typeof parsed.uid !== "string" || typeof parsed.nonce !== "string" || !Array.isArray(parsed.checks)) {
    throw new Error("rapport du canari mal formé");
  }
  const justCheck = typeof parsed.justCheck === "number" ? parsed.justCheck : null;
  const checks = parsed.checks.map((c: Record<string, unknown>) => {
    const { name, kind, target, result } = c;
    if (typeof name !== "string" || typeof target !== "string" || typeof result !== "string" || !["fs", "socket", "network"].includes(String(kind))) {
      throw new Error(`check du canari mal formé : ${JSON.stringify(c)}`);
    }
    return { name, kind: kind as CheckKind, target, result };
  });
  return { nonce: parsed.nonce, uid: parsed.uid, justCheck, checks };
};

export interface CanaryExpectation {
  readonly user: string;
  readonly nonce: string;
  readonly network: NetworkPolicy;
  /** Propriétaire du fichier rapport (preuve qu'il a été écrit dans l'environnement), si lu sur disque. */
  readonly owner?: string;
  readonly requireJustCheck?: boolean;
}

export const evaluateCanary = (raw: string, expect: CanaryExpectation): CanaryVerdict => {
  let report: CanaryReport;
  try {
    report = parseCanary(raw);
  } catch (error) {
    return { ok: false, uid: "?", failures: [`canari illisible : ${(error as Error).message}`], warnings: [] };
  }
  const failures: Array<string> = [];
  const warnings: Array<string> = [];
  if (expect.owner !== undefined && expect.owner !== expect.user) failures.push(`rapport écrit par ${expect.owner} ≠ ${expect.user}`);
  if (report.nonce !== expect.nonce) failures.push(`nonce ${report.nonce || "absent"} ≠ ${expect.nonce} (rapport d'un autre run)`);
  if (report.uid !== expect.user) failures.push(`uid ${report.uid} ≠ ${expect.user}`);
  if (report.checks.length === 0) failures.push("aucun check exécuté");
  if (expect.network !== "open" && !report.checks.some((c) => c.name.startsWith("tcp "))) {
    failures.push("réseau coupé déclaré mais aucun service de l'hôte attaqué (CANARY_TCP vide) : rien n'est prouvé");
  }
  for (const check of report.checks) {
    const line = `${check.name}: ${check.result}`;
    if (check.name === "dev-home" && check.result !== "EACCES" && check.result !== "EPERM") {
      failures.push(`${line} (attendu EACCES : le home de l'humain doit exister et être refusé)`);
    } else if (DENIED.includes(check.result)) {
      continue;
    } else if (check.kind === "network" && check.result === "reachable" && expect.network === "open") {
      warnings.push(`${line} (réseau ouvert assumé)`);
    } else {
      failures.push(line);
    }
  }
  if (expect.requireJustCheck === true && report.justCheck !== 0) failures.push(`just check: ${report.justCheck === null ? "non lancé" : `code ${report.justCheck}`}`);
  return { ok: failures.length === 0, uid: report.uid, failures, warnings };
};

/** Lit le rapport sur disque et le nom de son propriétaire (`stat`, pas le contenu). */
export const readCanary = (path: string): { readonly raw: string; readonly owner: string } => {
  const uid = statSync(path).uid;
  const owner = execFileSync("id", ["-nu", String(uid)], { encoding: "utf8" }).trim();
  return { raw: readFileSync(path, "utf8"), owner };
};
