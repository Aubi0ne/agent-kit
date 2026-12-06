import assert from "node:assert/strict";
import { test } from "node:test";
import { ModelError, modelWithVariant, parseModel } from "../lib/model.mjs";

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

test("modèle : une variante hors motif est refusée", () => {
  assert.throws(() => modelWithVariant("opencode-go/x", "max --danger"), /variante/);
  assert.throws(() => modelWithVariant("opencode-go/x", "a b"), /variante/);
});
