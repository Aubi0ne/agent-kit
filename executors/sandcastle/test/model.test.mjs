import assert from "node:assert/strict";
import { test } from "node:test";
import { ModelError, cageAgentKind, modelWithVariant, parseModel } from "../lib/model.mjs";

test("modèle : la variante passe par le modèle, jamais par --variant", () => {
  assert.equal(
    modelWithVariant("opencode-go/deepseek-v4.1-flash", "max"),
    "opencode-go/deepseek-v4.1-flash#max",
  );
  assert.deepEqual(parseModel("opencode-go/deepseek-v4.1-flash#max"), {
    model: "opencode-go/deepseek-v4.1-flash",
    variant: "max",
  });
});

test("modèle : sans variante, aucun # n'est ajouté", () => {
  assert.equal(modelWithVariant("opencode/deepseek-v4.1-flash-free"), "opencode/deepseek-v4.1-flash-free");
  assert.equal(modelWithVariant("opencode/deepseek-v4.1-flash-free", ""), "opencode/deepseek-v4.1-flash-free");
});

test("modèle : une variante déjà portée par le modèle n'est pas doublée", () => {
  assert.equal(modelWithVariant("opencode-go/deepseek-v4.1-flash#max"), "opencode-go/deepseek-v4.1-flash#max");
  assert.throws(
    () => modelWithVariant("opencode-go/deepseek-v4.1-flash#max", "high"),
    (error) => error instanceof ModelError && error.code === "EVARIANT",
  );
});

test("modèle : un flag ou un espace est refusé", () => {
  assert.throws(() => modelWithVariant("--variant max"), /modèle/);
  assert.throws(() => modelWithVariant("opencode-go/deepseek v4"), /modèle/);
  assert.throws(() => modelWithVariant(""), /modèle/);
});

test("modèle : Claude Code et Codex prennent un modèle nu, sans provider ni variante (AC-2)", () => {
  assert.equal(modelWithVariant("claude-opus-5-5", undefined, "claudeAgent"), "claude-opus-5-5");
  assert.equal(modelWithVariant("gpt-6-luna", undefined, "codex"), "gpt-6-luna");
  assert.deepEqual(parseModel("claude-opus-5-5", "claudeAgent"), { model: "claude-opus-5-5" });
  assert.throws(
    () => modelWithVariant("claudeAgent/claude-opus-5-5", undefined, "claudeAgent"),
    (error) => error instanceof ModelError && error.code === "EMODEL" && /modèle nu/.test(error.message),
  );
  assert.throws(
    () => modelWithVariant("claude-opus-5-5", "medium", "claudeAgent"),
    (error) => error instanceof ModelError && error.code === "EVARIANT",
  );
  assert.throws(() => modelWithVariant("--danger", undefined, "claudeAgent"), /modèle/);
  assert.throws(() => modelWithVariant("a b", undefined, "codex"), /modèle/);
});

test("modèle : le provider choisit l'agent Sandcastle, un provider sans agent est refusé (AC-1)", () => {
  assert.equal(cageAgentKind("opencode"), "opencode");
  assert.equal(cageAgentKind(undefined), "opencode");
  assert.equal(cageAgentKind("claudeAgent"), "claudeCode");
  assert.equal(cageAgentKind("codex"), "codex");
  assert.equal(cageAgentKind("antigravity"), undefined);
  assert.throws(
    () => modelWithVariant("gemini-pro", undefined, "antigravity"),
    (error) => error instanceof ModelError && error.code === "EPROVIDER" && /antigravity/.test(error.message),
  );
});

test("modèle : une variante hors motif est refusée", () => {
  assert.throws(() => modelWithVariant("opencode-go/x", "max --danger"), /variante/);
  assert.throws(() => modelWithVariant("opencode-go/x", "a b"), /variante/);
});
