import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const HERE = dirname(fileURLToPath(import.meta.url));
const PACKAGE = JSON.parse(readFileSync(join(HERE, "../package.json"), "utf8"));
const LOCK = JSON.parse(readFileSync(join(HERE, "../package-lock.json"), "utf8"));
const VERSION = "0.19.0";

test("package : Sandcastle est épinglé en version exacte, sans ^ ~ ni *", () => {
  const declared = PACKAGE.dependencies["@ai-hero/sandcastle"];
  assert.equal(declared, VERSION);
  assert.doesNotMatch(declared, /[\^~*]/);
  assert.equal(LOCK.packages[""].dependencies["@ai-hero/sandcastle"], VERSION);
  assert.equal(LOCK.packages["node_modules/@ai-hero/sandcastle"].version, VERSION);
  assert.match(String(LOCK.lockfileVersion), /^[3-9]$/);
});

test("package : l'Exécuteur est autonome, rien n'est ajouté à la racine du kit", () => {
  assert.equal(existsSync(join(HERE, "../../../package.json")), false);
  assert.equal(existsSync(join(HERE, "../../../package-lock.json")), false);
  assert.equal(PACKAGE.private, true);
  assert.equal(PACKAGE.type, "module");
  assert.ok(PACKAGE.engines.node.startsWith(">="));
});

test("package : aucune version flottante dans le verrou", () => {
  const sandcastle = LOCK.packages["node_modules/@ai-hero/sandcastle"];
  assert.equal(sandcastle.resolved.startsWith("https://registry.npmjs.org/@ai-hero/sandcastle/-/"), true);
  assert.match(sandcastle.integrity, /^sha512-/);
});
