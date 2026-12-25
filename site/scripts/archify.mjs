#!/usr/bin/env node
// Génère et vérifie la source archify versionnée de la boucle d'un ticket depuis la table typée
// (`site/src/archify/ticket-loop.ts`). Les libellés de bornes du JSON sont toujours dérivés de la
// table ; un JSON édité à la main est refusé par le mode --check (utilisé au build Docker).
// Usage : node site/scripts/archify.mjs [--root <racine>] [--write]
//   sans --write : vérifie que la source versionnée est à jour (code 1 sinon).
//   --write      : écrit `site/src/archify/ticket-loop.lifecycle.json`.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  TICKET_LOOP_STATES,
  TICKET_LOOP_STEPS,
  TICKET_LOOP_TRANSITIONS,
  boundLabel,
} from "../src/archify/ticket-loop.ts";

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

const main = () => {
  const args = process.argv.slice(2);
  const value = (flag) => {
    const index = args.indexOf(flag);
    return index === -1 ? undefined : args[index + 1];
  };
  const root = resolve(value("--root") ?? process.cwd());
  if (args.includes("--write")) {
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
};

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) main();
