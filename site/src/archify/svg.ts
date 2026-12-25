// Rendu SVG déterministe de secours et décoration des nœuds archify. En production, le build
// Docker génère `site/src/generated/archify/*.svg` via `archify export-svg --theme both` ;
// ce module garde un SVG statique lisible sans JS (et hors build archify, dev/tests) et marque
// les nœuds par `data-loop-state` pour que l'island surligne les états de chaque étape.
import {
  TICKET_LOOP_STATES,
  TICKET_LOOP_STEPS,
  TICKET_LOOP_TRANSITIONS,
  boundLabel,
  type TicketLoopStep,
} from "./ticket-loop.ts";

const escapeXml = (value: string): string =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

const escapeRegex = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const NODE_POSITIONS: Record<string, { x: number; y: number }> = {
  ticket: { x: 24, y: 44 },
  implement: { x: 184, y: 44 },
  gate: { x: 344, y: 44 },
  verify: { x: 544, y: 44 },
  review: { x: 704, y: 44 },
  pr: { x: 864, y: 44 },
  "gate-fix": { x: 344, y: 184 },
  saved: { x: 704, y: 184 },
};

const NODE_WIDTH = 148;
const NODE_HEIGHT = 76;

/** Décore les éléments d'un SVG archify dont l'id correspond à un état de la table. */
export const decorateArchifySvg = (svg: string, stateIds: readonly string[]): string => {
  let out = svg.replace(/<\?xml[^>]*\?>/g, "").replace(/<!DOCTYPE[^>]*>/g, "").trim();
  for (const id of stateIds) {
    const escaped = escapeRegex(id);
    const ids = `(?:${escaped}|node-${escaped}|state-${escaped})`;
    const attr = `(?:id|data-id|data-node-id|data-state)=["']${ids}["']`;
    const node = new RegExp(`(<[A-Za-z][\\w:-]*\\b[^>]*\\b${attr}[^>]*?)(/?>)`, "g");
    out = out.replace(node, (match, open: string, close: string) =>
      /\bdata-loop-state=/.test(open) ? match : `${open} data-loop-state="${id}"${close}`,
    );
  }
  return out;
};

/** SVG statique de secours : mêmes états et bornes que la table, lisible sans JavaScript. */
export const renderFallbackSvg = (steps: readonly TicketLoopStep[] = TICKET_LOOP_STEPS): string => {
  const bounds = new Map<string, string>();
  for (const step of steps) {
    if (step.bound !== null && step.states.length > 0) bounds.set(step.states[0], boundLabel(step.bound));
  }
  const centers = new Map(
    TICKET_LOOP_STATES.map((state) => {
      const pos = NODE_POSITIONS[state.id] ?? { x: 24, y: 44 };
      return [state.id, { x: pos.x + NODE_WIDTH / 2, y: pos.y + NODE_HEIGHT / 2 }];
    }),
  );
  const edges = TICKET_LOOP_TRANSITIONS.map((transition) => {
    const from = centers.get(transition.from);
    const to = centers.get(transition.to);
    if (from === undefined || to === undefined) return "";
    const midX = (from.x + to.x) / 2;
    const midY = (from.y + to.y) / 2;
    return `<path d="M ${from.x} ${from.y} L ${midX} ${midY} L ${to.x} ${to.y}" marker-end="url(#loop-arrow)" data-edge="${transition.from}-${transition.to}"/>`;
  }).join("\n    ");
  const nodes = TICKET_LOOP_STATES.map((state) => {
    const pos = NODE_POSITIONS[state.id] ?? { x: 24, y: 44 };
    const bound = bounds.get(state.id);
    const lines = bound === undefined ? [state.label] : [state.label, bound];
    const text = lines
      .map(
        (line, index) =>
          `<text x="${pos.x + NODE_WIDTH / 2}" y="${pos.y + 30 + index * 16}" text-anchor="middle" font-size="${index === 0 ? 12 : 10}">${escapeXml(line)}</text>`,
      )
      .join("");
    return `<g data-loop-state="${state.id}" data-node-id="${state.id}">
      <rect x="${pos.x}" y="${pos.y}" width="${NODE_WIDTH}" height="${NODE_HEIGHT}" rx="10" />
      ${text}
    </g>`;
  }).join("\n    ");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1040 300" role="img" aria-labelledby="ticket-loop-svg-title">
  <title id="ticket-loop-svg-title">La boucle d'un ticket, en six étapes bornées</title>
  <defs>
    <marker id="loop-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
      <path d="M 0 0 L 10 5 L 0 10 z" fill="currentColor" />
    </marker>
    <style>
      [data-loop-state] rect { fill: var(--sl-color-bg-nav, #f6f7f9); stroke: currentColor; stroke-width: 1.5; }
      [data-loop-state] text { fill: currentColor; }
      path[data-edge] { fill: none; stroke: currentColor; stroke-width: 1.2; opacity: .65; }
    </style>
  </defs>
  <g>
    ${edges}
  </g>
  <g>
    ${nodes}
  </g>
</svg>`;
};
