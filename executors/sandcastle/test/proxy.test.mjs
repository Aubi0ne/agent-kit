import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { once } from "node:events";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import {
  MAX_SOCKET_BYTES,
  ProxyError,
  createProxyController,
  runSocketPaths,
  terminate,
} from "../lib/proxy.mjs";

const scratch = mkdtempSync(join(tmpdir(), "executor-proxy-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const probe = (socket, target = "example.com:443") =>
  new Promise((resolve) => {
    const client = connect(socket);
    let data = "";
    const done = (result) => {
      client.destroy();
      resolve(result);
    };
    client.setTimeout(1000, () => done("timeout"));
    client.on("connect", () => client.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n\r\n`));
    client.on("data", (chunk) => {
      data += chunk.toString("latin1");
      if (data.includes("\r\n\r\n")) done(data.split(" ")[1] ?? data);
    });
    client.on("error", (error) => done(error.code ?? "error"));
  });

test("proxy : le socket vit sous XDG_RUNTIME_DIR et fait moins de 108 octets", () => {
  const paths = runSocketPaths({ runId: "run-42", env: { XDG_RUNTIME_DIR: "/run/user/1000" } });
  assert.equal(paths.socket, "/run/user/1000/agent-kit-run-42/proxy.sock");
  assert.ok(Buffer.byteLength(paths.socket) < MAX_SOCKET_BYTES);
  assert.throws(
    () => runSocketPaths({ runId: `r-${"x".repeat(90)}`, env: { XDG_RUNTIME_DIR: "/run/user/1000" } }),
    (error) => error instanceof ProxyError && error.code === "ESOCKET",
  );
  assert.throws(() => runSocketPaths({ runId: "run-42", env: {} }), /XDG_RUNTIME_DIR/);
});

const readyChild = async (source) => {
  const child = spawn(process.execPath, ["-e", source], { stdio: ["ignore", "pipe", "ignore"] });
  await once(child.stdout, "data");
  return child;
};

test("proxy : SIGTERM suffit quand le processus obéit", async () => {
  const child = await readyChild("process.stdout.write('ready\\n'); setInterval(() => {}, 1000)");
  const result = await terminate(child, { graceMs: 500 });
  assert.equal(result, "SIGTERM");
  assert.equal(child.signalCode, "SIGTERM");
});

test("proxy : SIGKILL quand SIGTERM ne suffit pas", async () => {
  const child = await readyChild(
    "process.on('SIGTERM', () => {}); process.stdout.write('ready\\n'); setInterval(() => {}, 1000)",
  );
  const result = await terminate(child, { graceMs: 100 });
  assert.equal(result, "SIGKILL");
  assert.equal(child.signalCode, "SIGKILL");
});

test("proxy : coupé, une sonde CONNECT échoue ; relancé, elle reçoit le refus du proxy", async () => {
  const policy = join(scratch, "policy.json");
  writeFileSync(policy, JSON.stringify({ mode: "enforce", allow: [] }));
  const paths = runSocketPaths({ runId: "probe-run", env: { XDG_RUNTIME_DIR: scratch } });
  const controller = createProxyController({ policyFile: policy, socket: paths.socket, waitMs: 5000 });
  await controller.up();
  assert.ok(existsSync(paths.socket));
  assert.equal(await probe(paths.socket), "403");
  await controller.down();
  assert.equal(existsSync(paths.socket), false);
  assert.equal(await probe(paths.socket), "ENOENT");
  await controller.up();
  assert.equal(await probe(paths.socket), "403");
  await controller.down();
});

test("proxy : chaque décision est journalisée, sinon le mode observe ne mesure rien (#294)", async () => {
  const policy = join(scratch, "journal.json");
  writeFileSync(policy, JSON.stringify({ mode: "enforce", allow: [] }));
  const paths = runSocketPaths({ runId: "journal", env: { XDG_RUNTIME_DIR: scratch } });
  const controller = createProxyController({ policyFile: policy, socket: paths.socket });
  await controller.up();
  await probe(paths.socket, "refuse.example.com:443");
  await controller.down();
  assert.match(controller.logs(), /"host":"refuse\.example\.com".*"decision":"deny"/);
});

test("proxy : le journal du démon reste lisible en cas d'échec", async () => {
  const paths = runSocketPaths({ runId: "bad-policy", env: { XDG_RUNTIME_DIR: scratch } });
  const controller = createProxyController({
    policyFile: join(scratch, "absent.json"),
    socket: paths.socket,
    waitMs: 5000, // le démon sort de lui-même : 500 ms expirait avant le démarrage de Node sur un hôte chargé
  });
  await assert.rejects(controller.up(), (error) => error instanceof ProxyError && error.code === "ESTART");
  const logs = readFileSync(join(paths.dir, "proxy.log"), "utf8");
  assert.match(logs, /policy|ENOENT|no such file/i);
});
