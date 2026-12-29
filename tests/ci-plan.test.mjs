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
import { changedJustfileRecipes, planPaths, STACKS } from "../scripts/ci-plan.mjs";

const kit = dirname(dirname(fileURLToPath(import.meta.url)));
const script = join(kit, "scripts/ci-plan.mjs");
const all = { stacks: [...STACKS], forges: true };
const none = { stacks: [], forges: false };

const cli = (args, input = "", cwd = kit) =>
  spawnSync(process.execPath, [script, ...args], { cwd, input, encoding: "utf8" });

const git = (cwd, args) => {
  const out = spawnSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", ...args], { cwd, encoding: "utf8" });
  assert.equal(out.status, 0, out.stderr);
  return out.stdout.trim();
};

const withRepo = (files, fn) => {
  const dir = mkdtempSync(join(tmpdir(), "ci-plan-repo-"));
  try {
    for (const [path, content] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), content);
    }
    git(dir, ["init", "-q", "-b", "main"]);
    git(dir, ["add", "-A"]);
    git(dir, ["commit", "-qm", "base"]);
    return fn(dir, git(dir, ["rev-parse", "HEAD"]));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

test("PR docs-only : aucun stack, aucune forge", () => {
  assert.deepEqual(planPaths(["docs/ARCHITECTURE.md", "README.md"]), none);
});

test("un stack précis ne réveille que lui et ses héritiers", () => {
  assert.deepEqual(planPaths(["templates/stacks/python/pyproject.toml"]), { stacks: ["python"], forges: false });
  assert.deepEqual(planPaths(["templates/stacks/ts-web/stack.just"]), { stacks: ["ts-web"], forges: false });
  assert.deepEqual(planPaths(["templates/stacks/ts-effect/package.json"]), { stacks: ["ts-effect"], forges: false });
  // ts-web et ts-effect étendent ts : une modification de ts les concerne tous les trois.
  assert.deepEqual(planPaths(["templates/stacks/ts/tsconfig.json"]), {
    stacks: ["ts", "ts-web", "ts-effect"],
    forges: false,
  });
  // Un profil inconnu (ou un fichier directement sous templates/stacks/) ne doit pas passer sous
  // le radar : tout est reprouvé, la forge reste hors sujet.
  assert.deepEqual(planPaths(["templates/stacks/nouveau/package.json"]), { stacks: [...STACKS], forges: false });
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
    ".github/workflows/check.yml",
    ".github/workflows/pr-meta.yml",
    ".github/actions/check-stack/action.yml",
    "templates/forges/gitlab/.gitlab-ci.yml",
  ]) {
    assert.deepEqual(planPaths([path]), all, path);
  }
});

test("justfile : retiré des dépendances partagées, règle ciblée à défaut fermé", () => {
  assert.deepEqual(planPaths(["justfile"]), none);
  assert.deepEqual(planPaths(["justfile"], { justfileRecipes: ["sync-workflows", "check-models"] }), none);
  assert.deepEqual(planPaths(["justfile"], { justfileRecipes: ["check-forges"] }), { stacks: [], forges: true });
  assert.deepEqual(planPaths(["justfile"], { justfileRecipes: ["check-stacks"] }), { stacks: [...STACKS], forges: false });
});

test("changedJustfileRecipes : recette modifiée détectée, commentaire de tête ignoré", () => {
  const before = "# commentaire\ncheck-stacks:\n    echo v1\n\ncheck-models:\n    echo kit\n";
  const commentOnly = before.replace("# commentaire", "# autre commentaire");
  const recipeChanged = before.replace("echo kit", "echo kit --json");
  assert.deepEqual(changedJustfileRecipes(before, before), []);
  assert.deepEqual(changedJustfileRecipes(before, commentOnly), []);
  assert.deepEqual(changedJustfileRecipes(before, recipeChanged), ["check-models"]);
  assert.deepEqual(
    changedJustfileRecipes("check-stacks:\n    echo v1\n", "[no-cd]\ncheck-stacks:\n    echo v1\n"),
    ["check-stacks"],
  );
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
  });
});

test("les dépendances de forge seules ne réveillent aucun stack", () => {
  for (const path of [
    "tests/gitlab-ci.test.sh",
    "tests/gitlab-ci.check.py",
    "tests/release.test.sh",
    ".gitlab-ci.yml",
  ]) {
    assert.deepEqual(planPaths([path]), { stacks: [], forges: true }, path);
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
  assert.deepEqual(JSON.parse(out.stdout), { stacks: ["ts-web"], forges: false });
});

test("CLI : --all réveille tout (planification ou repli push)", () => {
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
      `stacks=${JSON.stringify(STACKS)}\nforges=true\n`,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("CLI pull_request et merge_group : diff base..HEAD par événement", () => {
  withRepo(
    {
      justfile: "check-models:\n    echo kit\n",
      "docs/a.md": "base\n",
    },
    (dir, base) => {
      writeFileSync(join(dir, "docs/a.md"), "base\nplus\n");
      git(dir, ["add", "-A"]);
      git(dir, ["commit", "-qm", "docs"]);
      for (const event of ["pull_request", "merge_group"]) {
        const out = cli(["--event", event, "--base", base], "", dir);
        assert.equal(out.status, 0, `${event}: ${out.stderr}`);
        assert.deepEqual(JSON.parse(out.stdout), none, event);
      }
    },
  );
});

test("CLI push main : stacks/forges calculés depuis before..HEAD, pas --all", () => {
  withRepo(
    {
      justfile: "check-models:\n    echo kit\n",
      "docs/a.md": "base\n",
    },
    (dir, base) => {
      mkdirSync(join(dir, "templates/stacks/python"), { recursive: true });
      writeFileSync(join(dir, "templates/stacks/python/pyproject.toml"), "x\n");
      git(dir, ["add", "-A"]);
      git(dir, ["commit", "-qm", "python"]);
      const out = cli(["--event", "push", "--base", base], "", dir);
      assert.equal(out.status, 0, out.stderr);
      assert.deepEqual(JSON.parse(out.stdout), { stacks: ["python"], forges: false });
    },
  );
});

test("CLI push main : justfile recette Kit ne réveille rien, recette partagée cible le bon profil", () => {
  withRepo(
    {
      justfile: [
        'check-stacks stack="all":',
        "    echo stacks",
        "",
        "check-forges:",
        "    echo forges",
        "",
        "sync-workflows:",
        "    echo sync",
        "",
      ].join("\n"),
    },
    (dir, base) => {
      const commitEdit = (from, to, message) => {
        const file = join(dir, "justfile");
        writeFileSync(file, readFileSync(file, "utf8").replace(from, to));
        git(dir, ["add", "justfile"]);
        git(dir, ["commit", "-qm", message]);
        return git(dir, ["rev-parse", "HEAD"]);
      };
      const kitRev = commitEdit("    echo sync", "    echo sync # kit", "kit recipe");
      let out = cli(["--event", "push", "--base", base], "", dir);
      assert.equal(out.status, 0, out.stderr);
      assert.deepEqual(JSON.parse(out.stdout), none, "recette purement Kit : aucun réveil");
      const forgeRev = commitEdit("    echo forges", "    echo forges --ci", "forge recipe");
      out = cli(["--event", "push", "--base", kitRev], "", dir);
      assert.equal(out.status, 0, out.stderr);
      assert.deepEqual(JSON.parse(out.stdout), { stacks: [], forges: true }, "recette forge ciblée");
      commitEdit('stack="all":', 'stack="all": # tous', "stack recipe");
      out = cli(["--event", "push", "--base", forgeRev], "", dir);
      assert.equal(out.status, 0, out.stderr);
      assert.deepEqual(JSON.parse(out.stdout), { stacks: [...STACKS], forges: false }, "recette de stack ciblée");
    },
  );
});

test("CLI push main : base absente, nulle ou introuvable replie sur --all", () => {
  for (const base of ["", "0".repeat(40), "deadbeef".repeat(5)]) {
    const out = cli(["--event", "push", "--base", base]);
    assert.equal(out.status, 0, `${base}: ${out.stderr}`);
    assert.deepEqual(JSON.parse(out.stdout), all, base);
  }
});

test("CLI schedule : planification nocturne lance --all", () => {
  const out = cli(["--event", "schedule"]);
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual(JSON.parse(out.stdout), all);
});

test("workflow check : check requis inconditionnel, push main par event, schedule nocturne", () => {
  const workflow = readFileSync(join(kit, ".github/workflows/check.yml"), "utf8");
  assert.match(workflow, /^ {2}schedule:\n(?: {4}#.*\n)* {4}- cron: "17 3 \* \* \*"/m, "déclencheur schedule nocturne absent");
  assert.match(workflow, /^ {2}push:\n {4}branches: \[main\]/m, "push main conservé");
  assert.match(
    workflow,
    /node scripts\/ci-plan\.mjs --event "\$GITHUB_EVENT_NAME" --base "\$BASE_SHA" --github-output "\$GITHUB_OUTPUT"/,
    "le job plan route selon l'événement et la base",
  );
  assert.match(workflow, /github\.event\.before/, "push main : base before");
  assert.doesNotMatch(workflow, /^\s+paths:/m, "aucun filtrage paths au niveau workflow");
  const checkStart = workflow.indexOf("\n  check:");
  const checkEnd = workflow.indexOf("\n  stacks-python:", checkStart);
  assert.ok(checkStart >= 0 && checkEnd > checkStart, "job check absent");
  const checkJob = workflow.slice(checkStart, checkEnd);
  assert.doesNotMatch(checkJob, /^\s+(if|needs):/m, "le job check doit s'exécuter toujours");
  assert.match(checkJob, /run: just check/, "le job check doit lancer just check");
});

test("CLI : une option inconnue échoue sans deviner", () => {
  const out = cli(["--inconnue"]);
  assert.equal(out.status, 2);
  assert.match(out.stderr, /option inconnue/);
});
