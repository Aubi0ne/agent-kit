/**
 * Projection pure des runs lus dans le store T3 (`t3 workflow list/show --json`, via l'adapter
 * `.t3/workflows/lib/t3-cli.ts`) : aucun accès au store, au réseau ni au processus. L'adapter
 * enrichit les étapes d'agent du modèle réellement exécuté (`modelActual`, lu sur le thread) ;
 * le modèle demandé vient du routage passé en option. Tout ce qui n'est pas mesuré vaut
 * `unmeasured`, jamais `0` (#287).
 */

export const UNMEASURED = "unmeasured";

/** Forme brute d'un run du store (une entrée de `workflow list --json`). */
export interface RawRun {
  readonly runId?: string;
  readonly workflow?: string;
  readonly version?: number;
  readonly title?: string;
  readonly status?: string;
  readonly detail?: string | null;
  readonly result?: unknown;
  readonly tags?: ReadonlyArray<string>;
  readonly subject?: { readonly url?: string; readonly key?: string; readonly address?: { readonly url?: string } };
  readonly startedAt?: string;
  readonly updatedAt?: string;
  readonly endedAt?: string | null;
  readonly [key: string]: unknown;
}

/** Forme brute d'une étape (`workflow show --json`, champ `steps`). */
export interface RawRunStep {
  readonly name?: string;
  readonly kind?: string;
  readonly status?: string;
  readonly attempts?: number;
  readonly detail?: string | null;
  readonly threadId?: string | null;
  readonly environmentId?: string | null;
  readonly result?: unknown;
  readonly said?: string | null;
  readonly startedAt?: string;
  readonly endedAt?: string | null;
  /** Posé par l'adapter : modèle lu sur le thread de l'étape, absent = non mesuré. */
  readonly modelActual?: string;
  readonly [key: string]: unknown;
}

/** Détail d'un run (`workflow show --json`) : le run et ses étapes dans l'ordre. */
export interface RawRunDetail {
  readonly run: RawRun;
  readonly steps: ReadonlyArray<RawRunStep>;
}

/**
 * Champs toujours présents dans le contrat du store (vérifié sur 500 runs réels ; `tags` et
 * `subject` sont optionnels). Le contrôle échoue si l'un d'eux disparaît du contrat de l'adapter.
 */
export const EXPECTED_RUN_FIELDS: ReadonlyArray<string> = [
  "runId",
  "workflow",
  "version",
  "title",
  "status",
  "detail",
  "result",
  "startedAt",
  "updatedAt",
  "endedAt",
];

export const EXPECTED_STEP_FIELDS: ReadonlyArray<string> = [
  "name",
  "kind",
  "status",
  "attempts",
  "detail",
  "threadId",
  "environmentId",
  "result",
  "said",
  "startedAt",
  "endedAt",
];

/** Champs attendus absents d'un objet brut du store (présence de la clé, valeur libre). */
export const schemaGaps = (value: unknown, fields: ReadonlyArray<string>): ReadonlyArray<string> => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return [...fields];
  const record = value as Record<string, unknown>;
  return fields.filter((field) => !(field in record));
};

/**
 * Objet d'un résultat du store. Les runs anciens portent certains résultats (dont `resolve`)
 * en chaîne JSON sérialisée : décodage avant lecture, jamais d'exception sur les autres chaînes
 * (URL de PR, chemin, verdict scalaire), qui ne sont pas des objets.
 */
const record = (value: unknown): Record<string, unknown> | undefined => {
  let parsed: unknown = value;
  if (typeof value === "string") {
    try {
      parsed = JSON.parse(value) as unknown;
    } catch {
      return undefined;
    }
  }
  return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
    ? (parsed as Record<string, unknown>)
    : undefined;
};

const text = (value: unknown): string | undefined => (typeof value === "string" && value !== "" ? value : undefined);

const epoch = (value: string | null | undefined): number | undefined => {
  if (value === null || value === undefined) return undefined;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? undefined : parsed;
};

const spanMs = (startedAt: string | undefined, endedAt: string | null | undefined, now: number): number | null => {
  const start = epoch(startedAt);
  if (start === undefined) return null;
  const end = epoch(endedAt) ?? now;
  return Math.max(0, end - start);
};

/** Durée lisible (`5s`, `1m30s`, `1h05m`, `2j03h`) ; `null` = non mesurée, jamais `0`. */
export const formatDuration = (ms: number | null | undefined): string => {
  if (ms === null || ms === undefined) return UNMEASURED;
  const totalSeconds = Math.floor(ms / 1_000);
  const days = Math.floor(totalSeconds / 86_400);
  const hours = Math.floor((totalSeconds % 86_400) / 3_600);
  const minutes = Math.floor((totalSeconds % 3_600) / 60);
  const seconds = totalSeconds % 60;
  if (days > 0) return `${days}j${String(hours).padStart(2, "0")}h`;
  if (hours > 0) return `${hours}h${String(minutes).padStart(2, "0")}m`;
  if (minutes > 0) return `${minutes}m${String(seconds).padStart(2, "0")}s`;
  return `${seconds}s`;
};

const SINCE_UNITS: Readonly<Record<string, number>> = {
  s: 1_000,
  m: 60_000,
  h: 3_600_000,
  d: 86_400_000,
  w: 604_800_000,
};

/** Borne basse d'une période relative (`7d`, `24h`, `30m`, `2w` ; nombre nu = jours). */
export const parseSince = (duration: string, now: number = Date.now()): number => {
  const match = /^(\d+(?:\.\d+)?)([smhdw])?$/.exec(duration.trim());
  if (match?.[1] === undefined) throw new Error(`durée invalide : « ${duration} » (ex. 7d, 24h, 30m)`);
  const unit = SINCE_UNITS[match[2] ?? "d"] as number;
  return now - Number(match[1]) * unit;
};

/** Scalaire d'une chaîne JSON tronquée par le store (les premiers champs restent lisibles). */
const truncatedField = (raw: string, field: string): string | undefined => {
  const match = new RegExp(`"${field}"\\s*:\\s*"((?:[^"\\\\]|\\\\.)*)"`).exec(raw)?.[1];
  if (match === undefined) return undefined;
  try {
    return JSON.parse(`"${match}"`) as string;
  } catch {
    return match;
  }
};

/**
 * Valeur de l'étape `resolve` (`result.value`), celle qui porte l'issue d'origine. Les runs
 * anciens sérialisent ce résultat en chaîne, tronquée à 8000 caractères après le corps du
 * ticket : `ticketUrl` et `name` précèdent ce corps, ils se lisent encore dans la chaîne.
 */
const resolveValue = (steps: ReadonlyArray<RawRunStep>): Record<string, unknown> | undefined => {
  const resolved = steps.find((step) => step.name === "resolve");
  const result = record(resolved?.result);
  if (result !== undefined) return record(result["value"]) ?? result;
  if (typeof resolved?.result !== "string") return undefined;
  const raw = resolved.result;
  const name = truncatedField(raw, "name");
  const ticketFile = truncatedField(raw, "ticketFile");
  const ticketUrl = truncatedField(raw, "ticketUrl");
  const sandboxRequired = /"sandbox"\s*:\s*\{[^}]*"required"\s*:\s*(true|false)/.exec(raw)?.[1];
  return {
    ...(name !== undefined ? { name } : {}),
    ...(ticketFile !== undefined ? { ticketFile } : {}),
    ...(ticketUrl !== undefined ? { ticketUrl } : {}),
    ...(sandboxRequired !== undefined ? { sandbox: { required: sandboxRequired === "true" } } : {}),
  };
};

const stepResult = (steps: ReadonlyArray<RawRunStep>, name: string): Record<string, unknown> | undefined =>
  record(steps.find((step) => step.name === name)?.result);

const isPrUrl = (url: string | undefined): boolean => url !== undefined && /\/(?:pull|merge_requests)\/\d+/.test(url);

/** Issue d'origine : `resolve.result.value.ticketUrl` d'abord (le `subject` est écrasé par la PR en fin de run). */
const issueUrlOf = (run: RawRun, steps: ReadonlyArray<RawRunStep>): string | undefined => {
  const resolved = text(resolveValue(steps)?.["ticketUrl"]);
  if (resolved !== undefined) return resolved;
  const subject = run.subject?.url ?? run.subject?.key ?? run.subject?.address?.url;
  return subject !== undefined && !isPrUrl(subject) ? subject : undefined;
};

/** PR : résultat du run, résultat de `push-and-pr`, puis la branche reste la trace (`branch`). */
const prUrlOf = (run: RawRun, steps: ReadonlyArray<RawRunStep>): string | undefined => {
  const result = record(run.result);
  const fromRun = text(result?.["pr"]) ?? text(result?.["prUrl"]) ?? text(result?.["url"]);
  if (fromRun !== undefined) return fromRun;
  const pushed = steps.find((step) => step.name === "push-and-pr");
  const fromStep = text(pushed?.result) ?? text(record(pushed?.result)?.["pr"]) ?? text(record(pushed?.result)?.["url"]);
  if (fromStep !== undefined) return fromStep;
  const subject = run.subject?.url ?? run.subject?.key ?? run.subject?.address?.url;
  return subject !== undefined && isPrUrl(subject) ? subject : undefined;
};

const branchOf = (run: RawRun, steps: ReadonlyArray<RawRunStep>): string | undefined =>
  text(record(run.result)?.["branch"]) ??
  text(stepResult(steps, "worktree")?.["branch"]) ??
  text(record(stepResult(steps, "worktree")?.["cage"])?.["branch"]);

const projectOf = (run: RawRun, steps: ReadonlyArray<RawRunStep>): string | undefined => {
  const resolved = text(resolveValue(steps)?.["name"]);
  if (resolved !== undefined) return resolved;
  const tag = (run.tags ?? []).find((candidate) => candidate !== run.workflow);
  if (tag !== undefined) return tag;
  const queued = /^ticket-to-pr\s+([^/\s]+)\//.exec(run.title ?? "")?.[1];
  return queued;
};

/** Projet d'un run lu par l'adapter (même lecture que la projection) ; `undefined` = jamais inventé. */
export const projectOfRun = projectOf;

/**
 * Référence du ticket d'un run `ticket-to-pr` (#315) : titre en file (`ticket-to-pr <projet>/<ref>`,
 * suffixe de rejeu `~n` retiré), puis `resolve.ticketFile` (la référence stable du port ticket),
 * puis le numéro d'issue du `ticketUrl`/`subject` — jamais le numéro d'une PR, qui écrase le sujet
 * en fin de run. `undefined` quand rien ne la prouve : le dispatch ne lance pas à l'aveugle, mais
 * il n'invente pas de référence non plus.
 */
export const ticketRefOf = (run: RawRun, steps: ReadonlyArray<RawRunStep>): string | undefined => {
  const queued = /^ticket-to-pr\s+[^/\s]+\/(.+)$/.exec((run.title ?? "").trim())?.[1]?.trim().replace(/~\d+$/, "");
  if (queued !== undefined && queued !== "") return queued;
  if (run.workflow !== undefined && run.workflow !== "ticket-to-pr") return undefined;
  const resolved = resolveValue(steps);
  const ticketFile = text(resolved?.["ticketFile"]);
  if (ticketFile !== undefined) return ticketFile;
  const subject = run.subject?.url ?? run.subject?.key ?? run.subject?.address?.url;
  const candidates = [text(resolved?.["ticketUrl"]), subject !== undefined && !isPrUrl(subject) ? subject : undefined];
  for (const url of candidates) {
    const number = /\/(?:issues)\/(\d+)\b/.exec(url ?? "")?.[1];
    if (number !== undefined) return `#${number}`;
  }
  return undefined;
};

const sessionIdOf = (step: RawRunStep): string | undefined => {
  const result = record(step.result);
  return text(result?.["sessionId"]) ?? text(record(result?.["value"])?.["sessionId"]);
};

/**
 * Rôle de routage d'une étape d'agent, par son nom (`implement/try` → implement,
 * `verify/implement/1/try` → verify, `verify-ui/implement/1/try` → verify-ui,
 * `blast-radius-agent/try` → review). Autre chose = pas de rôle.
 */
export const stepRole = (name: string | undefined): string | undefined => {
  const first = (name ?? "").split("/")[0];
  if (first === "implement") return "implement";
  if (first === "verify") return "verify";
  if (first === "verify-ui") return "verify-ui";
  if (first === "review" || first === "blast-radius-agent") return "review";
  if (first === "design-review" || first === "design") return "design-review";
  return undefined;
};

export interface ProjectedStep {
  readonly name: string;
  readonly kind: string;
  readonly status: string;
  readonly attempts: number;
  readonly detail: string | null;
  readonly startedAt?: string;
  readonly endedAt?: string | null;
  readonly durationMs: number | null;
  readonly threadId: string | null;
  readonly sessionId?: string;
  readonly modelRequested: string;
  readonly modelActual: string;
}

export interface RunTimeline {
  readonly runId: string;
  readonly workflow: string;
  readonly version?: number;
  readonly title?: string;
  readonly status: string;
  readonly detail: string | null;
  readonly project?: string;
  readonly startedAt?: string;
  readonly endedAt?: string | null;
  readonly durationMs: number | null;
  readonly issueUrl?: string;
  readonly prUrl?: string;
  readonly branch?: string;
  /** `cage` quand le run est sandboxé (résolution, clone ou session d'Exécuteur), sinon `host`. */
  readonly mode: "host" | "cage";
  readonly steps: ReadonlyArray<ProjectedStep>;
}

export interface ProjectionOptions {
  readonly now?: number;
  /** Modèle demandé par rôle (routage du Home), déjà rendu en chaîne (`provider/modèle` ou modèle nu). */
  readonly modelsByRole?: Readonly<Partial<Record<string, string>>>;
}

const projectStep = (step: RawRunStep, now: number, modelsByRole: ProjectionOptions["modelsByRole"]): ProjectedStep => {
  const result = record(step.result);
  const role = stepRole(step.name);
  const requested =
    text(result?.["modelRequested"]) ??
    text(result?.["requestedModel"]) ??
    (role !== undefined ? modelsByRole?.[role] : undefined) ??
    UNMEASURED;
  const actual =
    text(step.modelActual) ?? text(result?.["modelActual"]) ?? text(result?.["model"]) ?? UNMEASURED;
  return {
    name: step.name ?? "",
    kind: step.kind ?? "",
    status: step.status ?? "",
    attempts: typeof step.attempts === "number" ? step.attempts : 0,
    detail: step.detail ?? null,
    ...(step.startedAt !== undefined ? { startedAt: step.startedAt } : {}),
    ...(step.endedAt !== undefined ? { endedAt: step.endedAt } : {}),
    durationMs: spanMs(step.startedAt, step.endedAt, now),
    threadId: step.threadId ?? null,
    ...(sessionIdOf(step) !== undefined ? { sessionId: sessionIdOf(step) } : {}),
    modelRequested: requested,
    modelActual: actual,
  };
};

/** Chronologie d'un run : étapes dans l'ordre du store, issue et PR corrélées par `runId`. */
export const projectRunTimeline = (detail: RawRunDetail, options: ProjectionOptions = {}): RunTimeline => {
  const now = options.now ?? Date.now();
  const { run, steps } = detail;
  const sandboxed = record(resolveValue(steps)?.["sandbox"])?.["required"] === true;
  const caged =
    sandboxed ||
    stepResult(steps, "worktree")?.["cage"] !== undefined ||
    steps.some((step) => sessionIdOf(step) !== undefined);
  return {
    runId: run.runId ?? "",
    workflow: run.workflow ?? "",
    ...(run.version !== undefined ? { version: run.version } : {}),
    ...(run.title !== undefined ? { title: run.title } : {}),
    status: run.status ?? "",
    detail: run.detail ?? null,
    ...(projectOf(run, steps) !== undefined ? { project: projectOf(run, steps) } : {}),
    ...(run.startedAt !== undefined ? { startedAt: run.startedAt } : {}),
    ...(run.endedAt !== undefined ? { endedAt: run.endedAt } : {}),
    durationMs: spanMs(run.startedAt, run.endedAt, now),
    ...(issueUrlOf(run, steps) !== undefined ? { issueUrl: issueUrlOf(run, steps) } : {}),
    ...(prUrlOf(run, steps) !== undefined ? { prUrl: prUrlOf(run, steps) } : {}),
    ...(branchOf(run, steps) !== undefined ? { branch: branchOf(run, steps) } : {}),
    mode: caged ? "cage" : "host",
    steps: steps.map((step) => projectStep(step, now, options.modelsByRole)),
  };
};

export interface RunSummary {
  readonly runId: string;
  readonly workflow: string;
  readonly version?: number;
  readonly title?: string;
  readonly project?: string;
  readonly status: string;
  readonly detail: string | null;
  readonly startedAt?: string;
  readonly endedAt?: string | null;
  readonly durationMs: number | null;
  readonly issueUrl?: string;
  readonly prUrl?: string;
  readonly branch?: string;
  readonly mode: "host" | "cage";
  /** Étape encore en cours, ou la dernière en échec ; absente quand le run est terminé sans échec lu. */
  readonly currentStep?: ProjectedStep;
  readonly failedStep?: ProjectedStep;
  /** Somme des tentatives des étapes lues (0 sans détail). */
  readonly attempts: number;
}

export const projectRunSummary = (
  run: RawRun,
  detail: RawRunDetail | undefined,
  options: ProjectionOptions = {},
): RunSummary => {
  const timeline = projectRunTimeline(detail ?? { run, steps: [] }, options);
  const failedStep = [...timeline.steps].reverse().find((step) => step.status === "failed");
  const currentStep = timeline.steps.find((step) => step.status === "running");
  return {
    runId: timeline.runId,
    workflow: timeline.workflow,
    ...(timeline.version !== undefined ? { version: timeline.version } : {}),
    ...(timeline.title !== undefined ? { title: timeline.title } : {}),
    ...(timeline.project !== undefined ? { project: timeline.project } : {}),
    status: timeline.status,
    detail: timeline.detail,
    ...(timeline.startedAt !== undefined ? { startedAt: timeline.startedAt } : {}),
    ...(timeline.endedAt !== undefined ? { endedAt: timeline.endedAt } : {}),
    durationMs: timeline.durationMs,
    ...(timeline.issueUrl !== undefined ? { issueUrl: timeline.issueUrl } : {}),
    ...(timeline.prUrl !== undefined ? { prUrl: timeline.prUrl } : {}),
    ...(timeline.branch !== undefined ? { branch: timeline.branch } : {}),
    mode: timeline.mode,
    ...(currentStep !== undefined ? { currentStep } : {}),
    ...(failedStep !== undefined ? { failedStep } : {}),
    attempts: timeline.steps.reduce((sum, step) => sum + step.attempts, 0),
  };
};

export interface RunListOptions extends ProjectionOptions {
  readonly project?: string;
  readonly workflow?: string;
  /** Borne basse epoch (ms) : les runs commencés avant sont exclus. */
  readonly sinceMs?: number;
}

/** Liste filtrée puis triée du plus récent au plus ancien ; le détail lu par runId enrichit chaque ligne. */
export const projectRuns = (
  list: ReadonlyArray<RawRun>,
  detailsById: Readonly<Record<string, RawRunDetail>>,
  options: RunListOptions = {},
): ReadonlyArray<RunSummary> => {
  const now = options.now ?? Date.now();
  const kept = list.filter((run) => {
    if (options.workflow !== undefined && run.workflow !== options.workflow) return false;
    if (options.sinceMs !== undefined) {
      const started = epoch(run.startedAt);
      if (started === undefined || started < options.sinceMs) return false;
    }
    if (options.project !== undefined) {
      const detail = run.runId !== undefined ? detailsById[run.runId] : undefined;
      if (projectOf(run, detail?.steps ?? []) !== options.project) return false;
    }
    return true;
  });
  return [...kept]
    .sort((a, b) => (epoch(b.startedAt) ?? -1) - (epoch(a.startedAt) ?? -1))
    .map((run) => projectRunSummary(run, run.runId !== undefined ? detailsById[run.runId] : undefined, { now, modelsByRole: options.modelsByRole }));
};

/** Référence courte d'une URL de forge (`#42`) ; `—` quand elle est absente. */
export const shortRef = (url: string | undefined): string => {
  if (url === undefined) return "—";
  const number = /\/(?:issues|pull|merge_requests)\/(\d+)/.exec(url)?.[1];
  return number !== undefined ? `#${number}` : url;
};

const stepCell = (run: RunSummary): string => {
  const step = run.currentStep ?? run.failedStep;
  if (step === undefined) return "—";
  const state = run.currentStep !== undefined ? "en cours" : "échec";
  return `${step.name} (${state}, ×${step.attempts})`;
};

/** Tableau lisible des runs (une ligne par run, détail du run en sous-ligne quand il explique l'attente). */
export const renderRuns = (runs: ReadonlyArray<RunSummary>): string => {
  if (runs.length === 0) return "aucun run\n";
  const lines = ["RUN  STATUT  DURÉE  ÉTAPE  TENT.  ISSUE  PR"];
  for (const run of runs) {
    lines.push(
      `${run.runId}  ${run.status}  ${formatDuration(run.durationMs)}  ${stepCell(run)}  ${run.attempts}  ${shortRef(run.issueUrl)}  ${shortRef(run.prUrl)}`,
    );
    if (run.detail !== null && run.detail !== "") lines.push(`      détail : ${run.detail}`);
  }
  return `${lines.join("\n")}\n`;
};

/** Chronologie lisible d'un run : en-tête corrélé, puis les étapes dans l'ordre du store. */
export const renderRunTimeline = (timeline: RunTimeline): string => {
  const lines = [
    `run ${timeline.runId}  ${timeline.workflow}@${timeline.version ?? "?"}  ${timeline.status}`,
    ...(timeline.title !== undefined ? [`titre : ${timeline.title}`] : []),
    `issue : ${timeline.issueUrl ?? "—"}  PR : ${timeline.prUrl ?? "—"}`,
    ...(timeline.branch !== undefined ? [`branche : ${timeline.branch}`] : []),
    `début : ${timeline.startedAt ?? UNMEASURED}  durée : ${formatDuration(timeline.durationMs)}  mode : ${timeline.mode}`,
    ...(timeline.detail !== null && timeline.detail !== "" ? [`détail : ${timeline.detail}`] : []),
    "étapes :",
  ];
  timeline.steps.forEach((step, index) => {
    const bounds =
      step.startedAt !== undefined ? `  ${step.startedAt} → ${step.endedAt ?? "…"}` : "";
    lines.push(` ${index + 1}. ${step.name} [${step.kind}] ${step.status} ×${step.attempts}  ${formatDuration(step.durationMs)}${bounds}`);
    if (step.detail !== null && step.detail !== "") lines.push(`    détail : ${step.detail}`);
    const identity =
      step.threadId !== null
        ? `thread : ${step.threadId}`
        : step.sessionId !== undefined
          ? `session : ${step.sessionId}`
          : timeline.mode === "cage" && (step.kind === "step" || step.kind === "agent") && step.name !== "resolve" && step.name !== "worktree"
            ? `session : ${UNMEASURED}`
            : undefined;
    if (identity !== undefined || step.kind === "agent" || step.sessionId !== undefined) {
      lines.push(`    ${identity ?? ""}`.trimEnd());
      lines.push(`    modèles : demandé=${step.modelRequested} réel=${step.modelActual}`);
    }
  });
  return `${lines.join("\n")}\n`;
};
