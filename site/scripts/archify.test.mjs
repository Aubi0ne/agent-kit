import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const site = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const repo = resolve(site, "..");
const source = join(repo, "docs/learn/les-3-couches.architecture.json");

const fakeArchify = (dir, log) => {
  const path = join(dir, "archify.mjs");
  writeFileSync(
    path,
    `#!/usr/bin/env node
import { appendFileSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
const args = process.argv.slice(2);
appendFileSync(${JSON.stringify(log)}, JSON.stringify({
  args,
  cwd: process.cwd(),
  updateCheckDisabled: process.env.ARCHIFY_UPDATE_CHECK_DISABLED,
}) + "\\n");
const diagram = args.find((arg) => arg.endsWith(".architecture.json"))
  ?? readdirSync(".").find((name) => name.endsWith(".architecture.json"));
if (args[0] === "validate") {
  if (!diagram) { console.error("usage: archify validate <fichier>"); process.exit(2); }
  const parsed = JSON.parse(readFileSync(diagram, "utf8"));
  if (!Array.isArray(parsed.nodes) || parsed.nodes.length === 0) {
    console.error("schema invalide : nodes absent");
    process.exit(1);
  }
  process.exit(0);
}
if (args[0] === "export-svg") {
  if (!args.includes("--theme") || args[args.indexOf("--theme") + 1] !== "both") process.exit(2);
  if (!diagram) { console.error("usage: archify export-svg --theme both <fichier>"); process.exit(2); }
  const parsed = JSON.parse(readFileSync(diagram, "utf8"));
  writeFileSync("les-3-couches.light.svg", \`<svg data-theme="light"><title>\${parsed.title}</title></svg>\\n\`);
  writeFileSync("les-3-couches.dark.svg", \`<svg data-theme="dark"><title>\${parsed.title}</title></svg>\\n\`);
  process.exit(0);
}
process.exit(2);
`,
    "utf8",
  );
  chmodSync(path, 0o755);
  return path;
};

const sha = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");

const temp = () => {
  const dir = mkdtempSync(join(tmpdir(), "archify-site-"));
  return dir;
};

test("la source archify est verticale, légendée Projet / Home Repo / Kit et sans catégorie d'infra", () => {
  const diagram = JSON.parse(readFileSync(source, "utf8"));
  assert.ok(Array.isArray(diagram.nodes));
  assert.ok(diagram.nodes.length > 0 && diagram.nodes.length <= 6, "au plus 6 boîtes");
  const xs = new Set(diagram.nodes.map((node) => node.pos.x));
  assert.equal(xs.size, 1, "même colonne");
  const ys = diagram.nodes.map((node) => node.pos.y);
  assert.equal(new Set(ys).size, diagram.nodes.length, "y distincts");
  assert.deepEqual(ys, [...ys].sort((a, b) => a - b));
  assert.deepEqual(diagram.nodes.map((node) => node.label), ["Projet", "Home Repo", "Kit"]);
  assert.deepEqual(diagram.legend.map((item) => item.label), ["Projet", "Home Repo", "Kit"]);
  assert.doesNotMatch(JSON.stringify(diagram), /infra/i);
});

test("le build valide et exporte les thèmes clair et sombre, deux builds donnent le même SHA", async () => {
  const { exportArchifyDiagrams } = await import("./archify.mjs");
  const dir = temp();
  try {
    mkdirSync(dir, { recursive: true });
    const log = join(dir, "calls.jsonl");
    const bin = fakeArchify(dir, log);
    const outA = join(dir, "a");
    const outB = join(dir, "b");
    const parsed = JSON.parse(readFileSync(source, "utf8"));
    assert.ok(parsed.nodes.length > 0);

    const first = exportArchifyDiagrams({ root: repo, outDir: outA, archifyBin: bin });
    const second = exportArchifyDiagrams({ root: repo, outDir: outB, archifyBin: bin });
    assert.equal(first.diagrams.length, 1);
    assert.deepEqual(second, first);

    const light = join(outA, "les-3-couches-light.svg");
    const dark = join(outA, "les-3-couches-dark.svg");
    assert.ok(existsSync(light) && existsSync(dark));
    assert.equal(sha(join(outB, "les-3-couches-light.svg")), sha(light));
    assert.equal(sha(join(outB, "les-3-couches-dark.svg")), sha(dark));
    assert.match(readFileSync(light, "utf8"), /data-theme="light"/);
    assert.match(readFileSync(dark, "utf8"), /data-theme="dark"/);

    const calls = readFileSync(log, "utf8").trim().split("\n").map((line) => JSON.parse(line));
    assert.ok(calls.some((call) => call.args[0] === "validate"));
    assert.ok(calls.some((call) => call.args[0] === "export-svg" && call.args.includes("--theme") && call.args.includes("both")));
    assert.ok(calls.every((call) => call.updateCheckDisabled === "1"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("archify reste dans l'image Docker du site, jamais dans just check-docs", () => {
  const dockerfile = readFileSync(join(repo, "Dockerfile"), "utf8");
  assert.match(dockerfile, /npm install -g[^\n]*archify@3\.3\.5/);
  assert.match(dockerfile, /ARCHIFY_UPDATE_CHECK_DISABLED=1/);
  assert.match(dockerfile, /npm run build/);

  const pkg = JSON.parse(readFileSync(join(site, "package.json"), "utf8"));
  assert.equal(pkg.scripts.prebuild, "node scripts/archify.mjs");
  assert.equal(pkg.dependencies.archify, undefined);
  assert.equal(pkg.devDependencies?.archify, undefined);

  const justfile = readFileSync(join(repo, "justfile"), "utf8");
  const checkDocs = justfile.slice(
    justfile.indexOf("\ncheck-docs:"),
    justfile.indexOf("\n# Garde-fous appliqués au kit", justfile.indexOf("\ncheck-docs:")),
  );
  assert.ok(checkDocs.length > 0);
  assert.doesNotMatch(checkDocs, /archify/i);
});

test("un ADR acte la dépendance archify : version épinglée, update check désactivé, image du site, hors check-docs", () => {
  const adrDir = join(repo, "docs/adr");
  const adrs = readdirSync(adrDir)
    .filter((name) => /^\d{4}-.*\.md$/.test(name))
    .map((name) => ({ name, content: readFileSync(join(adrDir, name), "utf8") }));
  const adr = adrs.find(({ content }) => /archify@3\.3\.5/.test(content));
  assert.ok(adr, "aucun ADR n'acte la dépendance archify@3.3.5");
  assert.match(adr.content, /ARCHIFY_UPDATE_CHECK_DISABLED=1/);
  assert.match(adr.content, /Dockerfile|image (de build )?Docker|build Docker/i);
  assert.match(adr.content, /check-docs/);
});

test("la page Learn insère le schéma sans changer sa prose et le style suit clair/sombre/390 px", () => {
  const page = readFileSync(join(repo, "docs/learn/les-3-couches.md"), "utf8");
  assert.match(page, /<figure class="archify-diagram">/);
  assert.match(page, /src="\/archify\/les-3-couches-light\.svg"/);
  assert.match(page, /src="\/archify\/les-3-couches-dark\.svg"/);
  assert.match(page, /Le kit répond à ces trois besoins en séparant le travail en trois couches\./);

  const css = readFileSync(join(site, "src/styles/archify.css"), "utf8");
  assert.match(css, /\.archify-diagram\s*\{[^}]*max-width:/s);
  assert.match(css, /\.archify-diagram img\s*\{[^}]*width:\s*100%/s);
  assert.match(css, /\[data-theme="dark"\]/);
  assert.match(css, /prefers-color-scheme:\s*dark/);
});

test("un schéma invalide fait échouer le build", async () => {
  const { exportArchifyDiagrams } = await import("./archify.mjs");
  const dir = temp();
  try {
    const root = join(dir, "repo");
    mkdirSync(join(root, "docs/learn"), { recursive: true });
    writeFileSync(join(root, "docs/learn/les-3-couches.architecture.json"), "{\"title\":\"invalide\",\"nodes\":[]}\n");
    const log = join(dir, "calls.jsonl");
    const bin = fakeArchify(dir, log);
    assert.throws(
      () => exportArchifyDiagrams({ root, outDir: join(dir, "out"), archifyBin: bin }),
      /archify validate/,
    );
    assert.ok(!existsSync(join(dir, "out/les-3-couches-light.svg")));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
