#!/usr/bin/env node
// Génère et vérifie la source archify versionnée de la boucle d'un ticket depuis la table typée
// (`site/src/archify/ticket-loop.ts`) et valide/exporte les schémas archify du site au build
// (thèmes clair et sombre). archify n'est appelé que par le build du site (Docker) ; jamais par
// `just check-docs`.
// Usage : node site/scripts/archify.mjs [--root <racine>] [--write | --check]
//                                     [--out <dir>] [--bin <archify>]
//   sans --write ni --check : vérifie la source lifecycle puis exporte le schéma des 3 couches.
//   --check : vérifie seulement la source lifecycle (code 1 sinon).
//   --write : écrit `site/src/archify/ticket-loop.lifecycle.json` depuis la table.
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  TICKET_LOOP_STATES,
  TICKET_LOOP_STEPS,
  TICKET_LOOP_TRANSITIONS,
  boundLabel,
} from "../src/archify/ticket-loop.ts";

const scriptDir = dirname(fileURLToPath(import.meta.url));
const siteDir = resolve(scriptDir, "..");
const repoDir = resolve(siteDir, "..");

export const LIFECYCLE_SOURCE = "site/src/archify/ticket-loop.lifecycle.json";

const boundByState = (steps) => {
  const bounds = new Map();
  for (const step of steps) {
    if (step.bound !== null && step.states.length > 0) bounds.set(step.states[0], step.bound);
  }
  return bounds;
};

/** Document archify déterministe : mêmes entrées → même JSON, sans date ni ordre implicite. */
export const renderLifecycleSource = ({
  steps = TICKET_LOOP_STEPS,
  states = TICKET_LOOP_STATES,
  transitions = TICKET_LOOP_TRANSITIONS,
} = {}) => {
  const bounds = boundByState(steps);
  return {
    schemaVersion: 1,
    type: "lifecycle",
    id: "la-boucle-d-un-ticket",
    title: "La boucle d'un ticket",
    description: "Du ticket prêt à la PR ou à la branche sauvée, en six étapes bornées.",
    nodes: states.map((state) => {
      const bound = bounds.get(state.id);
      const label = bound === undefined ? state.label : `${state.label} · ${boundLabel(bound)}`;
      return { id: state.id, label, kind: state.id === "ticket" ? "start" : state.id === "saved" ? "end" : "step" };
    }),
    edges: transitions.map((transition) => ({
      from: transition.from,
      to: transition.to,
      label: transition.label,
    })),
    steps: steps.map((step) => ({
      id: step.id,
      title: step.title,
      summary: step.summary,
      states: [...step.states],
      boundLabel: step.bound === null ? null : boundLabel(step.bound),
    })),
  };
};

export const renderLifecycleJson = (options) => `${JSON.stringify(renderLifecycleSource(options), null, 2)}\n`;

/** Erreurs de synchronisation entre la source versionnée et la table typée (vide = à jour). */
export const checkLifecycleSource = (root) => {
  const target = join(root, LIFECYCLE_SOURCE);
  if (!existsSync(target)) return [`source archify absente : ${LIFECYCLE_SOURCE}`];
  const actual = readFileSync(target, "utf8");
  const expected = renderLifecycleJson();
  if (actual !== expected) {
    return [
      `source archify désynchronisée de la table : ${LIFECYCLE_SOURCE} (lancer node site/scripts/archify.mjs --write)`,
    ];
  }
  return [];
};

export const DIAGRAMS = [{ id: "les-3-couches", source: "docs/learn/les-3-couches.architecture.json" }];

const runArchify = ({ bin, args, cwd, env = {} }) =>
  spawnSync(bin, args, {
    cwd,
    encoding: "utf8",
    env: { ...process.env, ...env, ARCHIFY_UPDATE_CHECK_DISABLED: "1" },
  });

const formatFailure = (label, args, result) => {
  const output = [result.stderr, result.stdout].filter(Boolean).join("\n").trim();
  const reason = result.error !== undefined ? result.error.message : output || `code ${result.status}`;
  return `archify ${label} (${args.join(" ")}) a échoué : ${reason}`;
};

const runWithFallback = ({ bin, label, attempts, env }) => {
  let last;
  for (const { args, cwd } of attempts) {
    const result = runArchify({ bin, args, cwd, env });
    if (result.status === 0) return result;
    last = { args, result };
    if (result.error !== undefined) break;
  }
  throw new Error(formatFailure(label, last.args, last.result));
};

const walkSvg = (dir) => {
  const files = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const abs = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...walkSvg(abs));
    else if (entry.isFile() && entry.name.toLowerCase().endsWith(".svg")) files.push(abs);
  }
  return files.sort();
};

const pickSvg = (files, pattern) => {
  const byName = files.find((file) => pattern.test(basename(file)));
  if (byName !== undefined) return byName;
  return files.find((file) => pattern.test(readFileSync(file, "utf8").slice(0, 4096)));
};

const validateDiagram = ({ bin, root, sourceRel, env }) => {
  const abs = join(root, sourceRel);
  if (!existsSync(abs)) throw new Error(`schéma archify absent : ${sourceRel}`);
  if (!statSync(abs).isFile()) throw new Error(`schéma archify invalide : ${sourceRel}`);
  JSON.parse(readFileSync(abs, "utf8"));
  runWithFallback({
    bin,
    label: "validate",
    env,
    attempts: [
      { args: ["validate"], cwd: dirname(abs) },
      { args: ["validate", abs], cwd: root },
      { args: ["validate"], cwd: root },
    ],
  });
};

const exportDiagram = ({ bin, root, sourceRel, id, outDir, env }) => {
  const sourceAbs = join(root, sourceRel);
  const work = mkdtempSync(join(tmpdir(), "archify-export-"));
  try {
    const localSource = join(work, basename(sourceRel));
    copyFileSync(sourceAbs, localSource);
    runWithFallback({
      bin,
      label: "export-svg",
      env,
      attempts: [
        { args: ["export-svg", "--theme", "both"], cwd: work },
        { args: ["export-svg", "--theme", "both", basename(sourceRel)], cwd: work },
        { args: ["export-svg", basename(sourceRel), "--theme", "both"], cwd: work },
      ],
    });
    const files = walkSvg(work);
    const light = pickSvg(files, /light|clair/i);
    const dark = pickSvg(files, /dark|sombre/i);
    if (light === undefined || dark === undefined || light === dark) {
      throw new Error(
        `archify export-svg n'a pas produit les deux thèmes (clair/sombre) pour ${sourceRel} : ${files.map((f) => basename(f)).join(", ") || "aucun SVG"}`,
      );
    }
    mkdirSync(outDir, { recursive: true });
    const lightName = `${id}-light.svg`;
    const darkName = `${id}-dark.svg`;
    writeFileSync(join(outDir, lightName), readFileSync(light));
    writeFileSync(join(outDir, darkName), readFileSync(dark));
    return { id, source: sourceRel, light: lightName, dark: darkName };
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
};

/** Valide puis exporte tous les schémas archify versionnés vers `outDir`. */
export const exportArchifyDiagrams = ({
  root = repoDir,
  outDir = resolve(root, "site/public/archify"),
  archifyBin = process.env.ARCHIFY_BIN || "archify",
  env = {},
} = {}) => {
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });
  for (const diagram of DIAGRAMS) validateDiagram({ bin: archifyBin, root, sourceRel: diagram.source, env });
  const exported = DIAGRAMS.map((diagram) =>
    exportDiagram({
      bin: archifyBin,
      root,
      sourceRel: diagram.source,
      id: diagram.id,
      outDir,
      env,
    }),
  );
  return { diagrams: exported };
};

const parseArgs = (argv) => {
  const options = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--root") options.root = resolve(argv[++i]);
    else if (argv[i] === "--out") options.outDir = resolve(argv[++i]);
    else if (argv[i] === "--bin") options.archifyBin = argv[++i];
    else if (argv[i] === "--write") options.write = true;
    else if (argv[i] === "--check") options.check = true;
    else throw new Error(`option inconnue : ${argv[i]}`);
  }
  return options;
};

const main = () => {
  try {
    const options = parseArgs(process.argv.slice(2));
    const root = options.root ?? repoDir;
    if (options.write) {
      const target = join(root, LIFECYCLE_SOURCE);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, renderLifecycleJson());
      console.log(`archify : ${LIFECYCLE_SOURCE} écrit depuis la table`);
      return;
    }
    const errors = checkLifecycleSource(root);
    if (errors.length > 0) {
      for (const error of errors) console.error(`archify : ${error}`);
      process.exit(1);
    }
    console.log(`archify : ${LIFECYCLE_SOURCE} synchronisé avec la table`);
    if (options.check) return;
    const outDir = options.outDir ?? resolve(root, "site/public/archify");
    const { diagrams } = exportArchifyDiagrams({
      root,
      outDir,
      archifyBin: options.archifyBin,
      env: {},
    });
    const where = relative(root, outDir) || outDir;
    console.log(`archify : ${diagrams.length} schéma(s) validé(s) et exporté(s) (${where})`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
};

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
