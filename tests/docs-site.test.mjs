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

const NAV = {
  sections: [
    {
      title: "Démarrer",
      entries: [
        { label: "Quick start", path: "docs/quickstart.md" },
        { label: "README du Kit", path: "README.md" },
      ],
    },
    { title: "Comprendre", entries: [] },
    {
      title: "Référence",
      entries: [
        { label: "Architecture", path: "docs/ARCHITECTURE.md" },
        {
          label: "Contrats agents",
          entries: [{ label: "Workflows", path: "docs/agents/workflows.md" }],
        },
        {
          label: "Pour les agents",
          entries: [
            {
              label: "AGENTS.md",
              path: "AGENTS.md",
              url: "https://github.com/Aubi0ne/agent-kit/blob/main/AGENTS.md",
            },
          ],
        },
      ],
    },
    { title: "Décisions", entries: [{ label: "Index des ADR", path: "docs/adr/README.md" }] },
  ],
  subIndexes: ["docs/adr/README.md"],
  archives: ["docs/specs", "docs/spikes", "docs/research"],
};

const fixture = () => {
  const root = mkdtempSync(join(tmpdir(), "docs-site-"));
  execFileSync("git", ["init", "-q"], { cwd: root });
  execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: root });
  execFileSync("git", ["config", "user.name", "test"], { cwd: root });
  write(root, "README.md", "# Kit\n\n## Démarrer\n");
  write(root, "docs/README.md", "# Documentation\n");
  write(root, "docs/ARCHITECTURE.md", "# Architecture\n");
  write(root, "docs/quickstart.md", "# Quick start\n");
  write(root, "docs/agents/workflows.md", "# Workflows\n");
  write(root, "docs/adr/README.md", "# ADR\n");
  write(root, "docs/specs/archive.md", "# Archive\n");
  write(root, "docs/nav.json", JSON.stringify(NAV, null, 2));
  write(root, "harness/core.ts", "export const x = 1;\n");
  write(root, ".t3/workflows/x.ts", "export const x = 1;\n");
  write(root, "site/redirects.json", "{}\n");
  write(
    root,
    ".gitignore",
    ".scratch/\nnode_modules/\ndist/\nout/\nsite/src/content/docs/\nsite/sidebar.generated.json\nsite/nav.json\nsite/nginx-redirects.generated.conf\n",
  );
  commit(root);
  write(root, ".scratch/secret.md", "secret\n");
  write(root, "node_modules/x/index.js", "x\n");
  return root;
};

const run = (root, ...args) => spawnSync(process.execPath, [script, "--root", root, ...args], { encoding: "utf8" });

/** Régénère `site/urls.txt` en stagant une fois (`--write-urls` écrit avant la vérification). */
const syncUrls = (root) => {
  const out = join(root, "out");
  run(root, "--out", out, "--write-urls");
  rmSync(out, { recursive: true, force: true });
};

test("le staging produit le contenu Starlight, la sidebar générée et urls.txt", () => {
  const root = fixture();
  const out = join(root, "dist");
  try {
    const result = run(
      root,
      "--out",
      out,
      "--write-urls",
      "--sidebar",
      join(root, "site/sidebar.generated.json"),
      "--nav-out",
      join(root, "site/nav.json"),
    );
    assert.equal(result.status, 0, result.stderr);
    assert.ok(existsSync(join(out, "index.md")), "README.md → index.md");
    assert.ok(existsSync(join(out, "docs/index.md")), "docs/README.md → docs/index.md");
    assert.ok(existsSync(join(out, "docs/architecture.md")));
    assert.ok(!existsSync(join(out, "_sidebar.md")), "plus de sidebar docsify");
    assert.ok(!existsSync(join(out, "index.html")), "plus de page docsify");
    assert.ok(!existsSync(join(out, ".git")));
    assert.ok(!existsSync(join(out, ".scratch")));
    assert.ok(!existsSync(join(out, "node_modules")));
    const archive = readFileSync(join(out, "docs/specs/archive.md"), "utf8");
    assert.match(archive, /^---\ntitle: "Archive"\narchive: true\n---/);
    const architecture = readFileSync(join(out, "docs/architecture.md"), "utf8");
    assert.doesNotMatch(architecture, /archive: true/);
    const sidebar = JSON.parse(readFileSync(join(root, "site/sidebar.generated.json"), "utf8"));
    assert.deepEqual(
      sidebar.map((section) => section.label),
      ["Démarrer", "Référence", "Décisions"],
      "section vide omise, archives hors sidebar",
    );
    assert.deepEqual(sidebar[0].items[0], { label: "Quick start", link: "/docs/quickstart/" });
    assert.deepEqual(sidebar[0].items[1], { label: "README du Kit", link: "/" });
    assert.equal(sidebar[1].collapsed, true);
    assert.deepEqual(sidebar[1].items[1].items[0], { label: "Workflows", link: "/docs/agents/workflows/" });
    assert.equal(sidebar[1].items[2].items[0].attrs.target, "_blank");
    assert.ok(existsSync(join(root, "site/nav.json")));
    const urls = readFileSync(join(root, "site/urls.txt"), "utf8");
    assert.match(urls, /^README\.md$/m);
    assert.match(urls, /^docs\/ARCHITECTURE\.md$/m);
    assert.match(urls, /^README\.md#démarrer$/m);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("la liste d'URL ne couvre que la doc publiée, pas AGENTS.md, les skills ni les templates", () => {
  const root = fixture();
  try {
    write(root, "AGENTS.md", "# Agents\n\n## Règle\n");
    write(root, ".agents/skills/x/SKILL.md", "# Skill\n\n## Étape\n");
    write(root, "templates/home/README.md", "# Home\n");
    write(root, "standards/CODING_STANDARDS.md", "# Standards\n");
    commit(root);
    syncUrls(root);
    const urls = readFileSync(join(root, "site/urls.txt"), "utf8");
    assert.match(urls, /^standards\/CODING_STANDARDS\.md$/m);
    assert.doesNotMatch(urls, /^AGENTS\.md/m);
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

test("les liens non-Markdown deviennent des URL GitHub, les dossiers avec README restent internes", () => {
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
        "[ancien index](../site/index.html)",
        "",
      ].join("\n"),
    );
    commit(root);
    const result = run(root, "--out", out, "--write-urls");
    assert.equal(result.status, 0, result.stderr);
    const page = readFileSync(join(out, "docs/guide.md"), "utf8");
    assert.match(page, /\(https:\/\/github\.com\/Aubi0ne\/agent-kit\/blob\/main\/harness\/core\.ts\)/);
    assert.match(page, /\(https:\/\/github\.com\/Aubi0ne\/agent-kit\/tree\/main\/\.t3\/workflows\)/);
    assert.match(page, /\(https:\/\/github\.com\/Aubi0ne\/agent-kit\/commits\/main\/site\/index\.html\)/);
    assert.match(page, /\(\/docs\/adr\/\)/);
    assert.match(page, /\[adr\]\(\/docs\/adr\/\)/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("le staging publie les blocs de code à l'identique, liens compris, y compris multi-lignes", () => {
  const root = fixture();
  const out = join(root, "dist");
  try {
    const source = [
      "# Blocs",
      "",
      "Un [lien](../harness/core.ts) hors code est réécrit,",
      "et un [lien",
      "sur deux lignes](../harness/core.ts) aussi.",
      "",
      "```md",
      "[lien dans le code](cible-absente.md)",
      "```",
      "",
      "~~~ts",
      "const [x](y) = 1;",
      "~~~",
      "",
      "`[code inline",
      "cassé](missing.md)`",
      "",
    ].join("\n");
    write(root, "docs/blocs.md", source);
    commit(root);
    const result = run(root, "--out", out, "--write-urls");
    assert.equal(result.status, 0, result.stderr);
    const page = readFileSync(join(out, "docs/blocs.md"), "utf8");
    assert.match(
      page,
      /Un \[lien\]\(https:\/\/github\.com\/Aubi0ne\/agent-kit\/blob\/main\/harness\/core\.ts\) hors code/,
    );
    assert.match(page, /\[lien\nsur deux lignes\]\(https:\/\/github\.com\/Aubi0ne\/agent-kit\/blob\/main\/harness\/core\.ts\)/);
    assert.ok(page.includes("```md\n[lien dans le code](cible-absente.md)\n```"));
    assert.ok(page.includes("~~~ts\nconst [x](y) = 1;\n~~~"));
    assert.ok(page.includes("`[code inline\ncassé](missing.md)`"));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("le staging retire le frontmatter source et prend le H1 qui suit comme titre", async () => {
  const { build } = await import("../scripts/docs-site.mjs");
  const root = fixture();
  const out = join(root, "dist");
  try {
    const source = [
      "---",
      "globs:",
      "  - harness/runs.ts",
      "---",
      "",
      "# Runs observables : `just runs`",
      "",
      "## Ce que ça fait",
      "",
      "Du texte.",
      "",
    ].join("\n");
    write(root, "docs/carte.md", source);
    commit(root);
    build(root, out);
    const page = readFileSync(join(out, "docs/carte.md"), "utf8");
    assert.match(page, /^---\ntitle: "Runs observables : `just runs`"\n---\n/);
    assert.ok(!page.includes("globs:"));
    assert.equal((page.match(/^# /gm) ?? []).length, 0);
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

test("le staging normalise les ancres vers github-slugger (numéros et double tiret)", () => {
  const root = fixture();
  const out = join(root, "dist");
  try {
    write(
      root,
      "docs/ancres.md",
      [
        "# Ancres",
        "",
        "## 2. Les couches",
        "",
        "## Tâches : chiffres, données",
        "",
        "## Exemple `run <id>`",
        "",
        "   ### Sous-titre indenté",
        "",
        "[numérotée](#2-les-couches), [historique](#tâches-chiffres-données), [slugger](#tâches--chiffres-données), [code](#exemple-run-id), [indenté](#sous-titre-indenté)",
        "",
      ].join("\n"),
    );
    commit(root);
    const result = run(root, "--out", out, "--write-urls");
    assert.equal(result.status, 0, result.stderr);
    const page = readFileSync(join(out, "docs/ancres.md"), "utf8");
    assert.match(page, /\(#2-les-couches\)/);
    assert.doesNotMatch(page, /#_2-les-couches/);
    assert.match(page, /\(#tâches--chiffres-données\)/);
    const urls = readFileSync(join(root, "site/urls.txt"), "utf8");
    assert.match(urls, /^docs\/ancres\.md#2-les-couches$/m);
    assert.match(urls, /^docs\/ancres\.md#tâches--chiffres-données$/m);
    assert.match(urls, /^docs\/ancres\.md#exemple-run-id$/m);
    assert.match(urls, /^docs\/ancres\.md#sous-titre-indenté$/m);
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
    write(root, "docs/nouvelle.md", "# Nouvelle\n\n## Section\n");
    const result = run(root, "--check");
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /site\/urls\.txt désynchronisé/);
    assert.match(result.stderr, /\+ docs\/nouvelle\.md\n/);
    assert.match(result.stderr, /\+ docs\/nouvelle\.md#section/);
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
    appendFileSync(join(root, ".gitignore"), ".sortie/\n");
    write(root, "dist/page.md", "# Ancienne sortie\n");
    syncUrls(root);
    const indexBefore = readFileSync(join(root, ".git/index"));
    const stagedBefore = execFileSync("git", ["diff", "--cached", "--name-only"], { cwd: root, encoding: "utf8" });
    const result = run(root, "--out", out);
    assert.equal(result.status, 0, result.stderr);
    assert.ok(existsSync(join(out, "docs/index.md")));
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

test("une page retirée exige une redirection, déclinée en rewrite nginx généré", () => {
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

    result = run(root, "--out", out, "--write-urls", "--nginx-out", join(root, "site/nginx-redirects.generated.conf"));
    assert.equal(result.status, 0, result.stderr);
    const nginx = readFileSync(join(root, "site/nginx-redirects.generated.conf"), "utf8");
    assert.match(nginx, /rewrite \^\/docs\/vieille\\\.md\$ \/docs\/architecture\/ permanent;/);
    assert.match(nginx, /rewrite \^\/docs\/vieille\/\?\$ \/docs\/architecture\/ permanent;/);
    assert.match(nginx, /rewrite \^\/README\\\.md\$ \/ permanent;/);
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

test("la sidebar Starlight suit nav.json : sections peuplées, groupes repliés, liens externes", async () => {
  const { starlightSidebar } = await import("../scripts/docs-site.mjs");
  const sidebar = starlightSidebar(NAV);
  assert.deepEqual(
    sidebar.map((section) => section.label),
    ["Démarrer", "Référence", "Décisions"],
  );
  const reference = sidebar[1];
  assert.equal(reference.collapsed, true);
  assert.deepEqual(reference.items.map((entry) => entry.label), ["Architecture", "Contrats agents", "Pour les agents"]);
  assert.deepEqual(reference.items[1].items[0], { label: "Workflows", link: "/docs/agents/workflows/" });
  assert.equal(reference.items[1].collapsed, true);
  assert.deepEqual(reference.items[2].items[0].attrs, { target: "_blank", rel: "noopener noreferrer" });
  assert.deepEqual(sidebar[2].items[0], { label: "Index des ADR", link: "/docs/adr/" });
});

test("la sidebar du kit liste les cinq sections et aucune archive (R1-5)", async () => {
  const { starlightSidebar, readNav } = await import("../scripts/docs-site.mjs");
  const sidebar = starlightSidebar(readNav(kit));
  assert.deepEqual(
    sidebar.map((section) => section.label),
    ["Démarrer", "Comprendre", "Guides", "Référence", "Décisions"],
  );
  const links = [];
  const walk = (entries) => {
    for (const entry of entries) {
      if (entry.link !== undefined) links.push(entry.link);
      if (entry.items !== undefined) walk(entry.items);
    }
  };
  for (const section of sidebar) walk(section.items);
  for (const archive of ["/docs/specs/", "/docs/spikes/", "/docs/research/"]) {
    assert.ok(!links.some((link) => link.startsWith(archive)), `aucun lien archive ${archive}`);
  }
  assert.ok(links.some((link) => link.startsWith("/docs/learn/")));
  assert.ok(links.some((link) => link.startsWith("/docs/guides/")));
  assert.ok(links.includes("/"));
  assert.ok(links.includes("/docs/adr/"));
});

test("l'island de la boucle expose six étapes, les contrôles clavier et le surlignage SVG (#326)", async () => {
  const { TICKET_LOOP_STATES, TICKET_LOOP_STEPS } = await import("../site/src/archify/ticket-loop.ts");
  const { decorateArchifySvg, renderFallbackSvg } = await import("../site/src/archify/svg.ts");

  const component = readFileSync(join(kit, "site/src/components/TicketLoop.astro"), "utf8");
  for (const token of [
    "TICKET_LOOP_STEPS",
    "data-ticket-loop",
    "data-loop-prev",
    "data-loop-next",
    "Précédent",
    "Suivant",
    "data-loop-dot",
    "data-loop-panel",
    "keydown",
    "ArrowLeft",
    "ArrowRight",
    "data-loop-state",
    "data-loop-highlight",
    "aria-current",
  ]) {
    assert.ok(component.includes(token), `island incomplet : ${token}`);
  }
  assert.match(component, /class="ticket-loop__diagram"/, "SVG statique absent de l'island");
  assert.match(component, /<script>/, "comportement client de l'island absent");
  assert.match(component, /data-step-index|data-loop-dot/, "points d'étape absents");

  const markdownContent = readFileSync(join(kit, "site/src/components/MarkdownContent.astro"), "utf8");
  assert.match(markdownContent, /TicketLoop/, "la page Learn ne monte pas l'island");
  assert.match(markdownContent, /learn\/la-boucle-d-un-ticket/, "l'island n'est pas ciblé sur la page de la boucle");

  // AC-3 : le SVG statique de secours porte chaque état et les libellés de bornes de la table,
  // de façon déterministe, sans script ni interaction requise.
  const svg = renderFallbackSvg();
  assert.match(svg, /^<svg\b/);
  assert.doesNotMatch(svg, /<script\b/i);
  for (const state of TICKET_LOOP_STATES) {
    assert.ok(svg.includes(`data-loop-state="${state.id}"`), `état absent du SVG statique : ${state.id}`);
  }
  for (const label of ["max 3 corrections du gate", "max 2 envois de verify", "max 3 tours de review"]) {
    assert.ok(svg.includes(label), `borne absente du SVG statique : ${label}`);
  }
  assert.equal(svg, renderFallbackSvg(), "le SVG de secours doit être déterministe");
  assert.equal(TICKET_LOOP_STEPS.length, 6);

  // AC-1 : un SVG exporté par archify (id ou attribut data selon le rendu) reçoit les marqueurs
  // d'état que l'island surligne, sans doublon, et chaque étape cible au moins un marqueur.
  const decorated = decorateArchifySvg(
    '<svg><g id="node-ticket"><text>Ticket</text></g><g data-node-id="implement"></g><g data-loop-state="gate"></g></svg>',
    TICKET_LOOP_STATES.map((state) => state.id),
  );
  assert.match(decorated, /<g id="node-ticket" data-loop-state="ticket">/);
  assert.match(decorated, /<g data-node-id="implement" data-loop-state="implement">/);
  assert.equal((decorated.match(/data-loop-state="gate"/g) ?? []).length, 1, "marqueur dupliqué");
  assert.deepEqual(
    TICKET_LOOP_STEPS.map((step) => step.states),
    [
      ["ticket", "implement", "gate"],
      ["gate", "gate-fix"],
      ["verify"],
      ["review"],
      ["pr"],
      ["saved"],
    ],
  );
});

test("le build Docker valide et exporte les sources archify hors de just check-docs (#326)", async () => {
  const { LIFECYCLE_SOURCE } = await import("../site/scripts/archify.mjs");
  const dockerfile = readFileSync(join(kit, "Dockerfile"), "utf8");
  assert.match(dockerfile, /archify@3\.3\.5\b/, "version d'archify épinglée absente du build");
  assert.match(dockerfile, /ARCHIFY_UPDATE_CHECK_DISABLED=1/, "télémetrie archify non désactivée");
  const validateAt = dockerfile.indexOf("archify validate");
  const exportAt = dockerfile.indexOf("archify export-svg --theme both");
  const buildAt = dockerfile.indexOf("npm run build");
  assert.ok(validateAt >= 0, "archify validate absent du Dockerfile");
  assert.ok(exportAt > validateAt, "archify export-svg doit suivre archify validate");
  assert.ok(buildAt > exportAt, "astro build doit suivre l'export archify");
  assert.ok(existsSync(join(kit, LIFECYCLE_SOURCE)), `source versionnée absente : ${LIFECYCLE_SOURCE}`);

  // AC-4 : just check-docs reste hors réseau et n'appelle jamais archify.
  const justfile = readFileSync(join(kit, "justfile"), "utf8");
  const start = justfile.indexOf("\ncheck-docs:");
  const end = justfile.indexOf("\nguard:", start);
  assert.ok(start >= 0 && end > start, "recette check-docs introuvable");
  assert.doesNotMatch(justfile.slice(start, end), /archify/i, "check-docs ne doit pas lancer archify");
});
