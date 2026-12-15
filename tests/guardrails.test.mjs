import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { after, test } from "node:test";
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
import {
  BLACKLIST_FILE,
  checkRetiredTools,
  parseRetiredTools,
} from "../scripts/check-retired-tools.mjs";
import kit from "../templates/stacks/ts/oxlint-plugin-kit.mjs";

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

const world = {
  screens: new Set(["aujourd-hui"]),
  justRecipes: new Set(["verify"]),
  fileExists: (path) => path === "src/a.test.ts",
};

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

// ── Cartes de feature : la preuve doit désigner une recette et des chemins réels ─────────────
const FEATURES_SCRIPT = resolve(
  import.meta.dirname,
  "../templates/project-base/scripts/check-feature-map.mjs",
);
const featuresSandbox = mkdtempSync(join(tmpdir(), "features-test-"));
after(() => rmSync(featuresSandbox, { recursive: true, force: true }));

const card = (proofs, { frontmatter = "", pilotage = "" } = {}) => `${frontmatter}# Carte

## Ce que ça fait

Une capacité.

${pilotage}## Preuves

| Critère | Commande | Preuve attendue |
| --- | --- | --- |
${proofs.map((proof) => `| Un critère | \`${proof}\` | Vert |`).join("\n")}

## Hors périmètre

Rien.

## Risques connus

Aucun.
`;

function featureRepo(
  name,
  { proofs, justfile = "test:\n    @echo ok\n", files = [], frontmatter = "", pilotage = "" },
) {
  const dir = join(featuresSandbox, name);
  mkdirSync(join(dir, "docs/features"), { recursive: true });
  writeFileSync(join(dir, "justfile"), justfile);
  writeFileSync(join(dir, "docs/features/carte.md"), card(proofs, { frontmatter, pilotage }));
  for (const file of files) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), "x\n");
  }
  return dir;
}

const featureCheck = (cwd, env = {}) => {
  const run = spawnSync(process.execPath, [FEATURES_SCRIPT], {
    cwd,
    encoding: "utf8",
    env: { ...process.env, ...env },
  });
  return { code: run.status, out: `${run.stdout}${run.stderr}` };
};

test("une recette just absente du justfile est refusée", () => {
  const dir = featureRepo("just-inconnue", { proofs: ["just e2e-inexistant"] });
  const { code, out } = featureCheck(dir);
  assert.equal(code, 1, out);
  assert.match(out, /✘ carte\.md : recette just inconnue : e2e-inexistant/);
});

test("un chemin de preuve absent est refusé", () => {
  const dir = featureRepo("chemin-absent", {
    proofs: ["bun test src/n-existe-pas.test.ts"],
  });
  const { code, out } = featureCheck(dir);
  assert.equal(code, 1, out);
  assert.match(out, /✘ carte\.md : chemin de preuve introuvable : src\/n-existe-pas\.test\.ts/);
});

test("une recette just et un chemin existants sont acceptés, glob compris", () => {
  const dir = featureRepo("preuves-reelles", {
    proofs: ["just test", "bun test src/*.test.ts"],
    files: ["src/a.test.ts"],
  });
  const { code, out } = featureCheck(dir);
  assert.equal(code, 0, out);
  assert.match(out, /PASS/);
});

test("just absent : la preuve n'est pas acceptée en silence", () => {
  const dir = featureRepo("just-absent", { proofs: ["just test"] });
  const { code, out } = featureCheck(dir, { PATH: "/nonexistent" });
  assert.equal(code, 1, out);
  assert.match(out, /recette just non vérifiable : test/);
});

// ── Frontmatter `globs:` des cartes de feature (optionnel, rétro-compatible) ───────────────────

const FRONTMATTER = (lines) => `---\n${lines}\n---\n\n`;

test("un frontmatter globs valide et des motifs existants sont acceptés", () => {
  const dir = featureRepo("globs-valides", {
    proofs: ["just test"],
    files: ["src/billing/pay.ts", "tests/billing/pay.test.ts"],
    frontmatter: FRONTMATTER(`globs:\n  - src/billing/**\n  - tests/billing/*.test.ts`),
  });
  const { code, out } = featureCheck(dir);
  assert.equal(code, 0, out);
  assert.match(out, /PASS/);
});

test("une carte sans frontmatter reste valide (rétro-compatibilité)", () => {
  const dir = featureRepo("sans-frontmatter", { proofs: ["just test"] });
  const { code, out } = featureCheck(dir);
  assert.equal(code, 0, out);
  assert.match(out, /PASS/);
});

test("globs vide, scalaire ou entrée vide est refusé", () => {
  for (const [name, globs] of [
    ["globs-vide", "globs: []"],
    ["globs-scalaire", "globs: src/**"],
    ["globs-entree-vide", 'globs: [""]'],
  ]) {
    const dir = featureRepo(name, {
      proofs: ["just test"],
      files: ["src/a.ts"],
      frontmatter: FRONTMATTER(globs),
    });
    const { code, out } = featureCheck(dir);
    assert.equal(code, 1, `${name} : ${out}`);
    assert.match(out, /✘ carte\.md : globs/, `${name} : ${out}`);
  }
});

test("un glob sans fichier correspondant est refusé", () => {
  const dir = featureRepo("glob-absent", {
    proofs: ["just test"],
    files: ["src/a.ts"],
    frontmatter: FRONTMATTER(`globs:\n  - src/absent/**`),
  });
  const { code, out } = featureCheck(dir);
  assert.equal(code, 1, out);
  assert.match(out, /glob sans fichier correspondant : src\/absent\/\*\*/);
});

test("le template de carte documente globs et Pilotage et pièges, sans perdre les sections obligatoires", () => {
  const templatePath = resolve(import.meta.dirname, "../templates/project-base/docs/features/_TEMPLATE.md");
  const readmePath = resolve(import.meta.dirname, "../templates/project-base/docs/features/README.md");
  const template = parseFeatureMap("_TEMPLATE.md", readFileSync(templatePath, "utf8"));
  for (const section of ["Ce que ça fait", "Preuves", "Hors périmètre", "Risques connus", "Pilotage et pièges"]) {
    assert.ok(template.sections.includes(section), `section « ${section} » absente du template`);
  }
  assert.ok(template.globs.length > 0, "frontmatter globs absent du template");
  assert.deepEqual(
    validateFeatureMap(template, world).filter((problem) => problem.reason.includes("glob")),
    [],
    "les globs d'exemple du template ne sont pas vérifiés",
  );
  const readme = readFileSync(readmePath, "utf8");
  assert.match(readme, /globs:/);
  assert.match(readme, /Pilotage et pièges/);
  assert.match(readme, /Référence visuelle/);
});

// ── Référence visuelle des cartes UI (viewport de comparaison) ─────────────────────────────────

test("une référence visuelle existante et son viewport sont acceptés", () => {
  const dir = featureRepo("visuel-valide", {
    proofs: ["just test"],
    files: ["docs/features/assets/carte.png"],
    pilotage: "## Pilotage et pièges\n\n- Référence visuelle : `docs/features/assets/carte.png` — viewport `1280x800`.\n\n",
  });
  const { code, out } = featureCheck(dir);
  assert.equal(code, 0, out);
  assert.match(out, /PASS/);
});

test("une référence visuelle déclarée dont le fichier manque est refusée", () => {
  const dir = featureRepo("visuel-absent", {
    proofs: ["just test"],
    pilotage: "## Pilotage et pièges\n\n- Référence visuelle : `docs/features/assets/absente.png` — viewport `1280×800`.\n\n",
  });
  const { code, out } = featureCheck(dir);
  assert.equal(code, 1, out);
  assert.match(out, /référence visuelle introuvable : docs\/features\/assets\/absente\.png/);
});

test("une référence visuelle sans viewport est refusée", () => {
  const dir = featureRepo("visuel-sans-viewport", {
    proofs: ["just test"],
    files: ["docs/features/assets/carte.png"],
    pilotage: "## Pilotage et pièges\n\n- Référence visuelle : `docs/features/assets/carte.png`.\n\n",
  });
  const { code, out } = featureCheck(dir);
  assert.equal(code, 1, out);
  assert.match(out, /viewport/);
});

// ── Specs UI : « Écrans et états », prototype UI et référence visuelle (#299) ───────────────────

test("specs UI : les deux specs.md exigent Écrans et états, prototype/UI.md et Claude Opus", () => {
  for (const rel of ["docs/agents/specs.md", "templates/project-base/docs/agents/specs.md"]) {
    const specs = readFileSync(resolve(import.meta.dirname, "..", rel), "utf8");
    assert.match(specs, /^## Écrans et états/m, rel);
    for (const state of ["chargement", "vide", "erreur", "succès"]) {
      assert.ok(specs.toLowerCase().includes(state), `${rel} : état « ${state} » absent`);
    }
    assert.match(specs, /parcours/, rel);
    assert.match(specs, /prototype\/UI\.md/, rel);
    assert.match(specs, /Référence visuelle/, rel);
    assert.match(specs, /viewport/, rel);
    assert.match(specs, /Claude Opus/, rel);
  }
  const template = readFileSync(
    resolve(import.meta.dirname, "../templates/project-base/docs/features/_TEMPLATE.md"),
    "utf8",
  );
  assert.match(template, /variante retenue/, "le template de carte nomme la provenance prototype");
  assert.match(template, /prototype\/UI\.md|docs\/agents\/specs\.md/, "le template renvoie au contrat de spec");
});

test("fixture specs UI : spec « Écrans et états » et carte à référence visuelle passent just features (#299)", () => {
  const dir = featureRepo("spec-ui-fixture", {
    proofs: ["just test"],
    files: ["docs/features/assets/carte.png"],
    pilotage: "## Pilotage et pièges\n\n- Référence visuelle : `docs/features/assets/carte.png` — viewport `1280x800`.\n\n",
  });
  mkdirSync(join(dir, "docs/specs"), { recursive: true });
  writeFileSync(
    join(dir, "docs/specs/2026-12-12-exemple-design.md"),
    "# Exemple\n\n## Écrans et états\n\n- Écran accueil — parcours : accueil → détail.\n  - chargement : squelette ; vide : explication + action ; erreur : cause + « Réessayer » ; succès : confirmation.\n",
  );
  const { code, out } = featureCheck(dir);
  assert.equal(code, 0, out);
  assert.match(out, /PASS/);
});

// ── Direction visuelle sur prototypes avant DESIGN.md (#300) ───────────────────────────────────

test("init-project ts-web neuf : étape optionnelle de prototypes avant DESIGN.md, retrofit inchangé (#300)", () => {
  const read = (rel) => readFileSync(resolve(import.meta.dirname, "..", rel), "utf8");
  const init = read(".agents/skills/init-project/SKILL.md");
  // Le segment de l'étape : du titre « direction visuelle » au puce suivante (Adapter T3 Code).
  const start = init.search(/Profil `ts-web` \*\*neuf\*\*, direction visuelle/);
  assert.ok(start >= 0, "init-project : étape « direction visuelle » absente");
  const end = init.indexOf("\n- Adapter T3 Code", start);
  assert.ok(end > start, "init-project : fin du segment direction visuelle introuvable");
  const step = init.slice(start, end);
  // AC-1 : ts-web neuf seulement, optionnelle, 2 à 3 directions jetables capturées avant DESIGN.md.
  assert.match(step, /ts-web/, "AC-1 : profil ts-web");
  assert.match(step, /neuf/, "AC-1 : mode neuf");
  assert.match(step, /optionnelle/, "AC-1 : étape optionnelle");
  assert.match(step, /2 à 3/, "AC-1 : 2 à 3 directions");
  assert.match(step, /prototype\/UI\.md/, "AC-1 : branche UI du skill prototype");
  assert.match(step, /Claude Opus/, "AC-1 : prototypes faits par Claude Opus");
  assert.match(step, /captur/, "AC-1 : chaque direction capturée");
  assert.match(step, /shots/, "AC-1 : capture par la recette shots");
  assert.match(step, /avant.*DESIGN\.md|DESIGN\.md.*avant/i, "AC-1 : avant de trancher DESIGN.md");
  // AC-2 : la direction choisie remplit DESIGN.md et tokens.css ; prototypes hors branche principale.
  assert.match(step, /DESIGN\.md/, "AC-2 : DESIGN.md rempli");
  assert.match(step, /tokens\.css/, "AC-2 : tokens.css rempli");
  assert.match(step, /\[TODO: CUSTOMIZE\]/, "AC-2 : marqueurs [TODO: CUSTOMIZE] retirés");
  assert.match(step, /branche jetable/, "AC-2 : branche jetable");
  assert.match(step, /pointeur/, "AC-2 : pointeur vers la branche jetable");
  assert.match(step, /ticket ou la spec|ticket ou.*spec/i, "AC-2 : pointeur dans le ticket ou la spec");
  // AC-3 + hors périmètre : saut sans effet de bord, choix humain, retrofit inchangé, prototype intact.
  assert.match(step, /sautée/, "AC-3 : étape sautable");
  assert.match(step, /sans effet de bord/, "AC-3 : saut sans effet de bord");
  assert.match(step, /choix humain|humain choisit/, "choix de la direction par l'humain");
  assert.match(step, /jamais choisir à sa place|ne jamais choisir/, "jamais choisir à la place de l'humain");
  assert.match(step, /--retrofit/, "AC-3 : retrofit explicite");
  assert.match(step, /rien ne change/, "AC-3 : en retrofit, rien ne change");
  assert.match(step, /prototype.*vendorisé.*pas modifié|vendorisé.*intact/, "hors périmètre : skill prototype vendorisé intact");
  // Pointeur dans /new-project : un renvoi, pas le déroulé (l'app n'existe pas encore en phase cadre).
  const np = read(".agents/skills/new-project/SKILL.md");
  const npStart = np.search(/direction visuelle/i);
  assert.ok(npStart >= 0, "new-project : pointeur direction visuelle absent");
  const npEnd = np.indexOf("**`backlog`**", npStart);
  assert.ok(npEnd > npStart, "new-project : fin du segment socle introuvable");
  const pointer = np.slice(Math.max(0, npStart - 200), npEnd > npStart ? npEnd : undefined);
  assert.match(pointer, /\/init-project/, "new-project : pointeur vers /init-project");
  assert.match(pointer, /ts-web/, "new-project : pointeur borné à ts-web");
  assert.match(pointer, /neuf/, "new-project : pointeur borné au neuf");
  assert.doesNotMatch(pointer, /Claude Opus/, "new-project : pointeur seul, pas le déroulé Opus");
});

test("le blast radius classe docs, serveur et migration", () => {
  assert.equal(classify(["docs/a.md"]).risk, "low");
  assert.equal(classify(["src/server/app.ts"]).risk, "medium");
  assert.equal(classify(["migrations/0002.sql"]).risk, "high");
  assert.equal(classify(["docs/a.md", "package.json"]).risk, "high");
});

test("le gate, le harness et les templates ne sont pas réversibles", () => {
  assert.equal(classify(["justfile"]).risk, "high");
  assert.equal(classify(["harness/core.ts"]).risk, "high");
  assert.equal(classify(["templates/project-base/docs/a.md"]).risk, "medium");
});

test("une suppression inline ajoutée élève le risque selon ce qu'elle coupe", () => {
  const added = (line) => [{ status: "A", path: "tests/a.test.ts", added: [line] }];
  assert.equal(classify(added("// @ts-expect-error -- le mock est partiel")).risk, "high");
  assert.equal(classify(added("// @ts-ignore")).risk, "high");
  assert.equal(classify(added("// eslint-disable-next-line @typescript-eslint/no-unsafe-assignment")).risk, "high");
  assert.equal(classify(added("// oxlint-disable-next-line typescript/no-floating-promises")).risk, "high");
  assert.equal(classify(added("// oxlint-disable-next-line no-console")).risk, "medium");
  assert.equal(classify(added("// biome-ignore lint/style/useConst: legacy")).risk, "medium");
  assert.equal(classify(added("// biome-ignore lint/suspicious/noExplicitAny: legacy")).risk, "high");
  assert.equal(classify(added("const x = 1; // noqa")).risk, "medium");
  assert.equal(classify(added("// simple commentaire")).risk, "low");
});

// ── Plugin oxlint local kit/* : les règles se prouvent sans installer toute la stack ───────────
const comments = (...values) =>
  values.map((value, index) => ({ value, loc: { start: { line: index + 1 }, end: { line: index + 1 } } }));

test("le profil ts charge le plugin kit et active ses trois règles en error", () => {
  const config = JSON.parse(readFileSync(resolve(import.meta.dirname, "../templates/stacks/ts/.oxlintrc.json"), "utf8"));
  assert.deepEqual(config.jsPlugins, ["./oxlint-plugin-kit.mjs"]);
  for (const rule of ["require-suppression-reason", "no-real-time-wait-in-tests", "no-test-timeout-or-unreasoned-skip"]) {
    assert.equal(config.rules[`kit/${rule}`], "error", rule);
  }
});

test("kit/require-suppression-reason exige une raison ou un commentaire juste au-dessus", () => {
  const run = (...values) => {
    const reports = [];
    const context = { sourceCode: { getAllComments: () => comments(...values) }, report: (finding) => reports.push(finding) };
    kit.rules["require-suppression-reason"].create(context).Program();
    return reports;
  };
  assert.equal(run(" @ts-expect-error").length, 1);
  assert.equal(run(" @ts-expect-error -- le mock est partiel").length, 0);
  assert.equal(run(" Le mock est partiel.", " @ts-expect-error").length, 0);
  assert.equal(run(" @ts-ignore").length, 1);
  assert.equal(run(" oxlint-disable-next-line no-console").length, 1);
  assert.equal(run(" oxlint-disable-next-line no-console -- sortie CLI").length, 0);
});

test("kit/no-real-time-wait-in-tests ne vise que les attentes réelles des tests", () => {
  const run = (filename, callee) => {
    const reports = [];
    const visitors = kit.rules["no-real-time-wait-in-tests"].create({ filename, report: (finding) => reports.push(finding) });
    visitors.CallExpression?.({ callee });
    return reports;
  };
  assert.equal(run("src/a.test.ts", { type: "Identifier", name: "setTimeout" }).length, 1);
  assert.equal(run("src/a.spec.ts", { type: "Identifier", name: "setInterval" }).length, 1);
  assert.equal(run("src/a.ts", { type: "Identifier", name: "setTimeout" }).length, 0);
  assert.equal(
    run("src/a.test.ts", {
      type: "MemberExpression",
      object: { type: "Identifier", name: "globalThis" },
      property: { type: "Identifier", name: "setTimeout" },
    }).length,
    1,
  );
  assert.equal(
    run("src/a.test.ts", {
      type: "MemberExpression",
      object: { type: "Identifier", name: "clock" },
      property: { type: "Identifier", name: "setTimeout" },
    }).length,
    0,
  );
});

test("kit/no-test-timeout-or-unreasoned-skip refuse retry et timeout des tests", () => {
  const property = (name) => ({ type: "Property", computed: false, key: { type: "Identifier", name }, value: { type: "Literal" } });
  const call = (callee, properties) => ({
    callee,
    arguments: [{ type: "Literal" }, { type: "ObjectExpression", properties }, { type: "ArrowFunctionExpression" }],
  });
  const run = (filename, node) => {
    const reports = [];
    kit.rules["no-test-timeout-or-unreasoned-skip"]
      .create({ filename, report: (finding) => reports.push(finding) })
      .CallExpression?.(node);
    return reports;
  };
  assert.equal(run("src/a.test.ts", call({ type: "Identifier", name: "it" }, [property("timeout")])).length, 1);
  assert.equal(run("src/a.test.ts", call({ type: "Identifier", name: "test" }, [property("retry")])).length, 1);
  assert.equal(run("src/a.test.ts", call({ type: "Identifier", name: "test" }, [property("skip")])).length, 0);
  assert.equal(run("src/app.ts", call({ type: "Identifier", name: "it" }, [property("timeout")])).length, 0, "code applicatif");
  assert.equal(
    run(
      "src/a.test.ts",
      call(
        {
          type: "CallExpression",
          callee: {
            type: "MemberExpression",
            object: {
              type: "MemberExpression",
              object: { type: "Identifier", name: "it" },
              property: { type: "Identifier", name: "concurrent" },
            },
            property: { type: "Identifier", name: "each" },
          },
        },
        [property("retry")],
      ),
    ).length,
    1,
    "it.concurrent.each",
  );
});

test("seul un rayon faible passe en auto-merge avec pr.gate auto", () => {
  const low = classify(["docs/a.md"]);
  assert.equal(autoMergeable(low, "auto"), true);
  assert.equal(autoMergeable(low, "human"), false);
  assert.equal(autoMergeable(classify(["migrations/x.sql"]), "auto"), false);
  assert.match(renderBlastRadius(low, "auto"), /RISK: low[\s\S]*AUTO-MERGE: yes/);
});

test("le mining lit la sévérité blocker du harness T3 et normalise blocking (ancien corpus)", () => {
  const pr = `- \`R1-1\` blocker · STD-010 · \`src/a.ts:3\` — Erreur avalée.
- \`F-2\` blocking · STD-011 · \`src/b.ts:7\` — Entrée non validée.
`;
  const findings = parseFindings(pr);
  assert.deepEqual(findings.map((finding) => finding.severity), ["blocker", "blocker"]);
  assert.match(renderReport(findings), /2 blocker, 0 warning, 0 nit/);
  const same = `- \`R1-1\` blocker · STD-010 · \`src/a.ts:3\` — Erreur avalée.
- \`F-1\` blocking · STD-010 · \`src/a.ts:3\` — Erreur avalée.
- \`F-2\` minor · STD-005 · \`src/a.ts:8\` — Valeur magique.
`;
  const merged = mergeFindings(parseFindings(same));
  assert.deepEqual(merged.map((finding) => `${finding.severity}×${finding.occurrences}`), ["blocker×2", "nit×1"]);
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

// ── Blast radius : fermé par défaut, renommages, base et gate (review #48, B1-B3) ─────────────

const RISK_SCRIPT = resolve(import.meta.dirname, "../templates/project-base/scripts/risk.mjs");
const sandbox = mkdtempSync(join(tmpdir(), "risk-test-"));
after(() => rmSync(sandbox, { recursive: true, force: true }));

const git = (cwd, ...args) =>
  execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", ...args], { cwd, encoding: "utf8" }).trim();
const put = (cwd, file, content) => {
  mkdirSync(dirname(join(cwd, file)), { recursive: true });
  writeFileSync(join(cwd, file), content);
};
const repo = (name, branch = "main") => {
  const dir = join(sandbox, name);
  mkdirSync(dir, { recursive: true });
  git(dir, "init", "-q", "-b", branch);
  put(dir, "migrations/001.sql", "create table x;\n");
  put(dir, "docs/a.md", "# A\n");
  put(dir, "tests/a.test.ts", "test('a', () => {});\n");
  put(dir, "harness.json", JSON.stringify({ version: 1, pr: { gate: "auto" } }));
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "base");
  git(dir, "checkout", "-qb", "feat");
  return dir;
};
const commitAll = (cwd) => {
  git(cwd, "add", "-A");
  git(cwd, "commit", "-qm", "change");
};
const risk = (cwd, args = [], env = {}) => {
  const run = spawnSync("node", [RISK_SCRIPT, ...args], {
    cwd,
    encoding: "utf8",
    env: { ...process.env, AGENT_GUARD_BASE: "", ...env },
  });
  return { code: run.status, out: `${run.stdout}${run.stderr}` };
};

test("fermé par défaut : un chemin inconnu est au moins medium", () => {
  assert.equal(classify(["src/lib/billing.ts"]).risk, "medium");
  assert.equal(classify([".gitattributes"]).risk, "medium");
  assert.equal(classify(["docs/features/a.md"]).risk, "medium");
  assert.equal(classify(["docs/architecture-contract.md"]).risk, "medium");
  assert.equal(classify(["docs/a.md", "src/web/Button.css"]).risk, "low");
});

test("gate, config lint/types, CI, dépendances et secrets sont high où qu'ils soient", () => {
  for (const file of [
    "harness.json",
    "justfile",
    "stack.just",
    ".claude/settings.json",
    ".claude/commands/x.md",
    ".claude/hooks/block-check-output-filtering.sh",
    ".github/CODEOWNERS",
    ".github/actions/x/action.yml",
    "tsconfig.json",
    "apps/web/tsconfig.build.json",
    "biome.json",
    ".eslintrc.json",
    "eslint.config.js",
    "vitest.config.ts",
    "apps/web/package.json",
    "package-lock.json",
    "yarn.lock",
    "apps/api/bun.lock",
    "go.mod",
    "Cargo.lock",
    ".npmrc",
    "apps/web/.env",
    ".env.production",
    "apps/api/Dockerfile",
    "src/Auth/login.ts",
    "scripts/risk.mjs",
    "scripts/check-feature-map.mjs",
    "scripts/guardrail-mine.mjs",
    "scripts/agent-guard.sh",
  ]) {
    assert.equal(classify([file]).risk, "high", file);
  }
});

test("un test modifié ou supprimé est high, un test ajouté reste low", () => {
  assert.equal(classify([{ status: "M", path: "tests/a.test.ts" }]).risk, "high");
  assert.equal(classify([{ status: "D", path: "src/a.spec.ts" }]).risk, "high");
  assert.equal(classify([{ status: "A", path: "tests/b.test.ts" }]).risk, "low");
});

test("diff vide : jamais low ni auto-merge", () => {
  const blast = classify([]);
  assert.equal(blast.risk, "high");
  assert.equal(autoMergeable(blast, "auto"), false);
});

test("renommage depuis une migration et gate passé en auto sur la branche : high, pas d'auto-merge", () => {
  const dir = repo("rename");
  put(dir, "harness.json", JSON.stringify({ version: 1, pr: { gate: "human" } }));
  git(dir, "commit", "-qam", "gate human sur la base");
  git(dir, "branch", "-f", "main");
  git(dir, "mv", "migrations/001.sql", "docs/001.sql");
  put(dir, "harness.json", JSON.stringify({ version: 1, pr: { gate: "auto" } }));
  commitAll(dir);
  const { code, out } = risk(dir, ["main"]);
  assert.equal(code, 0, out);
  assert.match(out, /RISK: high/);
  assert.match(out, /AUTO-MERGE: no/);
  assert.match(out, /migrations\/001\.sql/);
});

test("le gate est lu sur la base, pas sur la branche", () => {
  const dir = repo("gate-from-base");
  put(dir, "docs/b.md", "# B\n");
  commitAll(dir);
  assert.match(risk(dir, ["main"]).out, /RISK: low[\s\S]*AUTO-MERGE: yes/);
  git(dir, "checkout", "-q", "main");
  put(dir, "harness.json", JSON.stringify({ version: 1, pr: { gate: "human" } }));
  commitAll(dir);
  git(dir, "checkout", "-q", "feat");
  assert.match(risk(dir, ["main"]).out, /AUTO-MERGE: no/, "harness.json de la branche (auto) ignoré");
});

test("les changements non commités et non suivis comptent", () => {
  const dir = repo("dirty");
  put(dir, "docs/b.md", "# B\n");
  commitAll(dir);
  put(dir, "migrations/002.sql", "drop table x;\n");
  const { out } = risk(dir, ["main"]);
  assert.match(out, /RISK: high/);
  assert.match(out, /migrations\/002\.sql/);
});

test("le blast radius lit les suppressions ajoutées, suivies ou non", () => {
  const untrackedRepo = repo("suppression-untracked");
  put(untrackedRepo, "docs/b.md", "# B\n");
  commitAll(untrackedRepo);
  put(untrackedRepo, "src/app.ts", "// @ts-expect-error\nexport const x: number = \"x\";\n");
  const untracked = risk(untrackedRepo, ["main"]);
  assert.equal(untracked.code, 0, untracked.out);
  assert.match(untracked.out, /RISK: high/);
  assert.match(untracked.out, /suppression inline/);

  const trackedRepo = repo("suppression-tracked");
  put(trackedRepo, "tests/b.test.ts", "// eslint-disable-next-line no-console\nexpect(1).toBe(1);\n");
  commitAll(trackedRepo);
  const tracked = risk(trackedRepo, ["main"]);
  assert.equal(tracked.code, 0, tracked.out);
  assert.match(tracked.out, /RISK: medium/);
  assert.match(tracked.out, /suppression inline/);
});

test("un fichier non suivi illisible est classé high, jamais low", () => {
  const dir = repo("unreadable-untracked");
  put(dir, "docs/b.md", "# B\n");
  commitAll(dir);
  mkdirSync(join(dir, "tests"), { recursive: true });
  symlinkSync("cible-absente", join(dir, "tests/b.test.ts"));
  const { code, out } = risk(dir, ["main"]);
  assert.equal(code, 0, out);
  assert.match(out, /RISK: high/);
  assert.match(out, /illisible/);
});

test("une ligne ajoutée commençant par ++ n'est pas un en-tête de diff", () => {
  const dir = repo("plus-plus-content");
  put(dir, "docs/b.md", "# B\n");
  commitAll(dir);
  put(dir, "tests/b.test.ts", "++ n;\n// @ts-ignore\nexpect(1).toBe(1);\n");
  commitAll(dir);
  const { code, out } = risk(dir, ["main"]);
  assert.equal(code, 0, out);
  assert.match(out, /RISK: high/);
  assert.match(out, /suppression inline/);
});

test("un chemin non-ASCII reste associé à ses lignes ajoutées", () => {
  const dir = repo("unicode-path");
  put(dir, "docs/b.md", "# B\n");
  commitAll(dir);
  put(dir, "tests/é.test.ts", "// @ts-ignore\nexpect(1).toBe(1);\n");
  commitAll(dir);
  const { code, out } = risk(dir, ["main"]);
  assert.equal(code, 0, out);
  assert.match(out, /RISK: high/);
  assert.match(out, /suppression inline/);
});

test("base égale à HEAD ou introuvable : erreur et high, jamais low", () => {
  const dir = repo("bad-base");
  put(dir, "docs/b.md", "# B\n");
  commitAll(dir);
  for (const base of ["feat", "HEAD", "nope"]) {
    const { code, out } = risk(dir, [base]);
    assert.equal(code, 2, `${base} : ${out}`);
    assert.match(out, /RISK: high/);
    assert.match(out, /AUTO-MERGE: no/);
  }
});

test("base par défaut : AGENT_GUARD_BASE, sinon la branche par défaut du remote", () => {
  const upstream = repo("default-base-up", "develop");
  git(upstream, "checkout", "-q", "develop");
  const clone = join(sandbox, "default-base-clone");
  git(sandbox, "clone", "-q", upstream, clone);
  git(clone, "checkout", "-qb", "feat");
  put(clone, "docs/b.md", "# B\n");
  commitAll(clone);
  const viaRemote = risk(clone);
  assert.equal(viaRemote.code, 0, viaRemote.out);
  assert.match(viaRemote.out, /Base : origin\/develop/);
  assert.match(viaRemote.out, /RISK: low/);

  const local = repo("default-base-env", "develop");
  put(local, "docs/b.md", "# B\n");
  commitAll(local);
  const viaEnv = risk(local, [], { AGENT_GUARD_BASE: "develop" });
  assert.equal(viaEnv.code, 0, viaEnv.out);
  assert.match(viaEnv.out, /Base : develop/);
  assert.equal(risk(local).code, 2, "sans main ni configuration : base introuvable, pas de low par défaut");
});

test("--json expose le risque pour le harness", () => {
  const dir = repo("json");
  put(dir, "docs/b.md", "# B\n");
  commitAll(dir);
  const { code, out } = risk(dir, ["main", "--json"]);
  assert.equal(code, 0, out);
  const parsed = JSON.parse(out);
  assert.equal(parsed.risk, "low");
  assert.equal(parsed.autoMerge, true);
});

// ── Règles UI/UX du profil ts-web : source unique du format, de la sévérité et des budgets ──
const uiRules = readFileSync(
  resolve(import.meta.dirname, "../templates/stacks/ts-web/docs/agents/ui-rules.md"),
  "utf8",
);
const uiSections = uiRules.split(/^### /m).slice(1);

test("ui-rules : 13 règles UI-01…UI-13 (≤ 20), titre aligné, tous les champs présents", () => {
  assert.ok(uiSections.length >= 1 && uiSections.length <= 20, "entre 1 et 20 règles (AC-2)");
  assert.equal(uiSections.length, 13, "le fichier doit garder exactement 13 règles");
  const lastId = String(uiSections.length).padStart(2, "0");
  assert.match(uiRules.split("\n")[0] ?? "", new RegExp(`UI-01\`…\`UI-${lastId}`));
  assert.deepEqual(
    uiSections.map((section) => /^UI-(\d{2})/.exec(section)?.[1]),
    Array.from({ length: uiSections.length }, (_, i) => String(i + 1).padStart(2, "0")),
  );
  for (const section of uiSections) {
    for (const field of [
      "**Autorité**",
      "**Sévérité max**",
      "**Preuve**",
      "**Règle**",
      "**Pièges**",
      "**Écart**",
      "**Sources**",
    ]) {
      assert.ok(section.includes(field), `${section.slice(0, 12)} : ${field} absent`);
    }
  }
});

test("ui-rules : sévérité alignée sur l'autorité (jugement/consensus jamais blocker)", () => {
  for (const section of uiSections) {
    const isConsensus = /\*\*Autorité\*\*\s*:\s*consensus\b/.test(section);
    const hasJudgment = /\*\*Preuve\*\*[^\n]*jugement/.test(section);
    if (isConsensus || hasJudgment) {
      assert.match(section, /\*\*Sévérité max\*\* : `warning`/, `${section.slice(0, 12)} : severity`);
      assert.doesNotMatch(
        section,
        /\*\*Sévérité max\*\* : `blocker`/,
        `${section.slice(0, 12)} : ne doit pas bloquer`,
      );
    }
    if (/\*\*Sévérité max\*\* : `blocker`/.test(section)) {
      assert.match(
        section,
        /\*\*Autorité\*\* : (norme hors axe|mesure navigateur)/,
        `${section.slice(0, 12)} : un blocker exige norme hors axe ou mesure navigateur`,
      );
    }
  }
});

test("ui-references : budget écrit en tête respecté et aucun ID UI-nn", () => {
  const refsDir = resolve(import.meta.dirname, "../templates/stacks/ts-web/docs/agents/ui-references");
  const files = readdirSync(refsDir).filter((name) => name.endsWith(".md")).sort();
  assert.deepEqual(files, ["ab-witness.md", "consensus-interaction.md"]);
  for (const name of files) {
    const content = readFileSync(join(refsDir, name), "utf8");
    const firstLine = content.split("\n")[0] ?? "";
    const match = /^# .*budget (\d+) lignes/.exec(firstLine);
    assert.ok(match, `${name} : budget de lignes absent du titre`);
    const budget = Number(match[1]);
    const lines = content.trimEnd().split("\n").length;
    assert.ok(lines <= budget, `${name} : ${lines} lignes > budget ${budget}`);
    assert.doesNotMatch(content, /^### UI-/m, `${name} : aucun ID UI-nn autorisé`);
  }
});

// ── Permissions Claude Code : les commandes destructrices locales sont refusées ───────────────

/** Motif d'une règle `Bash(...)` selon Claude Code : `*` couvre n'importe quel texte, et une
 * étoile finale précédée d'une espace couvre aussi la commande sans argument. */
const bashPattern = (rule) => {
  const match = /^Bash\((.*)\)$/.exec(rule);
  if (match === null) return undefined;
  const body = match[1];
  const trailing = body.endsWith(" *");
  const core = trailing ? body.slice(0, -2) : body;
  const literal = core
    .split("*")
    .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join(".*");
  return new RegExp(`^${literal}${trailing ? "(?: .*)?" : ""}$`);
};
const isDenied = (deny, command) => deny.some((rule) => bashPattern(rule)?.test(command) ?? false);

// ── Liens Markdown et pointeurs locaux : la doc ne pourrit pas en silence ─────────────────────
const DOC_LINKS_SCRIPT = resolve(
  import.meta.dirname,
  "../templates/project-base/scripts/check-doc-links.mjs",
);
const docLinksSandbox = mkdtempSync(join(tmpdir(), "doc-links-test-"));
after(() => rmSync(docLinksSandbox, { recursive: true, force: true }));

/** Dépôt jetable : les fichiers sont suivis (git add) pour que le vérificateur les voie. */
function docRepo(name, files) {
  const dir = join(docLinksSandbox, name);
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), content);
  }
  execFileSync("git", ["init", "-q"], { cwd: dir });
  execFileSync("git", ["add", "-A"], { cwd: dir });
  return dir;
}

const docCheck = (cwd) => {
  const run = spawnSync(process.execPath, [DOC_LINKS_SCRIPT], { cwd, encoding: "utf8" });
  return { code: run.status, out: `${run.stdout}${run.stderr}` };
};

test("liens relatifs valides, ancres, URLs externes et blocs de code ne produisent aucun faux positif", () => {
  const dir = docRepo("valides", {
    "AGENTS.md": [
      "# Guide",
      "",
      "- [doc](docs/guide.md)",
      "- [section](docs/guide.md#première-section)",
      "- [web](https://example.com/page)",
      "- [courriel](mailto:equipe@example.com)",
      "",
      "```md",
      "[lien cassé ignoré](docs/absent.md)",
      "`docs/absent.md`",
      "```",
      "",
      "Voir `docs/guide.md` et `docs/`.",
      "",
    ].join("\n"),
    "README.md": "# Racine\n",
    "docs/guide.md": "# Guide\n\n## Première section\n",
    ".agents/skills/demo/SKILL.md": "# Skill\n\n- [guide](../../../docs/guide.md)\n",
  });
  const { code, out } = docCheck(dir);
  assert.equal(code, 0, out);
  assert.match(out, /PASS/);
});

test("un lien relatif cassé est refusé en nommant le fichier, la ligne et la cible", () => {
  const dir = docRepo("casse", {
    "docs/a.md": "# A\n\nVoir [la cible absente](../absent.md) pour la suite.\n",
  });
  const { code, out } = docCheck(dir);
  assert.equal(code, 1, out);
  assert.match(out, /docs\/a\.md:3 : cible introuvable : \.\.\/absent\.md/);
});

test("une ancre absente du fichier cible est refusée", () => {
  const dir = docRepo("ancre", {
    "docs/a.md": "# A\n\nVoir [la section absente](b.md#section-absente).\n",
    "docs/b.md": "# B\n\n## Section présente\n",
  });
  const { code, out } = docCheck(dir);
  assert.equal(code, 1, out);
  assert.match(out, /docs\/a\.md:3 : ancre introuvable : b\.md#section-absente/);
});

test("les pointeurs `docs/...` et `See ...` sont vérifiés, hors placeholders et blocs de code", () => {
  const dir = docRepo("pointeurs", {
    "AGENTS.md": [
      "# Guide",
      "",
      "Voir `docs/guide.md` et `See docs/guide.md`.",
      "",
      "`See docs/absent.md`.",
      "",
      "`docs/features/<feature>.md` et `[TODO: docs/absent.md]` sont des placeholders.",
      "",
      "```text",
      "`docs/absent.md` dans un bloc de code clôturé.",
      "```",
      "",
    ].join("\n"),
    "docs/guide.md": "# Guide\n",
  });
  const { code, out } = docCheck(dir);
  assert.equal(code, 1, out);
  assert.equal((out.match(/✘/g) ?? []).length, 1, out);
  assert.match(out, /AGENTS\.md:5 : cible introuvable : docs\/absent\.md/);
});

test("le canary lien mort échoue puis passe après correction", () => {
  const canary = readFileSync(
    resolve(
      import.meta.dirname,
      "../templates/project-base/canaries/doc-link/files/docs/canary-lien-mort.md",
    ),
    "utf8",
  );
  const dir = docRepo("canary", {
    "docs/canary-lien-mort.md": canary,
    "docs/cible.md": "# Cible\n",
  });
  const broken = docCheck(dir);
  assert.equal(broken.code, 1, broken.out);
  assert.match(broken.out, /docs\/canary-lien-mort\.md:3 : cible introuvable : cible-absente\.md/);
  writeFileSync(join(dir, "docs/canary-lien-mort.md"), canary.replace("(cible-absente.md)", "(cible.md)"));
  const fixed = docCheck(dir);
  assert.equal(fixed.code, 0, fixed.out);
  assert.match(fixed.out, /PASS/);
});

test("un Markdown non tracké et non ignoré est vérifié (#272, AC-1)", () => {
  const dir = docRepo("non-tracke", { "docs/a.md": "# A\n" });
  writeFileSync(
    join(dir, "docs/nouveau.md"),
    "# Nouveau\n\n[loin](absent.md)\n\nVoir `docs/inexistant.md`.\n",
  );
  const { code, out } = docCheck(dir);
  assert.equal(code, 1, out);
  assert.match(out, /docs\/nouveau\.md:3 : cible introuvable : absent\.md/);
  assert.match(out, /docs\/nouveau\.md:5 : cible introuvable : docs\/inexistant\.md/);
});

test("un Markdown ignoré par .gitignore reste hors du contrôle (#272, AC-2)", () => {
  const dir = docRepo("ignore", { ".gitignore": ".scratch/\n", "docs/a.md": "# A\n" });
  mkdirSync(join(dir, ".scratch"), { recursive: true });
  writeFileSync(join(dir, ".scratch/absent.md"), "# Ignoré\n\n[cassé](absent.md)\n");
  const { code, out } = docCheck(dir);
  assert.equal(code, 0, out);
  assert.match(out, /PASS/);
});

test("les blocs conditionnels de composition ne sont pas vérifiés dans le template brut", () => {
  const dir = docRepo("conditionnel", {
    "AGENTS.md": [
      "# Guide",
      "",
      "<!-- >>> profil -->",
      "- Pointeur posé par un autre profil : `docs/agents/absent.md`.",
      "<!-- <<< profil -->",
      "",
    ].join("\n"),
  });
  const { code, out } = docCheck(dir);
  assert.equal(code, 0, out);
});

// ── Outils retirés : liste noire versionnée et canary (#118) ───────────────────────────────────

const RETIRED_TERMS = parseRetiredTools(
  readFileSync(resolve(import.meta.dirname, "../docs/agents/retired-tools.md"), "utf8"),
);
const retiredRepo = (name) => {
  const dir = join(sandbox, name);
  for (const path of [dirname(BLACKLIST_FILE), "docs/adr", "docs/specs", "src"]) {
    mkdirSync(join(dir, path), { recursive: true });
  }
  writeFileSync(join(dir, BLACKLIST_FILE), `# Outils retirés\n\n- \`${RETIRED_TERMS[0]}\` — retiré.\n`);
  git(dir, "init", "-q", "-b", "main");
  return dir;
};

test("canary : une mention d'un outil retiré hors historique fait échouer le contrôle", () => {
  assert.ok(RETIRED_TERMS.length >= 3, "la liste noire doit nommer les outils retirés");
  const dir = retiredRepo("retired-canary");
  writeFileSync(join(dir, "src/outil.ts"), `const home = process.env.${RETIRED_TERMS[0].toUpperCase()}_HOME;\n`);
  git(dir, "add", "-A");
  const { errors } = checkRetiredTools(dir);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /src\/outil\.ts:1/);
  assert.match(errors[0], new RegExp(RETIRED_TERMS[0], "i"));
});

test("le contrôle des outils retirés ignore ADR, specs et archives datées", () => {
  const dir = retiredRepo("retired-history");
  const mention = `${RETIRED_TERMS[0]}\n`;
  writeFileSync(join(dir, "docs/adr/0001-ancien.md"), mention);
  writeFileSync(join(dir, "docs/specs/2026-01-01-ancien.md"), mention);
  writeFileSync(join(dir, "CHANGELOG.md"), mention);
  git(dir, "add", "-A");
  assert.deepEqual(checkRetiredTools(dir).errors, []);
});

test("la liste noire réelle ne laisse aucune mention hors historique dans le kit", () => {
  assert.ok(RETIRED_TERMS.length >= 3, "la liste noire doit nommer les outils retirés");
  assert.deepEqual(checkRetiredTools(resolve(import.meta.dirname, "..")).errors, []);
});

test("les sessions interactives refusent git reset --hard, git clean -f* et docker system prune", () => {
  const destructive = [
    "git reset --hard",
    "git reset --hard HEAD~1",
    "git clean -f",
    "git clean -fd",
    "git clean -fdx",
    "docker system prune",
    "docker system prune -af",
  ];
  for (const file of ["templates/project-base/.claude/settings.json", ".claude/settings.json"]) {
    const settings = JSON.parse(readFileSync(resolve(import.meta.dirname, "..", file), "utf8"));
    const deny = settings.permissions?.deny ?? [];
    for (const command of destructive) {
      assert.ok(isDenied(deny, command), `${file} : « ${command} » n'est pas refusé`);
    }
    const rules = deny.filter((rule) => /git reset --hard|git clean|docker system prune/.test(rule));
    assert.ok(rules.length <= 4, `${file} : ${rules.length} règles destructrices (max 4)`);
    assert.doesNotMatch(
      JSON.stringify(settings.hooks ?? {}),
      /git reset|git clean|docker system prune/,
      `${file} : hook regex destructeur (règle de la 2e occurrence)`,
    );
  }
});

test("les workflows répondent à merge_group et y rapportent les checks requis", () => {
  const root = resolve(import.meta.dirname, "..");
  const check = readFileSync(resolve(root, ".github/workflows/check.yml"), "utf8");
  const prMeta = readFileSync(resolve(root, ".github/workflows/pr-meta.yml"), "utf8");

  for (const [name, workflow] of [
    ["check.yml", check],
    ["pr-meta.yml", prMeta],
  ]) {
    assert.match(workflow, /^ {2}merge_group:$/m, `${name} : merge_group absent, la file ne recevrait aucun check`);
  }

  // Les contrôles légers vivent dans pr-meta.yml (#274) : c'est là que la file lit le label et
  // valide le titre.
  assert.match(
    prMeta,
    /^ {2}pull-requests: read\b/m,
    "permission pull-requests absente de pr-meta.yml : la levée du guard ne pourrait pas relire le label de la PR",
  );
  assert.match(
    prMeta,
    /github\.event\.merge_group\.head_ref/,
    "la levée du guard ne relit pas les labels de la PR dont la ref de file porte le numéro",
  );
  const prTitle = prMeta.slice(prMeta.indexOf("\n  pr-title:"));
  assert.match(
    prTitle,
    /if: github\.event_name == 'pull_request' \|\| github\.event_name == 'merge_group'/,
    "pr-title ne rapporte pas de check sur merge_group : la file attendrait indéfiniment",
  );

  // Le job lourd `check` ne porte plus le guard (il vit dans pr-meta.yml) et le plan sait d'où
  // vient la base sur un groupe de file.
  assert.doesNotMatch(check, /run: just guard/, "check.yml : le guard doit rester dans pr-meta.yml");
  assert.match(
    check,
    /github\.event\.merge_group\.base_sha/,
    "check.yml : le plan d'impact ignore la base du groupe de file",
  );
});

test("les workflows distinguent les deux labels de levée : borné d'abord, complet prioritaire (#276)", () => {
  const root = resolve(import.meta.dirname, "..");
  const prMeta = readFileSync(resolve(root, ".github/workflows/pr-meta.yml"), "utf8");
  const tplCi = readFileSync(resolve(root, "templates/project-base/.github/workflows/ci.yml"), "utf8");
  const gitlabTpl = readFileSync(resolve(root, "templates/forges/gitlab/.gitlab-ci.yml"), "utf8");
  const kitGitlab = readFileSync(resolve(root, ".gitlab-ci.yml"), "utf8");

  // GitHub : l'expression teste « allow-guard-changes » (→ 1) avant « allow-protected-changes »
  // (→ protected) : si les deux labels sont présents, la levée complète l'emporte.
  for (const [name, workflow] of [
    ["pr-meta.yml", prMeta],
    ["templates/project-base/.github/workflows/ci.yml", tplCi],
  ]) {
    assert.match(
      workflow,
      /contains\(github\.event\.pull_request\.labels\.\*\.name, 'allow-guard-changes'\) && '1' \|\| contains\(github\.event\.pull_request\.labels\.\*\.name, 'allow-protected-changes'\) && 'protected'/,
      `${name} : le double label (1 prioritaire, sinon protected) est absent de l'expression du guard`,
    );
  }

  // File de merge : le pas qui relit les labels de la PR distingue les deux niveaux, dans le même ordre.
  const fullFirst = prMeta.indexOf("grep -qx allow-guard-changes");
  const boundedNext = prMeta.indexOf("allow-protected-changes", fullFirst);
  assert.ok(fullFirst >= 0 && boundedNext > fullFirst, "pr-meta.yml (file) : « allow-guard-changes » doit être testé avant « allow-protected-changes »");
  assert.match(prMeta, /ALLOW_GUARD_CHANGES=protected/, "pr-meta.yml (file) : la levée bornée n'est jamais posée");

  // GitLab (template et CI du kit) : les deux bras du `case`, le complet en premier.
  for (const [name, pipeline] of [
    ["templates/forges/gitlab/.gitlab-ci.yml", gitlabTpl],
    [".gitlab-ci.yml", kitGitlab],
  ]) {
    const full = pipeline.indexOf("*,allow-guard-changes,*) export ALLOW_GUARD_CHANGES=1");
    const bounded = pipeline.indexOf("*,allow-protected-changes,*) export ALLOW_GUARD_CHANGES=protected");
    assert.ok(full >= 0, `${name} : le bras « allow-guard-changes » (→ 1) est absent`);
    assert.ok(bounded > full, `${name} : le bras « allow-protected-changes » (→ protected) doit suivre le bras complet`);
  }
});
