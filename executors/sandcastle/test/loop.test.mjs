import assert from "node:assert/strict";
import { test } from "node:test";
import { LoopError, runLoop } from "../lib/loop.mjs";
import { banner, PINNED_SHA } from "./fixtures.mjs";

const setup = ({ gates = [{ exitCode: 1, stderr: "src/x.txt: broken" }, { exitCode: 0, stderr: "" }], runs } = {}) => {
  const events = [];
  const runsToDo = runs ?? [
    { stdout: banner("premier jet"), sessionId: "sess-1" },
    { stdout: banner("corrigé"), sessionId: "sess-1" },
  ];
  let runIndex = 0;
  let gateIndex = 0;
  const sandbox = {
    calls: [],
    async run(options) {
      events.push(`run:${options.resumeSession ?? "new"}`);
      sandbox.calls.push({ type: "run", ...options });
      const result = runsToDo[Math.min(runIndex++, runsToDo.length - 1)];
      return result;
    },
    async exec(command) {
      events.push("gate");
      sandbox.calls.push({ type: "exec", command });
      const gate = gates[Math.min(gateIndex++, gates.length - 1)];
      if (gate.throw !== undefined) throw gate.throw;
      return gate;
    },
    async close() {
      events.push("close");
    },
  };
  const proxy = {
    async down() {
      events.push("proxy-down");
    },
    async up() {
      events.push("proxy-up");
    },
  };
  return { events, sandbox, proxy };
};

test("boucle : proxy coupé → gate → proxy relancé → reprise de session", async () => {
  const { events, sandbox, proxy } = setup();
  const result = await runLoop({
    sandbox,
    proxy,
    prompt: "implémente le ticket",
    gateCommand: "just guard && just check",
    base: PINNED_SHA,
    maxAttempts: 3,
  });
  assert.equal(result.ok, true);
  assert.equal(result.sessionId, "sess-1");
  assert.deepEqual(result.attempts.map((attempt) => attempt.gate.exitCode), [1, 0]);
  assert.deepEqual(events, [
    "run:new",
    "proxy-down",
    "gate",
    "proxy-up",
    "run:sess-1",
    "proxy-down",
    "gate",
    "proxy-up",
  ]);
  assert.equal(sandbox.calls[0].resumeSession, undefined);
  assert.equal(sandbox.calls[2].resumeSession, "sess-1");
  assert.match(sandbox.calls[2].prompt, /src\/x\.txt: broken/);
  assert.match(sandbox.calls[2].prompt, /<result>/);
});

test("boucle : le gate reçoit le SHA de base, jamais une branche", async () => {
  const { sandbox, proxy } = setup();
  await runLoop({
    sandbox,
    proxy,
    prompt: "implémente",
    gateCommand: "just check",
    base: PINNED_SHA,
  });
  const gate = sandbox.calls.find((call) => call.type === "exec");
  assert.equal(gate.command, `export AGENT_GUARD_BASE='${PINNED_SHA}'; just check`);
});

test("boucle : une base nommée est refusée avant le premier run", async () => {
  const { events, sandbox, proxy } = setup();
  await assert.rejects(
    runLoop({ sandbox, proxy, prompt: "x", gateCommand: "just check", base: "main" }),
    (error) => error instanceof LoopError && error.code === "EBASE",
  );
  assert.deepEqual(events, []);
});

test("boucle : une commande de gate qui fixe AGENT_GUARD_BASE est refusée", async () => {
  const { sandbox, proxy } = setup();
  await assert.rejects(
    runLoop({
      sandbox,
      proxy,
      prompt: "x",
      gateCommand: "AGENT_GUARD_BASE=main just check",
      base: PINNED_SHA,
    }),
    (error) => error instanceof LoopError && error.code === "EGATE",
  );
});

test("boucle : trois gates rouges rendent un échec, proxy relancé", async () => {
  const { events, sandbox, proxy } = setup({
    gates: [{ exitCode: 1, stderr: "toujours rouge" }],
    runs: [{ stdout: banner("essai"), sessionId: "sess-1" }],
  });
  const result = await runLoop({
    sandbox,
    proxy,
    prompt: "implémente",
    gateCommand: "just check",
    base: PINNED_SHA,
    maxAttempts: 3,
  });
  assert.equal(result.ok, false);
  assert.equal(result.attempts.length, 3);
  assert.equal(events.filter((event) => event === "gate").length, 3);
  assert.equal(events.at(-1), "proxy-up");
});

test("boucle : un gate qui lève une exception relance quand même le proxy", async () => {
  const { events, sandbox, proxy } = setup({
    gates: [{ exitCode: 0, stderr: "", throw: new Error("docker exec cassé") }],
  });
  await assert.rejects(
    runLoop({ sandbox, proxy, prompt: "x", gateCommand: "just check", base: PINNED_SHA }),
    /docker exec cassé/,
  );
  assert.deepEqual(events, ["run:new", "proxy-down", "gate", "proxy-up"]);
});

test("boucle : une sortie sans balise <result> est refusée", async () => {
  const { sandbox, proxy } = setup({ runs: [{ stdout: "[Agent] Started\nsans balise", sessionId: "s" }] });
  await assert.rejects(
    runLoop({ sandbox, proxy, prompt: "x", gateCommand: "just check", base: PINNED_SHA }),
    (error) => error.code === "ETAG",
  );
});
