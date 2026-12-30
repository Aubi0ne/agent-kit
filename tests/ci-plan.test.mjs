// Logique du job `plan` de `.github/workflows/check.yml` : quels stacks et la forge tournent pour
// un diff donné. Le routage est testé sur l'interface publique (`planPaths`) et par la CLI, sans
// réseau ni GitHub.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { DOCS_ONLY_RECIPES, FULL_CHECK_RECIPES, planPaths, STACKS } from "../scripts/ci-plan.mjs";

const kit = dirname(dirname(fileURLToPath(import.meta.url)));
const script = join(kit, "scripts/ci-plan.mjs");
const all = { stacks: [...STACKS], forges: true, docs_only: false };
const none = { stacks: [], forges: false, docs_only: false };
const docsOnly = { stacks: [], forges: false, docs_only: true };

const cli = (args, input = "") => spawnSync(process.execPath, [script, ...args], { cwd: kit, input, encoding: "utf8" });

test("PR docs-only : aucun stack, aucune forge", () => {
  assert.deepEqual(planPaths(["docs/ARCHITECTURE.md", "README.md"]), docsOnly);
});

test("docs_only : liste blanche fermée docs/**, README.md et site/urls.txt", () => {
  for (const path of [
    "docs/a.md",
    "docs/features/ci-impact.md",
    "./docs/a.md",
    "README.md",
    "site/urls.txt",
  ]) {
    assert.deepEqual(planPaths([path]), docsOnly, path);
  }
  assert.deepEqual(planPaths(["docs/a.md", "README.md", "site/urls.txt"]), docsOnly);
});

test("docs_only : tout chemin hors liste blanche reste un check complet", () => {
  for (const path of [
    "templates/project-base/AGENTS.md",
    ".agents/skills/verify/SKILL.md",
    "standards/CODING_STANDARDS.md",
    "scripts/ci-plan.mjs",
    "harness/core.ts",
    ".github/workflows/check.yml",
    "justfile",
    "site/other.txt",
    "README2.md",
    "docs",
    "bench/fixture/x.ts",
  ]) {
    assert.equal(planPaths([path]).docs_only, false, path);
  }
});

test("docs_only : un diff mixte docs + code reste un check complet", () => {
  assert.equal(planPaths(["docs/a.md", "templates/project-base/AGENTS.md"]).docs_only, false);
  assert.equal(planPaths(["README.md", "standards/CODING_STANDARDS.md"]).docs_only, false);
  assert.equal(planPaths(["site/urls.txt", "scripts/compose.sh"]).docs_only, false);
});

test("docs_only : diff vide ou blanc reste un check complet", () => {
  assert.equal(planPaths([]).docs_only, false);
  assert.equal(planPaths(["", "  "]).docs_only, false);
});

test("un stack précis ne réveille que lui et ses héritiers", () => {
  assert.deepEqual(planPaths(["templates/stacks/python/pyproject.toml"]), { stacks: ["python"], forges: false, docs_only: false });
  assert.deepEqual(planPaths(["templates/stacks/ts-web/stack.just"]), { stacks: ["ts-web"], forges: false, docs_only: false });
  assert.deepEqual(planPaths(["templates/stacks/ts-effect/package.json"]), { stacks: ["ts-effect"], forges: false, docs_only: false });
  // ts-web et ts-effect étendent ts : une modification de ts les concerne tous les trois.
  assert.deepEqual(planPaths(["templates/stacks/ts/tsconfig.json"]), {
    stacks: ["ts", "ts-web", "ts-effect"],
    forges: false,
    docs_only: false,
  });
  // Un profil inconnu (ou un fichier directement sous templates/stacks/) ne doit pas passer sous
  // le radar : tout est reprouvé, la forge reste hors sujet.
  assert.deepEqual(planPaths(["templates/stacks/nouveau/package.json"]), { stacks: [...STACKS], forges: false, docs_only: false });
});

test("les dépendances partagées réveillent tous les stacks et la forge", () => {
  for (const path of [
    "templates/project-base/AGENTS.md",
    "templates/project-base/scripts/check.sh",
    "scripts/compose.sh",
    "scripts/ci-plan.mjs",
    "tests/stacks.test.sh",
    "tests/retrofit.test.sh",
    "tests/ci-plan.test.mjs",
    "justfile",
    ".github/workflows/check.yml",
    ".github/workflows/pr-meta.yml",
    ".github/actions/check-stack/action.yml",
    "templates/forges/gitlab/.gitlab-ci.yml",
  ]) {
    assert.deepEqual(planPaths([path]), all, path);
  }
});

test("une PR templates/forges/** rejoue les 4 stacks (retrofit --forge gitlab)", () => {
  // Repro R1-3 : tests/retrofit.test.sh compose chaque stack avec `--forge gitlab` (couche
  // templates/forges/gitlab de compose.sh) ; une régression de forge casse donc le retrofit de
  // chaque profil et ne peut pas être couverte par le seul job `forges`.
  assert.deepEqual(planPaths(["templates/forges/gitlab/.gitlab-ci.yml"]), all);
});

test("une PR templates/project-base/** réveille les 4 stacks", () => {
  assert.deepEqual(planPaths(["templates/project-base/justfile"]), {
    stacks: ["python", "ts", "ts-web", "ts-effect"],
    forges: true,
    docs_only: false,
  });
});

test("les dépendances de forge seules ne réveillent aucun stack", () => {
  for (const path of [
    "tests/gitlab-ci.test.sh",
    "tests/gitlab-ci.check.py",
    "tests/release.test.sh",
    ".gitlab-ci.yml",
  ]) {
    assert.deepEqual(planPaths([path]), { stacks: [], forges: true, docs_only: false }, path);
  }
});

test("un diff multiple prend l'union des impacts, sans doublon ni ordre instable", () => {
  assert.deepEqual(
    planPaths([
      "docs/README.md",
      "templates/stacks/ts-web/index.html",
      "templates/stacks/python/ruff.toml",
      "templates/forges/gitlab/.gitlab-ci.yml",
      "",
      "./templates/stacks/ts-web/index.html",
    ]),
    all,
  );
});

test("un chemin inconnu ou vide n'impacte rien", () => {
  assert.deepEqual(planPaths([]), none);
  assert.deepEqual(planPaths(["", "  ", "bench/fixture/x.ts"]), none);
});

test("CLI : lit les chemins sur stdin et rend le plan en JSON", () => {
  const out = cli([], "docs/a.md\ntemplates/stacks/ts-web/index.html\n");
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual(JSON.parse(out.stdout), { stacks: ["ts-web"], forges: false, docs_only: false });
});

test("CLI : --all réveille tout (push sur main)", () => {
  const out = cli(["--all"]);
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual(JSON.parse(out.stdout), all);
});

test("CLI : --github-output écrit stacks et forges pour le job plan", () => {
  const dir = mkdtempSync(join(tmpdir(), "ci-plan-"));
  try {
    const file = join(dir, "out");
    const out = cli(["--github-output", file], "templates/project-base/AGENTS.md\n");
    assert.equal(out.status, 0, out.stderr);
    assert.equal(out.stdout, "");
    assert.equal(
      readFileSync(file, "utf8"),
      `stacks=${JSON.stringify(STACKS)}\nforges=true\ndocs_only=false\n`,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("CLI : --github-output expose docs_only=true pour un diff docs-only", () => {
  const dir = mkdtempSync(join(tmpdir(), "ci-plan-"));
  try {
    const file = join(dir, "out");
    const out = cli(["--github-output", file], "docs/a.md\nREADME.md\nsite/urls.txt\n");
    assert.equal(out.status, 0, out.stderr);
    assert.equal(readFileSync(file, "utf8"), "stacks=[]\nforges=false\ndocs_only=true\n");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("CLI : un chemin hors liste blanche écrit docs_only=false", () => {
  const out = cli([], "docs/a.md\njustfile\n");
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual(JSON.parse(out.stdout), {
    stacks: [...STACKS],
    forges: true,
    docs_only: false,
  });
});

test("chaque recette listée par just check est classée fast-path ou check complet", () => {
  const shown = spawnSync("just", ["--show", "check"], { cwd: kit, encoding: "utf8" });
  assert.equal(shown.status, 0, shown.stderr);
  const command = shown.stdout
    .replace(/\\\n\s*/g, " ")
    .split("\n")
    .find((line) => line.includes("check.sh"));
  assert.ok(command, "recette check introuvable dans just --show check");
  const listed = command
    .slice(command.indexOf("check.sh") + "check.sh".length)
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  const fast = new Set(DOCS_ONLY_RECIPES);
  const full = new Set(FULL_CHECK_RECIPES);
  assert.deepEqual(
    [...fast].filter((recipe) => full.has(recipe)),
    [],
    "une recette ne peut pas être à la fois fast-path et check complet",
  );
  assert.deepEqual(
    listed.filter((recipe) => !fast.has(recipe) && !full.has(recipe)),
    [],
    "recette(s) de just check non classée(s) dans le fast path ou le check complet",
  );
  assert.deepEqual(
    [...fast, ...full].filter((recipe) => !listed.includes(recipe)),
    [],
    "recette(s) classée(s) absente(s) de just check",
  );
});

test("le job requis check reste unique, toujours exécuté, et choisit le sous-ensemble docs-only", () => {
  const workflow = readFileSync(join(kit, ".github/workflows/check.yml"), "utf8");
  assert.doesNotMatch(workflow, /^\s*paths:/m, "aucun filtre paths: dans check.yml");
  const header = workflow.match(/^ {2}([A-Za-z0-9_-]+):$/gm) ?? [];
  const checkHeaders = header.filter((line) => line.trim() === "check:");
  assert.equal(checkHeaders.length, 1, "le job requis check doit rester unique");
  const start = workflow.indexOf("\n  check:") + 1;
  const rest = workflow.slice(start);
  const nextJob = rest.slice(1).search(/\n {2}[A-Za-z0-9_-]+:/);
  const job = nextJob === -1 ? rest : rest.slice(0, nextJob + 1);
  assert.doesNotMatch(job, /^ {4}if:/m, "le job requis check ne doit jamais être conditionnel");
  assert.match(job, /needs: plan\b/, "check dépend du plan sans filtre conditionnel");
  assert.match(job, /needs\.plan\.outputs\.docs_only/, "check ne lit pas docs_only du job plan");
  const fastStart = job.indexOf("Check (fast path docs-only)");
  assert.ok(fastStart >= 0, "étape fast path docs-only absente du job check");
  const fastStep = job.slice(fastStart, job.indexOf("Check (complet)", fastStart));
  const fastLine = fastStep
    .replace(/\\\n\s*/g, " ")
    .split("\n")
    .find((line) => line.includes("check.sh"));
  assert.ok(fastLine, "le sous-ensemble docs-only doit passer par check.sh");
  const fastRecipes = fastLine
    .slice(fastLine.indexOf("check.sh") + "check.sh".length)
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  assert.deepEqual(fastRecipes, DOCS_ONLY_RECIPES, "sous-ensemble docs-only divergent");
  assert.match(job, /\bjust check\b/, "le check complet doit rester le repli par défaut");
});

test("un renommage code vers docs reste un check complet", () => {
  const workflow = readFileSync(join(kit, ".github/workflows/check.yml"), "utf8");
  const line = workflow
    .split("\n")
    .find((candidate) => candidate.includes("git diff") && candidate.includes("ci-plan.mjs"));
  assert.ok(line, "commande git diff du job plan introuvable");
  const diffCommand = line.split("|")[0].trim();
  const dir = mkdtempSync(join(tmpdir(), "ci-plan-rename-"));
  try {
    const git = (...args) =>
      spawnSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", ...args], {
        cwd: dir,
        encoding: "utf8",
      });
    assert.equal(git("init", "-q", "-b", "main").status, 0);
    mkdirSync(join(dir, "harness"), { recursive: true });
    mkdirSync(join(dir, "docs"), { recursive: true });
    writeFileSync(join(dir, "harness/check-cage.ts"), "export const cage = true;\n");
    assert.equal(git("add", "-A").status, 0);
    assert.equal(git("commit", "-qm", "base", "--no-gpg-sign").status, 0);
    const base = git("rev-parse", "HEAD").stdout.trim();
    assert.equal(git("mv", "harness/check-cage.ts", "docs/check-cage.md").status, 0);
    assert.equal(git("add", "-A").status, 0);
    assert.equal(git("commit", "-qm", "renommage", "--no-gpg-sign").status, 0);
    const diff = spawnSync("bash", ["-c", diffCommand], {
      cwd: dir,
      env: { ...process.env, BASE_SHA: base },
      encoding: "utf8",
    });
    assert.equal(diff.status, 0, diff.stderr);
    const plan = spawnSync(process.execPath, [script], {
      cwd: kit,
      input: diff.stdout,
      encoding: "utf8",
    });
    assert.equal(plan.status, 0, plan.stderr);
    assert.equal(JSON.parse(plan.stdout).docs_only, false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("CLI : une option inconnue échoue sans deviner", () => {
  const out = cli(["--inconnue"]);
  assert.equal(out.status, 2);
  assert.match(out.stderr, /option inconnue/);
});
