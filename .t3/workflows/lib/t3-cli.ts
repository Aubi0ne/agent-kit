/**
 * CLI `t3` de l'adapter : le seul module du kit qui la lance (ADR 0001). Le cœur (`harness/`)
 * reçoit des ports injectés et ne connaît ni binaire, ni argv, ni état du workflow.
 *
 * `waitsOnHuman`, `queuedRun`, `activeDispatchRuns`, `runsHoldingPool` et `startTicketRun` lisent
 * ou démarrent les runs ; `sandboxAvailable` sonde l'Exécuteur (ADR 0019) et reste fermée tant que
 * l'Exécuteur n'est pas livré (#142).
 */
import { agentHome, KIT_ROOT, sh, type SandboxAvailability } from "../../../harness/core.ts";

export type RunStatus = "running" | "paused" | "waiting";

export interface RunSummary {
  readonly runId: string;
  readonly workflow?: string;
  readonly tags?: ReadonlyArray<string>;
  readonly title?: string;
}

export interface RunStep {
  readonly kind: string;
  readonly status: string;
}

export interface RunDetails {
  readonly steps?: ReadonlyArray<RunStep>;
}

export interface StartedRun {
  readonly runId: string;
  readonly status: string;
}

const STATUSES: ReadonlyArray<RunStatus> = ["running", "paused", "waiting"];
const T3_TIMEOUT_MS = 60_000;

/** Runs T3 pour un statut ; la liste brute plafonne à 500, d'où l'interrogation par statut. */
export const listRuns = async (status: RunStatus): Promise<ReadonlyArray<RunSummary>> =>
  JSON.parse(
    await sh("t3", ["workflow", "list", "--json", "--status", status], {
      cwd: KIT_ROOT,
      timeoutMs: T3_TIMEOUT_MS,
    }),
  ) as ReadonlyArray<RunSummary>;

/** Détail d'un run (étapes journalisées). */
export const showRun = async (runId: string): Promise<RunDetails> =>
  JSON.parse(
    await sh("t3", ["workflow", "show", runId, "--json"], {
      cwd: KIT_ROOT,
      timeoutMs: T3_TIMEOUT_MS,
    }),
  ) as RunDetails;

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
  for (const status of STATUSES) {
    for (const run of await listRuns(status)) {
      if (run.workflow !== "ticket-to-pr") continue;
      const waiting = status === "waiting";
      if (waiting && (await queuedRun(String(run.runId)))) continue;
      pool++;
      if (waiting && (await waitsOnHuman(String(run.runId)))) continue;
      machine++;
    }
  }
  return { pool, machine };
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
 * Sonde de l'Exécuteur, port injecté dans `core.resolveTicket` (ADR 0019). Aucun Exécuteur n'est
 * livré par ce ticket : la sonde reste fermée et le préflight refuse `sandbox.required: true`.
 * Le ticket #143 la branchera sur `executors/sandcastle/`.
 */
export const sandboxAvailable = async (): Promise<SandboxAvailability> => ({
  ok: false,
  detail: "aucun Exécuteur installé (ADR 0019 : Sandcastle arrive avec le ticket #142)",
});
