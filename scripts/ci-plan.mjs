#!/usr/bin/env node
// Plan d'impact de la CI (job `plan` de `.github/workflows/check.yml`) : à partir des chemins
// modifiés, calcule quels profils de stack et si la forge doivent tourner. Le filtrage reste au
// niveau des jobs du workflow (`if:`), jamais en `paths:` : les checks requis de `main` gardent
// leur nom et un job sauté vaut succès. Source unique du périmètre qui déclenche chaque stack,
// réutilisée par `/verify` hors Cage (`just check-stacks <stack>`, skill verify) : ne pas recopier
// la liste ailleurs.
//
// Usage : git diff --name-only <base> HEAD | node scripts/ci-plan.mjs [--base <sha>] [--github-output <fichier>]
//         node scripts/ci-plan.mjs --all
//         node scripts/ci-plan.mjs --event <pull_request|merge_group|push|schedule> --base <sha> [--github-output <fichier>]
//   --all             tout réveiller (planification nocturne, repli push sans base)
//   --event           route selon l'événement : diff git base..HEAD, schedule → --all,
//                     push sans base valide (vide, nulle ou introuvable) → --all
//   --base            commit de base : diff et recettes du justfile modifiées
//   --github-output   écrire `stacks=<json>` et `forges=<bool>` dans le fichier ($GITHUB_OUTPUT)
// Défaut : JSON `{"stacks":[...],"forges":true|false}` sur stdout.
import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const STACKS = ["python", "ts", "ts-web", "ts-effect"];

// Dépendances partagées par tous les stacks ET la forge : socle commun, composition, tests de
// stack, forge (le retrofit compose chaque stack avec `--forge gitlab`) et CI. Une modification ici
// doit reprouver tous les stacks et la forge. Le justfile racine n'y est plus (#403) : seules les
// recettes de la table ciblée ci-dessous impactent un profil, défaut fermé.
const SHARED = [
  /^templates\/project-base\//,
  /^templates\/forges\//,
  /^scripts\/compose\.sh$/,
  /^scripts\/ci-plan\.mjs$/,
  /^tests\/stacks\.test\.sh$/,
  /^tests\/retrofit\.test\.sh$/,
  /^tests\/ci-plan\.test\.mjs$/,
  /^\.github\/workflows\//,
  /^\.github\/actions\//,
];

// Recettes du justfile racine qui portent une preuve de stack ou de forge : seules celles-ci
// réveillent un profil quand le justfile change. Toute autre recette est purement Kit (défaut
// fermé, ex. sync-workflows ou check-models ne réveillent plus les quatre stacks).
const JUSTFILE_RECIPE_IMPACT = {
  "check-stacks": { stacks: [...STACKS], forges: false },
  "check-forges": { stacks: [], forges: true },
};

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

const RECIPE_HEADER = /^([A-Za-z_][A-Za-z0-9_-]*)(?:[ \t]+.*?)?:[ \t]*(?:#.*)?$/;

/** Recettes d'un justfile (nom → définition, en-tête et corps indenté). */
export const parseJustfileRecipes = (source) => {
  const recipes = new Map();
  let current = null;
  let body = "";
  let attributes = [];
  const flush = () => {
    if (current !== null) recipes.set(current, body.replace(/\s+$/, ""));
    current = null;
    body = "";
  };
  for (const line of source.split(/\r?\n/)) {
    if (/^\[[^\]]+\][ \t]*$/.test(line)) {
      attributes.push(line.trim());
      continue;
    }
    const header = !line.includes(":=") ? RECIPE_HEADER.exec(line) : null;
    if (header) {
      flush();
      current = header[1];
      body = [...attributes, line].join("\n");
      attributes = [];
      continue;
    }
    if (line.trim() === "" || /^[ \t]/.test(line)) {
      if (current !== null) body += `\n${line}`;
      continue;
    }
    // Ligne de tête (commentaire, import, affectation) : hors recette.
    flush();
    attributes = [];
  }
  flush();
  return recipes;
};

/** Recettes modifiées, ajoutées ou supprimées entre deux versions du justfile. */
export const changedJustfileRecipes = (before, after) => {
  const previous = parseJustfileRecipes(before ?? "");
  const next = parseJustfileRecipes(after ?? "");
  const names = new Set([...previous.keys(), ...next.keys()]);
  return [...names].filter((name) => previous.get(name) !== next.get(name)).sort();
};

/** Plan d'impact : profils de stack concernés (ordre canonique) et forge oui/non. */
export const planPaths = (paths, { justfileRecipes = [] } = {}) => {
  const stacks = new Set();
  let forges = false;
  for (const raw of paths) {
    const path = normalize(raw);
    if (path === "") continue;
    if (path === "justfile") {
      for (const recipe of justfileRecipes) {
        const impact = JUSTFILE_RECIPE_IMPACT[recipe];
        if (!impact) continue; // défaut fermé : recette inconnue ou purement Kit
        for (const stack of impact.stacks) stacks.add(stack);
        if (impact.forges) forges = true;
      }
      continue;
    }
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
  return { stacks: STACKS.filter((stack) => stacks.has(stack)), forges };
};

const allPlan = () => ({ stacks: [...STACKS], forges: true });

const git = (args) =>
  execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

const isCommit = (sha) => {
  try {
    git(["cat-file", "-e", `${sha}^{commit}`]);
    return true;
  } catch {
    return false;
  }
};

const readJustfileAt = (rev) => {
  try {
    return git(["show", `${rev}:justfile`]);
  } catch {
    return "";
  }
};

const planFromGit = (base) => {
  const paths = git(["diff", "--name-only", base, "HEAD"]).split("\n");
  const justfileRecipes = paths.some((path) => normalize(path) === "justfile")
    ? changedJustfileRecipes(readJustfileAt(base), readJustfileAt("HEAD"))
    : [];
  return planPaths(paths, { justfileRecipes });
};

const planForEvent = (event, base) => {
  if (event === "schedule") return allPlan();
  const trimmed = (base ?? "").trim();
  if (event === "push") {
    // Repli --all : base absente, nulle (0000…, ex. nouveau dépôt) ou introuvable dans le clone.
    if (trimmed === "" || /^0+$/.test(trimmed) || !isCommit(trimmed)) return allPlan();
    return planFromGit(trimmed);
  }
  if (trimmed === "" || /^0+$/.test(trimmed) || !isCommit(trimmed)) {
    throw new Error(`base ${event} absente ou invalide : ${trimmed || "(vide)"}`);
  }
  return planFromGit(trimmed);
};

const emit = (plan, output) => {
  if (output) {
    appendFileSync(output, `stacks=${JSON.stringify(plan.stacks)}\nforges=${plan.forges}\n`);
    return;
  }
  process.stdout.write(`${JSON.stringify(plan)}\n`);
};

const main = () => {
  let all = false;
  let output = null;
  let event = null;
  let base = "";
  const args = process.argv.slice(2);
  for (let index = 0; index < args.length; index += 1) {
    switch (args[index]) {
      case "--all":
        all = true;
        break;
      case "--event":
        if (index + 1 >= args.length) throw new Error("--event attend un nom");
        event = args[index + 1];
        index += 1;
        break;
      case "--base":
        if (index + 1 >= args.length) throw new Error("--base attend un commit");
        base = args[index + 1];
        index += 1;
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
    emit(allPlan(), output);
    return;
  }
  if (event) {
    emit(planForEvent(event, base), output);
    return;
  }
  const paths = readFileSync(0, "utf8").split("\n");
  const justfileRecipes =
    base && paths.some((path) => normalize(path) === "justfile")
      ? changedJustfileRecipes(readJustfileAt(base), readJustfileAt("HEAD"))
      : [];
  emit(planPaths(paths, { justfileRecipes }), output);
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main();
  } catch (error) {
    process.stderr.write(`ci-plan: ${error.message}\n`);
    process.exit(2);
  }
}
