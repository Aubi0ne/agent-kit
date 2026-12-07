import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { safeHarvest } from "../lib/harvest.mjs";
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

test("runner : exec balaie les orphelins, pose le SHA de base et rend le head du clone", async () => {
  const { dir: source, base } = repo("runner-exec");
  const runDir = join(scratch, "run-exec");
  mkdirSync(runDir, { recursive: true });
  const { events, deps } = world();
  const head = "e".repeat(40);
  const execDeps = {
    ...deps,
    createSandbox: async ({ spec }) => {
      events.push(`cage:${spec.step}`);
      return {
        async exec(command) {
          events.push(`exec:${command}`);
          if (command.endsWith("git rev-parse HEAD")) return { exitCode: 0, stdout: `${head}\n`, stderr: "" };
          return { exitCode: 7, stdout: "sortie", stderr: "erreur" };
        },
        async close() {
          events.push("close");
        },
      };
    },
  };
  const result = await runRequest(
    {
      op: "exec",
      runId: "run-42",
      step: "gate",
      repo: source,
      runDir,
      base,
      image: "img",
      command: "sh -c 'exit 7'",
      allowGuardChanges: true,
    },
    execDeps,
  );
  assert.equal(result.exitCode, 7);
  assert.equal(result.stdout, "sortie");
  assert.equal(result.stderr, "erreur");
  assert.equal(result.head, head);
  assert.ok(events.includes("sweep:run-42:gate"));
  const command = events.find((event) => event.startsWith("exec:"));
  assert.match(command, new RegExp(`export AGENT_GUARD_BASE='${base}'`));
  assert.match(command, /export ALLOW_GUARD_CHANGES=1/);
  assert.match(command, /sh -c 'exit 7'/);
});

test("runner : gate tourne dans une seule Cage, hors proxy, et rend dirty/guard/check/head", async () => {
  const { dir: source, base } = repo("runner-gate");
  const runDir = join(scratch, "run-gate");
  mkdirSync(runDir, { recursive: true });
  const { events, deps } = world();
  const head = "f".repeat(40);
  const commands = [];
  const gateDeps = {
    ...deps,
    createProxy: () => {
      throw new Error("le gate ne doit jamais démarrer le proxy (Q8)");
    },
    createSandbox: async ({ spec }) => {
      events.push(`cage:${spec.step}`);
      return {
        async exec(command) {
          commands.push(command);
          if (command.endsWith("git status --porcelain")) return { exitCode: 0, stdout: " M src/x.ts\n", stderr: "" };
          if (command.endsWith("git rev-parse HEAD")) return { exitCode: 0, stdout: `${head}\n`, stderr: "" };
          if (command.endsWith("just guard")) return { exitCode: 1, stdout: "", stderr: "guard rouge" };
          return { exitCode: 0, stdout: "", stderr: "" };
        },
        async close() {
          events.push("close");
        },
      };
    },
  };
  const result = await runRequest(
    {
      op: "gate",
      runId: "run-42",
      step: "gate-implement-0",
      runDir,
      repo: source,
      branch: "agent/issue-42",
      base,
      image: "img",
      allowGuardChanges: false,
    },
    gateDeps,
  );
  assert.equal(result.ok, true);
  assert.equal(result.head, head);
  assert.equal(result.dirty, " M src/x.ts\n");
  assert.equal(result.guard.exitCode, 1);
  assert.equal(result.guard.stderr, "guard rouge");
  assert.equal(result.check.exitCode, 0);
  assert.equal(commands.length, 4);
  for (const command of commands) assert.match(command, new RegExp(`export AGENT_GUARD_BASE='${base}'`));
  assert.match(commands[0], /git status --porcelain$/);
  assert.match(commands[1], /just guard$/);
  assert.match(commands[2], /just check$/);
});

test("runner : gate refuse une commande de contrôle vide avant de créer une Cage", async () => {
  const { dir: source, base } = repo("runner-gate-empty");
  const runDir = join(scratch, "run-gate-empty");
  mkdirSync(runDir, { recursive: true });
  const { deps } = world();
  let caged = false;
  const gateDeps = {
    ...deps,
    createSandbox: async () => {
      caged = true;
      throw new Error("aucune Cage ne doit démarrer");
    },
  };
  await assert.rejects(
    runRequest(
      {
        op: "gate",
        runId: "run-42",
        step: "gate-implement-0",
        runDir,
        repo: source,
        branch: "agent/issue-42",
        base,
        image: "img",
        checkCommand: "   ",
      },
      gateDeps,
    ),
    (error) => error.code === "EGATE",
  );
  assert.equal(caged, false);
});

test("runner : exec garde les preuves pré-remplies et fusionne la récolte", async () => {
  const { dir: source, base } = repo("runner-exec-evidence");
  const runDir = join(scratch, "run-exec-evidence");
  const evidenceOut = join(scratch, "run-exec-evidence-proof");
  mkdirSync(join(runDir, "evidence"), { recursive: true });
  writeFileSync(join(runDir, "evidence/canary.py"), "pre-filled\n");
  mkdirSync(evidenceOut, { recursive: true });
  writeFileSync(join(evidenceOut, "plan.md"), "plan existant\n");
  const head = "a".repeat(40);
  const { deps } = world();
  const execDeps = {
    ...deps,
    safeHarvest,
    createSandbox: async () => ({
      async exec(command) {
        if (command.endsWith("git rev-parse HEAD")) return { exitCode: 0, stdout: `${head}\n`, stderr: "" };
        assert.equal(
          readFileSync(join(runDir, "evidence/canary.py"), "utf8"),
          "pre-filled\n",
          "le staging pré-rempli est monté tel quel dans la Cage",
        );
        writeFileSync(join(runDir, "evidence/verify.log"), "RESULT: PASS\n");
        return { exitCode: 0, stdout: "ok\n", stderr: "" };
      },
      async close() {},
    }),
  };
  const result = await runRequest(
    {
      op: "exec",
      runId: "run-42",
      step: "verify-machine",
      repo: source,
      runDir,
      branch: "agent/issue-42",
      base,
      image: "img",
      command: "just verify",
      evidence: { paths: ["."], merge: true },
      evidenceOut,
    },
    execDeps,
  );
  assert.equal(result.exitCode, 0);
  assert.equal(result.head, head);
  assert.equal(readFileSync(join(evidenceOut, "verify.log"), "utf8"), "RESULT: PASS\n");
  assert.equal(readFileSync(join(evidenceOut, "canary.py"), "utf8"), "pre-filled\n", "la preuve pré-remplie est récoltée");
  assert.equal(readFileSync(join(evidenceOut, "plan.md"), "utf8"), "plan existant\n", "la fusion ne détruit pas le plan");
});

test("runner : loop pré-remplit les preuves depuis evidenceSeed puis fusionne la récolte", async () => {
  const { dir: source, base } = repo("runner-loop-evidence");
  const runDir = join(scratch, "run-loop-evidence");
  const seed = join(scratch, "run-loop-evidence-seed");
  const evidenceOut = join(scratch, "run-loop-evidence-proof");
  mkdirSync(seed, { recursive: true });
  writeFileSync(join(seed, "brief.md"), "brief\n");
  mkdirSync(join(runDir, "evidence"), { recursive: true });
  writeFileSync(join(runDir, "evidence/pre-filled.txt"), "pre\n");
  mkdirSync(evidenceOut, { recursive: true });
  writeFileSync(join(evidenceOut, "plan.md"), "plan existant\n");
  const baseWorld = world({ gates: [{ exitCode: 0, stderr: "" }] });
  const deps = {
    ...baseWorld.deps,
    safeHarvest,
    createSandbox: async () => ({
      async run() {
        writeFileSync(join(runDir, "evidence/agent.txt"), "agent\n");
        return { stdout: banner("tour"), sessionId: "sess-1" };
      },
      async exec(command) {
        if (command.startsWith("git bundle")) return { exitCode: 0, stdout: "", stderr: "" };
        return { exitCode: 0, stdout: "", stderr: "" };
      },
      async close() {},
    }),
  };
  const result = await runRequest(
    request({
      repo: source,
      runDir,
      base,
      retain: true,
      gateCommand: "true",
      maxAttempts: 1,
      evidenceSeed: seed,
      evidenceOut,
      evidence: { paths: ["."], merge: true },
    }),
    deps,
  );
  assert.equal(result.ok, true);
  assert.equal(readFileSync(join(evidenceOut, "brief.md"), "utf8"), "brief\n", "la graine est copiée dans le staging");
  assert.equal(readFileSync(join(evidenceOut, "pre-filled.txt"), "utf8"), "pre\n", "une preuve pré-remplie survit");
  assert.equal(readFileSync(join(evidenceOut, "agent.txt"), "utf8"), "agent\n");
  assert.equal(readFileSync(join(evidenceOut, "plan.md"), "utf8"), "plan existant\n", "la fusion conserve le plan");
});

test("runner : harvest garde les preuves pré-remplies et fusionne la récolte", async () => {
  const { dir: source, base } = repo("runner-harvest-evidence");
  const runDir = join(scratch, "run-harvest-evidence");
  const evidenceOut = join(scratch, "run-harvest-evidence-proof");
  mkdirSync(join(runDir, "evidence"), { recursive: true });
  writeFileSync(join(runDir, "evidence/pre-filled.txt"), "pre\n");
  mkdirSync(evidenceOut, { recursive: true });
  writeFileSync(join(evidenceOut, "plan.md"), "plan existant\n");
  const { deps } = world();
  const harvestDeps = {
    ...deps,
    safeHarvest,
    createSandbox: async () => ({
      async exec() {
        return { exitCode: 0, stdout: "", stderr: "" };
      },
      async close() {},
    }),
  };
  const result = await runRequest(
    {
      op: "harvest",
      runId: "run-42",
      step: "harvest",
      repo: source,
      runDir,
      branch: "agent/issue-42",
      base,
      image: "img",
      hostRepo: source,
      evidenceOut,
      evidence: { paths: ["."], merge: true },
    },
    harvestDeps,
  );
  assert.equal(result.ok, true);
  assert.equal(readFileSync(join(evidenceOut, "pre-filled.txt"), "utf8"), "pre\n");
  assert.equal(readFileSync(join(evidenceOut, "plan.md"), "utf8"), "plan existant\n");
});

test("runner : finish supprime un run marqué, et un rejeu est sans effet", async () => {
  const { dir: source, base } = repo("runner-finish");
  const runDir = join(scratch, "run-finish");
  const { deps } = world({ gates: [{ exitCode: 0, stderr: "" }] });
  await runRequest(request({ repo: source, runDir, base, retain: true }), deps);
  assert.equal(existsSync(join(runDir, "clone")), true);
  const result = await runRequest({ op: "finish", runId: "run-42", step: "finish", runDir }, deps);
  assert.equal(result.removed, true);
  assert.equal(existsSync(runDir), false);
  const replay = await runRequest({ op: "finish", runId: "run-42", step: "finish", runDir }, deps);
  assert.equal(replay.removed, false, "un rejeu ne recrée pas le clone pour le supprimer");
  assert.equal(existsSync(runDir), false);
});

test("runner : finish refuse de supprimer un dossier non marqué", async () => {
  const unknown = join(scratch, "not-a-run");
  mkdirSync(unknown, { recursive: true });
  writeFileSync(join(unknown, "keep.txt"), "garde\n");
  await assert.rejects(
    runRequest({ op: "finish", runId: "run-42", step: "finish", runDir: unknown }),
    /marqueur/,
  );
  assert.equal(existsSync(join(unknown, "keep.txt")), true);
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
