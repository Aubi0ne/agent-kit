import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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
