/**
 * Dispatcher pur : choisit les tickets prêts à démarrer et impose l'ordre `claim` puis `start`.
 *
 * Le WIP vient du dépôt (`harness.json`), diminué des runs actifs et des PR `agent` ouvertes. Le
 * plafond machine (`machine.json` du Home) borne en plus tous les Projets confondus : le dispatch
 * démarre au plus `min(wip du Projet, place restante sous le plafond machine)`. Un run qui attend
 * un humain ne compte ni dans l'un ni dans l'autre : l'adapter le retire des runs actifs avant
 * d'appeler. `dispatch` absent = démarrage manuel uniquement.
 *
 * Aucune dépendance, aucun import de moteur : TypeScript effaçable uniquement.
 */
import type { DispatchCapabilities } from "./capabilities.ts";
import type { ModelsCheck } from "./models.ts";
import type { NotifyDispatchFailure } from "./notify.ts";
import { planFollowups, type FollowupPlan, type FollowupPr, type FollowupState } from "./followups.ts";
import { emptyRatchetState, planRatchet, type RatchetPlan, type RatchetTickInput } from "./ratchet.ts";
import type { TicketRef } from "./tickets.ts";

export interface DispatchState {
  /** Runs actifs, hors runs en attente d'un humain (la place est libérée avant `ask`). */
  readonly activeRuns: number;
  /** PR ouvertes dont la branche commence par `agent/`. */
  readonly openAgentPrs: number;
  /** Réfs déjà réservées ou en cours : jamais relancées. */
  readonly running: ReadonlyArray<string>;
  /** Budget du pool T3 partagé ; absent = pas de plafond global (appelants hors dispatch). */
  readonly pool?: PoolBudget;
  /** Budget du plafond machine (`machine.json` du Home) ; absent = aucun plafond. */
  readonly machine?: MachineBudget;
}

/** Places du pool `ticket-to-pr` (`harness/pool.ts`), communes à tous les projets. */
export interface PoolBudget {
  /** Places encore libres, tous projets confondus. */
  readonly free: number;
  /** Taille du pool, pour nommer le plafond dans les raisons de non-départ. */
  readonly size: number;
}

/** Places du plafond machine, communes à tous les Projets du Home. */
export interface MachineBudget {
  /** Places encore libres sous le plafond, tous projets confondus. */
  readonly free: number;
  /** Plafond déclaré (`maxRuns`), pour nommer le plafond dans les raisons de non-départ. */
  readonly limit: number;
}

export interface DispatchSkip {
  readonly ref: string;
  readonly reason: string;
}

export type DispatchAction =
  | { readonly type: "claim"; readonly ticket: TicketRef }
  | { readonly type: "start"; readonly ticket: TicketRef };

export interface DispatchPlan {
  readonly actions: ReadonlyArray<DispatchAction>;
  readonly skipped: ReadonlyArray<DispatchSkip>;
  /** Places libres après déduction des runs actifs et des PR `agent`. */
  readonly available: number;
  /** Places du pool restantes après ce plan (à passer au projet suivant du même tick). */
  readonly poolFree: number;
  /** Places du plafond machine restantes après ce plan (à passer au projet suivant du même tick). */
  readonly machineFree: number;
}

/** Plan déterministe : candidats dans l'ordre reçu, `claim` puis `start` par ticket retenu. */
export const planDispatch = (
  dispatch: DispatchCapabilities | undefined,
  candidates: ReadonlyArray<TicketRef>,
  state: DispatchState,
): DispatchPlan => {
  if (dispatch === undefined) {
    return {
      actions: [],
      skipped: candidates.map((ticket) => ({
        ref: ticket.ref,
        reason: "dispatch manuel (harness.json sans dispatch)",
      })),
      available: 0,
      poolFree: state.pool?.free ?? Number.POSITIVE_INFINITY,
      machineFree: state.machine?.free ?? Number.POSITIVE_INFINITY,
    };
  }
  const poolFree = state.pool === undefined ? Number.POSITIVE_INFINITY : Math.max(0, state.pool.free);
  const machineFree =
    state.machine === undefined ? Number.POSITIVE_INFINITY : Math.max(0, state.machine.free);
  const wipFree = Math.max(0, dispatch.wip - state.activeRuns - state.openAgentPrs);
  const available = Math.min(wipFree, poolFree, machineFree);
  const actions: Array<DispatchAction> = [];
  const skipped: Array<DispatchSkip> = [];
  let used = 0;
  for (const ticket of candidates) {
    if (state.running.includes(ticket.ref)) {
      skipped.push({ ref: ticket.ref, reason: "déjà en cours" });
      continue;
    }
    if (ticket.blockedBy.length > 0) {
      skipped.push({ ref: ticket.ref, reason: `bloqué par ${ticket.blockedBy.join(", ")}` });
      continue;
    }
    if (used >= available) {
      const machine = state.machine;
      const pool = state.pool;
      skipped.push({
        ref: ticket.ref,
        reason:
          used >= wipFree
            ? `WIP atteint (${dispatch.wip} : ${state.activeRuns} run(s) + ${state.openAgentPrs} PR agent)`
            : machine !== undefined && used >= machineFree
              ? `plafond machine atteint (maxRuns ${machine.limit} : ${machine.limit - machineFree + used} run(s) tous projets)`
              : pool !== undefined
                ? `pool plein (${pool.size} places tous projets : ${pool.size - poolFree + used} occupée(s))`
                : `WIP atteint (${dispatch.wip} : ${state.activeRuns} run(s) + ${state.openAgentPrs} PR agent)`,
      });
      continue;
    }
    actions.push({ type: "claim", ticket }, { type: "start", ticket });
    used++;
  }
  return { actions, skipped, available, poolFree: poolFree - used, machineFree: machineFree - used };
};

/** Faits de suivi et mémoire locale d'un Projet pour un tick. */
export interface FollowupTick {
  readonly facts: ReadonlyArray<FollowupPr>;
  readonly state: FollowupState;
  /** PR dont un rework tourne déjà (T3) : jamais deux reworks sur la même PR. */
  readonly activeReworkPrs?: ReadonlyArray<string>;
  /** PR dont un refresh tourne déjà (T3) : jamais deux refreshs sur la même PR. */
  readonly activeRefreshPrs?: ReadonlyArray<string>;
}

export interface ProjectTickInput {
  readonly dispatch: DispatchCapabilities | undefined;
  readonly candidates: ReadonlyArray<TicketRef>;
  readonly followups: FollowupTick;
  /** Ratchet quotidien (#233) ; absent = pas de tâche ce tick (ratchet non activé côté adapter). */
  readonly ratchet?: RatchetTickInput;
  readonly state: DispatchState;
}

export interface ProjectTickPlan {
  /** Suivis décidés avant tout nouveau ticket (AC-5). */
  readonly followups: FollowupPlan;
  /** Ratchet du jour, après les suivis et avant les nouveaux tickets (#233). */
  readonly ratchet: RatchetPlan;
  readonly tickets: DispatchPlan;
}

/**
 * Plan d'un Projet : les suivis (rework, refresh) passent avant les nouveaux `ticket-to-pr` et
 * consomment une place du pool et du plafond machine (ainsi qu'un run actif du WIP). Un suivi ne
 * demande pas de place WIP pour lui-même : la PR qu'il corrige en occupe déjà une. Le ratchet du
 * jour suit les suivis — une place restante suffit, sinon il attend le tick suivant sans
 * consommer le jour — et consomme sa place comme un run neuf.
 */
export const planProjectTick = (input: ProjectTickInput): ProjectTickPlan => {
  const poolFree = input.state.pool?.free ?? Number.POSITIVE_INFINITY;
  const machineFree = input.state.machine?.free ?? Number.POSITIVE_INFINITY;
  const slots = Math.max(0, Math.min(poolFree, machineFree));
  const followups = planFollowups(input.followups.facts, input.followups.state, {
    ...(Number.isFinite(slots) ? { slots } : {}),
    ...(input.followups.activeReworkPrs === undefined
      ? {}
      : { activeReworkPrs: input.followups.activeReworkPrs }),
    ...(input.followups.activeRefreshPrs === undefined
      ? {}
      : { activeRefreshPrs: input.followups.activeRefreshPrs }),
  });
  const followupRuns = followups.actions.filter(
    (action) => action.type === "rework" || action.type === "refresh",
  ).length;
  const ratchetPlan: RatchetPlan =
    input.ratchet === undefined
      ? { skipped: [], state: emptyRatchetState }
      : planRatchet({
          ...input.ratchet,
          slots:
            input.ratchet.slots ??
            (Number.isFinite(slots) ? Math.max(0, slots - followupRuns) : undefined),
        });
  const extraRuns = followupRuns + (ratchetPlan.action === undefined ? 0 : 1);
  return {
    followups,
    ratchet: ratchetPlan,
    tickets: planDispatch(input.dispatch, input.candidates, {
      ...input.state,
      activeRuns: input.state.activeRuns + extraRuns,
      ...(input.state.pool === undefined
        ? {}
        : { pool: { free: Math.max(0, input.state.pool.free - extraRuns), size: input.state.pool.size } }),
      ...(input.state.machine === undefined
        ? {}
        : {
            machine: {
              free: Math.max(0, input.state.machine.free - extraRuns),
              limit: input.state.machine.limit,
            },
          }),
    }),
  };
};

export interface DispatchHandlers {
  readonly claim: (ticket: TicketRef) => Promise<void>;
  readonly start: (ticket: TicketRef) => Promise<void>;
}

export interface DispatchFailure {
  readonly ref: string;
  readonly step: "claim" | "start";
  readonly error: string;
}

export interface DispatchExecution {
  readonly started: ReadonlyArray<string>;
  readonly failed: ReadonlyArray<DispatchFailure>;
  readonly skipped: ReadonlyArray<DispatchSkip>;
}

const message = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/**
 * Exécute un plan : `claim` puis `start` par ticket. Un `claim` en échec ne lance pas le ticket ;
 * l'échec est rendu à l'adapter, qui décide de le signaler ou de libérer la réservation.
 */
export const executeDispatch = async (
  plan: DispatchPlan,
  handlers: DispatchHandlers,
): Promise<DispatchExecution> => {
  if (plan.actions.length % 2 !== 0) {
    throw new Error("plan de dispatch invalide : actions non appariées");
  }
  const started: Array<string> = [];
  const failed: Array<DispatchFailure> = [];
  for (let index = 0; index < plan.actions.length; index += 2) {
    const claim = plan.actions[index];
    const start = plan.actions[index + 1];
    if (
      claim?.type !== "claim" ||
      start?.type !== "start" ||
      claim.ticket.ref !== start.ticket.ref
    ) {
      throw new Error("plan de dispatch invalide : claim puis start attendus");
    }
    try {
      await handlers.claim(claim.ticket);
    } catch (error) {
      failed.push({ ref: claim.ticket.ref, step: "claim", error: message(error) });
      continue;
    }
    try {
      await handlers.start(start.ticket);
      started.push(start.ticket.ref);
    } catch (error) {
      failed.push({ ref: start.ticket.ref, step: "start", error: message(error) });
    }
  }
  return { started, failed, skipped: plan.skipped };
};

const DURATION = /^(\d+)\s*(second|minute|hour|day)s?$/i;

/** Durée humaine (`30 seconds`, `2 minutes`, `1 hour`, `1 day`) en millisecondes, ou `undefined`. */
export const durationMs = (value: string): number | undefined => {
  const match = DURATION.exec(value.trim());
  if (match === null) return undefined;
  const amount = Number(match[1]);
  const unit = (match[2] ?? "").toLowerCase();
  const factor =
    unit === "second" ? 1_000 : unit === "minute" ? 60_000 : unit === "hour" ? 3_600_000 : 86_400_000;
  return Number.isFinite(amount) ? amount * factor : undefined;
};

/** `true` si la cadence est due depuis `last` ; une cadence invalide ne déclenche rien. */
export const dispatchDue = (last: string | undefined, every: string, now: string): boolean => {
  if (last === undefined) return true;
  const interval = durationMs(every);
  if (interval === undefined) return false;
  const lastMs = Date.parse(last);
  const nowMs = Date.parse(now);
  return Number.isFinite(lastMs) && Number.isFinite(nowMs) && nowMs - lastMs >= interval;
};

export interface DispatchProjectReport {
  readonly project: string;
  readonly started: ReadonlyArray<string>;
  readonly skipped: ReadonlyArray<string>;
  readonly failed: ReadonlyArray<string>;
  readonly reason?: string;
}

/** Raison portée par le rapport quand le contrat `models.json` du Home est invalide (#314). */
export const MODELS_INVALID_REASON = "models.json invalide";

/**
 * Garde préflight du tick `dispatch` (#314, AC-1) : le contrat `models.json` du Home est lu en tête
 * de tick ; invalide, le tick rend un rapport en échec par projet dispatché (raison et erreurs) et
 * l'adapter ne claim rien — fini les tickets claimés puis morts à `resolve` en ~100 ms (incident du
 * 2026-12-10). Contrat valide (ou absent) : `undefined`, le tick suit son cours inchangé.
 */
export const modelsInvalidReport = (
  check: Pick<ModelsCheck, "ok" | "errors">,
  projects: ReadonlyArray<string>,
): ReadonlyArray<DispatchProjectReport> | undefined => {
  if (check.ok) return undefined;
  const failures = check.errors.length > 0 ? [...check.errors] : [MODELS_INVALID_REASON];
  return projects.map((project) => ({
    project,
    started: [],
    skipped: [],
    failed: [...failures],
    reason: MODELS_INVALID_REASON,
  }));
};

/**
 * Projection des échecs d'un rapport de tick pour `notify.computeNotifications` (#314, AC-2) :
 * une entrée par projet en erreur (`failed` non vide), raison du tick ou repli générique. Le
 * dédoublonnage par (projet, raison) est la décision de `notify.ts`, pas de cette projection.
 */
export const dispatchFailures = (
  report: ReadonlyArray<DispatchProjectReport>,
): ReadonlyArray<NotifyDispatchFailure> =>
  report
    .filter((entry) => entry.failed.length > 0)
    .map((entry) => ({
      project: entry.project,
      reason: entry.reason ?? "erreur de dispatch",
      failures: [...entry.failed],
    }));

/**
 * Raison de terminer le tick en `skipped` (masqué par défaut dans les listes de runs), ou
 * `undefined` dès qu'au moins un projet a démarré un ticket ou rencontré une erreur.
 */
export const dispatchIdleReason = (
  report: ReadonlyArray<DispatchProjectReport>,
): string | undefined => {
  if (report.some((entry) => entry.started.length > 0 || entry.failed.length > 0)) {
    return undefined;
  }
  if (report.length === 0) return "aucun projet en dispatch";
  return report
    .map((entry) =>
      entry.reason !== undefined
        ? `${entry.project}: ${entry.reason}`
        : entry.skipped.length > 0
          ? `${entry.project}: ${entry.skipped.length} en attente`
          : `${entry.project}: rien de prêt`,
    )
    .join(" ; ");
};
