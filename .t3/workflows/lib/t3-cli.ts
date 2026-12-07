/**
 * CLI `t3` de l'adapter : le seul module du kit qui la lance (ADR 0001). Le cœur (`harness/`)
 * reçoit des ports injectés et ne connaît ni binaire, ni argv, ni état du workflow.
 *
 * `waitsOnHuman`, `queuedRun`, `activeDispatchRuns`, `runsHoldingPool` et `startTicketRun` lisent
 * ou démarrent les runs ; `sandboxAvailable` sonde l'Exécuteur (ADR 0019) et `cageFor` construit
 * son client. La configuration d'hôte (image, auth dédié, politique d'egress) vient de
 * l'environnement du service T3, jamais d'un fichier du dépôt cible.
 */
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { agentHome, exec, execInput, KIT_ROOT, sh, tail, type Resolved, type SandboxAvailability, type Worktree } from "../../../harness/core.ts";
import { CageRun, type CageTransport } from "../../../harness/cage.ts";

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
 * Sonde de l'Exécuteur, port injecté dans `core.resolveTicket` (ADR 0019). Fermée par défaut :
 * sans runner, dépendances Sandcastle, Docker et configuration d'hôte, un run `sandbox.required`
 * est refusé avant tout clone ou worktree.
 */
export interface ExecutorConfig {
  readonly runner: string;
  readonly image: string;
  readonly authFile: string;
  readonly policyFile: string;
}

export type ExecutorConfigCheck =
  | { readonly ok: true; readonly config: ExecutorConfig }
  | { readonly ok: false; readonly detail: string };

const expandHome = (path: string): string => (path.startsWith("~/") ? join(homedir(), path.slice(2)) : path);

/** Configuration d'hôte de l'Exécuteur, lue dans l'environnement du service T3 (ADR 0019). */
export const readExecutorConfig = (
  home?: string,
  env: Readonly<Record<string, string | undefined>> = process.env,
): ExecutorConfigCheck => {
  const runner = expandHome(env.AGENT_KIT_EXECUTOR_RUNNER?.trim() || join(KIT_ROOT, "executors/sandcastle/runner.mjs"));
  const image = env.AGENT_KIT_EXECUTOR_IMAGE?.trim();
  const homeDir = (() => {
    try {
      return agentHome(home);
    } catch {
      return join(homedir(), ".config/agent-kit");
    }
  })();
  const authFile = expandHome(env.AGENT_KIT_EXECUTOR_AUTH_FILE?.trim() || join(homedir(), ".config/agent-kit/auth.json"));
  const policyFile = expandHome(env.AGENT_KIT_EXECUTOR_POLICY_FILE?.trim() || join(homeDir, "egress-policy.json"));
  if (image === undefined || image === "") {
    return {
      ok: false,
      detail:
        "AGENT_KIT_EXECUTOR_IMAGE absent : le Home fournit l'image de la Cage (ADR 0019). Fixer AGENT_KIT_EXECUTOR_IMAGE dans ~/.t3/service.env, puis redémarrer T3.",
    };
  }
  if (!existsSync(runner)) {
    return { ok: false, detail: `runner de l'Exécuteur introuvable : ${runner} (attendu : ${join(KIT_ROOT, "executors/sandcastle/runner.mjs")})` };
  }
  if (!existsSync(authFile)) {
    return { ok: false, detail: `fichier d'authentification dédié absent : ${authFile} (AGENT_KIT_EXECUTOR_AUTH_FILE)` };
  }
  if (!existsSync(policyFile)) {
    return {
      ok: false,
      detail: `politique d'egress absente : ${policyFile} (AGENT_KIT_EXECUTOR_POLICY_FILE, ou egress-policy.json du Home)`,
    };
  }
  return { ok: true, config: { runner, image, authFile, policyFile } };
};

/** Docker répond-il ? Séparé pour que les tests n'exigent pas le démon. */
export const dockerAvailable = async (): Promise<boolean> =>
  (await exec("docker", ["info"], { cwd: KIT_ROOT, timeoutMs: 15_000 })).code === 0;

export const sandboxAvailable = async (
  check: ExecutorConfigCheck = readExecutorConfig(),
  dockerProbe: () => Promise<boolean> = dockerAvailable,
): Promise<SandboxAvailability> => {
  if (!check.ok) return { ok: false, detail: check.detail };
  const sandcastle = join(dirname(check.config.runner), "node_modules/@ai-hero/sandcastle");
  if (!existsSync(sandcastle)) {
    return {
      ok: false,
      detail: `dépendances Sandcastle absentes : cd ${dirname(check.config.runner)} && npm ci --ignore-scripts (ADR 0019)`,
    };
  }
  if (!(await dockerProbe().catch(() => false))) {
    return { ok: false, detail: "Docker indisponible pour l'Exécuteur (ADR 0019) : la Cage ne peut pas démarrer" };
  }
  return { ok: true, detail: `Exécuteur prêt (${check.config.runner}, image ${check.config.image})` };
};

/** Transport réel du contrat JSON : runner.mjs sur stdin, dernière ligne JSON de stdout. */
export const createCageTransport = (runner: string): CageTransport => ({
  async call(request) {
    const out = await execInput(process.execPath, [runner], JSON.stringify(request), {
      cwd: KIT_ROOT,
      timeoutMs: 24 * 60 * 60_000,
    });
    const line = out.stdout
      .split("\n")
      .map((candidate) => candidate.trim())
      .filter((candidate) => candidate.startsWith("{"))
      .pop();
    if (line === undefined) {
      throw new Error(`Exécuteur : aucune réponse JSON (code ${out.code})\n${tail(out.stderr, 2_000)}`);
    }
    if (out.code === 124) throw new Error("Exécuteur : timeout de la Cage (24 h)");
    return JSON.parse(line) as Record<string, unknown>;
  },
});

/**
 * Client de Cage pour un run sandboxé. `model` est le `provider/modèle#variante` du rôle ; le
 * workflow le choisit par étape (`withModel`), car l'adapter ne connaît pas les rôles.
 */
export const cageFor = (r: Resolved, wt: Worktree, runId: string, model: string): CageRun => {
  const check = readExecutorConfig();
  if (!check.ok) throw new Error(check.detail);
  const safeRunId = runId.replace(/[^A-Za-z0-9._-]/g, "-").slice(0, 64).replace(/^[^A-Za-z0-9]+/, "") || "run";
  return new CageRun({
    repo: r.repo,
    runId: safeRunId,
    runDir: wt.path,
    branch: wt.branch,
    baseSha: wt.baseSha,
    artifacts: wt.artifacts,
    image: check.config.image,
    model,
    authFile: check.config.authFile,
    policyFile: check.config.policyFile,
    transport: createCageTransport(check.config.runner),
  });
};
