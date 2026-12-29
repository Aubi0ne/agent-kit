#!/usr/bin/env node
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const kit = dirname(dirname(dirname(fileURLToPath(import.meta.url))));

const write = (root, path, text) => {
  const abs = join(root, path);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, text);
};

test("la table typée de la boucle pilote les bornes et la source archify, sans dépendance harness (#326)", async () => {
  const { TICKET_LOOP_STATES, TICKET_LOOP_STEPS, boundLabel, stepBoundLabel } = await import(
    "../src/archify/ticket-loop.ts"
  );
  const { LIFECYCLE_SOURCE, checkLifecycleSource, renderLifecycleJson } = await import(
    "../scripts/archify.mjs"
  );

  assert.equal(TICKET_LOOP_STEPS.length, 6, "la boucle doit exposer six étapes");
  const stateIds = new Set(TICKET_LOOP_STATES.map((state) => state.id));
  for (const step of TICKET_LOOP_STEPS) {
    assert.ok(step.states.length > 0, `étape sans état SVG : ${step.id}`);
    for (const state of step.states) {
      assert.ok(stateIds.has(state), `état inconnu pour l'étape ${step.id} : ${state}`);
    }
  }

  // AC-2 : les bornes de la table valent les constantes du code. Une borne modifiée d'un côté
  // ou de l'autre rend ce test rouge (canary).
  const constant = (file, name) => {
    const source = readFileSync(join(kit, file), "utf8");
    const match = source.match(new RegExp(`(?:export )?const ${name} = (\\d+);`));
    assert.ok(match, `constante introuvable : ${name}`);
    return Number(match[1]);
  };
  const bounds = TICKET_LOOP_STEPS.filter((step) => step.bound !== null).map((step) => ({
    id: step.id,
    constant: step.bound.constant,
    max: step.bound.max,
    label: boundLabel(step.bound),
  }));
  assert.deepEqual(bounds, [
    {
      id: "gate",
      constant: "MAX_GATE_FIXES",
      max: constant(".t3/workflows/ticket-to-pr.ts", "MAX_GATE_FIXES"),
      label: `max ${constant(".t3/workflows/ticket-to-pr.ts", "MAX_GATE_FIXES")} corrections du gate`,
    },
    {
      id: "verify",
      constant: "MAX_VERIFY_SENDS",
      max: constant("harness/core.ts", "MAX_VERIFY_SENDS"),
      label: `max ${constant("harness/core.ts", "MAX_VERIFY_SENDS")} envois de verify`,
    },
    {
      id: "review",
      constant: "MAX_REVIEW_ROUNDS",
      max: constant(".t3/workflows/ticket-to-pr.ts", "MAX_REVIEW_ROUNDS"),
      label: `max ${constant(".t3/workflows/ticket-to-pr.ts", "MAX_REVIEW_ROUNDS")} tours de review`,
    },
  ]);

  // AC-2/AC-4 : la source *.lifecycle.json est versionnée et toujours générée depuis la table,
  // jamais éditée à la main (un libellé de borne divergent est détecté).
  const committed = readFileSync(join(kit, LIFECYCLE_SOURCE), "utf8");
  assert.equal(
    committed,
    renderLifecycleJson(),
    `source archify désynchronisée de la table ; lancer node site/scripts/archify.mjs --write`,
  );
  const document = JSON.parse(committed);
  for (const step of TICKET_LOOP_STEPS) {
    const label = stepBoundLabel(step);
    if (label === null) continue;
    assert.ok(
      document.nodes.some((node) => node.label.includes(label)),
      `libellé de borne absent des nœuds archify : ${label}`,
    );
    assert.equal(document.steps.find((entry) => entry.id === step.id)?.boundLabel, label);
  }

  // Canary : modifier une borne dans la table change le libellé généré.
  const changed = TICKET_LOOP_STEPS.map((step) =>
    step.id === "gate"
      ? { ...step, bound: { ...step.bound, max: step.bound.max + 1 } }
      : step,
  );
  const regenerated = JSON.parse(renderLifecycleJson({ steps: changed }));
  assert.match(
    regenerated.nodes.find((node) => node.id === "gate").label,
    new RegExp(`max ${bounds[0].max + 1} corrections du gate`),
  );

  // Canary : une source éditée à la main dans un arbre de fixtures est refusée par --check.
  const root = mkdtempSync(join(tmpdir(), "archify-check-"));
  try {
    write(root, LIFECYCLE_SOURCE, `${committed.replace("corrections du gate", "corrections manuelles")}`);
    const errors = checkLifecycleSource(root);
    assert.match(errors.join("\n"), /désynchronisée/);
    const result = spawnSync(process.execPath, [join(kit, "site/scripts/archify.mjs"), "--root", root], {
      encoding: "utf8",
    });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /désynchronisée/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }

  // INV-01 : la table vit côté site et n'importe ni T3 ni le harness.
  const tableSource = readFileSync(join(kit, "site/src/archify/ticket-loop.ts"), "utf8");
  assert.doesNotMatch(tableSource, /from\s+["'](?:\.\.\/)*harness\//);
  assert.doesNotMatch(tableSource, /from\s+["'](?:\.\.\/)*\.t3\//);
});

test("un ADR acte archify au build du site pour les deux schémas Learn (#326)", () => {
  const tokens = [
    "archify",
    "build du site",
    "#325",
    "#326",
    "3.3.5",
    "ARCHIFY_UPDATE_CHECK_DISABLED=1",
    "archify validate",
    "archify export-svg --theme both",
    "sens unique",
  ];
  const adrs = readdirSync(join(kit, "docs/adr"))
    .filter((file) => /archify/i.test(file) && file.endsWith(".md"))
    .map((file) => ({ file, content: readFileSync(join(kit, "docs/adr", file), "utf8") }));
  const adr = adrs.find(({ content }) => tokens.every((token) => content.includes(token)));
  assert.ok(adr, "aucun ADR archify ne couvre les deux schémas Learn");
  const index = readFileSync(join(kit, "docs/adr/README.md"), "utf8");
  assert.ok(index.includes(adr.file), "index des ADR sans l'ADR archify");
});

test("l'island de la boucle expose six étapes, les contrôles clavier et le surlignage SVG (#326)", async () => {
  const { TICKET_LOOP_STATES, TICKET_LOOP_STEPS } = await import("../src/archify/ticket-loop.ts");
  const { decorateArchifySvg, renderFallbackSvg } = await import("../src/archify/svg.ts");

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
  const { LIFECYCLE_SOURCE } = await import("../scripts/archify.mjs");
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
