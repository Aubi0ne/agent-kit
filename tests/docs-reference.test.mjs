import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { CAPABILITIES_KEYS } from "../harness/capabilities.ts";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const doc = readFileSync(join(root, "docs/agents/contract.md"), "utf8");
const entries = [...doc.matchAll(/^###\s+(\S+)\s*$/gm)].map((match) => match[1]);

test("chaque champ accepté par harness.json a son entrée dans contract.md", () => {
  const missing = CAPABILITIES_KEYS.filter((key) => !entries.includes(key));
  assert.deepEqual(missing, [], `entrées manquantes : ${missing.join(", ")}`);
});

test("chaque entrée de contract.md nomme un champ accepté", () => {
  const known = new Set(CAPABILITIES_KEYS);
  const unknown = entries.filter((key) => !known.has(key));
  assert.deepEqual(unknown, [], `entrées inconnues : ${unknown.join(", ")}`);
});

test("les entrées de contract.md sont uniques", () => {
  const duplicates = entries.filter((key, index) => entries.indexOf(key) !== index);
  assert.deepEqual(duplicates, [], `entrées dupliquées : ${duplicates.join(", ")}`);
});
