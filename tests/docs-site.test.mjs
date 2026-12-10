import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const kit = dirname(dirname(fileURLToPath(import.meta.url)));
const script = join(kit, "scripts/docs-site.mjs");

const write = (root, path, text) => {
  const abs = join(root, path);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, text);
};

const commit = (root) => {
  execFileSync("git", ["add", "."], { cwd: root });
  execFileSync("git", ["commit", "-qm", "fixture"], { cwd: root });
};

const fixture = () => {
  const root = mkdtempSync(join(tmpdir(), "docs-site-"));
  execFileSync("git", ["init", "-q"], { cwd: root });
  execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: root });
  execFileSync("git", ["config", "user.name", "test"], { cwd: root });
  write(root, "README.md", "# Kit\n");
  write(
    root,
    "docs/README.md",
    "# Documentation\n\n## Comprendre\n\n- [Architecture](ARCHITECTURE.md)\n\n## Contrats agents\n\n- [workflows](agents/workflows.md)\n",
  );
  write(root, "docs/ARCHITECTURE.md", "# Architecture\n");
  write(root, "docs/agents/workflows.md", "# Workflows\n");
  write(root, "docs/adr/README.md", "# ADR\n");
  write(root, "harness/core.ts", "export const x = 1;\n");
  write(root, ".t3/workflows/x.ts", "export const x = 1;\n");
  write(root, "site/index.html", "<!doctype html><title>test</title>\n");
  write(root, ".gitignore", ".scratch/\nnode_modules/\n");
  commit(root);
  write(root, ".scratch/secret.md", "secret\n");
  write(root, "node_modules/x/index.js", "x\n");
  return root;
};

const run = (root, ...args) =>
  spawnSync(process.execPath, [script, "--root", root, ...args], { encoding: "utf8" });

/** Régénère `site/urls.txt` en construisant une fois ; un build en échec l'écrit quand même. */
const syncUrls = (root) => {
  const out = join(root, ".urls");
  run(root, "--out", out);
  rmSync(out, { recursive: true, force: true });
};

test("le site est une archive filtrée avec une sidebar générée", () => {
  const root = fixture();
  const out = join(root, "dist");
  try {
    const result = run(root, "--out", out);
    assert.equal(result.status, 0, result.stderr);
    assert.ok(existsSync(join(out, "index.html")));
    assert.ok(existsSync(join(out, "_sidebar.md")));
    assert.ok(existsSync(join(out, "docs/ARCHITECTURE.md")));
    assert.ok(!existsSync(join(out, ".git")));
    assert.ok(!existsSync(join(out, ".scratch")));
    assert.ok(!existsSync(join(out, "node_modules")));
    const sidebar = readFileSync(join(out, "_sidebar.md"), "utf8");
    assert.match(sidebar, /\/docs\/ARCHITECTURE\.md/);
    assert.match(sidebar, /\/docs\/agents\/workflows\.md/);
    const urls = readFileSync(join(root, "site/urls.txt"), "utf8");
    assert.match(urls, /^README\.md$/m);
    assert.match(urls, /^docs\/ARCHITECTURE\.md$/m);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("la liste d'URL ne couvre que la doc, pas les skills ni les templates", () => {
  const root = fixture();
  try {
    write(root, ".agents/skills/x/SKILL.md", "# Skill\n\n## Étape\n");
    write(root, "templates/home/README.md", "# Home\n");
    write(root, "standards/CODING_STANDARDS.md", "# Standards\n");
    commit(root);
    syncUrls(root);
    const urls = readFileSync(join(root, "site/urls.txt"), "utf8");
    assert.match(urls, /^standards\/CODING_STANDARDS\.md$/m);
    assert.doesNotMatch(urls, /^\.agents\//m);
    assert.doesNotMatch(urls, /^templates\//m);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("--check passe sur la fixture", () => {
  const root = fixture();
  try {
    syncUrls(root);
    const result = run(root, "--check");
    assert.equal(result.status, 0, result.stderr);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("les liens non-Markdown deviennent des URL GitHub, les dossiers avec README restent", () => {
  const root = fixture();
  const out = join(root, "dist");
  try {
    write(
      root,
      "docs/guide.md",
      [
        "# Guide",
        "",
        "[code](../harness/core.ts)",
        "[dossier](../.t3/workflows/)",
        "[adr](adr/)",
        "",
      ].join("\n"),
    );
    commit(root);
    const result = run(root, "--out", out);
    assert.equal(result.status, 0, result.stderr);
    const page = readFileSync(join(out, "docs/guide.md"), "utf8");
    assert.match(page, /\(https:\/\/github\.com\/Aubi0ne\/agent-kit\/blob\/main\/harness\/core\.ts\)/);
    assert.match(page, /\(https:\/\/github\.com\/Aubi0ne\/agent-kit\/tree\/main\/\.t3\/workflows\)/);
    assert.match(page, /\(adr\/\)/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("le build publie les blocs de code à l'identique, liens compris", () => {
  const root = fixture();
  const out = join(root, "dist");
  try {
    const source = [
      "# Blocs",
      "",
      "Un [lien](../harness/core.ts) hors code est réécrit.",
      "",
      "```md",
      "[lien dans le code](cible-absente.md)",
      "```",
      "",
      "~~~ts",
      "const [x](y) = 1;",
      "~~~",
      "",
    ].join("\n");
    write(root, "docs/blocs.md", source);
    commit(root);
    const result = run(root, "--out", out);
    assert.equal(result.status, 0, result.stderr);
    const page = readFileSync(join(out, "docs/blocs.md"), "utf8");
    assert.match(
      page,
      /Un \[lien\]\(https:\/\/github\.com\/Aubi0ne\/agent-kit\/blob\/main\/harness\/core\.ts\) hors code/,
    );
    assert.ok(page.includes("```md\n[lien dans le code](cible-absente.md)\n```"));
    assert.ok(page.includes("~~~ts\nconst [x](y) = 1;\n~~~"));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("--check rejette une page publiée aux clôtures incomplètes", async () => {
  const { build, checkCodeBlocks } = await import("../scripts/docs-site.mjs");
  const root = fixture();
  const out = join(root, "dist");
  try {
    const source = ["# Blocs", "", "```md", "texte", "```", ""].join("\n");
    write(root, "docs/blocs.md", source);
    commit(root);
    build(root, out);
    assert.deepEqual(checkCodeBlocks(root, out), []);
    writeFileSync(join(out, "docs/blocs.md"), ["# Blocs", "", "```md", "texte", ""].join("\n"));
    assert.match(checkCodeBlocks(root, out).join("\n"), /docs\/blocs\.md \(0\/1 lignes de clôture\)/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("--check échoue sur un lien cassé", () => {
  const root = fixture();
  try {
    write(root, "docs/casse.md", "# Cassé\n\n[manquant](missing.md)\n");
    commit(root);
    syncUrls(root);
    const result = run(root, "--check");
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /lien cassé : docs\/casse\.md → missing\.md/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("--check ignore les liens des canaries, volontairement cassés", () => {
  const root = fixture();
  try {
    write(
      root,
      "templates/project-base/canaries/doc-link/files/docs/canary-lien-mort.md",
      "# Canary\n\n[cassé](cible-absente.md)\n",
    );
    commit(root);
    syncUrls(root);
    const result = run(root, "--check");
    assert.equal(result.status, 0, result.stderr);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("--check échoue sur une ancre cassée", () => {
  const root = fixture();
  try {
    write(root, "docs/ancres.md", "# Ancres\n\n## Règle de dépendance\n\n[absente](#inconnue)\n");
    commit(root);
    syncUrls(root);
    const result = run(root, "--check");
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /ancre cassée : docs\/ancres\.md → #inconnue/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("--check accepte une ancre accentuée et ignore le code", () => {
  const root = fixture();
  try {
    write(
      root,
      "docs/ancres.md",
      [
        "# Ancres",
        "",
        "## Règle de dépendance",
        "",
        "## 2. Les couches",
        "",
        "[valide](#règle-de-dépendance), [adr](adr/), [numérotée](#2-les-couches)",
        "",
        "```md",
        "[cassé](missing.md)",
        "```",
        "",
        "`[cassé aussi](missing.md)`",
        "",
      ].join("\n"),
    );
    commit(root);
    syncUrls(root);
    const result = run(root, "--check");
    assert.equal(result.status, 0, result.stderr);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("le build aligne une ancre numérotée sur celle de docsify", () => {
  const root = fixture();
  const out = join(root, "dist");
  try {
    write(
      root,
      "docs/ancres.md",
      ["# Ancres", "", "## 2. Les couches", "", "[numérotée](#2-les-couches)", ""].join("\n"),
    );
    commit(root);
    const result = run(root, "--out", out);
    assert.equal(result.status, 0, result.stderr);
    const page = readFileSync(join(out, "docs/ancres.md"), "utf8");
    assert.match(page, /\(#_2-les-couches\)/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("--check échoue quand site/urls.txt dérive", () => {
  const root = fixture();
  try {
    syncUrls(root);
    write(root, "site/urls.txt", "README.md\n");
    const result = run(root, "--check");
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /site\/urls\.txt désynchronisé/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("--check voit une page docs ajoutée non trackée et refuse site/urls.txt périmé (#272, AC-3)", () => {
  const root = fixture();
  try {
    syncUrls(root);
    write(root, "docs/nouvelle.md", "# Nouvelle\n");
    const result = run(root, "--check");
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /site\/urls\.txt désynchronisé/);
    assert.match(result.stderr, /\+ docs\/nouvelle\.md\n/);
    assert.match(result.stderr, /\+ docs\/nouvelle\.md#nouvelle/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("--check voit une page docs modifiée non commitée et refuse site/urls.txt périmé (#272, AC-3)", () => {
  const root = fixture();
  try {
    write(root, "docs/evolue.md", "# Évolue\n");
    commit(root);
    syncUrls(root);
    appendFileSync(join(root, "docs/evolue.md"), "\n## Section ajoutée\n");
    const result = run(root, "--check");
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /site\/urls\.txt désynchronisé/);
    assert.match(result.stderr, /\+ docs\/evolue\.md#section-ajoutée/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("--check n'embarque ni dist ni les fichiers ignorés et ne touche pas l'index réel (#272, AC-4)", () => {
  const root = fixture();
  const out = join(root, ".sortie");
  try {
    appendFileSync(join(root, ".gitignore"), "dist/\n");
    write(root, "dist/page.md", "# Ancienne sortie\n");
    syncUrls(root);
    const indexBefore = readFileSync(join(root, ".git/index"));
    const stagedBefore = execFileSync("git", ["diff", "--cached", "--name-only"], { cwd: root, encoding: "utf8" });
    const result = run(root, "--out", out);
    assert.equal(result.status, 0, result.stderr);
    assert.ok(existsSync(join(out, "docs/README.md")));
    assert.ok(!existsSync(join(out, "dist")), "dist/ ignoré ne doit pas être embarqué");
    assert.ok(!existsSync(join(out, ".scratch")), ".scratch/ ignoré ne doit pas être embarqué");
    assert.ok(!existsSync(join(out, "node_modules")), "node_modules/ ignoré ne doit pas être embarqué");
    assert.deepEqual(readFileSync(join(root, ".git/index")), indexBefore, "l'index git réel reste intact");
    assert.equal(
      execFileSync("git", ["diff", "--cached", "--name-only"], { cwd: root, encoding: "utf8" }),
      stagedBefore,
      "aucun fichier n'est indexé par le build",
    );
    const check = run(root, "--check");
    assert.equal(check.status, 0, check.stderr);
    assert.deepEqual(
      readFileSync(join(root, ".git/index")),
      indexBefore,
      "l'index git réel reste intact après --check",
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("une page retirée exige une redirection, injectée en alias docsify", () => {
  const root = fixture();
  const out = join(root, "dist");
  try {
    syncUrls(root);
    appendFileSync(join(root, "site/urls.txt"), "docs/vieille.md\n");
    let result = run(root, "--check");
    assert.match(result.stderr, /page retirée sans redirection : docs\/vieille\.md/);

    write(root, "site/redirects.json", JSON.stringify({ "docs/vieille.md": "docs/ARCHITECTURE.md" }, null, 2));
    result = run(root, "--check");
    assert.doesNotMatch(result.stderr, /page retirée sans redirection/);
    assert.match(result.stderr, /site\/urls\.txt désynchronisé/);

    result = run(root, "--out", out);
    assert.equal(result.status, 0, result.stderr);
    const html = readFileSync(join(out, "index.html"), "utf8");
    assert.match(html, /"\/docs\/vieille":"\/docs\/ARCHITECTURE"/);
    result = run(root, "--check");
    assert.equal(result.status, 0, result.stderr);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("une ancre retirée exige une entrée anchors", () => {
  const root = fixture();
  try {
    syncUrls(root);
    appendFileSync(join(root, "site/urls.txt"), "docs/ARCHITECTURE.md#vieille-ancre\n");
    let result = run(root, "--check");
    assert.match(result.stderr, /ancre retirée sans entrée : docs\/ARCHITECTURE\.md#vieille-ancre/);

    write(
      root,
      "site/redirects.json",
      JSON.stringify({ anchors: { "docs/ARCHITECTURE.md#vieille-ancre": "docs/README.md" } }, null, 2),
    );
    result = run(root, "--check");
    assert.doesNotMatch(result.stderr, /ancre retirée sans entrée/);
    syncUrls(root);
    result = run(root, "--check");
    assert.equal(result.status, 0, result.stderr);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("la sidebar suit les sections peuplées, les sous-groupes et les liens externes", async () => {
  const { renderSidebar } = await import("../scripts/docs-site.mjs");
  const sidebar = renderSidebar(
    [
      "# Documentation",
      "",
      "## Démarrer",
      "",
      "- [README du Kit](../README.md)",
      "",
      "## Comprendre",
      "",
      "## Guides",
      "",
      "## Référence",
      "",
      "- [Architecture](ARCHITECTURE.md)",
      "",
      "### Contrats agents",
      "",
      "- [Workflows](agents/workflows.md)",
      "- [AGENTS.md](https://github.com/Aubi0ne/agent-kit/blob/main/AGENTS.md)",
      "",
      "## Décisions",
      "",
      "- [Index des ADR](adr/README.md)",
      "",
      "Archives datées : [specs/](specs/)",
      "",
    ].join("\n"),
  );
  assert.match(sidebar, /- \*\*Démarrer\*\*\n  - \[README du Kit\]\(\/README\.md\)\n- \*\*Référence\*\*/);
  assert.doesNotMatch(sidebar, /- \*\*Comprendre\*\*/);
  assert.doesNotMatch(sidebar, /- \*\*Guides\*\*/);
  assert.match(sidebar, /  - \*\*Contrats agents\*\*\n    - \[Workflows\]\(\/docs\/agents\/workflows\.md\)/);
  assert.match(sidebar, /    - \[AGENTS\.md\]\(https:\/\/github\.com\/Aubi0ne\/agent-kit\/blob\/main\/AGENTS\.md\)/);
  assert.match(sidebar, /- \*\*Décisions\*\*\n  - \[Index des ADR\]\(\/docs\/adr\/README\.md\)/);
  assert.doesNotMatch(sidebar, /specs\//);
});

test("la sidebar du kit n'affiche aucune section vide (R1-5)", async () => {
  const { renderSidebar } = await import("../scripts/docs-site.mjs");
  const sidebar = renderSidebar(readFileSync(join(kit, "docs/README.md"), "utf8"));
  // Toute section de premier niveau est suivie d'au moins une entrée indentée.
  assert.doesNotMatch(sidebar, /^- \*\*[^*\n]+\*\*\n(?! {2}- )/m);
  assert.doesNotMatch(sidebar, /^- \*\*[^*\n]+\*\*\s*$/);
  assert.match(sidebar, /- \*\*Comprendre\*\*\n  - \[[^\]]+\]\(\/docs\/learn\/[^)]+\.md\)/);
  assert.match(sidebar, /- \*\*Guides\*\*\n  - \[[^\]]+\]\(\/docs\/guides\/[^)]+\.md\)/);
  assert.match(sidebar, /- \*\*Démarrer\*\*/);
  assert.match(sidebar, /- \*\*Référence\*\*/);
  assert.match(sidebar, /- \*\*Décisions\*\*/);
});
