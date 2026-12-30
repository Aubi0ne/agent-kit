#!/usr/bin/env node
// Plan d'impact de la CI (job `plan` de `.github/workflows/check.yml`) : à partir des chemins
// modifiés, calcule quels profils de stack et si la forge doivent tourner. Le filtrage reste au
// niveau des jobs du workflow (`if:`), jamais en `paths:` : les checks requis de `main` gardent
// leur nom et un job sauté vaut succès. Source unique du périmètre qui déclenche chaque stack,
// réutilisée par `/verify` hors Cage (`just check-stacks <stack>`, skill verify) : ne pas recopier
// la liste ailleurs.
//
// Usage : git diff --name-only <base> HEAD | node scripts/ci-plan.mjs [--github-output <fichier>]
//         node scripts/ci-plan.mjs --all
//   --all             tout réveiller (push sur main)
//   --github-output   écrire `stacks=<json>`, `forges=<bool>` et `docs_only=<bool>` dans le fichier
//                     ($GITHUB_OUTPUT)
// Défaut : JSON `{"stacks":[...],"forges":true|false,"docs_only":true|false}` sur stdout.
import { appendFileSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const STACKS = ["python", "ts", "ts-web", "ts-effect"];

// Fast path docs-only : liste blanche fermée. Tout chemin hors de ces motifs (templates/**,
// .agents/**, standards/**, scripts/**, harness/**, .github/**, justfile, chemin inconnu) garde
// le check complet ; un diff vide ou mixte aussi.
const DOCS_ONLY_PATHS = [/^docs\//, /^README\.md$/, /^site\/urls\.txt$/];

// Classification exhaustive des recettes listées par la recette `check` du justfile : le test de
// garde de `just check-ci-plan` échoue si une recette n'est dans aucune des deux listes ou est
// classée dans les deux. Le sous-ensemble docs-only reste dans le même job requis `check`.
export const DOCS_ONLY_RECIPES = [
  "check-secrets",
  "check-docs",
  "check-retired-tools",
  "check-guardrails",
];

export const FULL_CHECK_RECIPES = [
  "check-templates",
  "check-core",
  "check-egress",
  "check-sync-workflows",
  "check-drain-workflows",
  "check-t3-restart",
  "check-prune-worktrees",
  "check-workflows",
  "check-ci-plan",
  "check-stacks-unit",
  "check-executor-unit",
  "check-skills",
  "check-kit",
  "check-recipes",
  "check-runs",
  "check-whats-new",
];

// Dépendances partagées par tous les stacks ET la forge : socle commun, composition, tests de
// stack, forge (le retrofit compose chaque stack avec `--forge gitlab`) et CI. Une modification ici
// doit reprouver tous les stacks et la forge.
const SHARED = [
  /^templates\/project-base\//,
  /^templates\/forges\//,
  /^scripts\/compose\.sh$/,
  /^scripts\/ci-plan\.mjs$/,
  /^tests\/stacks\.test\.sh$/,
  /^tests\/retrofit\.test\.sh$/,
  /^tests\/ci-plan\.test\.mjs$/,
  /^justfile$/,
  /^\.github\/workflows\//,
  /^\.github\/actions\//,
];

// Dépendances propres à la forge : un changement de pipeline GitLab de kit ou de release ne
// justifie pas de rejouer les stacks.
const FORGE_ONLY = [
  /^tests\/gitlab-ci\.test\.sh$/,
  /^tests\/gitlab-ci\.check\.py$/,
  /^tests\/release\.test\.sh$/,
  /^\.gitlab-ci\.yml$/,
];

const STACK_PATHS = {
  python: /^templates\/stacks\/python\//,
  ts: /^templates\/stacks\/ts\//,
  "ts-web": /^templates\/stacks\/ts-web\//,
  "ts-effect": /^templates\/stacks\/ts-effect\//,
};

// `ts-web` et `ts-effect` étendent `ts` (ADR 0011) : toucher au parent rejoue les trois.
const STACK_HEIRS = {
  python: ["python"],
  ts: ["ts", "ts-web", "ts-effect"],
  "ts-web": ["ts-web"],
  "ts-effect": ["ts-effect"],
};

const normalize = (path) => path.trim().replace(/^\.\//, "");

/** Plan d'impact : profils de stack concernés (ordre canonique), forge et fast path docs-only. */
export const planPaths = (paths) => {
  const stacks = new Set();
  let forges = false;
  let docsOnly = true;
  let hasPath = false;
  for (const raw of paths) {
    const path = normalize(raw);
    if (path === "") continue;
    hasPath = true;
    const whitelisted =
      !path.split("/").includes("..") && DOCS_ONLY_PATHS.some((pattern) => pattern.test(path));
    if (!whitelisted) docsOnly = false;
    if (SHARED.some((pattern) => pattern.test(path))) {
      for (const stack of STACKS) stacks.add(stack);
      forges = true;
      continue;
    }
    if (FORGE_ONLY.some((pattern) => pattern.test(path))) {
      forges = true;
      continue;
    }
    if (!path.startsWith("templates/stacks/")) continue;
    const known = Object.keys(STACK_PATHS).find((stack) => STACK_PATHS[stack].test(path));
    // Fichier directement sous `templates/stacks/` (README, nouveau profil…) : tout est concerné.
    for (const stack of known ? STACK_HEIRS[known] : STACKS) stacks.add(stack);
  }
  const docs_only = hasPath && docsOnly;
  return { stacks: STACKS.filter((stack) => stacks.has(stack)), forges, docs_only };
};

const emit = (plan, output) => {
  if (output) {
    appendFileSync(
      output,
      `stacks=${JSON.stringify(plan.stacks)}\nforges=${plan.forges}\ndocs_only=${plan.docs_only}\n`,
    );
    return;
  }
  process.stdout.write(`${JSON.stringify(plan)}\n`);
};

const main = () => {
  let all = false;
  let output = null;
  const args = process.argv.slice(2);
  for (let index = 0; index < args.length; index += 1) {
    switch (args[index]) {
      case "--all":
        all = true;
        break;
      case "--github-output":
        output = args[index + 1];
        if (!output) throw new Error("--github-output attend un fichier");
        index += 1;
        break;
      default:
        process.stderr.write(`option inconnue : ${args[index]}\n`);
        process.exit(2);
    }
  }
  if (all) {
    emit({ stacks: [...STACKS], forges: true, docs_only: false }, output);
    return;
  }
  emit(planPaths(readFileSync(0, "utf8").split("\n")), output);
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main();
  } catch (error) {
    process.stderr.write(`ci-plan: ${error.message}\n`);
    process.exit(2);
  }
}
