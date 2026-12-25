import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { checkDocsIndex } from "../scripts/check-docs-index.mjs";
import { navEntries, renderIndex, validateNav } from "../scripts/docs-nav.mjs";

const kit = dirname(dirname(fileURLToPath(import.meta.url)));

const write = (root, path, text) => {
  const abs = join(root, path);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, text);
};

const NAV = {
  sections: [
    { title: "Démarrer", entries: [{ label: "README du Kit", path: "README.md" }] },
    { title: "Comprendre", entries: [] },
    { title: "Guides", entries: [] },
    {
      title: "Référence",
      entries: [
        { label: "Architecture", path: "docs/ARCHITECTURE.md" },
        { label: "Workflows", path: "docs/agents/workflows.md" },
        { label: "UI", path: "docs/features/ui.md" },
        {
          label: "AGENTS.md",
          path: "AGENTS.md",
          url: "https://github.com/Aubi0ne/agent-kit/blob/main/AGENTS.md",
        },
      ],
    },
    { title: "Décisions", entries: [{ label: "ADR", path: "docs/adr/README.md" }] },
  ],
  subIndexes: ["docs/adr/README.md"],
  archives: ["docs/specs"],
};

const writeNav = (root, nav = NAV) => write(root, "docs/nav.json", `${JSON.stringify(nav, null, 2)}\n`);

const fixture = () => {
  const root = mkdtempSync(join(tmpdir(), "docs-index-"));
  write(root, "README.md", "[docs](docs/README.md)\n");
  write(root, "AGENTS.md", "[docs](docs/README.md)\n");
  write(root, "docs/ARCHITECTURE.md", "# Architecture\n");
  write(root, "docs/adr/README.md", "# ADR\n");
  write(root, "docs/agents/workflows.md", "# Workflows\n");
  write(root, "docs/features/ui.md", "# UI\n");
  mkdirSync(join(root, "docs/specs"), { recursive: true });
  write(
    root,
    "docs/README.md",
    ["[Architecture](ARCHITECTURE.md)", "[ADR](adr/README.md)", "[workflows](agents/workflows.md)", "[ui](features/ui.md)", ""].join("\n"),
  );
  writeNav(root);
  return root;
};

test("un index complet passe", () => {
  const root = fixture();
  try {
    assert.deepEqual(checkDocsIndex(root), []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("un doc agent non indexé échoue", () => {
  const root = fixture();
  try {
    write(root, "docs/agents/models.md", "# Models\n");
    assert.match(checkDocsIndex(root).join("\n"), /docs\/agents\/models\.md/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("un lien cassé échoue", () => {
  const root = fixture();
  try {
    write(root, "docs/README.md", "[manquant](missing.md)\n");
    assert.match(checkDocsIndex(root).join("\n"), /lien cassé/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("un pointeur racine manquant échoue", () => {
  const root = fixture();
  try {
    write(root, "AGENTS.md", "# sans lien\n");
    assert.match(checkDocsIndex(root).join("\n"), /AGENTS\.md ne pointe pas/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("une page non classée échoue", () => {
  const root = fixture();
  try {
    write(root, "docs/agents/models.md", "# Models\n");
    assert.match(checkDocsIndex(root).join("\n"), /non classée : docs\/agents\/models\.md/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("un fichier publié hors docs, non classé, échoue", () => {
  const root = fixture();
  try {
    write(root, "standards/EXTRA.md", "# Extra\n");
    assert.match(checkDocsIndex(root).join("\n"), /non classée : standards\/EXTRA\.md/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("une entrée du manifeste vers un fichier absent échoue", () => {
  const root = fixture();
  try {
    writeNav(root, {
      ...NAV,
      sections: NAV.sections.map((section) =>
        section.title === "Référence"
          ? { ...section, entries: [...section.entries, { label: "Manquant", path: "docs/manquant.md" }] }
          : section,
      ),
    });
    assert.match(checkDocsIndex(root).join("\n"), /introuvable : docs\/manquant\.md/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("un dossier d'archive classe ses pages, sans plafond d'entrées", () => {
  const root = fixture();
  try {
    for (let index = 0; index < 40; index += 1) {
      write(root, `docs/specs/2026-01-01-${index}.md`, "# Spec\n");
    }
    assert.deepEqual(checkDocsIndex(root), []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("un sous-index classe les pages qu'il liste, pas celles qu'il oublie", () => {
  const root = fixture();
  try {
    write(root, "docs/adr/0001-a.md", "# A\n");
    write(root, "docs/adr/README.md", "# ADR\n\n- [A](0001-a.md)\n");
    assert.deepEqual(checkDocsIndex(root), []);

    write(root, "docs/adr/0002-b.md", "# B\n");
    assert.match(checkDocsIndex(root).join("\n"), /non classée : docs\/adr\/0002-b\.md/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("un fichier hors docs référencé par le manifeste est contrôlé", () => {
  const root = fixture();
  try {
    write(root, "GLOSSARY.md", "# Glossaire\n");
    writeNav(root, {
      ...NAV,
      sections: NAV.sections.map((section) =>
        section.title === "Référence"
          ? { ...section, entries: [...section.entries, { label: "Glossaire", path: "GLOSSARY.md" }] }
          : section,
      ),
    });
    assert.deepEqual(checkDocsIndex(root), []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("validateNav refuse une entrée sans chemin, sans libellé ou avec une url non https", () => {
  const errors = validateNav({
    sections: [
      {
        title: "Démarrer",
        entries: [
          { label: "Sans chemin" },
          { path: "docs/README.md" },
          { label: "Externe", path: "AGENTS.md", url: "http://example.com/AGENTS.md" },
          { label: "Groupe", entries: [{ label: "Enfant", path: "README.md" }] },
        ],
      },
    ],
    subIndexes: [],
    archives: [],
  }).join("\n");
  assert.match(errors, /chemin absent/);
  assert.match(errors, /libellé absent/);
  assert.match(errors, /url externe non https/);
});

test("renderIndex omet les sections vides du manifeste", () => {
  const text = renderIndex(NAV);
  assert.ok(text.indexOf("## Démarrer") < text.indexOf("## Référence"));
  assert.ok(text.indexOf("## Référence") < text.indexOf("## Décisions"));
  assert.equal((text.match(/^## /gm) ?? []).length, 3);
  assert.doesNotMatch(text, /## Comprendre/);
  assert.doesNotMatch(text, /## Guides/);
  assert.match(text, /- \[README du Kit\]\(\.\.\/README\.md\)/);
  assert.match(text, /- \[Workflows\]\(agents\/workflows\.md\)/);
  assert.match(text, /- \[AGENTS\.md\]\(https:\/\/github\.com\/Aubi0ne\/agent-kit\/blob\/main\/AGENTS\.md\)/);
  assert.match(text, /Archives datées : \[specs\/\]\(specs\/\)/);
});

test("le générateur écrit docs/README.md et --check refuse une dérive", () => {
  const root = fixture();
  try {
    const script = join(kit, "scripts/docs-nav.mjs");
    const generate = spawnSync(process.execPath, [script, root], { encoding: "utf8" });
    assert.equal(generate.status, 0, generate.stderr);
    const generated = readFileSync(join(root, "docs/README.md"), "utf8");
    assert.match(generated, /## Référence/);

    const checkOk = spawnSync(process.execPath, [script, root, "--check"], { encoding: "utf8" });
    assert.equal(checkOk.status, 0, checkOk.stderr);

    writeFileSync(join(root, "docs/README.md"), `${generated}\nédité à la main\n`);
    const checkDrift = spawnSync(process.execPath, [script, root, "--check"], { encoding: "utf8" });
    assert.notEqual(checkDrift.status, 0);
    assert.match(checkDrift.stderr, /désynchronisé/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("le guide « Reprendre un run échoué » est classé dans Guides et lie ses faits à runs.md", () => {
  const nav = JSON.parse(readFileSync(join(kit, "docs/nav.json"), "utf8"));
  const guides = nav.sections.find((section) => section.title === "Guides");
  const entry = guides?.entries?.find((candidate) => candidate.path === "docs/guides/reprendre-un-run-echoue.md");
  assert.ok(entry, "guide absent de la section Guides");
  assert.ok(
    renderIndex(nav).includes("- [Reprendre un run échoué](guides/reprendre-un-run-echoue.md)"),
    "docs/README.md généré sans l'entrée du guide",
  );

  const page = readFileSync(join(kit, entry.path), "utf8");
  for (const anchor of ["../agents/runs.md#run-qui-naboutit-pas", "../agents/runs.md#labels-du-cycle-de-vie"]) {
    assert.ok(page.includes(`](${anchor})`), `lien de référence absent : ${anchor}`);
  }
  const runs = readFileSync(join(kit, "docs/agents/runs.md"), "utf8");
  assert.ok(
    runs.includes("[Reprendre un run échoué](../guides/reprendre-un-run-echoue.md)"),
    "runs.md ne renvoie pas au guide pour la remise en file",
  );
});

test("le guide « Débloquer un run depuis son téléphone » tient à 390 px et lie ses faits aux références (AC-3)", () => {
  const nav = JSON.parse(readFileSync(join(kit, "docs/nav.json"), "utf8"));
  const guides = nav.sections.find((section) => section.title === "Guides");
  const entry = guides?.entries?.find((candidate) => candidate.path === "docs/guides/debloquer-un-run.md");
  assert.ok(entry, "guide absent de la section Guides");

  const page = readFileSync(join(kit, entry.path), "utf8");
  for (const anchor of [
    "../agents/runs.md#étapes-et-questions",
    "../agents/runs.md#quota-épuisé",
    "../agents/models.md#fallback-à-lexécution",
  ]) {
    assert.ok(page.includes(`](${anchor})`), `lien de référence absent : ${anchor}`);
  }

  // Rendu docsify à 390 px : le bloc de code utile fait ~199 px, soit ~25 caractères
  // en Roboto Mono 12,8 px ; au-delà, défilement horizontal (mesuré, AC-3).
  let inBlock = false;
  for (const raw of page.split("\n")) {
    if (raw.trim().startsWith("```")) {
      inBlock = !inBlock;
      continue;
    }
    if (!inBlock) continue;
    const line = raw.replace(/^ {1,3}/, "");
    assert.ok(line.length <= 24, `ligne de commande trop large pour 390 px (${line.length}) : ${line}`);
  }
});

test("la page Learn « La boucle d'un ticket » suit Les 3 couches, cite les bornes du code et reste lisible sur téléphone (#256)", () => {
  const nav = JSON.parse(readFileSync(join(kit, "docs/nav.json"), "utf8"));
  const comprendre = nav.sections.find((section) => section.title === "Comprendre");
  assert.deepEqual(
    comprendre?.entries?.map((entry) => entry.path),
    ["docs/learn/les-3-couches.md", "docs/learn/la-boucle-d-un-ticket.md", "docs/learn/garde-fous-et-preuves.md"],
    "la page doit suivre Les 3 couches dans Comprendre",
  );
  const entry = comprendre.entries[1];
  assert.equal(entry.label, "La boucle d'un ticket");
  assert.ok(
    renderIndex(nav).includes("- [La boucle d'un ticket](learn/la-boucle-d-un-ticket.md)"),
    "docs/README.md généré sans l'entrée de la page",
  );

  const page = readFileSync(join(kit, entry.path), "utf8");

  // AC-1 : le problème d'abord, puis les rôles en clair, puis les étapes.
  const problem = page.indexOf("produire une PR fiable sans relire chaque diff");
  const roles = page.indexOf("## Les rôles en clair");
  const steps = page.indexOf("## Les étapes");
  assert.ok(problem > page.indexOf("## Le problème") && problem < roles, "la page n'ouvre pas sur le problème attendu");
  assert.ok(roles > problem && steps > roles, "les rôles ne précèdent pas les étapes");
  let cursor = roles;
  for (const role of ["Le dispatch", "L'agent qui code", "La machine qui vérifie", "L'agent qui relit", "L'humain qui merge"]) {
    const at = page.indexOf(role, cursor);
    assert.ok(at > roles && at < steps, `rôle absent ou hors de sa section : ${role}`);
    cursor = at;
  }

  // AC-1/AC-2 : six étapes dans l'ordre, deux ou trois phrases chacune hors blocs repliables.
  const stepsText = page.slice(steps, page.indexOf("## Après la PR"));
  const chunks = stepsText.split(/^### /m).slice(1);
  assert.equal(chunks.length, 6, "la boucle doit tenir en six étapes");
  const expectedHeadings = ["1. Ticket prêt", "2. La boucle du gate", "3. La preuve", "4. La relecture", "5. PR prête ou brouillon", "6. Borne atteinte"];
  chunks.forEach((chunk, index) => {
    assert.ok(chunk.startsWith(expectedHeadings[index]), `étape ${index + 1} inattendue : ${chunk.slice(0, 60)}`);
    const body = chunk
      .replace(/<details>[\s\S]*?<\/details>/g, "")
      .replace(/^.*\n/, "")
      .replace(/\]\([^)]*\)/g, ")")
      .replace(/\s+/g, " ")
      .trim();
    const sentences = body.match(/[.!?]+(?=\s|$)/g) ?? [];
    assert.ok(sentences.length >= 2 && sentences.length <= 3, `étape ${index + 1} : ${sentences.length} phrase(s), attendu 2 ou 3`);
  });
  assert.match(chunks[0], /l'agent code/, "l'étape 1 ne dit pas que l'agent code");
  assert.match(chunks[0], /gate/, "l'étape 1 ne mentionne pas le premier passage du gate");
  assert.match(chunks[5], /branche est sauvée/, "l'étape 6 ne sauve pas la branche");

  // AC-2 : les bornes citées en clair valent celles du code.
  const bound = (file, name) => {
    const source = readFileSync(join(kit, file), "utf8");
    const match = source.match(new RegExp(`(?:export )?const ${name} = (\\d+);`));
    assert.ok(match, `constante introuvable : ${name}`);
    return Number(match[1]);
  };
  const word = (n) => ({ 0: "zéro", 1: "un", 2: "deux", 3: "trois", 4: "quatre" })[n];
  assert.ok(
    page.includes(`${word(bound(".t3/workflows/ticket-to-pr.ts", "MAX_GATE_FIXES"))} corrections du gate`),
    "borne des corrections du gate absente ou fausse",
  );
  assert.ok(
    page.includes(`${word(bound("harness/core.ts", "MAX_VERIFY_SENDS"))} envois`),
    "borne des envois de vérification absente ou fausse",
  );
  assert.ok(
    page.includes(`${word(bound(".t3/workflows/ticket-to-pr.ts", "MAX_REVIEW_ROUNDS"))} tours`),
    "borne des tours de relecture absente ou fausse",
  );

  // AC-2 : les suivis d'une PR sont expliqués après l'étape PR.
  const afterPr = page.indexOf("## Après la PR");
  assert.ok(afterPr > page.indexOf("### 5. PR prête ou brouillon"), "les suivis ne viennent pas après la PR");
  for (const token of ["Rework", "Refresh", "After-merge"]) {
    assert.ok(page.indexOf(token, afterPr) > afterPr, `suivi absent après la PR : ${token}`);
  }

  // AC-3 : aucun identifiant interne dans le corps de la page.
  assert.doesNotMatch(page, /\bcore\.|STD-\d|INV-\d|ADR\s*\d/i);

  // AC-4 : les faits restent dans l'architecture et la référence des runs.
  for (const anchor of [
    "](les-3-couches.md)",
    "](../ARCHITECTURE.md#4-la-boucle-dun-ticket)",
    "](../agents/runs.md#étapes-et-questions)",
    "](../agents/runs.md#vérification-bloquée)",
    "](../agents/runs.md#gate-pr)",
    "](../agents/runs.md#run-qui-naboutit-pas)",
    "](../agents/runs.md#tâches-de-suivi-rework-refresh-et-after-merge)",
  ]) {
    assert.ok(page.includes(anchor), `lien de référence absent : ${anchor}`);
  }

  // AC-5 : pas de tableau large dans le flux principal, lisible à 390 px.
  assert.doesNotMatch(page, /^\|/m, "la page contient un tableau large dans le flux principal");
});

test("la page Learn « Garde-fous et preuves » enseigne guard, check, /verify, rayon et gate PR dans l'ordre, puis « terminé » (#257)", () => {
  const nav = JSON.parse(readFileSync(join(kit, "docs/nav.json"), "utf8"));
  const comprendre = nav.sections.find((section) => section.title === "Comprendre");
  assert.deepEqual(
    comprendre?.entries?.map((entry) => entry.path),
    ["docs/learn/les-3-couches.md", "docs/learn/la-boucle-d-un-ticket.md", "docs/learn/garde-fous-et-preuves.md"],
    "la page clôt Comprendre après Les 3 couches et La boucle d'un ticket (AC-4)",
  );
  const entry = comprendre.entries[2];
  assert.equal(entry.label, "Garde-fous et preuves");
  assert.ok(
    renderIndex(nav).includes("- [Garde-fous et preuves](learn/garde-fous-et-preuves.md)"),
    "docs/README.md généré sans l'entrée de la page",
  );

  const page = readFileSync(join(kit, entry.path), "utf8");

  // AC-1 : le problème d'abord, puis les concepts dans l'ordre, puis « terminé ».
  const headings = {
    problem: page.indexOf("## Le problème"),
    guard: page.indexOf("## Le guard"),
    check: page.indexOf("## Le check"),
    verify: page.indexOf("## La preuve `/verify`"),
    rayon: page.indexOf("## Le rayon d'impact"),
    gate: page.indexOf("## Le gate PR"),
    done: page.indexOf("## Ce que « terminé » veut dire"),
  };
  const order = ["problem", "guard", "check", "verify", "rayon", "gate", "done"];
  order.forEach((name, index) => {
    assert.ok(headings[name] >= 0, `section absente : ${name}`);
    if (index > 0) assert.ok(headings[name] > headings[order[index - 1]], `section hors d'ordre : ${name}`);
  });
  const problem = page.slice(headings.problem, headings.guard);
  assert.ok(problem.includes("sans relire chaque diff"), "le problème n'est pas dit en mots de mainteneur");

  const section = (from, to) => page.slice(headings[from], headings[to]);
  assert.ok(section("guard", "check").includes("`just guard`"), "le guard n'est pas enseigné dans sa section");
  assert.ok(section("check", "verify").includes("`just check`"), "le check n'est pas enseigné dans sa section");
  const verify = section("verify", "rayon");
  assert.ok(verify.includes("`just verify`") && verify.includes("agent frais"), "la preuve /verify n'est pas enseignée dans sa section");
  const rayon = section("rayon", "gate");
  for (const level of ["`low`", "`medium`", "`high`", "`unknown`"]) {
    assert.ok(rayon.includes(level), `rayon non classé dans sa section : ${level}`);
  }
  const gate = section("gate", "done");
  assert.ok(gate.includes("`human`") && gate.includes("`auto`"), "le gate PR ne distingue pas human et auto");
  assert.ok(gate.includes("brouillon"), "le gate PR ne dit pas la PR brouillon");
  const done = page.slice(headings.done);
  for (const token of ["`just guard`", "`just check`", "/verify", "même commit", "aucun problème bloquant"]) {
    assert.ok(done.includes(token), `définition de « terminé » incomplète : ${token}`);
  }

  // AC-2 : aucun concept n'est nommé avant sa section (un renvoi n'est pas une mention).
  const visible = page.replace(/\]\([^)]*\)/g, ")");
  const visibleHome = (heading) => visible.indexOf(heading);
  const homes = [
    ["`just guard`", "## Le guard"],
    ["`just check`", "## Le check"],
    ["/verify", "## La preuve `/verify`"],
    ["rayon d'impact", "## Le rayon d'impact"],
    ["gate PR", "## Le gate PR"],
    ["`human`", "## Le gate PR"],
    ["`auto`", "## Le gate PR"],
    ["terminé", "## Ce que « terminé » veut dire"],
  ];
  for (const [token, heading] of homes) {
    const at = visible.indexOf(token);
    assert.ok(at < 0 || at >= visibleHome(heading), `mention avant sa maison : ${token}`);
  }

  // AC-3 : aucun identifiant interne dans le corps de la page.
  assert.doesNotMatch(page, /\bcore\.|STD-\d|INV-\d|ADR\s*\d/i);

  // AC-1/AC-4 : chaque fait renvoie à sa maison en Référence.
  for (const anchor of [
    "](la-boucle-d-un-ticket.md)",
    "](../ARCHITECTURE.md#4-la-boucle-dun-ticket)",
    "](../ARCHITECTURE.md#7-prouvé-ou-en-chantier)",
    "](../agents/runs.md#levée-du-guard)",
    "](../agents/runs.md#vérification-bloquée)",
    "](../agents/runs.md#gate-pr)",
    "](../agents/runs.md#étapes-et-questions)",
    "](../agents/executors.md#preuve-de-la-cage-et-contrôles-dhôte)",
    "](../agents/contract.md#prgate)",
  ]) {
    assert.ok(page.includes(anchor), `lien de référence absent : ${anchor}`);
  }

  // Lisible à 390 px : pas de tableau large dans le flux principal, détails repliés par défaut.
  assert.doesNotMatch(page, /^\|/m, "la page contient un tableau large dans le flux principal");
  assert.match(page, /<details>\n<summary>/, "les cas particuliers ne sont pas en blocs repliés");
  assert.doesNotMatch(page, /<details\s+open/, "un bloc de détail est ouvert par défaut");
});

test("le manifeste du kit déclare les cinq sections et le placement attendu", () => {
  const nav = JSON.parse(readFileSync(join(kit, "docs/nav.json"), "utf8"));
  assert.deepEqual(validateNav(nav), []);
  assert.deepEqual(
    nav.sections.map((section) => section.title),
    ["Démarrer", "Comprendre", "Guides", "Référence", "Décisions"],
  );
  const entries = navEntries(nav);
  const paths = entries.map((entry) => entry.path);
  for (const path of [
    "docs/quickstart.md",
    "README.md",
    "docs/ARCHITECTURE.md",
    "GLOSSARY.md",
    "standards/CODING_STANDARDS.md",
    "docs/adr/README.md",
  ]) {
    assert.ok(paths.includes(path), `entrée absente : ${path}`);
  }
  for (const path of ["AGENTS.md", ".agents/skills"]) {
    const entry = entries.find((candidate) => candidate.path === path);
    assert.match(entry?.url ?? "", /^https:\/\/github\.com\/Aubi0ne\/agent-kit\//, `lien externe absent : ${path}`);
  }
  assert.deepEqual(nav.subIndexes, ["docs/adr/README.md"]);
  assert.deepEqual(nav.archives, ["docs/specs", "docs/spikes", "docs/research"]);
  const decisions = nav.sections.find((section) => section.title === "Décisions");
  assert.deepEqual(
    decisions.entries.map((entry) => entry.path),
    ["docs/adr/README.md"],
  );
});

test("la table typée de la boucle pilote les bornes et la source archify, sans dépendance harness (#326)", async () => {
  const { TICKET_LOOP_STATES, TICKET_LOOP_STEPS, boundLabel, stepBoundLabel } = await import(
    "../site/src/archify/ticket-loop.ts"
  );
  const { LIFECYCLE_SOURCE, checkLifecycleSource, renderLifecycleJson } = await import(
    "../site/scripts/archify.mjs"
  );

  assert.equal(TICKET_LOOP_STEPS.length, 6, "la boucle doit exposer six étapes");
  const stateIds = new Set(TICKET_LOOP_STATES.map((state) => state.id));
  for (const step of TICKET_LOOP_STEPS) {
    assert.ok(step.states.length > 0, `étape sans état SVG : ${step.id}`);
    for (const state of step.states) {
      assert.ok(stateIds.has(state), `état inconnu pour l'étape ${step.id} : ${state}`);
    }
  }

  // AC-2 : les bornes de la table valent les constantes du code. Une borne modifiée d'un côté
  // ou de l'autre rend ce test rouge (canary).
  const constant = (file, name) => {
    const source = readFileSync(join(kit, file), "utf8");
    const match = source.match(new RegExp(`(?:export )?const ${name} = (\\d+);`));
    assert.ok(match, `constante introuvable : ${name}`);
    return Number(match[1]);
  };
  const bounds = TICKET_LOOP_STEPS.filter((step) => step.bound !== null).map((step) => ({
    id: step.id,
    constant: step.bound.constant,
    max: step.bound.max,
    label: boundLabel(step.bound),
  }));
  assert.deepEqual(bounds, [
    {
      id: "gate",
      constant: "MAX_GATE_FIXES",
      max: constant(".t3/workflows/ticket-to-pr.ts", "MAX_GATE_FIXES"),
      label: `max ${constant(".t3/workflows/ticket-to-pr.ts", "MAX_GATE_FIXES")} corrections du gate`,
    },
    {
      id: "verify",
      constant: "MAX_VERIFY_SENDS",
      max: constant("harness/core.ts", "MAX_VERIFY_SENDS"),
      label: `max ${constant("harness/core.ts", "MAX_VERIFY_SENDS")} envois de verify`,
    },
    {
      id: "review",
      constant: "MAX_REVIEW_ROUNDS",
      max: constant(".t3/workflows/ticket-to-pr.ts", "MAX_REVIEW_ROUNDS"),
      label: `max ${constant(".t3/workflows/ticket-to-pr.ts", "MAX_REVIEW_ROUNDS")} tours de review`,
    },
  ]);

  // AC-2/AC-4 : la source *.lifecycle.json est versionnée et toujours générée depuis la table,
  // jamais éditée à la main (un libellé de borne divergent est détecté).
  const committed = readFileSync(join(kit, LIFECYCLE_SOURCE), "utf8");
  assert.equal(
    committed,
    renderLifecycleJson(),
    `source archify désynchronisée de la table ; lancer node site/scripts/archify.mjs --write`,
  );
  const document = JSON.parse(committed);
  for (const step of TICKET_LOOP_STEPS) {
    const label = stepBoundLabel(step);
    if (label === null) continue;
    assert.ok(
      document.nodes.some((node) => node.label.includes(label)),
      `libellé de borne absent des nœuds archify : ${label}`,
    );
    assert.equal(document.steps.find((entry) => entry.id === step.id)?.boundLabel, label);
  }

  // Canary : modifier une borne dans la table change le libellé généré.
  const changed = TICKET_LOOP_STEPS.map((step) =>
    step.id === "gate"
      ? { ...step, bound: { ...step.bound, max: step.bound.max + 1 } }
      : step,
  );
  const regenerated = JSON.parse(renderLifecycleJson({ steps: changed }));
  assert.match(
    regenerated.nodes.find((node) => node.id === "gate").label,
    new RegExp(`max ${bounds[0].max + 1} corrections du gate`),
  );

  // Canary : une source éditée à la main dans un arbre de fixtures est refusée par --check.
  const root = mkdtempSync(join(tmpdir(), "archify-check-"));
  try {
    write(root, LIFECYCLE_SOURCE, `${committed.replace("corrections du gate", "corrections manuelles")}`);
    const errors = checkLifecycleSource(root);
    assert.match(errors.join("\n"), /désynchronisée/);
    const result = spawnSync(process.execPath, [join(kit, "site/scripts/archify.mjs"), "--root", root], {
      encoding: "utf8",
    });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /désynchronisée/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }

  // INV-01 : la table vit côté site et n'importe ni T3 ni le harness.
  const tableSource = readFileSync(join(kit, "site/src/archify/ticket-loop.ts"), "utf8");
  assert.doesNotMatch(tableSource, /from\s+["'](?:\.\.\/)*harness\//);
  assert.doesNotMatch(tableSource, /from\s+["'](?:\.\.\/)*\.t3\//);
});

test("un ADR acte archify au build du site pour les deux schémas Learn (#326)", () => {
  const adrFile = readdirSync(join(kit, "docs/adr")).find((file) => /archify/i.test(file) && file.endsWith(".md"));
  assert.ok(adrFile, "ADR archify absente de docs/adr/");
  const adr = readFileSync(join(kit, "docs/adr", adrFile), "utf8");
  for (const token of [
    "archify",
    "build du site",
    "#325",
    "#326",
    "3.3.5",
    "ARCHIFY_UPDATE_CHECK_DISABLED=1",
    "archify validate",
    "archify export-svg --theme both",
    "sens unique",
  ]) {
    assert.ok(adr.includes(token), `ADR archify : mention attendue absente : ${token}`);
  }
  const index = readFileSync(join(kit, "docs/adr/README.md"), "utf8");
  assert.ok(index.includes(adrFile), "index des ADR sans l'ADR archify");
});
