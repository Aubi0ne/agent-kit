import assert from "node:assert/strict";
import { test } from "node:test";
import {
  parseFeatureMap,
  validateFeatureMap,
} from "../templates/project-base/scripts/check-feature-map.mjs";
import {
  autoMergeable,
  classify,
  renderBlastRadius,
} from "../templates/project-base/scripts/risk.mjs";
import {
  groupBy,
  mergeFindings,
  parseFindings,
  renderReport,
  repeated,
} from "../templates/project-base/scripts/guardrail-mine.mjs";

const MAP = `# Aujourd'hui

## Ce que ça fait

Le foyer voit ses tâches du jour.

## Preuves

| Critère | Commande | Preuve attendue |
| --- | --- | --- |
| Le jour est celui du foyer | \`just verify\` | Le scénario passe |
| Les tests unitaires | \`bun test src/a.test.ts\` | Vert |

## Hors périmètre

La création : #32.

## Risques connus

Aucun.
`;

const world = { screens: new Set(["aujourd-hui"]) };

test("une carte de feature complète est valide", () => {
  const map = parseFeatureMap("test.md", MAP);
  assert.equal(map.title, "Aujourd'hui");
  assert.equal(map.proofs.length, 2);
  assert.deepEqual(validateFeatureMap(map, world), []);
});

test("une section obligatoire absente est refusée", () => {
  const reasons = validateFeatureMap(
    parseFeatureMap("test.md", MAP.replace("## Risques connus", "## Autre")),
    world,
  ).map((problem) => problem.reason);
  assert.ok(reasons.includes("section « ## Risques connus » absente"));
});

test("une preuve non exécutable est refusée", () => {
  const reasons = validateFeatureMap(
    parseFeatureMap("test.md", MAP.replace("`just verify`", "`regarder l'écran`")),
    world,
  ).map((problem) => problem.reason);
  assert.ok(reasons.some((reason) => reason.startsWith("commande non exécutable")));
});

test("le blast radius classe docs, serveur et migration", () => {
  assert.equal(classify(["docs/features/a.md"]).risk, "low");
  assert.equal(classify(["src/server/app.ts"]).risk, "medium");
  assert.equal(classify(["migrations/0002.sql"]).risk, "high");
  assert.equal(classify(["docs/a.md", "package.json"]).risk, "high");
});

test("le gate, le harness et les templates ne sont pas réversibles", () => {
  assert.equal(classify(["justfile"]).risk, "high");
  assert.equal(classify(["harness/core.ts"]).risk, "high");
  assert.equal(classify(["templates/project-base/docs/a.md"]).risk, "medium");
});

test("seul un rayon faible passe en auto-merge avec pr.gate auto", () => {
  const low = classify(["docs/a.md"]);
  assert.equal(autoMergeable(low, "auto"), true);
  assert.equal(autoMergeable(low, "human"), false);
  assert.equal(autoMergeable(classify(["migrations/x.sql"]), "auto"), false);
  assert.match(renderBlastRadius(low, "auto"), /RISK: low[\s\S]*AUTO-MERGE: yes/);
});

test("le mining déduplique et fait ressortir les récurrences", () => {
  const pr = `- \`R1-1\` warning · STD-003 · \`src/a.ts:12\` — Helper dupliqué.
- \`R1-2\` nit · STD-023 · \`src/a.ts:30\` — Export inutile.
`;
  const findings = mergeFindings([...parseFindings(pr), ...parseFindings(pr)]);
  assert.equal(findings.length, 2);
  assert.equal(findings[0].occurrences, 2);
  const files = groupBy(findings, (finding) => finding.file);
  assert.deepEqual(repeated(files).map((group) => group.key), ["src/a.ts"]);
  assert.match(renderReport(findings), /Fichiers récurrents/);
});
