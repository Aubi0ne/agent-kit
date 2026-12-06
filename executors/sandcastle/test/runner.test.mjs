import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { readMarker } from "../lib/lifecycle.mjs";
import { main, runRequest } from "../lib/runner.mjs";
import { banner, PINNED_SHA } from "./fixtures.mjs";

const scratch = mkdtempSync(join(tmpdir(), "executor-runner-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

const git = (cwd, ...args) =>
  execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "t",
      GIT_AUTHOR_EMAIL: "t@t",
      GIT_COMMITTER_NAME: "t",
      GIT_COMMITTER_EMAIL: "t@t",
    },
  }).trim();

const repo = (name) => {
  const dir = join(scratch, name);
  mkdirSync(dir, { recursive: true });
  git(dir, "init", "-q", "-b", "main");
  writeFileSync(join(dir, "README.md"), "base\n");
  git(dir, "add", ".");
  git(dir, "commit", "-q", "-m", "base");
  return { dir, base: git(dir, "rev-parse", "HEAD") };
};

const request = (overrides = {}) => ({
  op: "loop",
  runId: "run-42",
  step: "implement",
  repo: "/src/project",
  runDir: "/runs/run-42",
  branch: "agent/issue-42",
  base: PINNED_SHA,
  image: "agent-kit:dev",
  model: "opencode-go/deepseek-v4.1-flash#max",
  prompt: "implémente",
  gateCommand: "just check",
  authFile: "/auth/auth.json",
  policyFile: "/policy.json",
  ...overrides,
});

const world = ({ gates = [{ exitCode: 1, stderr: "rouge" }, { exitCode: 0, stderr: "" }] } = {}) => {
  const events = [];
  let gateIndex = 0;
  let runIndex = 0;
  const sandbox = {
    async run(options) {
      events.push(`run:${options.resumeSession ?? "new"}`);
      runIndex += 1;
      return { stdout: banner(`tour ${runIndex}`), sessionId: "sess-1" };
    },
    async exec(command) {
      events.push("gate");
      if (command.startsWith("git bundle")) return { exitCode: 0, stdout: "", stderr: "" };
      const gate = gates[Math.min(gateIndex++, gates.length - 1)];
      return gate;
    },
    async close() {
      events.push("close");
    },
  };
  const proxy = {
    async up() {
      events.push("proxy-up");
    },
    async down() {
      events.push("proxy-down");
    },
  };
  const deps = {
    env: { XDG_RUNTIME_DIR: scratch },
    sweepOrphans: ({ runId, step }) => {
      events.push(`sweep:${runId}:${step}`);
      return [];
    },
    createProxy: ({ policyFile, socket }) => {
      events.push(`proxy-create:${policyFile}:${socket}`);
      return proxy;
    },
    createSandbox: async ({ request: req, spec }) => {
      events.push(`cage:${spec.runId}:${spec.step}`);
      assert.equal(spec.network, "none");
      assert.equal(spec.capDrop[0], "ALL");
      assert.ok(spec.runArgs.includes(`agent-kit.run=${req.runId}`));
      assert.ok(spec.runArgs.includes(`agent-kit.step=${req.step}`));
      assert.equal(spec.mounts[0].readonly, true);
      return sandbox;
    },
    bundleInCage: async () => {
      events.push("bundle");
      return { exitCode: 0 };
    },
    safeHarvest: ({ source, dest }) => {
      events.push("harvest");
      mkdirSync(dest, { recursive: true });
      writeFileSync(join(dest, "proof.txt"), "ok\n");
      return { files: 1, bytes: 3 };
    },
    importBundle: () => {
      events.push("import");
      return { ref: "refs/agent-kit/run-42/agent/issue-42", head: "f".repeat(40) };
    },
  };
  return { events, deps, sandbox, proxy };
};

test("runner : une requête invalide rend un JSON sur la dernière ligne et un code non nul", async () => {
  let output = "";
  const code = await main({
    stdin: "pas du JSON",
    stdout: { write: (chunk) => (output += chunk) },
  });
  assert.equal(code, 1);
  assert.equal(JSON.parse(output.trim().split("\n").pop()).error.code, "EJSON");
});

test("runner : la boucle nettoie les orphelins, monte le proxy, puis récolte et importe", async () => {
  const { dir: source, base } = repo("runner-loop");
  const runDir = join(scratch, "run-loop");
  const { events, deps } = world();
  const result = await runRequest(request({ repo: source, runDir, base, retain: true }), deps);
  assert.equal(result.ok, true);
  assert.deepEqual(result.attempts.map((attempt) => attempt.gate.exitCode), [1, 0]);
  assert.equal(result.sessionId, "sess-1");
  assert.equal(result.bundle.ref, "refs/agent-kit/run-42/agent/issue-42");
  assert.deepEqual(events, [
    `proxy-create:/policy.json:${join(scratch, "agent-kit-run-42/proxy.sock")}`,
    "proxy-up",
    "sweep:run-42:implement",
    "cage:run-42:implement",
    "run:new",
    "proxy-down",
    "gate",
    "proxy-up",
    "run:sess-1",
    "proxy-down",
    "gate",
    "proxy-up",
    "bundle",
    "close",
    "proxy-down",
    "harvest",
    "import",
  ]);
  assert.equal(readMarker(runDir).status, "ask");
  assert.equal(readMarker(runDir).sessionId, "sess-1");
  assert.equal(existsSync(join(runDir, "clone/.git")), true);
});

test("runner : le succès sans ask supprime le clone et garde evidenceOut", async () => {
  const { dir: source, base } = repo("runner-success");
  const runDir = join(scratch, "run-success");
  const evidenceOut = join(scratch, "run-success-proof");
  const { deps } = world({ gates: [{ exitCode: 0, stderr: "" }] });
  const result = await runRequest(request({ repo: source, runDir, base, evidenceOut }), deps);
  assert.equal(result.ok, true);
  assert.equal(existsSync(runDir), false);
  assert.equal(existsSync(join(evidenceOut, "proof.txt")), true);
  assert.equal(result.evidenceOut, evidenceOut);
});

test("runner : un succès sans evidenceOut garde les preuves hors du clone", async () => {
  const { dir: source, base } = repo("runner-success-default");
  const runDir = join(scratch, "run-success-default");
  const { deps } = world({ gates: [{ exitCode: 0, stderr: "" }] });
  const result = await runRequest(request({ repo: source, runDir, base }), deps);
  assert.equal(result.ok, true);
  assert.equal(existsSync(runDir), false, "le clone est supprimé");
  assert.equal(result.evidenceOut, join(scratch, "run-success-default-proof"));
  assert.equal(existsSync(join(result.evidenceOut, "proof.txt")), true, "les preuves survivent au succès");
});

test("runner : une reprise reprend la session du marqueur après close()", async () => {
  const { dir: source, base } = repo("runner-resume");
  const runDir = join(scratch, "run-resume");
  const first = world({ gates: [{ exitCode: 0, stderr: "" }] });
  await runRequest(request({ repo: source, runDir, base, retain: true }), first.deps);
  assert.equal(readMarker(runDir).sessionId, "sess-1");

  const second = world({ gates: [{ exitCode: 0, stderr: "" }] });
  let resumed;
  const deps = {
    ...second.deps,
    createSandbox: async (options) => {
      const sandbox = await second.deps.createSandbox(options);
      const run = sandbox.run;
      sandbox.run = async (opts) => {
        resumed = opts.resumeSession;
        return run(opts);
      };
      return sandbox;
    },
  };
  const result = await runRequest(
    request({ op: "resume", repo: source, runDir, base, prompt: "question humaine", retain: false }),
    deps,
  );
  assert.equal(result.ok, true);
  assert.equal(resumed, "sess-1");
  assert.equal(existsSync(runDir), false);
});

test("runner : un échec de création de Cage garde le clone avec le statut failed", async () => {
  const { dir: source, base } = repo("runner-fail");
  const runDir = join(scratch, "run-fail");
  const { deps } = world();
  const failing = {
    ...deps,
    createSandbox: async () => {
      throw new Error("docker indisponible");
    },
  };
  await assert.rejects(runRequest(request({ repo: source, runDir, base }), failing), /docker indisponible/);
  assert.equal(existsSync(join(runDir, "clone")), true);
  assert.equal(readMarker(runDir).status, "failed");
});

test("runner : exec balaie les orphelins et rend le code de la commande", async () => {
  const { dir: source, base } = repo("runner-exec");
  const runDir = join(scratch, "run-exec");
  mkdirSync(runDir, { recursive: true });
  const { events, deps } = world();
  const execDeps = {
    ...deps,
    createSandbox: async ({ spec }) => {
      events.push(`cage:${spec.step}`);
      return {
        async exec(command) {
          events.push(`exec:${command}`);
          return { exitCode: 7, stdout: "sortie", stderr: "erreur" };
        },
        async close() {
          events.push("close");
        },
      };
    },
  };
  const result = await runRequest(
    { op: "exec", runId: "run-42", step: "gate", repo: source, runDir, base, image: "img", command: "sh -c 'exit 7'" },
    execDeps,
  );
  assert.equal(result.exitCode, 7);
  assert.equal(result.stdout, "sortie");
  assert.equal(result.stderr, "erreur");
  assert.ok(events.includes("sweep:run-42:gate"));
  assert.ok(events.includes("exec:sh -c 'exit 7'"));
});

test("runner : une requête de récolte refuse un clone absent", async () => {
  const { deps } = world();
  await assert.rejects(
    runRequest(
      request({ op: "harvest", runDir: join(scratch, "absent"), hostRepo: "/host", base: PINNED_SHA }),
      deps,
    ),
    /clone/,
  );
});
