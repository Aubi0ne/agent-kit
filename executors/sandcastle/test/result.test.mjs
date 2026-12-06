import assert from "node:assert/strict";
import { test } from "node:test";
import { ResultError, extractResult } from "../lib/result.mjs";
import { banner } from "./fixtures.mjs";

test("résultat : la balise est extraite derrière les bannières de Sandcastle", () => {
  assert.deepEqual(extractResult(banner("premier jet")), { summary: "premier jet" });
});

test("résultat : la dernière balise gagne", () => {
  const text = `${banner("brouillon")}\n[Agent] Again\n<result>{"summary":"final"}</result>\n`;
  assert.deepEqual(extractResult(text), { summary: "final" });
});

test("résultat : un JSON invalide est refusé", () => {
  assert.throws(
    () => extractResult("<result>{pas du json}</result>"),
    (error) => error instanceof ResultError && error.code === "EJSON",
  );
});

test("résultat : un JSON non objet est refusé", () => {
  assert.throws(() => extractResult('<result>"texte"</result>'), /objet/);
  assert.throws(() => extractResult("<result>[1,2]</result>"), /objet/);
  assert.throws(() => extractResult("<result>null</result>"), /objet/);
});

test("résultat : sans balise, la sortie est refusée", () => {
  assert.throws(
    () => extractResult("[Agent] Started\npas de balise"),
    (error) => error instanceof ResultError && error.code === "ETAG",
  );
});
