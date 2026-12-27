/**
 * CLI `t3` de l'adapter : le seul module du kit qui la lance (ADR 0001). Le cœur (`harness/`)
 * reçoit des ports injectés et ne connaît ni binaire, ni argv, ni état du workflow.
 *
 * `waitsOnHuman`, `queuedRun`, `activeDispatchRuns`, `activeTicketRefs`, `runsHoldingPool`, `startTicketRun`,
 * `startFollowupRun` et `activeReworkPrs` lisent ou démarrent les runs ; `unfinishedRuns` /
 * `outgoingRuns` / `drainStatus` gardent la bascule de
 * snapshot de `just sync-workflows` et `just drain-workflows` ; `lastRegistration` vérifie ce que T3
 * a chargé au redémarrage, et `unfinishedRuns` liste les runs à reprendre après `just t3-restart`.
 * `sandboxAvailable` sonde l'Exécuteur (ADR 0019) : runner, Sandcastle installé, configuration
 * d'hôte et Docker. Fail-closed, avant tout clone.
 * Les sous-commandes `runs` et `run` (#287) lisent le store en lecture seule pour `just runs` /
 * `just run <id>` : liste par tag, détail par run, modèle du thread quand il existe ; la
 * projection et le rendu vivent dans `harness/runs.ts`.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  agentHome,
  dispatchPause,
  dispatchResume,
  modelsByRole,
  readStatusSnapshot,
  resolveWorkflowDesignReviewModels,
  writeFileAtomic,
  KIT_ROOT,
  sh,
  type SandboxAvailability,
} from "../../../harness/core.ts";
import {
  isGlanceSnapshot,
  renderGlanceHtml,
  renderGlanceText,
  snapshotBanner,
} from "../../../harness/glance.ts";
import {
  EXPECTED_RUN_FIELDS,
  EXPECTED_STEP_FIELDS,
  parseSince,
  projectRuns,
  projectRunTimeline,
  renderRuns,
  renderRunTimeline,
  schemaGaps,
  ticketRefOf,
  type RawRunDetail,
} from "../../../harness/runs.ts";
import { executorAvailable } from "./executor.ts";
import { cageAgent, designReviewCageAgent, verifyUiCageAgent, type CageAgentKind, type CageAgentSpec } from "./models.ts";
import { CAGE_ENV } from "../../../harness/cage.ts";
import type { PausedFollowupRun } from "../../../harness/followups.ts";

export type RunStatus = "running" | "paused" | "waiting";

export interface RunSummary {
  readonly runId: string;
  readonly workflow?: string;
  /** Version du workflow enregistrée pour ce run (`name@version`). */
  readonly version?: number;
  readonly tags?: ReadonlyArray<string>;
  readonly title?: string;
  readonly status?: string;
  readonly detail?: string | null;
  readonly startedAt?: string;
  readonly updatedAt?: string;
  readonly endedAt?: string | null;
  readonly result?: unknown;
  readonly subject?: { readonly url?: string; readonly key?: string; readonly address?: { readonly url?: string } };
}

export interface RunStep {
  readonly name?: string;
  readonly kind: string;
  readonly status: string;
  readonly attempts?: number;
  readonly detail?: string | null;
  readonly threadId?: string | null;
  readonly result?: unknown;
  readonly said?: string | null;
  readonly startedAt?: string;
  readonly endedAt?: string | null;
}

export interface RunDetails {
  readonly run?: RunSummary;
  readonly steps?: ReadonlyArray<RunStep>;
}

export interface StartedRun {
  readonly runId: string;
  readonly status: string;
}

const STATUSES: ReadonlyArray<RunStatus> = ["running", "paused", "waiting"];
const T3_TIMEOUT_MS = 60_000;

/** Lectures du store déjà faites dans l'étape courante, par argv ; absent hors `withRunCache`. */
const runCache = new AsyncLocalStorage<Map<string, Promise<string>>>();

/**
 * Partage les lectures `listRuns` / `showRun` pendant `body` : chaque appel de la CLI démarre un
 * processus (~1,5 s de CPU) et un tick relit les mêmes runs pour chaque projet et chaque compte.
 * À n'ouvrir que le temps d'une étape courte ; démarrer ou annuler un run vide le cache.
 */
export const withRunCache = <A>(body: () => Promise<A>): Promise<A> => runCache.run(new Map(), body);

const forgetRuns = (): void => runCache.getStore()?.clear();

const readStore = (args: ReadonlyArray<string>): Promise<string> => {
  const read = (): Promise<string> => sh("t3", args, { cwd: KIT_ROOT, timeoutMs: T3_TIMEOUT_MS });
  const cache = runCache.getStore();
  if (cache === undefined) return read();
  const key = args.join(" ");
  const known = cache.get(key);
  if (known !== undefined) return known;
  const pending = read();
  cache.set(key, pending);
  // Un échec n'est jamais retenu : la lecture suivante réessaie, comme sans cache.
  pending.catch(() => {
    if (cache.get(key) === pending) cache.delete(key);
  });
  return pending;
};

/** Runs T3 pour un statut ; la liste brute plafonne à 500, d'où l'interrogation par statut. */
export const listRuns = async (status: RunStatus): Promise<ReadonlyArray<RunSummary>> =>
  JSON.parse(await readStore(["workflow", "list", "--json", "--status", status])) as ReadonlyArray<RunSummary>;

/** Détail d'un run (étapes journalisées). */
export const showRun = async (runId: string): Promise<RunDetails> =>
  JSON.parse(await readStore(["workflow", "show", runId, "--json"])) as RunDetails;

/** Runs d'un workflow par tag (le store plafonne la liste à 500, du plus récent au plus ancien). */
export const listRunsByTag = async (tag: string): Promise<ReadonlyArray<RunSummary>> =>
  JSON.parse(
    await sh("t3", ["workflow", "list", "--tag", tag, "--json"], {
      cwd: KIT_ROOT,
      timeoutMs: T3_TIMEOUT_MS,
    }),
  ) as ReadonlyArray<RunSummary>;

/**
 * Runs récents de tous statuts (store plafonné à 500, du plus récent au plus ancien) pour le
 * disjoncteur du dispatch (#320) : un run mort avant ses tags reste lisible par son titre.
 */
export const recentRuns = async (): Promise<ReadonlyArray<RunSummary>> =>
  JSON.parse(
    await sh("t3", ["workflow", "list", "--json"], {
      cwd: KIT_ROOT,
      timeoutMs: T3_TIMEOUT_MS,
    }),
  ) as ReadonlyArray<RunSummary>;

/**
 * Modèle réellement exécuté sur un thread (`thread.model`), lu par l'adapter pour la vue des runs.
 * Best-effort comme `threadError` : illisible = `undefined`, que la projection rend « unmeasured ».
 */
export const threadModel = async (threadId: string): Promise<string | undefined> => {
  try {
    const shown = JSON.parse(
      await sh("t3", ["thread", "show", threadId, "--json", "--messages", "0"], {
        cwd: KIT_ROOT,
        timeoutMs: T3_TIMEOUT_MS,
      }),
    ) as { thread?: { model?: unknown } };
    return typeof shown.thread?.model === "string" && shown.thread.model !== "" ? shown.thread.model : undefined;
  } catch {
    return undefined;
  }
};

/** Canary de schéma du store : un champ attendu disparu du contrat est nommé, jamais ignoré (#287). */
const assertRunSchema = (value: unknown, what: string): void => {
  const gaps = schemaGaps(value, what === "étape" ? EXPECTED_STEP_FIELDS : EXPECTED_RUN_FIELDS);
  if (gaps.length > 0) {
    throw new Error(`${what} : champ(s) attendu(s) absent(s) du contrat T3 : ${gaps.join(", ")}`);
  }
};

const assertDetailSchema = (detail: RunDetails): void => {
  if (detail.run !== undefined) assertRunSchema(detail.run, "run");
  for (const step of detail.steps ?? []) assertRunSchema(step, "étape");
};

/** Détail enrichi pour la projection : modèle réel par thread d'agent, schéma vérifié avant usage. */
const enrichedDetail = async (runId: string, withThreadModels: boolean): Promise<RawRunDetail> => {
  const shown = await showRun(runId);
  assertDetailSchema(shown);
  const steps = [];
  for (const step of shown.steps ?? []) {
    if (withThreadModels && step.kind === "agent" && step.threadId) {
      const model = await threadModel(step.threadId);
      steps.push(model === undefined ? step : { ...step, modelActual: model });
    } else {
      steps.push(step);
    }
  }
  return { run: (shown.run ?? { runId }) as RawRunDetail["run"], steps: steps as RawRunDetail["steps"] };
};

/** Modèles demandés par rôle depuis le routage du Home ; sans Home lisible, la projection dit « unmeasured ». */
const requestedModels = (project: string | undefined): Partial<Record<string, string>> => {
  if (project === undefined) return {};
  try {
    const byRole = modelsByRole(project);
    const design = resolveWorkflowDesignReviewModels(project).primary;
    return {
      ...Object.fromEntries(Object.entries(byRole).map(([role, spec]) => [role, spec.model])),
      ...(design !== undefined ? { "design-review": design.model } : {}),
    };
  } catch {
    return {};
  }
};

/**
 * Dernière erreur d'un thread (classe typée et texte quand le CLI les expose) : `agent.try` ne rend
 * que « turn was cut short: failed », la classification de quota a besoin du détail du provider.
 * Best-effort : un thread d'un environnement lié ou un CLI indisponible rend une chaîne vide.
 */
export const threadError = async (threadId: string): Promise<string> => {
  try {
    const shown = JSON.parse(
      await sh("t3", ["thread", "show", threadId, "--json", "--messages", "0"], {
        cwd: KIT_ROOT,
        timeoutMs: T3_TIMEOUT_MS,
      }),
    ) as {
      error?: unknown;
      thread?: { lastErrorClass?: unknown; lastError?: unknown; lastErrorCode?: unknown };
    };
    return [shown.thread?.lastErrorClass, shown.thread?.lastError, shown.thread?.lastErrorCode, shown.error]
      .filter((part): part is string => typeof part === "string" && part.trim() !== "")
      .join("\n");
  } catch {
    return "";
  }
};

/** Un run `waiting` arrêté sur une question humaine (gate, blocage) : son étape en cours est un `ask`. */
export const waitsOnHuman = async (runId: string): Promise<boolean> => {
  const shown = await showRun(runId);
  return (shown.steps ?? []).some((step) => step.kind === "ask" && step.status === "running");
};

/** Un run `waiting` encore en file (`queue`) n'occupe pas de place dans le pool ; tout le reste oui. */
export const queuedRun = async (runId: string): Promise<boolean> => {
  const shown = await showRun(runId);
  return (shown.steps ?? []).some((step) => step.kind === "queue" && step.status === "running");
};

export interface RunQuestion {
  readonly runId: string;
  /** Nom de la question, celui que `t3 workflow signal` attend. */
  readonly name?: string;
  readonly request?: { readonly title?: string; readonly choices?: ReadonlyArray<string> };
  /** Date de création quand la CLI l'expose ; sinon l'adapter recopie `updatedAt` du run. */
  readonly createdAt?: string;
  readonly askedAt?: string;
}

/** Questions ouvertes : un run `waiting` qui en porte une attend une réponse humaine (`ask`). */
export const openQuestions = async (): Promise<ReadonlyArray<RunQuestion>> =>
  JSON.parse(
    await sh("t3", ["workflow", "questions", "--json"], { cwd: KIT_ROOT, timeoutMs: T3_TIMEOUT_MS }),
  ) as ReadonlyArray<RunQuestion>;

export interface UnfinishedRun {
  readonly runId: string;
  readonly workflow: string;
  readonly version: number;
  readonly status: RunStatus;
  /** `ask` : le run est arrêté sur une question ; `actif` : il tourne ou attend un agent/file. */
  readonly state: "actif" | "ask";
  readonly title?: string;
  readonly question?: string;
  readonly questionTitle?: string;
}

/**
 * Runs non terminés (`running`, `paused`, `waiting`) avec leur `workflow@version`. La version
 * vient de la liste T3 ; une version illisible est notée `-1`, donc jamais couverte par
 * `versions.json` : un run qu'on ne sait pas dater bloque la bascule.
 */
export const unfinishedRuns = async (): Promise<ReadonlyArray<UnfinishedRun>> => {
  const questions = new Map<string, RunQuestion>();
  for (const question of await openQuestions()) questions.set(String(question.runId), question);
  const runs: Array<UnfinishedRun> = [];
  for (const status of STATUSES) {
    for (const run of await listRuns(status)) {
      if (!run.workflow) continue;
      const runId = String(run.runId);
      const question = questions.get(runId);
      runs.push({
        runId,
        workflow: String(run.workflow),
        version: typeof run.version === "number" ? run.version : -1,
        status,
        state: question ? "ask" : "actif",
        ...(run.title ? { title: String(run.title) } : {}),
        ...(question?.name ? { question: String(question.name) } : {}),
        ...(question?.request?.title ? { questionTitle: String(question.request.title) } : {}),
      });
    }
  }
  return runs;
};

export interface WorkflowVersions {
  readonly [name: string]: { readonly version?: number };
}

/** `name@version` attendus d'après `versions.json`, triés. */
export const expectedWorkflows = (versions: WorkflowVersions): ReadonlyArray<string> =>
  Object.entries(versions)
    .map(([name, entry]) => `${name}@${String(entry.version)}`)
    .sort();

/**
 * Runs non terminés dont la `workflow@version` sort de `versions.json` (version bumpée ou workflow
 * supprimé). Les autres continuent sur le nouveau snapshot : leur contrat, lui, ne change pas.
 */
export const outgoingRuns = async (versionsFile: string): Promise<ReadonlyArray<UnfinishedRun>> => {
  const versions = JSON.parse(readFileSync(versionsFile, "utf8")) as WorkflowVersions;
  const known = new Set(expectedWorkflows(versions));
  return (await unfinishedRuns()).filter((run) => !known.has(`${run.workflow}@${String(run.version)}`));
};

export interface DrainStatus {
  /** 0 = aucun run sortant ; 1 = des runs sortants tournent encore ; 2 = seuls des `ask` restent. */
  readonly code: 0 | 1 | 2;
  readonly message: string;
}

/**
 * Décision du drainage : on attend les runs sortants actifs ; un run arrêté sur une question
 * humaine (`ask`) n'est jamais annulé, il rend la main à l'humain avec la commande de réponse.
 */
export const drainStatus = (runs: ReadonlyArray<UnfinishedRun>): DrainStatus => {
  if (runs.length === 0) return { code: 0, message: "" };
  const asks = runs.filter((run) => run.state === "ask");
  if (asks.length === runs.length) {
    const lines = [
      `pause du dispatch conservée : ${asks.length} run(s) sortant(s) arrêté(s) sur une question humaine.`,
      "",
    ];
    for (const run of asks) {
      const title = run.title ? `  « ${run.title} »` : "";
      lines.push(`  run ${run.runId}  ${run.workflow}@${String(run.version)}${title}`);
      if (run.question) {
        const question = run.questionTitle ? ` — ${run.questionTitle}` : "";
        lines.push(`      question : ${run.question}${question}`);
        lines.push(`      répondre : t3 workflow signal --run ${run.runId} --wait ${run.question} '{"choice": "<choix>"}'`);
      } else {
        lines.push("      répondre : voir t3 workflow questions --json");
      }
      lines.push(`      annuler  : t3 workflow cancel ${run.runId}`, "");
    }
    lines.push("Réponds ou annule ces runs, puis relance : just drain-workflows");
    return { code: 2, message: lines.join("\n") };
  }
  const active = runs.filter((run) => run.state !== "ask");
  const lines = [
    `attente : ${active.length} run(s) sortant(s) encore actif(s) (pause du dispatch tenue)…`,
    "",
  ];
  for (const run of runs) {
    const title = run.title ? `  « ${run.title} »` : "";
    lines.push(`  run ${run.runId}  ${run.workflow}@${String(run.version)}  ${run.state}${title}`);
  }
  return { code: 1, message: lines.join("\n") };
};

export interface Registration {
  readonly directory?: string;
  readonly workflows: ReadonlyArray<string>;
}

/**
 * Dernier bloc « Workflows registered » du journal de démarrage T3 (format pino, champs `directory`
 * et `workflows`). C'est la seule observation publique des `name@version` que le serveur a chargés.
 */
export const lastRegistration = (journal: Buffer, fromByte = 0): Registration | undefined => {
  const tail = journal.subarray(Math.max(0, fromByte)).toString("utf8");
  const marker = "Workflows registered";
  const at = tail.lastIndexOf(marker);
  if (at < 0) return undefined;
  const block = tail.slice(at + marker.length);
  const list = block.match(/workflows:\s*\[([^\]]*)\]/s);
  if (!list) return undefined;
  const directory = block.match(/directory:\s*'([^']*)'/);
  return {
    ...(directory?.[1] ? { directory: directory[1] } : {}),
    workflows: [...list[1].matchAll(/'([^']+)'/g)].map((match) => match[1]),
  };
};

export interface RegistrationCheck {
  readonly ok: boolean;
  readonly registered: ReadonlyArray<string>;
  readonly missing: ReadonlyArray<string>;
  readonly extra: ReadonlyArray<string>;
}

export const checkRegistration = (
  expected: ReadonlyArray<string>,
  registered: ReadonlyArray<string>,
): RegistrationCheck => {
  const missing = expected.filter((workflow) => !registered.includes(workflow));
  const extra = registered.filter((workflow) => !expected.includes(workflow));
  return { ok: missing.length === 0 && extra.length === 0, registered, missing, extra };
};

/** Un run du projet : tagué par lui, ou ticket-to-pr encore en file (pas encore de tags, titre `ticket-to-pr <projet>/<ref>`). */
const runOfProject = (run: RunSummary, project: string): boolean => {
  if (Array.isArray(run.tags)) return run.tags.includes(project);
  return run.workflow === "ticket-to-pr" && String(run.title ?? "").startsWith(`ticket-to-pr ${project}/`);
};

/**
 * Runs du projet qui occupent une place de WIP : `running`, `paused`, et `waiting` sur un agent
 * ou en file (T3 dit `waiting` dans les deux cas). Un run arrêté sur un `ask` libère sa place.
 */
export const activeDispatchRuns = async (project: string): Promise<number> => {
  let active = 0;
  for (const status of STATUSES) {
    for (const run of await listRuns(status)) {
      if (!runOfProject(run, project)) continue;
      if (status !== "waiting" || !(await waitsOnHuman(String(run.runId)))) active++;
    }
  }
  return active;
};

/**
 * Références des tickets dont un run `ticket-to-pr` non terminé existe pour le projet (#315) :
 * `running`, `paused` et `waiting` — y compris arrêté sur une question (`ask`) ou en file —, car
 * le plan de dispatch ne doit jamais relancer un ticket déjà pris en charge, et la détection
 * d'orphelins couvre tout run non terminé. Ce n'est pas le compte WIP (`activeDispatchRuns`), qui
 * libère la place d'un run arrêté sur un humain. Une référence illisible (ni titre en file, ni
 * sujet d'issue, ni étape `resolve` montrable) est omise, jamais inventée ; les doublons (même
 * ticket repris) sont dédoublonnés dans l'ordre lu.
 */
export const activeTicketRefs = async (project: string): Promise<ReadonlyArray<string>> => {
  const refs: Array<string> = [];
  for (const status of STATUSES) {
    for (const run of await listRuns(status)) {
      if (!runOfProject(run, project)) continue;
      let ref = ticketRefOf(run, []);
      if (ref === undefined) {
        try {
          ref = ticketRefOf(run, (await showRun(String(run.runId))).steps ?? []);
        } catch {
          ref = undefined;
        }
      }
      if (ref !== undefined && !refs.includes(ref)) refs.push(ref);
    }
  }
  return refs;
};

export interface HoldingSlots {
  /** Places du pool T3 tenues (`ticket-to-pr`, `waiting` en file exclu). */
  readonly pool: number;
  /** Runs comptés sous le plafond machine, tous projets confondus. */
  readonly machine: number;
}

/**
 * Runs `ticket-to-pr` qui tiennent une place, tous projets confondus. `pool` suit T3 : `running`,
 * `paused`, et `waiting` hors file (un gate humain garde sa place jusqu'à la fin du run). `machine`
 * suit le plafond du Home : la file et un run qui attend un humain ne comptent pas (mêmes règles
 * que le WIP du dispatch). Une seule lecture sert les deux budgets du tick.
 */
export const runsHoldingSlots = async (): Promise<HoldingSlots> => {
  let pool = 0;
  let machine = 0;
  const slotWorkflows = new Set(["ticket-to-pr", "rework", "refresh", "ratchet"]);
  for (const status of STATUSES) {
    for (const run of await listRuns(status)) {
      if (run.workflow === undefined || !slotWorkflows.has(run.workflow)) continue;
      const waiting = status === "waiting";
      if (waiting && (await queuedRun(String(run.runId)))) continue;
      pool++;
      if (waiting && (await waitsOnHuman(String(run.runId)))) continue;
      machine++;
    }
  }
  return { pool, machine };
};

/**
 * Runs de suivi (`refresh`/`rework`) en `paused`, résumés pour le reaper du tick (`dispatch`) :
 * workflow, projet (tag), numéro de PR (titre), dernière étape en échec ou non, `updatedAt`.
 * Un détail illisible garde le run hors liste plutôt que de le deviner.
 */
export const pausedFollowupRuns = async (): Promise<ReadonlyArray<PausedFollowupRun>> => {
  const out: Array<PausedFollowupRun> = [];
  for (const run of await listRuns("paused")) {
    if (run.workflow !== "refresh" && run.workflow !== "rework") continue;
    let lastStepFailed = false;
    try {
      const steps = (await showRun(run.runId)).steps ?? [];
      lastStepFailed = steps.at(-1)?.status === "failed";
    } catch {
      continue;
    }
    const pr = /PR #(\d+)/.exec(run.title ?? "")?.[1];
    const project = run.tags?.find((tag) => tag !== run.workflow);
    out.push({
      runId: String(run.runId),
      workflow: run.workflow,
      ...(project === undefined ? {} : { project }),
      ...(pr === undefined ? {} : { pr }),
      lastStepFailed,
      ...(run.updatedAt === undefined ? {} : { updatedAt: run.updatedAt }),
    });
  }
  return out;
};

/**
 * Annule un run T3 (`workflow cancel --reason <...>` : la raison reste dans le détail du run) ;
 * utilisé par le reaper pour libérer une place tenue.
 */
export const cancelRun = async (runId: string, reason?: string): Promise<void> => {
  forgetRuns();
  await sh(
    "t3",
    ["workflow", "cancel", runId, ...(reason === undefined ? [] : ["--reason", reason])],
    { cwd: KIT_ROOT, timeoutMs: T3_TIMEOUT_MS },
  );
};

/** Places du pool tenues, tous projets confondus (`POOL_CONCURRENCY` est comparé à ce compte). */
export const runsHoldingPool = async (): Promise<number> => (await runsHoldingSlots()).pool;

/** Runs qui comptent sous le plafond machine (`machine.json` du Home), tous projets confondus. */
export const runsHoldingMachine = async (): Promise<number> => (await runsHoldingSlots()).machine;

/** Statuts d'un run fini : sa clé ne démarre plus rien (`t3 workflow start` rend le même run). */
const ENDED_RUN = new Set(["completed", "stopped", "skipped", "cancelled"]);
const MAX_TICKET_RUNS = 20;

/**
 * Démarre un run ticket-to-pr et rend son `runId`. Clé idempotente `<projet>/<ref>` : deux ticks
 * concurrents ne lancent qu'un run. Un ticket remis en file après un run fini (annulé, échoué puis
 * relabellisé) prend la clé suivante `<projet>/<ref>~<n>`, sinon T3 rendrait l'ancien run sans rien
 * relancer. `allowGuardChanges` transmet la levée humaine portée par le label du ticket (dispatch).
 */
export const startTicketRun = async (
  project: string,
  ref: string,
  home?: string,
  allowGuardChanges = false,
): Promise<string> => {
  const base = `${project}/${ref}`;
  const input = allowGuardChanges
    ? { repoPath: project, ticketPath: ref, allowGuardChanges: true }
    : { repoPath: project, ticketPath: ref };
  for (let attempt = 1; attempt <= MAX_TICKET_RUNS; attempt++) {
    const key = attempt === 1 ? base : `${base}~${attempt}`;
    forgetRuns();
    const out = await sh(
      "t3",
      ["workflow", "start", "ticket-to-pr", "--key", key, "--json", "--input", JSON.stringify(input)],
      { cwd: agentHome(home), timeoutMs: T3_TIMEOUT_MS },
    );
    const run = (JSON.parse(out) as { run?: { runId?: unknown; status?: unknown } }).run;
    if (!ENDED_RUN.has(String(run?.status))) return String(run?.runId);
  }
  throw new Error(`${base} : ${MAX_TICKET_RUNS} runs déjà finis pour ce ticket, aucun relancé`);
};

/**
 * Démarre une tâche de suivi (`rework`, `refresh`, `after-merge`) ou le ratchet quotidien sous sa
 * clé — `(PR, SHA, check)`, `(PR, SHA de tête, SHA de base)`, `(PR mergée)` ou
 * `ratchet:<jour>:<entrée>` (#233). Un rejeu de la même clé rend le run déjà fini :
 * on ne le relance jamais, c'est la clé qui garantit un seul run par état (ADR 0025, 0028).
 */
export const startFollowupRun = async (
  workflow: "rework" | "refresh" | "after-merge" | "ratchet",
  key: string,
  input: unknown,
  home?: string,
): Promise<string> => {
  forgetRuns();
  const out = await sh(
    "t3",
    ["workflow", "start", workflow, "--key", key, "--json", "--input", JSON.stringify(input)],
    { cwd: agentHome(home), timeoutMs: T3_TIMEOUT_MS },
  );
  const run = (JSON.parse(out) as { run?: { runId?: unknown } }).run;
  return String(run?.runId);
};

/**
 * PR dont un run de suivi tourne déjà : le titre du run porte `PR #<n>` (posé par le workflow). Le
 * planificateur ne démarre jamais un second run du même type sur la même PR.
 */
const activeFollowupPrs = async (
  workflow: "rework" | "refresh",
  project: string,
): Promise<ReadonlyArray<string>> => {
  const prs: Array<string> = [];
  for (const status of STATUSES) {
    for (const run of await listRuns(status)) {
      if (run.workflow !== workflow || !Array.isArray(run.tags) || !run.tags.includes(project)) continue;
      const number = /PR #(\d+)/.exec(String(run.title ?? ""))?.[1];
      if (number !== undefined) prs.push(number);
    }
  }
  return prs;
};

export const activeReworkPrs = async (project: string): Promise<ReadonlyArray<string>> =>
  activeFollowupPrs("rework", project);

export const activeRefreshPrs = async (project: string): Promise<ReadonlyArray<string>> =>
  activeFollowupPrs("refresh", project);

/** Runs ratchet non terminés du Projet (tagués par lui) : jamais deux ratchets à la fois. */
export const activeRatchetRuns = async (project: string): Promise<number> => {
  let active = 0;
  for (const status of STATUSES) {
    for (const run of await listRuns(status)) {
      if (run.workflow !== "ratchet" || !Array.isArray(run.tags) || !run.tags.includes(project)) continue;
      active++;
    }
  }
  return active;
};

/**
 * Sonde de l'Exécuteur, port injecté dans `core.resolveTicket` (ADR 0019). Elle vérifie le runner,
 * Sandcastle installé et la configuration d'hôte (image, auth, politique) ; sans elle, un run
 * `sandbox.required: true` est refusé avant tout clone.
 */
export const sandboxAvailable = async (
  env: NodeJS.ProcessEnv = process.env,
  dockerProbe?: () => Promise<boolean>,
): Promise<SandboxAvailability> =>
  dockerProbe === undefined ? executorAvailable(env) : executorAvailable(env, dockerProbe);

/** Identifiant exigé par agent de Cage. Codex n'a pas encore le sien : hors périmètre de #294. */
const CAGE_CREDENTIALS: Readonly<Partial<Record<CageAgentKind, { readonly harness: string; readonly variable: string }>>> = {
  opencode: { harness: "OpenCode", variable: CAGE_ENV.auth },
  claudeCode: { harness: "Claude Code", variable: CAGE_ENV.claudeEnv },
};

/**
 * Sonde d'un run précis (#294) : l'Exécuteur, puis les identifiants de chaque agent que les rôles
 * du Projet routent vers la Cage. Un manque refuse le run à `resolve`, avant tout clone, au lieu de
 * l'arrêter à la review après une implémentation complète.
 */
export const sandboxReadyFor = async (
  run: SandboxRun | undefined,
  env: NodeJS.ProcessEnv = process.env,
  dockerProbe?: () => Promise<boolean>,
): Promise<SandboxAvailability> => {
  const availability = await sandboxAvailable(env, dockerProbe);
  if (!availability.ok || run === undefined) return availability;
  const home = env.AGENT_HOME;
  const agents: ReadonlyArray<readonly [string, CageAgentSpec]> = [
    ...(["implement", "verify", "review"] as const).map((role) => [role, cageAgent(role, run.project, home)] as const),
    ["verify-ui", verifyUiCageAgent(run.project, home)],
    ...(run.designReview ? [["design-review", designReviewCageAgent(run.project, home)] as const] : []),
  ];
  for (const [role, spec] of agents) {
    const needed = CAGE_CREDENTIALS[spec.agent];
    if (needed !== undefined && (env[needed.variable]?.trim() ?? "") === "") {
      return { ok: false, detail: `rôle « ${role} » : identifiants de ${needed.harness} absents, ${needed.variable} non définie (fournie par le Home)` };
    }
  }
  return availability;
};

// ── Entrée CLI de `just sync-workflows` / `just deploy-workflows` ────────────────
// Le justfile ne parle jamais à T3 lui-même (ADR 0001) : il délègue ici la lecture des runs et du
// journal de démarrage, et ne manipule que des fichiers.

const outgoingMessage = (runs: ReadonlyArray<UnfinishedRun>): string => {
  const lines = [
    `refus : ${runs.length} run(s) non terminé(s) dépendent d'une workflow@version absente de versions.json ; bascule annulée, liens inchangés.`,
    "",
  ];
  for (const run of runs) {
    const title = run.title ? `  « ${run.title} »` : "";
    lines.push(`  run ${run.runId}  ${run.workflow}@${String(run.version)}  ${run.state}${title}`);
    lines.push("      attendre : just drain-workflows");
    if (run.state === "ask") {
      lines.push(
        `      répondre : t3 workflow signal --run ${run.runId} --wait ${run.question ?? "<question>"} '{"choice": "<choix>"}'`,
      );
    }
    lines.push(`      annuler  : t3 workflow cancel ${run.runId}`, "");
  }
  lines.push("Termine ou sors ces runs, puis relance : just deploy-workflows");
  return lines.join("\n");
};

const invokedDirectly = (): boolean => {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
};

const readJournal = (file: string): Buffer | undefined => {
  try {
    return readFileSync(file);
  } catch {
    return undefined;
  }
};

interface RegistrationAttempt {
  /** 0 = conforme ; 3 = aucun enregistrement (retenter) ; 4 = enregistrement non conforme. */
  readonly code: 0 | 3 | 4;
  readonly message: string;
}

/**
 * Un contrôle d'enregistrement, sans attente : seul le dernier bloc « Workflows registered » après
 * `fromByte` fait foi (#246). `wait-registration` le rejoue jusqu'à l'échéance ; `check-registration`
 * garde le contrôle unique pour les tests et les diagnostics.
 */
const registrationAttempt = (
  versionsFile: string,
  journalFile: string,
  fromByte: number,
): RegistrationAttempt => {
  const journal = readJournal(journalFile);
  const registration = journal ? lastRegistration(journal, fromByte) : undefined;
  if (!registration) {
    return {
      code: 3,
      message: `T3 n'a pas encore journalisé « Workflows registered » dans ${journalFile}`,
    };
  }
  const expected = expectedWorkflows(JSON.parse(readFileSync(versionsFile, "utf8")) as WorkflowVersions);
  const check = checkRegistration(expected, registration.workflows);
  if (!check.ok) {
    const details = [
      ...check.missing.map((workflow) => `manquant : ${workflow}`),
      ...check.extra.map((workflow) => `en trop   : ${workflow}`),
    ];
    return {
      code: 4,
      message:
        `T3 a enregistré ${registration.workflows.join(", ") || "(aucun)"} ; attendu ${expected.join(", ")}\n` +
        details.map((line) => `  ${line}`).join("\n"),
    };
  }
  return { code: 0, message: `T3 a enregistré : ${registration.workflows.join(", ")}` };
};

/** Listing humain des runs non terminés : le serveur vient de redémarrer, l'humain sait quoi reprendre. */
const unfinishedMessage = (runs: ReadonlyArray<UnfinishedRun>): string => {
  if (runs.length === 0) return "aucun run en attente de reprise";
  const lines = [`runs en attente de reprise : ${runs.length}`, ""];
  for (const run of runs) {
    const title = run.title ? `  « ${run.title} »` : "";
    lines.push(`  run ${run.runId}  ${run.workflow}@${String(run.version)}  ${run.status}  ${run.state}${title}`);
    if (run.state === "ask") {
      lines.push(
        run.question
          ? `      répondre : t3 workflow signal --run ${run.runId} --wait ${run.question} '{"choice": "<choix>"}'`
          : "      répondre : voir t3 workflow questions --json",
      );
      lines.push(`      annuler  : t3 workflow cancel ${run.runId}`);
    } else {
      lines.push(`      reprendre : t3 workflow resume ${run.runId}`);
    }
    lines.push("");
  }
  return lines.join("\n").trimEnd();
};

interface RunsArgs {
  readonly project?: string;
  readonly since?: string;
  readonly workflow: string;
  readonly json: boolean;
}

const parseRunsArgs = (argv: ReadonlyArray<string>): RunsArgs => {
  let project: string | undefined;
  let since: string | undefined;
  let workflow = "ticket-to-pr";
  let json = false;
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    if (arg === "--json") {
      json = true;
      continue;
    }
    const value = argv[index + 1];
    if (arg === "--project" || arg === "--since" || arg === "--workflow") {
      if (value === undefined || value === "") throw new Error(`runs : ${arg} attend une valeur`);
      if (arg === "--project") project = value;
      else if (arg === "--since") since = value;
      else workflow = value;
      index++;
      continue;
    }
    throw new Error(`option inconnue : ${arg ?? ""} (usage : t3-cli.ts runs [--project nom] [--since 7d] [--workflow nom] [--json])`);
  }
  return { ...(project !== undefined ? { project } : {}), ...(since !== undefined ? { since } : {}), workflow, json };
};

/** `just runs` : liste filtrée du store, enrichie du détail de chaque run retenu (lecture seule). */
const runsCommand = async (argv: ReadonlyArray<string>): Promise<void> => {
  const { project, since, workflow, json } = parseRunsArgs(argv);
  const now = Date.now();
  const sinceMs = since !== undefined ? parseSince(since, now) : undefined;
  const list = await listRunsByTag(workflow);
  for (const run of list) assertRunSchema(run, "run");
  if (list.length >= 500) {
    console.error(`attention : le store T3 plafonne la liste à 500 runs ; « ${workflow} » en rend 500, les plus anciens peuvent manquer.`);
  }
  const options = { ...(project !== undefined ? { project } : {}), workflow, ...(sinceMs !== undefined ? { sinceMs } : {}), now };
  const candidates = projectRuns(list, {}, options);
  const detailsById: Record<string, RawRunDetail> = {};
  // Détails lus par lots bornés : une liste pleine (500) reste rapide sans saturer le store.
  for (let index = 0; index < candidates.length; index += 8) {
    const batch = candidates.slice(index, index + 8);
    const details = await Promise.all(batch.map((candidate) => enrichedDetail(candidate.runId, false)));
    batch.forEach((candidate, position) => {
      detailsById[candidate.runId] = details[position] as RawRunDetail;
    });
  }
  const runs = projectRuns(list, detailsById, options);
  console.log(json ? JSON.stringify(runs, null, 2) : renderRuns(runs).trimEnd());
};

/** `just run <id>` : chronologie d'un run, modèles demandé et réel par étape d'agent. */
const runCommand = async (argv: ReadonlyArray<string>): Promise<void> => {
  let runId: string | undefined;
  let json = false;
  for (const arg of argv) {
    if (arg === "--json") json = true;
    else if (runId === undefined) runId = arg;
    else throw new Error(`run : argument en trop « ${arg} » (usage : t3-cli.ts run <id> [--json])`);
  }
  if (runId === undefined) throw new Error("run : identifiant de run requis (usage : t3-cli.ts run <id> [--json])");
  const detail = await enrichedDetail(runId, true);
  const bare = projectRunTimeline(detail);
  const timeline = projectRunTimeline(detail, { modelsByRole: requestedModels(bare.project) });
  console.log(json ? JSON.stringify(timeline, null, 2) : renderRunTimeline(timeline).trimEnd());
};

/** `just status [--json]` : snapshot Glance écrit par le tick dispatch, jamais un état inventé. */
const statusCommand = async (argv: ReadonlyArray<string>): Promise<void> => {
  let json = false;
  for (const arg of argv) {
    if (arg === "--json") json = true;
    else throw new Error(`option inconnue : ${arg} (usage : t3-cli.ts status [--json])`);
  }
  const now = Date.now();
  const read = readStatusSnapshot();
  const snapshot = read.status === "ok" && isGlanceSnapshot(read.snapshot) ? read.snapshot : undefined;
  const problem =
    read.status === "invalid"
      ? `status.json illisible (${read.error})`
      : read.status === "ok" && snapshot === undefined
        ? "status.json ne porte pas un snapshot Glance version 1"
        : undefined;
  if (json) {
    if (snapshot === undefined) {
      console.error(snapshotBanner(undefined, now, problem));
      process.exit(1);
    }
    const banner = snapshotBanner(snapshot, now);
    if (banner !== undefined) console.error(banner);
    console.log(JSON.stringify(snapshot, null, 2));
    return;
  }
  console.log(renderGlanceText(snapshot, { now, ...(problem === undefined ? {} : { problem }) }).trimEnd());
};

/** `just status-page <fichier>` : page HTML statique du Glance, écrite atomiquement (timer infra). */
const statusPageCommand = async (argv: ReadonlyArray<string>): Promise<void> => {
  let output: string | undefined;
  let t3BaseUrl = (process.env.GLANCE_T3_URL ?? "").trim() || "https://t3.fabertools.app";
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    if (arg === "--t3-url") {
      const value = argv[index + 1];
      if (value === undefined || value === "") throw new Error("status-page : --t3-url attend une URL");
      t3BaseUrl = value;
      index++;
      continue;
    }
    if (arg?.startsWith("--") === true) {
      throw new Error(`option inconnue : ${arg} (usage : t3-cli.ts status-page <fichier> [--t3-url <url>])`);
    }
    if (output !== undefined) {
      throw new Error(`status-page : argument en trop « ${arg ?? ""} »`);
    }
    output = arg;
  }
  if (output === undefined) {
    throw new Error("status-page : fichier de sortie requis (usage : t3-cli.ts status-page <fichier>)");
  }
  const read = readStatusSnapshot();
  const snapshot = read.status === "ok" && isGlanceSnapshot(read.snapshot) ? read.snapshot : undefined;
  const problem =
    read.status === "invalid"
      ? `status.json illisible (${read.error})`
      : read.status === "ok" && snapshot === undefined
        ? "status.json ne porte pas un snapshot Glance version 1"
        : undefined;
  const html = renderGlanceHtml(snapshot, {
    now: Date.now(),
    t3BaseUrl,
    ...(problem === undefined ? {} : { problem }),
  });
  writeFileAtomic(output, html);
  console.log(`page Glance : ${output}`);
};

if (invokedDirectly()) {
  const [command, versionsFile, journalFile, offset] = process.argv.slice(2);
  try {
    if (command === "outgoing-runs" && versionsFile) {
      const runs = await outgoingRuns(versionsFile);
      if (runs.length > 0) {
        console.error(outgoingMessage(runs));
        process.exit(1);
      }
    } else if (command === "check-registration" && versionsFile && journalFile) {
      const attempt = registrationAttempt(versionsFile, journalFile, Number(offset ?? 0));
      if (attempt.code === 0) console.log(attempt.message);
      else console.error(attempt.message);
      process.exit(attempt.code);
    } else if (command === "wait-registration" && versionsFile && journalFile) {
      // 3 = pas encore d'enregistrement, 4 = enregistrement observé mais non conforme : l'ancien
      // serveur peut journaliser avant le nouveau (#246). On retente jusqu'à l'échéance ; tout autre
      // code est une erreur de lecture, refusée aussitôt.
      const attempts = Math.max(1, Number(process.env.WAIT_REGISTRATION_ATTEMPTS ?? 240));
      const intervalMs = Math.max(0, Number(process.env.WAIT_REGISTRATION_INTERVAL_MS ?? 500));
      let attempt: RegistrationAttempt = {
        code: 3,
        message: `T3 n'a pas encore journalisé « Workflows registered » dans ${journalFile}`,
      };
      for (let index = 0; index < attempts; index++) {
        attempt = registrationAttempt(versionsFile, journalFile, Number(offset ?? 0));
        if (attempt.code === 0) {
          console.log(attempt.message);
          process.exit(0);
        }
        if (index + 1 < attempts && intervalMs > 0) {
          await new Promise((resolve) => setTimeout(resolve, intervalMs));
        }
      }
      console.error(attempt.message);
      // Le code sortant garde le sens de `check-registration` (3 = aucun enregistrement, 4 = écart) :
      // l'appelant choisit son message de refus.
      process.exit(attempt.code);
    } else if (command === "runs") {
      await runsCommand(process.argv.slice(3));
    } else if (command === "run") {
      await runCommand(process.argv.slice(3));
    } else if (command === "status") {
      await statusCommand(process.argv.slice(3));
    } else if (command === "status-page") {
      await statusPageCommand(process.argv.slice(3));
    } else if (command === "unfinished-runs") {
      console.log(unfinishedMessage(await unfinishedRuns()));
    } else if (command === "dispatch-pause") {
      const reason = process.argv.slice(3).join(" ").trim();
      dispatchPause(reason);
      console.log(`dispatch en pause : ${reason}`);
    } else if (command === "dispatch-resume") {
      dispatchResume();
      console.log("dispatch repris");
    } else if (command === "drain-status" && versionsFile) {
      let status: DrainStatus;
      try {
        status = drainStatus(await outgoingRuns(versionsFile));
      } catch (error) {
        // T3 injoignable ou sortie illisible : ni « fini » ni « question », le drainage garde la pause.
        console.error(`drain-status : ${(error as Error).message}`);
        process.exit(3);
      }
      if (status.message !== "") console.error(status.message);
      process.exit(status.code);
    } else {
      console.error(
        "usage : t3-cli.ts outgoing-runs <versions.json> | check-registration <versions.json> <journal> [offset] | wait-registration <versions.json> <journal> [offset] | unfinished-runs | runs [--project nom] [--since durée] [--workflow nom] [--json] | run <id> [--json] | status [--json] | status-page <fichier> [--t3-url <url>] | dispatch-pause <raison> | dispatch-resume | drain-status <versions.json>",
      );
      process.exit(2);
    }
  } catch (error) {
    console.error((error as Error).message);
    process.exit(2);
  }
}
