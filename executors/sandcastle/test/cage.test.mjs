import assert from "node:assert/strict";
import { test } from "node:test";
import {
  CAGE_AUTH_PATH,
  CAGE_CLAUDE_ENV_PATH,
  CAGE_EGRESS_PATH,
  CAGE_RELAY_PATH,
  CageError,
  assertGateCommand,
  assertPinnedSha,
  buildCageSpec,
  gateCommandFor,
} from "../lib/cage.mjs";
import { PINNED_SHA, PINNED_SHA_256 } from "./fixtures.mjs";

const request = {
  runId: "run-42",
  step: "implement",
  image: "agent-kit:dev",
  authFile: "/home/dev/.config/agent-kit/auth.json",
  relayFile: "/opt/agent-kit/relay.cjs",
  egressDir: "/run/user/1000/agent-kit-run-42",
  socketName: "proxy.sock",
  model: "opencode-go/deepseek-v4.1-flash#max",
};

test("cage : réseau aucun, capacités retirées sauf CHOWN, init et no-new-privileges", () => {
  const spec = buildCageSpec(request);
  assert.equal(spec.network, "none");
  assert.deepEqual(spec.capDrop, ["ALL"]);
  assert.deepEqual(spec.runArgs.slice(0, 6), [
    "--security-opt",
    "no-new-privileges",
    "--init",
    "--cap-add",
    "CHOWN",
    "--label",
  ]);
  assert.ok(spec.runArgs.includes("agent-kit.run=run-42"));
  assert.ok(spec.runArgs.includes("agent-kit.step=implement"));
});

test("cage : mémoire et processus sont plafonnés", () => {
  const spec = buildCageSpec(request);
  assert.equal(spec.memory, "1500m");
  assert.equal(spec.pidsLimit, 512);
  const custom = buildCageSpec({ ...request, memory: "2g", pidsLimit: 1024 });
  assert.equal(custom.memory, "2g");
  assert.equal(custom.pidsLimit, 1024);
  assert.throws(() => buildCageSpec({ ...request, pidsLimit: 0 }), /pids/);
  assert.throws(() => buildCageSpec({ ...request, memory: "beaucoup" }), /mémoire/);
});

test("cage : auth dédié et dossier du socket en lecture seule, relais monté", () => {
  const spec = buildCageSpec(request);
  const byPath = Object.fromEntries(spec.mounts.map((mount) => [mount.sandboxPath, mount]));
  assert.equal(byPath[CAGE_AUTH_PATH].readonly, true);
  assert.equal(byPath[CAGE_AUTH_PATH].hostPath, request.authFile);
  assert.equal(byPath[CAGE_EGRESS_PATH].readonly, true);
  assert.equal(byPath[CAGE_EGRESS_PATH].hostPath, request.egressDir);
  assert.equal(byPath[CAGE_RELAY_PATH].readonly, true);
  assert.match(spec.relayCommand, /proxy\.sock/);
  assert.equal(spec.env.HTTPS_PROXY, "http://127.0.0.1:3128");
  assert.equal(spec.env.HTTP_PROXY, "http://127.0.0.1:3128");
});

test("cage : une étiquette injectée est refusée", () => {
  assert.throws(
    () => buildCageSpec({ ...request, runId: "run,privileged" }),
    (error) => error instanceof CageError && error.code === "ELABEL",
  );
  assert.throws(() => buildCageSpec({ ...request, step: "a=b" }), /step/);
});

test("cage : un SHA de base figé est exigé, jamais un nom de branche", () => {
  assert.equal(assertPinnedSha(PINNED_SHA), PINNED_SHA);
  assert.equal(assertPinnedSha(PINNED_SHA_256), PINNED_SHA_256);
  for (const named of ["main", "origin/main", "HEAD", "HEAD~1", "v1.2.3", "0123456"]) {
    assert.throws(
      () => assertPinnedSha(named),
      (error) => error instanceof CageError && error.code === "EBASE",
    );
  }
});

test("cage : le gate reçoit le SHA dans AGENT_GUARD_BASE, jamais une branche", () => {
  assert.equal(
    gateCommandFor("just guard && just check", PINNED_SHA),
    `export AGENT_GUARD_BASE='${PINNED_SHA}'; just guard && just check`,
  );
  assert.throws(() => gateCommandFor("AGENT_GUARD_BASE=main just check", PINNED_SHA), /AGENT_GUARD_BASE/);
  assert.throws(() => gateCommandFor("just check", "main"), /SHA/);
});

test("cage : une commande de gate vide est refusée", () => {
  assert.throws(() => assertGateCommand(""), /gate/);
  assert.throws(() => assertGateCommand("   "), /gate/);
});

test("cage : le modèle est passé avec sa variante dans l'identifiant", () => {
  const spec = buildCageSpec({ ...request, model: "opencode-go/deepseek-v4.1-flash", variant: "max" });
  assert.equal(spec.model, "opencode-go/deepseek-v4.1-flash#max");
  assert.equal(spec.variantOption, undefined);
});

test("cage : Claude Code reçoit un modèle nu, l'effort à part, et aucun auth OpenCode monté (AC-2, AC-4)", () => {
  const spec = buildCageSpec({ ...request, provider: "claudeAgent", role: "review", model: "claude-opus-5-5", effort: "medium" });
  assert.equal(spec.model, "claude-opus-5-5");
  assert.equal(spec.provider, "claudeAgent");
  assert.equal(spec.agentKind, "claudeCode");
  assert.equal(spec.effort, "medium");
  assert.equal(spec.role, "review");
  assert.equal(spec.mounts.some((mount) => mount.sandboxPath === CAGE_AUTH_PATH), false);
  const codex = buildCageSpec({ ...request, provider: "codex", model: "gpt-6-luna", effort: "high" });
  assert.equal(codex.agentKind, "codex");
  assert.equal(codex.effort, "high");
  assert.throws(() => buildCageSpec({ ...request, provider: "claudeAgent", model: "claude-opus-5-5", effort: "beaucoup" }), /effort/);
  assert.throws(() => buildCageSpec({ ...request, provider: "claudeAgent", model: "claudeAgent/claude-opus-5-5" }), /modèle nu/);
});

test("cage : les identifiants de Claude Code sont montés en lecture seule pour ses seuls tours (#294)", () => {
  const claudeEnvFile = "/home/dev/.config/agent-kit/claude.env";
  const mounted = (extra) => buildCageSpec({ ...request, claudeEnvFile, ...extra }).mounts.find((mount) => mount.sandboxPath === CAGE_CLAUDE_ENV_PATH);
  assert.deepEqual(mounted({ provider: "claudeAgent", model: "claude-opus-5-5" }), { hostPath: claudeEnvFile, sandboxPath: CAGE_CLAUDE_ENV_PATH, readonly: true });
  assert.equal(mounted({ provider: "opencode" }), undefined, "un tour OpenCode ne voit pas le jeton Claude");
  assert.equal(mounted({ provider: "claudeAgent", model: undefined }), undefined, "une Cage sans agent (gate, exec) ne le voit pas");
  assert.throws(() => mounted({ claudeEnvFile: "relatif.env" }), /chemin absolu/);
});

test("cage : OpenCode garde modèle#variante et son auth monté (AC-2)", () => {
  const spec = buildCageSpec({ ...request, provider: "opencode", model: "opencode-go/deepseek-v4.1-flash", variant: "max" });
  assert.equal(spec.agentKind, "opencode");
  assert.equal(spec.model, "opencode-go/deepseek-v4.1-flash#max");
  assert.equal(spec.effort, undefined);
  assert.ok(spec.mounts.some((mount) => mount.sandboxPath === CAGE_AUTH_PATH && mount.hostPath === request.authFile));
});
