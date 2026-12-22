import assert from "node:assert/strict";
import { test } from "node:test";
import { buildCageSpec } from "../lib/cage.mjs";
import { buildAgent, createSandcastle } from "../lib/sandcastle-driver.mjs";

/** Faux module Sandcastle : chaque fabrique d'agent consigne son appel et rend un agent marqué. */
const fakeSandcastle = () => {
  const calls = [];
  const sandboxCalls = [];
  const recorder = (kind) => (model, options) => {
    calls.push({ kind, model, options });
    return { kind, model };
  };
  const sandcastle = {
    opencode: recorder("opencode"),
    claudeCode: recorder("claudeCode"),
    codex: recorder("codex"),
    async createSandbox(options) {
      sandboxCalls.push(options);
      return {
        sandboxId: "sandbox-1",
        async run(runOptions) {
          sandboxCalls.push({ run: runOptions });
          return {
            stdout: "ok",
            iterations: [{ sessionId: "sess-next" }],
            commits: [],
          };
        },
        async exec() {
          return { exitCode: 0, stdout: "", stderr: "" };
        },
        async close() {},
      };
    },
  };
  return { sandcastle, calls, sandboxCalls };
};

const specFor = (extra) =>
  buildCageSpec({
    runId: "run-42",
    step: "implement",
    image: "agent-kit:dev",
    relayFile: "/opt/agent-kit/relay.cjs",
    egressDir: "/run/user/1000/agent-kit-run-42",
    socketName: "proxy.sock",
    sessionsDir: "/runs/run-42/sessions",
    authFile: "/home/dev/.config/agent-kit/auth.json",
    ...extra,
  });

test("driver : le provider de la route choisit l'agent Sandcastle (AC-1)", () => {
  const { sandcastle, calls } = fakeSandcastle();
  buildAgent(sandcastle, { provider: "opencode", model: "opencode-go/deepseek-v4.1-flash#max", sessionsDir: "/runs/run-42/sessions" });
  buildAgent(sandcastle, { provider: "claudeAgent", model: "claude-opus-5-5", effort: "medium", sessionsDir: "/runs/run-42/sessions" });
  buildAgent(sandcastle, { provider: "codex", model: "gpt-6-luna", effort: "high", sessionsDir: "/runs/run-42/sessions" });
  assert.deepEqual(calls.map((call) => call.kind), ["opencode", "claudeCode", "codex"]);
  assert.equal(calls[0].model, "opencode-go/deepseek-v4.1-flash#max");
  assert.deepEqual(calls[0].options, { sessionStorage: { hostSessionsDir: "/runs/run-42/sessions" } });
});

test("driver : Claude Code reçoit le modèle nu et l'effort, sessions dans le dossier du run (AC-2, AC-3)", () => {
  const { sandcastle, calls } = fakeSandcastle();
  buildAgent(sandcastle, { provider: "claudeAgent", model: "claude-opus-5-5", effort: "medium", sessionsDir: "/runs/run-42/sessions" });
  assert.equal(calls[0].kind, "claudeCode");
  assert.equal(calls[0].model, "claude-opus-5-5");
  assert.deepEqual(calls[0].options, {
    effort: "medium",
    sessionStorage: { hostProjectsDir: "/runs/run-42/sessions" },
  });
  assert.doesNotMatch(calls[0].options.sessionStorage.hostProjectsDir, /\.claude\/projects/);
  buildAgent(sandcastle, { provider: "codex", model: "gpt-6-luna", sessionsDir: "/runs/run-42/sessions" });
  assert.deepEqual(calls[1].options, { sessionStorage: { hostSessionsDir: "/runs/run-42/sessions" } });
});

test("driver : le jeton Claude est sourcé dans la Cage, jamais écrit dans la commande (#294)", () => {
  const options = [];
  const sandcastle = {
    claudeCode: (model, given) => {
      options.push(given);
      return { model, buildPrintCommand: ({ prompt }) => ({ command: "claude --print", stdin: prompt }) };
    },
  };
  const spec = buildCageSpec({
    runId: "run-42",
    step: "review",
    image: "agent-kit:dev",
    relayFile: "/opt/agent-kit/relay.cjs",
    egressDir: "/run/user/1000/agent-kit-run-42",
    provider: "claudeAgent",
    model: "claude-opus-5-5",
    claudeEnvFile: "/home/dev/.config/agent-kit/claude.env",
  });
  const print = buildAgent(sandcastle, spec).buildPrintCommand({ prompt: "relis" });
  assert.equal(print.command, "set -a; . /home/agent/claude.env || exit 1; set +a; claude --print");
  assert.equal(print.stdin, "relis");
  assert.equal("env" in options[0], false, "l'option env de Sandcastle écrirait la valeur dans la commande");
});

test("driver : un provider sans agent Cage est refusé avant toute Cage, en nommant rôle et provider (AC-1)", async () => {
  const { sandcastle, sandboxCalls } = fakeSandcastle();
  // Spec construite à la main : le driver refuse même ce que `buildCageSpec` et le protocole
  // ont déjà refusé en amont (défense en profondeur au point de lancement).
  const spec = { ...specFor({ provider: "opencode", model: "opencode-go/deepseek-v4.1-flash" }), provider: "antigravity", role: "review", model: "gemini-pro-plan-neon" };
  await assert.rejects(
    createSandcastle({ request: { branch: "agent/x", runDir: "/runs/run-42" }, spec, clone: "/runs/run-42/clone" }, { sandcastle, docker: () => ({}) }),
    (error) => /review/.test(error.message) && /antigravity/.test(error.message),
  );
  assert.equal(sandboxCalls.length, 0, "aucune Cage n'est créée pour un provider sans agent");
});

test("driver : la reprise de session est transmise pour OpenCode comme pour Claude Code (AC-3)", async () => {
  for (const extra of [
    { provider: "opencode", model: "opencode-go/deepseek-v4.1-flash#max" },
    { provider: "claudeAgent", role: "review", model: "claude-opus-5-5", effort: "medium" },
    { provider: "codex", model: "gpt-6-luna" },
  ]) {
    const { sandcastle, calls, sandboxCalls } = fakeSandcastle();
    const spec = specFor(extra);
    const driver = await createSandcastle(
      { request: { branch: "agent/x", runDir: "/runs/run-42" }, spec, clone: "/runs/run-42/clone" },
      { sandcastle, docker: () => ({}) },
    );
    const result = await driver.run({ prompt: "corrige", resumeSession: "sess-0" });
    assert.equal(result.sessionId, "sess-next");
    const runCall = sandboxCalls.find((call) => call.run);
    assert.equal(runCall.run.resumeSession, "sess-0", `${extra.provider} : resumeSession transmis`);
    assert.equal(runCall.run.agent.kind, calls[0].kind);
    assert.equal(runCall.run.prompt, "corrige");
  }
});
