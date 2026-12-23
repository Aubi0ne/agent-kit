/**
 * Glance (#372) : projection pure de l'état observé par le tick `dispatch` en snapshot JSON,
 * rendu texte (`just status`), page HTML statique et décision du digest matinal. Aucun accès au
 * store, au réseau ni au processus : le snapshot est écrit par l'adapter, lu par la CLI.
 *
 * Ordre du snapshot : action humaine d'abord (questions, PR, runs en pause/échoués,
 * ready-for-human, agent:failed), puis runs mourants (étape sans activité > 2 h), puis état du
 * dispatch (pause + raison + âge, fraîcheur du dernier tick), puis file par projet (WIP
 * utilisé/max, prêts débloqués vs bloqués).
 */
import { PRIORITY_LOW, STALE_MS, type NotifyMessage, type NotifyPause, type NotifyPr, type NotifyQuestion, type NotifyStep } from "./notify.ts";
import { formatDuration } from "./runs.ts";

export { STALE_MS };

/** Au-delà de 5 min, un snapshot est périmé : la CLI et la page le disent en bandeau. */
export const SNAPSHOT_STALE_MS = 5 * 60_000;

/** Fenêtre locale du digest matinal (heure du serveur) : [07:00, 10:00). */
export const MORNING_START_HOUR = 7;
export const MORNING_END_HOUR = 10;

/** Seuls les runs échoués/arrêtés des dernières 24 h restent en action humaine du Glance. */
export const FAILED_RUN_WINDOW_MS = 24 * 3_600_000;

export interface GlanceRun {
  readonly runId: string;
  readonly workflow: string;
  readonly version?: number;
  readonly title: string;
  readonly project?: string;
  readonly ref?: string;
  readonly status: string;
  readonly detail?: string;
  readonly subjectUrl?: string;
  readonly updatedAt: string;
  readonly steps: ReadonlyArray<NotifyStep>;
}

export interface GlanceQueueTicket {
  readonly ref: string;
  readonly title?: string;
  readonly url?: string;
  readonly blockedBy: ReadonlyArray<string>;
}

export interface GlanceProject {
  readonly name: string;
  readonly wip: number;
  readonly activeRuns: number;
  readonly openAgentPrs: number;
  /** Tickets prêts (y compris bloqués) ; absent = file non lisible ce tick, jamais zéro inventé. */
  readonly ready?: ReadonlyArray<GlanceQueueTicket>;
}

export interface GlanceTicket {
  readonly project: string;
  readonly ref: string;
  readonly title?: string;
  readonly url?: string;
  readonly labeledAt?: string;
}

/** État observé au tick : les mêmes faits que `notify`, plus la file et les tickets escaladés. */
export interface GlanceObserved {
  readonly now: string;
  readonly runs: ReadonlyArray<GlanceRun>;
  readonly questions: ReadonlyArray<NotifyQuestion>;
  readonly prs: ReadonlyArray<NotifyPr>;
  readonly pause?: NotifyPause;
  readonly projects: ReadonlyArray<GlanceProject>;
  readonly readyForHuman?: ReadonlyArray<GlanceTicket>;
  readonly agentFailed?: ReadonlyArray<GlanceTicket>;
  /** Dernier tick de dispatch (ISO) : fraîcheur affichée dans l'état du dispatch. */
  readonly lastTickAt?: string;
}

export interface GlanceQuestionItem {
  readonly runId: string;
  readonly name: string;
  readonly title: string;
  readonly createdAt?: string;
  readonly ageMs: number | null;
  readonly subjectUrl?: string;
}

export interface GlancePrItem {
  readonly project: string;
  readonly number: number;
  readonly title: string;
  readonly url: string;
  readonly isDraft: boolean;
  readonly headSha: string;
  readonly reasons: ReadonlyArray<string>;
}

export interface GlanceRunItem {
  readonly runId: string;
  readonly workflow: string;
  readonly title: string;
  readonly project?: string;
  readonly ref?: string;
  readonly status: string;
  readonly detail?: string;
  readonly updatedAt: string;
  readonly subjectUrl?: string;
}

export interface GlanceDyingRunItem extends GlanceRunItem {
  readonly staleStep: {
    readonly name: string;
    readonly startedAt?: string;
    readonly ageMs: number | null;
  };
}

export interface GlanceTicketItem {
  readonly project: string;
  readonly ref: string;
  readonly title?: string;
  readonly url?: string;
  readonly labeledAt?: string;
}

export interface GlanceHumanActions {
  readonly questions: ReadonlyArray<GlanceQuestionItem>;
  readonly prs: ReadonlyArray<GlancePrItem>;
  readonly pausedRuns: ReadonlyArray<GlanceRunItem>;
  readonly failedRuns: ReadonlyArray<GlanceRunItem>;
  readonly readyForHuman: ReadonlyArray<GlanceTicketItem>;
  readonly agentFailed: ReadonlyArray<GlanceTicketItem>;
}

export interface GlancePauseState {
  readonly reason: string;
  readonly at?: string;
  readonly ageMs: number | null;
}

export interface GlanceDispatchState {
  readonly pause?: GlancePauseState;
  readonly lastTickAt?: string;
  readonly lastTickAgeMs: number | null;
}

export interface GlanceProjectQueue {
  readonly project: string;
  readonly wip: { readonly used: number; readonly max: number };
  readonly activeRuns: number;
  readonly ready: { readonly unblocked: number; readonly blocked: number } | null;
}

export interface GlanceSnapshot {
  readonly version: 1;
  readonly generatedAt: string;
  readonly humanActions: GlanceHumanActions;
  readonly dyingRuns: ReadonlyArray<GlanceDyingRunItem>;
  readonly dispatch: GlanceDispatchState;
  readonly queue: ReadonlyArray<GlanceProjectQueue>;
  /** Runs `running`/`waiting` observés : condition du digest matinal avec l'action en attente. */
  readonly activeRuns: number;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export const isGlanceSnapshot = (value: unknown): value is GlanceSnapshot => {
  if (!isRecord(value)) return false;
  return (
    value.version === 1 &&
    typeof value.generatedAt === "string" &&
    isRecord(value.humanActions) &&
    Array.isArray(value.dyingRuns) &&
    isRecord(value.dispatch) &&
    Array.isArray(value.queue) &&
    typeof value.activeRuns === "number"
  );
};

const ageMs = (value: string | undefined, nowMs: number): number | null => {
  if (value === undefined || !Number.isFinite(nowMs)) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? Math.max(0, nowMs - parsed) : null;
};

/** Âge du dernier tick recalculé au rendu depuis `lastTickAt` : jamais figé à la projection. */
const lastTickAgeMs = (snapshot: GlanceSnapshot, nowMs: number): number | null => {
  if (snapshot.dispatch.lastTickAt === undefined) return snapshot.dispatch.lastTickAgeMs;
  const parsed = Date.parse(snapshot.dispatch.lastTickAt);
  return Number.isFinite(parsed) && Number.isFinite(nowMs) ? Math.max(0, nowMs - parsed) : null;
};

const runItem = (run: GlanceRun): GlanceRunItem => ({
  runId: run.runId,
  workflow: run.workflow,
  title: run.title,
  ...(run.project === undefined ? {} : { project: run.project }),
  ...(run.ref === undefined ? {} : { ref: run.ref }),
  status: run.status,
  ...(run.detail === undefined ? {} : { detail: run.detail }),
  updatedAt: run.updatedAt,
  ...(run.subjectUrl === undefined ? {} : { subjectUrl: run.subjectUrl }),
});

const ticketItem = (ticket: GlanceTicket): GlanceTicketItem => ({
  project: ticket.project,
  ref: ticket.ref,
  ...(ticket.title === undefined ? {} : { title: ticket.title }),
  ...(ticket.url === undefined ? {} : { url: ticket.url }),
  ...(ticket.labeledAt === undefined ? {} : { labeledAt: ticket.labeledAt }),
});

/** Projection pure de l'état observé en snapshot ordonné. */
export const projectGlance = (observed: GlanceObserved): GlanceSnapshot => {
  const nowMs = Date.parse(observed.now);
  const questions: Array<GlanceQuestionItem> = observed.questions.map((question) => ({
    runId: question.runId,
    name: question.name,
    title: question.title,
    ...(question.createdAt === undefined ? {} : { createdAt: question.createdAt }),
    ageMs: ageMs(question.createdAt, nowMs),
    ...(question.subjectUrl === undefined ? {} : { subjectUrl: question.subjectUrl }),
  }));
  const prs: Array<GlancePrItem> = observed.prs.map((pr) => ({
    project: pr.project,
    number: pr.number,
    title: pr.title,
    url: pr.url,
    isDraft: pr.isDraft,
    headSha: pr.headSha,
    reasons: [...pr.reasons],
  }));
  const pausedRuns = observed.runs.filter((run) => run.status === "paused").map(runItem);
  const failedRuns = observed.runs
    .filter((run) => run.status === "failed" || run.status === "stopped")
    .map(runItem);

  const dyingRuns: Array<GlanceDyingRunItem> = [];
  for (const run of observed.runs) {
    if (run.status !== "running" && run.status !== "waiting") continue;
    for (const step of run.steps) {
      if (step.status !== "running" || step.kind === "ask" || step.kind === "queue") continue;
      const startedAt = step.startedAt ?? run.updatedAt;
      const age = ageMs(startedAt, nowMs);
      if (age === null || age <= STALE_MS) continue;
      dyingRuns.push({
        ...runItem(run),
        staleStep: {
          name: step.name,
          ...(step.startedAt === undefined ? {} : { startedAt: step.startedAt }),
          ageMs: age,
        },
      });
      break;
    }
  }

  const queue: Array<GlanceProjectQueue> = observed.projects.map((project) => ({
    project: project.name,
    wip: { used: project.activeRuns + project.openAgentPrs, max: project.wip },
    activeRuns: project.activeRuns,
    ready:
      project.ready === undefined
        ? null
        : {
            unblocked: project.ready.filter((ticket) => ticket.blockedBy.length === 0).length,
            blocked: project.ready.filter((ticket) => ticket.blockedBy.length > 0).length,
          },
  }));

  return {
    version: 1,
    generatedAt: observed.now,
    humanActions: {
      questions,
      prs,
      pausedRuns,
      failedRuns,
      readyForHuman: (observed.readyForHuman ?? []).map(ticketItem),
      agentFailed: (observed.agentFailed ?? []).map(ticketItem),
    },
    dyingRuns,
    dispatch: {
      ...(observed.pause === undefined
        ? {}
        : {
            pause: {
              reason: observed.pause.reason,
              ...(observed.pause.at === undefined ? {} : { at: observed.pause.at }),
              ageMs: ageMs(observed.pause.at, nowMs),
            },
          }),
      ...(observed.lastTickAt === undefined ? {} : { lastTickAt: observed.lastTickAt }),
      lastTickAgeMs: ageMs(observed.lastTickAt, nowMs),
    },
    queue,
    activeRuns: observed.runs.filter((run) => run.status === "running" || run.status === "waiting").length,
  };
};

export interface Freshness {
  readonly state: "fresh" | "stale" | "missing";
  readonly text: string;
}

/** Fraîcheur du snapshot à `nowMs` ; un problème de lecture (illisible) reste un bandeau explicite. */
export const snapshotFreshness = (
  snapshot: GlanceSnapshot | undefined,
  nowMs: number,
  problem?: string,
): Freshness => {
  if (problem !== undefined) return { state: "missing", text: `Illisible — ${problem}` };
  if (snapshot === undefined) {
    return { state: "missing", text: "Absent — aucun tick dispatch n'a encore écrit status.json" };
  }
  const generated = Date.parse(snapshot.generatedAt);
  if (!Number.isFinite(generated)) {
    return { state: "missing", text: `Illisible — generatedAt invalide (${snapshot.generatedAt})` };
  }
  const age = Math.max(0, nowMs - generated);
  if (age > SNAPSHOT_STALE_MS) {
    return {
      state: "stale",
      text: `Périmé — généré il y a ${formatDuration(age)} (${snapshot.generatedAt})`,
    };
  }
  return {
    state: "fresh",
    text: `Frais — généré il y a ${formatDuration(age)} (${snapshot.generatedAt})`,
  };
};

/** Bandeau texte : absent, illisible ou périmé ; `undefined` quand le snapshot est frais. */
export const snapshotBanner = (
  snapshot: GlanceSnapshot | undefined,
  nowMs: number,
  problem?: string,
): string | undefined => {
  if (problem !== undefined) return `⚠ SNAPSHOT GLANCE ILLISIBLE — ${problem}`;
  if (snapshot === undefined) {
    return "⚠ SNAPSHOT GLANCE ABSENT — aucun tick dispatch n'a encore écrit status.json";
  }
  const freshness = snapshotFreshness(snapshot, nowMs);
  if (freshness.state === "fresh") return undefined;
  if (freshness.state === "missing") return `⚠ SNAPSHOT GLANCE ILLISIBLE — ${freshness.text}`;
  const generated = Date.parse(snapshot.generatedAt);
  return `⚠ SNAPSHOT GLANCE PÉRIMÉ — généré il y a ${formatDuration(Math.max(0, nowMs - generated))} (${snapshot.generatedAt})`;
};

export interface RenderOptions {
  readonly now?: number;
  readonly problem?: string;
}

const listOrNone = (lines: Array<string>, items: ReadonlyArray<string>): void => {
  if (items.length === 0) lines.push("    aucune");
  else for (const item of items) lines.push(`    - ${item}`);
};

const runSummary = (run: GlanceRunItem): string => {
  const detail = run.detail === undefined || run.detail === "" ? "" : ` : ${run.detail}`;
  return `run ${run.runId} « ${run.title} » (${run.status})${detail}`;
};

const ticketSummary = (ticket: GlanceTicketItem): string =>
  `${ticket.project} ${ticket.ref}${ticket.title === undefined ? "" : ` « ${ticket.title} »`}${ticket.url === undefined ? "" : ` — ${ticket.url}`}`;

/** Rendu texte du Glance, sections dans l'ordre du snapshot ; bandeau en tête si absent/périmé. */
export const renderGlanceText = (snapshot: GlanceSnapshot | undefined, options: RenderOptions = {}): string => {
  const nowMs = options.now ?? Date.now();
  const banner = snapshotBanner(snapshot, nowMs, options.problem);
  if (snapshot === undefined || options.problem !== undefined) {
    return `${banner ?? "⚠ SNAPSHOT GLANCE ABSENT"}\n`;
  }
  const generated = Date.parse(snapshot.generatedAt);
  const age = Number.isFinite(generated) ? Math.max(0, nowMs - generated) : null;
  const lines: Array<string> = [];
  if (banner !== undefined) lines.push(banner);
  lines.push(`Glance — généré ${snapshot.generatedAt}${age === null ? "" : ` (il y a ${formatDuration(age)})`}`);

  const actions = snapshot.humanActions;
  lines.push("Action humaine :");
  lines.push(`  Questions ouvertes (${actions.questions.length}) :`);
  listOrNone(
    lines,
    actions.questions.map((question) => {
      const since = question.ageMs === null ? "" : ` (depuis ${formatDuration(question.ageMs)})`;
      return `run ${question.runId} · « ${question.title} » — question ${question.name}${since}`;
    }),
  );
  lines.push(`  PR en attente (${actions.prs.length}) :`);
  listOrNone(
    lines,
    actions.prs.flatMap((pr) => {
      const state = pr.isDraft ? "brouillon" : "prête";
      const head = `${pr.project} #${String(pr.number)} « ${pr.title} » (${state}) — ${pr.url}`;
      return pr.reasons.length === 0 ? [head] : [head, `      raisons : ${pr.reasons.join(" ; ")}`];
    }),
  );
  lines.push(`  Runs en pause (${actions.pausedRuns.length}) :`);
  listOrNone(lines, actions.pausedRuns.map(runSummary));
  lines.push(`  Runs échoués (${actions.failedRuns.length}) :`);
  listOrNone(lines, actions.failedRuns.map(runSummary));
  lines.push(`  ready-for-human (${actions.readyForHuman.length}) :`);
  listOrNone(lines, actions.readyForHuman.map(ticketSummary));
  lines.push(`  agent:failed (${actions.agentFailed.length}) :`);
  listOrNone(lines, actions.agentFailed.map(ticketSummary));

  lines.push(`Runs mourants (${snapshot.dyingRuns.length}) :`);
  if (snapshot.dyingRuns.length === 0) lines.push("  aucun");
  else {
    for (const run of snapshot.dyingRuns) {
      const ageText = run.staleStep.ageMs === null ? "âge inconnu" : `depuis ${formatDuration(run.staleStep.ageMs)}`;
      lines.push(`  - run ${run.runId} « ${run.title} » — étape ${run.staleStep.name} sans activité ${ageText}`);
    }
  }

  lines.push("Dispatch :");
  if (snapshot.dispatch.pause === undefined) lines.push("  actif");
  else {
    const pause = snapshot.dispatch.pause;
    const ageText = pause.ageMs === null ? "date inconnue" : `depuis ${formatDuration(pause.ageMs)}`;
    lines.push(`  pause : ${pause.reason} (${ageText})`);
  }
  const tickAgeValue = lastTickAgeMs(snapshot, nowMs);
  const tickAge =
    tickAgeValue === null ? "" : ` (il y a ${formatDuration(tickAgeValue)})`;
  lines.push(`  dernier tick : ${snapshot.dispatch.lastTickAt ?? "inconnu"}${tickAge}`);
  lines.push(`  runs actifs : ${String(snapshot.activeRuns)}`);

  lines.push("File par projet :");
  if (snapshot.queue.length === 0) lines.push("  aucun projet");
  else {
    for (const project of snapshot.queue) {
      const ready =
        project.ready === null
          ? "prêts non lus"
          : `prêts ${String(project.ready.unblocked)} débloqué(s), ${String(project.ready.blocked)} bloqué(s)`;
      lines.push(
        `  - ${project.project} : WIP ${String(project.wip.used)}/${String(project.wip.max)} ; ${ready} ; ${String(project.activeRuns)} run(s) actif(s)`,
      );
    }
  }
  return `${lines.join("\n")}\n`;
};

const escapeHtml = (value: string): string =>
  value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

const safeHref = (value: string | undefined): string | undefined => {
  if (value === undefined) return undefined;
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? value : undefined;
  } catch {
    return undefined;
  }
};

const anchor = (href: string | undefined, label: string): string => {
  const safe = safeHref(href);
  const text = escapeHtml(label);
  return safe === undefined ? text : `<a href="${escapeHtml(safe)}">${text}</a>`;
};

const runAnchor = (t3BaseUrl: string | undefined, runId: string, label = runId): string => {
  const base = safeHref(t3BaseUrl);
  if (base === undefined) return escapeHtml(label);
  const href = `${base.replace(/\/+$/, "")}/workflows?run=${encodeURIComponent(runId)}`;
  return anchor(href, label);
};

export interface HtmlOptions extends RenderOptions {
  /** Base de l'UI T3 pour les liens profonds des runs (`https://t3.exemple`). */
  readonly t3BaseUrl?: string;
}

/** Page Glance statique, un seul fichier, sans dépendance ni script ni ressource externe. */
export const renderGlanceHtml = (snapshot: GlanceSnapshot | undefined, options: HtmlOptions = {}): string => {
  const nowMs = options.now ?? Date.now();
  const freshness = snapshotFreshness(snapshot, nowMs, options.problem);
  const banner = `<header class="banner ${freshness.state}" data-freshness="${freshness.state}">${escapeHtml(freshness.text)}</header>`;
  const sections: Array<string> = [];
  if (snapshot !== undefined && options.problem === undefined) {
    const t3 = options.t3BaseUrl;
    const actions = snapshot.humanActions;
    const items = (entries: ReadonlyArray<string>): string =>
      entries.length === 0 ? "<p class=\"empty\">aucune</p>" : `<ul>${entries.map((entry) => `<li>${entry}</li>`).join("")}</ul>`;
    const runLine = (run: GlanceRunItem): string =>
      `${runAnchor(t3, run.runId)} « ${escapeHtml(run.title)} » (${escapeHtml(run.status)})${
        run.detail === undefined || run.detail === "" ? "" : ` : ${escapeHtml(run.detail)}`
      }`;
    const ticketLine = (ticket: GlanceTicketItem): string =>
      `${escapeHtml(ticket.project)} ${escapeHtml(ticket.ref)}${
        ticket.title === undefined ? "" : ` « ${escapeHtml(ticket.title)} »`
      }${ticket.url === undefined ? "" : ` — ${anchor(ticket.url, ticket.url)}`}`;

    sections.push(`<section id="human-actions"><h2>Action humaine</h2>
<h3>Questions ouvertes (${String(actions.questions.length)})</h3>
${items(
  actions.questions.map(
    (question) =>
      `${runAnchor(t3, question.runId)} · « ${escapeHtml(question.title)} » — question ${escapeHtml(question.name)}${
        question.ageMs === null ? "" : ` (depuis ${escapeHtml(formatDuration(question.ageMs))})`
      }`,
  ),
)}
<h3>PR en attente (${String(actions.prs.length)})</h3>
${items(
  actions.prs.map(
    (pr) =>
      `${anchor(pr.url, `#${String(pr.number)}`)} ${escapeHtml(pr.project)} « ${escapeHtml(pr.title)} » (${pr.isDraft ? "brouillon" : "prête"})${
        pr.reasons.length === 0 ? "" : `<br><small>raisons : ${pr.reasons.map(escapeHtml).join(" ; ")}</small>`
      }`,
  ),
)}
<h3>Runs en pause (${String(actions.pausedRuns.length)})</h3>
${items(actions.pausedRuns.map(runLine))}
<h3>Runs échoués (${String(actions.failedRuns.length)})</h3>
${items(actions.failedRuns.map(runLine))}
<h3>ready-for-human (${String(actions.readyForHuman.length)})</h3>
${items(actions.readyForHuman.map(ticketLine))}
<h3>agent:failed (${String(actions.agentFailed.length)})</h3>
${items(actions.agentFailed.map(ticketLine))}
</section>`);

    sections.push(`<section id="dying-runs"><h2>Runs mourants (${String(snapshot.dyingRuns.length)})</h2>
${items(
  snapshot.dyingRuns.map(
    (run) =>
      `${runAnchor(t3, run.runId)} « ${escapeHtml(run.title)} » — étape ${escapeHtml(run.staleStep.name)} sans activité ${
        run.staleStep.ageMs === null ? "âge inconnu" : `depuis ${escapeHtml(formatDuration(run.staleStep.ageMs))}`
      }`,
  ),
)}
</section>`);

    const pause = snapshot.dispatch.pause;
    const renderedTickAge = lastTickAgeMs(snapshot, nowMs);
    sections.push(`<section id="dispatch"><h2>Dispatch</h2>
<p>${pause === undefined ? "actif" : `pause : ${escapeHtml(pause.reason)} (${pause.ageMs === null ? "date inconnue" : `depuis ${escapeHtml(formatDuration(pause.ageMs))}`})`}</p>
<p>dernier tick : ${escapeHtml(snapshot.dispatch.lastTickAt ?? "inconnu")}${
      renderedTickAge === null ? "" : ` (il y a ${escapeHtml(formatDuration(renderedTickAge))})`
    }</p>
<p>runs actifs : ${String(snapshot.activeRuns)}</p>
</section>`);

    sections.push(`<section id="queue"><h2>File par projet</h2>
${
  snapshot.queue.length === 0
    ? "<p class=\"empty\">aucun projet</p>"
    : `<ul>${snapshot.queue
        .map(
          (project) =>
            `<li><strong>${escapeHtml(project.project)}</strong> — WIP ${String(project.wip.used)}/${String(project.wip.max)} ; ${
              project.ready === null
                ? "prêts non lus"
                : `prêts ${String(project.ready.unblocked)} débloqué(s), ${String(project.ready.blocked)} bloqué(s)`
            } ; ${String(project.activeRuns)} run(s) actif(s)</li>`,
        )
        .join("")}</ul>`
}
</section>`);
  }

  return `<!DOCTYPE html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Glance — état des agents</title>
<style>
:root { color-scheme: light dark; }
body { font-family: system-ui, sans-serif; margin: 0; padding: 1rem; line-height: 1.4; }
main { max-width: 52rem; margin: 0 auto; }
.banner { padding: .6rem .8rem; border-radius: .4rem; font-weight: 600; margin-bottom: 1rem; }
.banner.fresh { background: #d7f5df; color: #12451f; }
.banner.stale { background: #ffe2b3; color: #5c3300; }
.banner.missing { background: #ffd6d6; color: #5c0000; }
section { margin: 1.2rem 0; }
h1 { font-size: 1.4rem; }
h2 { font-size: 1.15rem; }
h3 { font-size: 1rem; margin-bottom: .2rem; }
ul { margin-top: .2rem; padding-left: 1.2rem; }
.empty { opacity: .7; }
@media (prefers-color-scheme: dark) {
  .banner.fresh { background: #173d22; color: #b8f5c8; }
  .banner.stale { background: #4d3300; color: #ffdfb0; }
  .banner.missing { background: #4d1414; color: #ffc4c4; }
}
</style>
</head>
<body>
<main>
<h1>Glance</h1>
${banner}
${sections.join("\n")}
</main>
</body>
</html>
`;
};

/** Clé locale du digest d'un jour (`AAAA-MM-JJ`, heure du serveur). */
export const morningDigestKey = (now: Date): string =>
  `digest:morning:${String(now.getFullYear())}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;

/**
 * Digest matinal conditionnel (#372, AC-5) : au plus une notification `Priority: low` par matin
 * (clé journalisée), seulement s'il reste une action humaine (ou un run mourant) ou des runs
 * actifs ; rien hors de la fenêtre du matin ni quand tout est calme.
 */
export const morningDigest = (
  snapshot: GlanceSnapshot,
  sent: Readonly<Record<string, string>>,
  now: Date | string,
): NotifyMessage | undefined => {
  const date = now instanceof Date ? now : new Date(now);
  if (!Number.isFinite(date.getTime())) return undefined;
  const hour = date.getHours();
  if (hour < MORNING_START_HOUR || hour >= MORNING_END_HOUR) return undefined;
  const key = morningDigestKey(date);
  if (sent[key] !== undefined) return undefined;
  const actions = snapshot.humanActions;
  const counts = {
    questions: actions.questions.length,
    prs: actions.prs.length,
    pausedRuns: actions.pausedRuns.length,
    failedRuns: actions.failedRuns.length,
    readyForHuman: actions.readyForHuman.length,
    agentFailed: actions.agentFailed.length,
  };
  const pending = Object.values(counts).reduce((sum, count) => sum + count, 0) + snapshot.dyingRuns.length;
  const active = snapshot.activeRuns;
  if (pending === 0 && active === 0) return undefined;
  const body = [
    `Action humaine : ${String(counts.questions)} question(s), ${String(counts.prs)} PR, ${String(counts.pausedRuns)} run(s) en pause, ${String(counts.failedRuns)} run(s) échoué(s), ${String(counts.readyForHuman)} ready-for-human, ${String(counts.agentFailed)} agent:failed, ${String(snapshot.dyingRuns.length)} run(s) mourant(s).`,
    `Runs actifs : ${String(active)}.`,
    ...(snapshot.dispatch.pause === undefined ? [] : [`Dispatch en pause : ${snapshot.dispatch.pause.reason}`]),
    "Action : just status (ou la page Glance).",
  ];
  return {
    key,
    title: `Glance matin — ${String(pending)} action(s) humaine(s), ${String(active)} run(s) actif(s)`,
    body: body.join("\n"),
    tags: ["sunrise"],
    priority: PRIORITY_LOW,
  };
};
