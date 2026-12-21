import assert from "node:assert/strict";
import { test } from "node:test";
import {
  EXECUTOR_OPS,
  ProtocolError,
  encodeResponse,
  errorResponse,
  parseRequest,
  parseResponseLine,
} from "../lib/protocol.mjs";
import { PINNED_SHA } from "./fixtures.mjs";

test("protocole : les opérations déclarées couvrent boucle, reprise, gate, exec, récolte et fin", () => {
  assert.deepEqual(EXECUTOR_OPS, ["loop", "resume", "exec", "gate", "harvest", "finish"]);
});

test("protocole : gate exige un SHA de base et une branche, finish n'exige que runDir", () => {
  const gate = parseRequest(
    JSON.stringify({
      op: "gate",
      runId: "run-42",
      step: "gate-implement-0",
      runDir: "/runs/run-42",
      branch: "agent/issue-42",
      base: PINNED_SHA,
      image: "agent-kit:dev",
    }),
  );
  assert.equal(gate.op, "gate");
  assert.throws(
    () =>
      parseRequest(
        JSON.stringify({
          op: "gate",
          runId: "run-42",
          step: "gate-implement-0",
          runDir: "/runs/run-42",
          branch: "agent/issue-42",
          base: "main",
          image: "agent-kit:dev",
        }),
      ),
    (error) => error instanceof ProtocolError && error.code === "EBASE",
  );
  const finish = parseRequest(JSON.stringify({ op: "finish", runId: "run-42", step: "finish", runDir: "/runs/run-42" }));
  assert.equal(finish.op, "finish");
  assert.throws(
    () => parseRequest(JSON.stringify({ op: "finish", runId: "run-42", step: "finish" })),
    (error) => error instanceof ProtocolError && error.code === "EFIELD" && /runDir/.test(error.message),
  );
});

test("protocole : une requête loop minimale est acceptée", () => {
  const request = parseRequest(
    JSON.stringify({
      op: "loop",
      runId: "run-42",
      step: "implement",
      repo: "/src/project",
      runDir: "/runs/run-42",
      branch: "agent/issue-42",
      base: PINNED_SHA,
      image: "agent-kit:dev",
      model: "opencode-go/deepseek-v4.1-flash",
      variant: "max",
      prompt: "implémente",
      gateCommand: "just guard && just check",
      authFile: "/home/dev/auth.json",
      policyFile: "/home/dev/egress-policy.json",
    }),
  );
  assert.equal(request.op, "loop");
  assert.equal(request.runId, "run-42");
  assert.equal(request.gateCommand, "just guard && just check");
});

test("protocole : authFile n'est exigé que pour un rôle OpenCode en Cage (AC-4)", () => {
  const base = {
    op: "loop",
    runId: "run-42",
    step: "implement",
    repo: "/src/project",
    runDir: "/runs/run-42",
    branch: "agent/issue-42",
    base: PINNED_SHA,
    image: "agent-kit:dev",
    prompt: "implémente",
    gateCommand: "just check",
    policyFile: "/home/dev/egress-policy.json",
  };
  // Claude Code et Codex tournent sans auth.json OpenCode.
  const claudeEnvFile = "/home/dev/claude.env";
  const claude = parseRequest(JSON.stringify({ ...base, claudeEnvFile, provider: "claudeAgent", role: "review", model: "claude-opus-5-5", effort: "medium" }));
  assert.equal(claude.provider, "claudeAgent");
  const codex = parseRequest(JSON.stringify({ ...base, provider: "codex", role: "implement", model: "gpt-6-luna" }));
  assert.equal(codex.provider, "codex");
  const resume = parseRequest(JSON.stringify({ ...base, claudeEnvFile, op: "resume", provider: "claudeAgent", role: "review", model: "claude-opus-5-5" }));
  assert.equal(resume.op, "resume");
  // Claude Code exige ses propres identifiants, avant tout clone (#294).
  assert.throws(
    () => parseRequest(JSON.stringify({ ...base, provider: "claudeAgent", role: "review", model: "claude-opus-5-5" })),
    (error) => error instanceof ProtocolError && error.code === "EFIELD" && /claudeEnvFile/.test(error.message),
  );
  // OpenCode (explicite ou legacy sans provider) exige toujours son authFile.
  for (const extra of [{ provider: "opencode", model: "opencode-go/deepseek-v4.1-flash" }, { model: "opencode-go/deepseek-v4.1-flash" }]) {
    assert.throws(
      () => parseRequest(JSON.stringify({ ...base, ...extra })),
      (error) => error instanceof ProtocolError && error.code === "EFIELD" && /authFile/.test(error.message),
    );
  }
});

test("protocole : un provider sans agent Cage est refusé en nommant rôle et provider (AC-1)", () => {
  assert.throws(
    () =>
      parseRequest(
        JSON.stringify({
          op: "loop",
          runId: "run-42",
          step: "design-review-1",
          role: "design-review",
          repo: "/src/project",
          runDir: "/runs/run-42",
          branch: "agent/issue-42",
          base: PINNED_SHA,
          image: "agent-kit:dev",
          provider: "antigravity",
          model: "gemini-pro-plan-neon",
          prompt: "relis",
          gateCommand: "just check",
          policyFile: "/home/dev/egress-policy.json",
        }),
      ),
    (error) =>
      error instanceof ProtocolError &&
      error.code === "EPROVIDER" &&
      /design-review/.test(error.message) &&
      /antigravity/.test(error.message),
  );
});

test("protocole : une requête inconnue est refusée avec un code", () => {
  assert.throws(
    () => parseRequest(JSON.stringify({ op: "deploy", runId: "r", step: "s" })),
    (error) => error instanceof ProtocolError && error.code === "EOP",
  );
});

test("protocole : un JSON invalide est refusé avec un code", () => {
  assert.throws(
    () => parseRequest("pas du JSON"),
    (error) => error instanceof ProtocolError && error.code === "EJSON",
  );
});

test("protocole : un runId ou une étape hors motif est refusé", () => {
  const base = {
    op: "exec",
    runId: "run-42",
    step: "gate",
    runDir: "/runs/run-42",
    image: "img",
    command: "true",
  };
  assert.throws(() => parseRequest(JSON.stringify({ ...base, runId: "run 42" })), /runId/);
  assert.throws(() => parseRequest(JSON.stringify({ ...base, step: "--label" })), /step/);
  assert.throws(() => parseRequest(JSON.stringify({ ...base, runId: "../escape" })), /runId/);
});

test("protocole : un champ requis absent est refusé et nommé", () => {
  assert.throws(
    () => parseRequest(JSON.stringify({ op: "loop", runId: "r", step: "s" })),
    (error) => error instanceof ProtocolError && error.code === "EFIELD" && /repo/.test(error.message),
  );
});

test("protocole : une branche de base nommée est refusée avant toute Cage", () => {
  const request = {
    op: "loop",
    runId: "run-42",
    step: "implement",
    repo: "/src/project",
    runDir: "/runs/run-42",
    branch: "agent/issue-42",
    base: "main",
    image: "agent-kit:dev",
    model: "opencode-go/deepseek-v4.1-flash",
    prompt: "implémente",
    gateCommand: "just check",
    authFile: "/home/dev/auth.json",
    policyFile: "/home/dev/egress-policy.json",
  };
  assert.throws(
    () => parseRequest(JSON.stringify(request)),
    (error) => error instanceof ProtocolError && error.code === "EBASE" && /SHA/.test(error.message),
  );
});

test("protocole : la dernière ligne JSON gagne sur les bannières", () => {
  const stdout = [
    "[Agent] Started",
    "bruit de Sandcastle",
    '{"ok":true,"op":"loop"}',
    "",
  ].join("\n");
  assert.deepEqual(parseResponseLine(stdout), { ok: true, op: "loop" });
});

test("protocole : sans ligne JSON, la réponse est illisible", () => {
  assert.throws(() => parseResponseLine("[Agent] Started\nrien"), /JSON/);
});

test("protocole : une erreur est rendue en JSON, jamais par le seul code de sortie", () => {
  const error = new ProtocolError("EBASE", "base nommée refusée");
  const response = errorResponse(error);
  assert.equal(response.ok, false);
  assert.equal(response.error.code, "EBASE");
  assert.equal(response.error.message, "base nommée refusée");
  assert.equal(JSON.parse(encodeResponse(response)).ok, false);
});
