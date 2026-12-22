import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseModelsConfig } from "../harness/models.ts";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const doc = readFileSync(join(root, "docs/agents/models.md"), "utf8");
const block = /## Schéma version 2[\s\S]*?```json\n([\s\S]*?)\n```/.exec(doc);

test("models.md documente le double contrôle checkout/snapshot et ses deux moments (#316)", () => {
  assert.match(doc, /## Double contrôle : checkout et snapshot \(#316\)/);
  assert.match(doc, /`just check-home <home>`[\s\S]*snapshot déployé/);
  assert.match(doc, /`just sync-workflows`[\s\S]*snapshot \*\*candidat\*\*/);
  assert.match(doc, /liens actuels intacts/);
});

test("models.md documente l'allowlist, le catalogue privé du Home et la limite interactive (#349)", () => {
  assert.match(doc, /### Liste blanche et politique régulée/);
  assert.match(doc, /`policy: "regulated"`.*`allow` \*\*obligatoire\*\*/);
  assert.match(doc, /## Catalogue privé du Home|### Catalogue privé du Home/);
  assert.match(doc, /remplace entièrement celui du kit/);
  assert.match(doc, /sessions interactives/);
});

test("le schéma JSON de models.md est accepté par le vrai parseur", () => {
  assert.ok(block !== null, "bloc ```json du schéma version 2 absent");
  const check = parseModelsConfig(JSON.parse(block[1]));
  assert.deepEqual(check.errors, []);
  assert.equal(check.ok, true);
  assert.equal(check.config?.version, 2);
});
