/**
 * Proxy de sortie par run (ADR 0019, AC-4) : il tourne sur l'hôte, écoute sur un socket Unix de
 * `$XDG_RUNTIME_DIR` (moins de 108 octets, limite Linux), et la Cage ne le joint que par le relais
 * monté en lecture seule. `down()` envoie SIGTERM puis SIGKILL : le gate s'exécute sans réseau.
 */
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, rmSync } from "node:fs";
import { spawn } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
export const DEFAULT_PROXY_SCRIPT = resolve(HERE, "../../../harness/egress-proxy.ts");
export const MAX_SOCKET_BYTES = 108;

export class ProxyError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "ProxyError";
    this.code = code;
  }
}

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

export const runSocketPaths = ({ runId, env = process.env }) => {
  const runtime = env.XDG_RUNTIME_DIR;
  if (typeof runtime !== "string" || !runtime.startsWith("/")) {
    throw new ProxyError("EXDG", "XDG_RUNTIME_DIR absent ou relatif : le socket du proxy exige un chemin absolu");
  }
  const dir = join(runtime, `agent-kit-${runId}`);
  const socket = join(dir, "proxy.sock");
  if (Buffer.byteLength(socket) >= MAX_SOCKET_BYTES) {
    throw new ProxyError(
      "ESOCKET",
      `chemin de socket trop long (${Buffer.byteLength(socket)} octets, limite ${MAX_SOCKET_BYTES - 1}) : réduire runId ou XDG_RUNTIME_DIR`,
    );
  }
  return { dir, socket, log: join(dir, "proxy.log") };
};

const exited = (child) => child.exitCode !== null || child.signalCode !== null;

const waitExit = (child, ms) =>
  new Promise((done) => {
    if (exited(child)) return done(true);
    let timer;
    const finish = (value) => {
      clearTimeout(timer);
      child.off("exit", onExit);
      done(value);
    };
    const onExit = () => finish(true);
    timer = setTimeout(() => finish(false), ms);
    child.once("exit", onExit);
  });

/** SIGTERM, puis SIGKILL si le processus n'obéit pas dans la fenêtre. Rend le signal utilisé. */
export const terminate = async (child, { graceMs = 2000 } = {}) => {
  if (exited(child)) return "EXITED";
  try {
    child.kill("SIGTERM");
  } catch {
    return "EXITED";
  }
  if (await waitExit(child, graceMs)) return "SIGTERM";
  try {
    child.kill("SIGKILL");
  } catch {
    return "SIGKILL";
  }
  await waitExit(child, 1000);
  return "SIGKILL";
};

export const createProxyController = ({
  policyFile,
  socket,
  proxyScript = DEFAULT_PROXY_SCRIPT,
  node = process.execPath,
  spawnFn = spawn,
  waitMs = 5000,
  graceMs = 2000,
}) => {
  const dir = dirname(socket);
  const log = join(dir, "proxy.log");
  let child = null;
  const logs = () => (existsSync(log) ? readFileSync(log, "utf8") : "");

  const up = async () => {
    if (child !== null && !exited(child)) return;
    mkdirSync(dir, { recursive: true });
    rmSync(socket, { force: true });
    const fd = openSync(log, "a");
    try {
      child = spawnFn(node, [proxyScript, "--policy", policyFile, "--listen", socket], {
        stdio: ["ignore", fd, fd], // les décisions sont sur stdout : sans elles, `observe` ne mesure rien
      });
    } finally {
      closeSync(fd);
    }
    const deadline = Date.now() + waitMs;
    while (!existsSync(socket)) {
      if (exited(child)) {
        throw new ProxyError("ESTART", `proxy arrêté avant son socket : ${logs().trim() || `code ${child.exitCode}`}`);
      }
      if (Date.now() > deadline) {
        await terminate(child, { graceMs: 200 });
        throw new ProxyError("ESTART", `socket du proxy absent après ${waitMs} ms : ${logs().trim()}`);
      }
      await sleep(25);
    }
  };

  const down = async () => {
    const current = child;
    child = null;
    if (current !== null) await terminate(current, { graceMs });
    rmSync(socket, { force: true });
  };

  return { up, down, socket, log, logs, get child() { return child; } };
};
