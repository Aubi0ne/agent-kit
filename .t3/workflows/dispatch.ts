/**
 * dispatch — adapter T3. Toutes les minutes, démarre les tickets prêts des projets listés dans la
 * section `## Dispatch` du home, selon leur `harness.json` (cadence et WIP) et le plafond machine
 * du Home (`machine.json`). La décision est dans `harness/dispatch.ts` ; ce fichier ne fait que
 * lire le contrat, compter et lancer les runs.
 *
 * À chaque tick, qu'un projet soit dû ou non, et même quand le dispatch est en pause (la pause
 * elle-même est signalée au-delà de 30 min), il signale sur ntfy ce qui attend un humain (PR
 * `agent` à merger, ticket en cours sans run depuis ≥10 min, tick dispatch en erreur dédoublonné
 * par (projet, raison), run en pause, question ouverte, étape figée, version sortante) — alerte
 * seulement : il ne merge, ne ferme, ne relance ni ne libère rien (#315, #314). La décision est
 * pure dans `harness/notify.ts` ; l'adapter lit l'état, POSTe sur `NTFY_TOPIC_URL` et
 * enregistre les clés envoyées. Variable absente : les notifications vont seulement dans le
 * rapport du tick, sans erreur. Un échec d'envoi n'échoue jamais le dispatch.
 *
 * `every("1 minute")` est le minimum T3 ; la cadence réelle de chaque dépôt (`dispatch.every`) est
 * vérifiée via `dispatch.dispatchDue` et l'état local (`core.lastDispatch` / `recordDispatch`).
 * En tête du step `dispatch`, le contrat `models.json` du Home est relu (`readModelsConfig`) :
 * invalide, le tick rend un rapport en échec par projet et ne claim rien (#314, AC-1) — plus de
 * tickets claimés puis morts à `resolve` en ~100 ms.
 *
 * Avant tout nouveau ticket, le tick relit l'état de la forge et lance les suivis dus (`rework` sur
 * un check requis en échec, un seul `refresh` par tick et par Projet choisi parmi les branches en
 * retard (priorité `merge-next`, sinon la plus ancienne prête), `after-merge` sur une PR mergée)
 * sous une clé idempotente (ADR 0025, 0029, 0036). Après les suivis, le ratchet quotidien
 * (opt-in `ratchet.files`, #233) peut lancer un run qui résorbe une entrée de dette du Projet : au
 * plus un par jour, jamais sur une entrée déjà en PR.
 *
 * Disjoncteur (#320) : deux runs consécutifs d'un même Projet terminés `stopped`/`failed` en moins
 * de 60 s posent la pause du dispatch (notification immédiate) avant tout nouveau claim ; elle
 * n'est levée que par `just dispatch-resume`.
 *
 * Chaque step ouvre `t3cli.withRunCache` : les runs T3 sont lus une fois par step, pas une fois par
 * projet et par compte (chaque lecture démarre un processus `t3`).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as core from "../../harness/core.ts";
import * as capabilities from "../../harness/capabilities.ts";
import * as tickets from "../../harness/tickets.ts";
import * as dispatch from "../../harness/dispatch.ts";
import * as followups from "../../harness/followups.ts";
import * as ratchet from "../../harness/ratchet.ts";
import * as machine from "../../harness/machine.ts";
import * as models from "../../harness/models.ts";
import * as notify from "../../harness/notify.ts";
import * as glance from "../../harness/glance.ts";
import * as prLink from "../../harness/pr-link.ts";
import { projectOfRun, ticketRefOf, type RawRun } from "../../harness/runs.ts";
import * as t3cli from "./lib/t3-cli.ts";
import { POOL_CONCURRENCY } from "../../harness/pool.ts";
import { io } from "./lib/schemas.ts";

const { workflow, step, every, title, tags, skip, Tick } = T3;

interface ProjectReportState {
  project: string;
  started: Array<string>;
  skipped: Array<string>;
  failed: Array<string>;
  reason?: string;
}

const ProjectReport = Schema.Struct({
  project: Schema.String,
  started: Schema.Array(Schema.String),
  skipped: Schema.Array(Schema.String),
  failed: Schema.Array(Schema.String),
  reason: Schema.optional(Schema.String),
});
const Report = Schema.Array(ProjectReport);

const Notified = Schema.Struct({
  key: Schema.String,
  title: Schema.String,
  body: Schema.String,
  url: Schema.optional(Schema.String),
  tags: Schema.Array(Schema.String),
});
const NotifyReport = Schema.Array(Notified);

/** `workflow@version` attendus d'après `versions.json` (snapshot servi) ; illisible = aucun connu. */
const knownWorkflows = (): Array<string> => {
  try {
    const versions = JSON.parse(readFileSync(join(core.KIT_ROOT, ".t3/workflows/versions.json"), "utf8")) as Record<
      string,
      { readonly version?: unknown }
    >;
    return t3cli.expectedWorkflows(versions);
  } catch {
    return [];
  }
};

/**
 * Envoi ntfy best-effort : `false` quand l'envoi a échoué (la clé n'est pas enregistrée). Le jeton
 * d'accès de l'hôte (`NTFY_ACCESS_TOKEN`), quand il est fourni, part en `Authorization: Bearer`.
 */
const postNtfy = async (
  topic: string,
  message: {
    readonly title: string;
    readonly body: string;
    readonly url?: string;
    readonly tags: ReadonlyArray<string>;
    readonly priority?: number;
  },
  token?: string,
): Promise<boolean> => {
  try {
    const response = await fetch(topic, {
      method: "POST",
      body: message.body,
      headers: {
        ...notify.ntfyHeaders(message),
        ...(token === undefined ? {} : { Authorization: `Bearer ${token}` }),
      },
      signal: AbortSignal.timeout(10_000),
    });
    return response.ok;
  } catch {
    return false;
  }
};

export default workflow(
  "dispatch",
  { version: 23, payload: Tick, concurrency: 1, triggers: [every("1 minute")] },
  Effect.fn(function* (tick) {
    // Pause posée (drainage, maintenance, disjoncteur) : aucun run ne démarre, mais les
    // notifications humaines continuent (#247, AC-2) : une pause prolongée est elle-même une
    // attente humaine.
    let pause = core.readDispatchPause();

    let report: Array<ProjectReportState> = [];
    if (pause === undefined) {
      yield* title(`Dispatch ${tick.scheduledAt.slice(0, 16).replace("T", " ")}`);

      report = yield* step(
        "dispatch",
        {
          returns: Report,
          retry: { times: 1, schedule: Schedule.exponential("30 seconds") },
        },
        io(() => t3cli.withRunCache(async () => {
          const home = core.agentHome();
          // Préflight (#314, AC-1) : un contrat models.json invalide rend le tick en échec
          // AVANT tout claim — resolveTicket le refuserait de toute façon, ~100 ms et un label en plus.
          const projectNames = core.readDispatchProjects(home);
          const modelsReport = dispatch.modelsInvalidReport(models.readModelsConfig(home), projectNames);
          if (modelsReport !== undefined) return [...modelsReport];
          const machineCheck = machine.readMachineConfig(home);
          if (!machineCheck.ok) throw new Error(machineCheck.errors.join("\n"));
          const maxRuns = machineCheck.config?.maxRuns;
          // Une seule capacité pour tous les projets : les runs qui tiennent déjà une place sont
          // déduits une fois par tick, puis consommés projet après projet. Le pool compte les gates,
          // le plafond machine non : un run qui attend un humain ne consomme pas de RAM.
          // Reaper (avant tout comptage) : un run de suivi `refresh`/`rework` resté en pause sur un
          // échec alors que sa PR est close tient une place du pool et du WIP indéfiniment
          // (incident 2026-12-12 : refresh figé 64 h sur une branche supprimée après merge). La
          // décision pure vit dans followups.planReapFollowups : PR confirmée close + pause hors
          // grâce seulement ; tout échec du reaper est journalisé et n'arrête jamais le tick.
          const reaped: Array<followups.ReapCandidate> = [];
          const reapFailed: Array<string> = [];
          try {
            const paused = await t3cli.pausedFollowupRuns();
            if (paused.length > 0) {
              const prStates: Record<string, followups.ReapPrState> = {};
              for (const candidate of paused) {
                if (candidate.pr === undefined || candidate.project === undefined) continue;
                if (!candidate.lastStepFailed) continue;
                const updatedMs = candidate.updatedAt === undefined ? Number.NaN : Date.parse(candidate.updatedAt);
                if (
                  Number.isFinite(updatedMs) &&
                  Date.parse(tick.scheduledAt) - updatedMs < followups.REAP_GRACE_MS
                ) {
                  continue;
                }
                const key = `${candidate.project}:${candidate.pr}`;
                if (prStates[key] !== undefined) continue;
                try {
                  const project = core.resolveProject(candidate.project, home);
                  prStates[key] = await followups.prLifecycleState(project.path, project.remote, candidate.pr);
                } catch {
                  prStates[key] = "unknown";
                }
              }
              for (const candidate of followups.planReapFollowups(paused, prStates, tick.scheduledAt)) {
                try {
                  await t3cli.cancelRun(candidate.runId, candidate.reason);
                  reaped.push(candidate);
                } catch (error) {
                  reapFailed.push(
                    `${candidate.runId}: ${error instanceof Error ? error.message : String(error)}`,
                  );
                }
              }
            }
          } catch (error) {
            reapFailed.push(`reaper: ${error instanceof Error ? error.message : String(error)}`);
          }
          const slots = await t3cli.runsHoldingSlots();
          let poolFree = Math.max(0, POOL_CONCURRENCY - slots.pool);
          let machineFree =
            maxRuns === undefined ? Number.POSITIVE_INFINITY : Math.max(0, maxRuns - slots.machine);
          const out: Array<{
            project: string;
            started: Array<string>;
            skipped: Array<string>;
            failed: Array<string>;
            reason?: string;
          }> = [];
          if (reaped.length > 0 || reapFailed.length > 0) {
            out.push({
              project: "reaper",
              started: reaped.map(
                (candidate) => `cancel ${candidate.workflow} ${candidate.runId} (${candidate.reason})`,
              ),
              skipped: [],
              failed: reapFailed,
              reason: "suivis paused en échec sur PR close annulés avant comptage",
            });
          }
          // Disjoncteur (#320) : deux runs consécutifs du même projet morts en moins de 60 s posent
          // la pause globale avant tout nouveau claim ; seule la reprise humaine la lève.
          const recent = await t3cli.recentRuns();
          let breakerReason: string | undefined;

          for (const name of projectNames) {
            if (breakerReason !== undefined) {
              out.push({
                project: name,
                started: [],
                skipped: [],
                failed: [],
                reason: "dispatch en pause (circuit-breaker)",
              });
              continue;
            }
            const resumedAt = core.lastDispatchResume();
            const trip = dispatch.dispatchCircuitBreaker(
              name,
              recent,
              resumedAt === undefined ? {} : { since: resumedAt },
            );
            if (trip !== undefined) {
              core.dispatchPause(trip.reason, { immediate: true });
              breakerReason = trip.reason;
              out.push({
                project: name,
                started: [],
                skipped: [],
                failed: [],
                reason: `dispatch en pause : ${trip.reason}`,
              });
              continue;
            }
            try {
              const project = core.resolveProject(name, home);
              const contract = capabilities.readCapabilities(project.path);
              if (!contract.ok || contract.capabilities === undefined) {
                out.push({
                  project: name,
                  started: [],
                  skipped: [],
                  failed: contract.errors,
                  reason: "contrat invalide",
                });
                continue;
              }
              const caps = contract.capabilities;
              if (caps.dispatch === undefined) {
                out.push({
                  project: name,
                  started: [],
                  skipped: [],
                  failed: [],
                  reason: "dispatch manuel",
                });
                continue;
              }
              if (!dispatch.dispatchDue(core.lastDispatch(name), caps.dispatch.every, tick.scheduledAt)) {
                out.push({
                  project: name,
                  started: [],
                  skipped: [],
                  failed: [],
                  reason: `pas dû (${caps.dispatch.every})`,
                });
                continue;
              }

              const forge = core.forgeOf(project.remote);
              const port = tickets.ticketPort(
                caps.tickets,
                forge?.kind === "github" ? { slug: forge.slug } : {},
              );
              const candidates = await port.listReady(project.path);
              // Les suivis (rework, refresh, after-merge) passent avant tout nouveau ticket (ADR 0025, AC-5).
              const facts =
                caps.tickets.kind === "github"
                  ? await followups.readFollowups(project.path, project.remote, caps.tickets.labels.prOpen)
                  : [];
              const openPrs = await core.listOpenAgentPrs(project.path, project.remote);
              const activeReworkPrs = await t3cli.activeReworkPrs(name);
              const activeRefreshPrs = await t3cli.activeRefreshPrs(name);
              const projectTick = dispatch.planProjectTick({
                dispatch: caps.dispatch,
                candidates,
                followups: {
                  facts,
                  state: followups.readFollowupState(name),
                  activeReworkPrs,
                  activeRefreshPrs,
                },
                // Ratchet quotidien (#233) : seulement si le Projet a opté (`ratchet.files`).
                ...(caps.ratchet === undefined
                  ? {}
                  : {
                      ratchet: {
                        enabled: true,
                        entries: ratchet.readRatchetDebt(project.path, caps.ratchet.files),
                        openPrs,
                        state: ratchet.readRatchetState(name),
                        now: tick.scheduledAt,
                        activeRuns: await t3cli.activeRatchetRuns(name),
                        sandboxRequired: caps.sandbox.required,
                      },
                    }),
                state: {
                  activeRuns: await t3cli.activeDispatchRuns(name),
                  openAgentPrs: openPrs.length,
                  // #315 AC-1 : les refs réellement prises en charge par un run non terminé,
                  // jamais relancées — au lieu d'un tableau vide en dur.
                  running: await t3cli.activeTicketRefs(name),
                  pool: { free: poolFree, size: POOL_CONCURRENCY },
                  ...(maxRuns === undefined ? {} : { machine: { free: machineFree, limit: maxRuns } }),
                },
              });
              // Mode shadow (T3) : décision pure relue sur la base, journal local seulement — aucune
              // tâche, aucun label, aucun ntfy, aucune écriture forge. Le défaut `human` reste inactif.
              const baseContract = capabilities.readCapabilitiesAt(project.path, project.base);
              if (baseContract.ok && baseContract.capabilities?.pr.merge === "shadow") {
                const baseCaps = baseContract.capabilities;
                for (const pr of facts) {
                  if (pr.merged || pr.closed) continue;
                  const risk =
                    (await core.mergeRiskAt(project.path, pr.base || project.base, pr.head)) ??
                    "unknown";
                  const decision = followups.mergeDecisionForPr(pr, {
                    prCapabilities: baseCaps.pr,
                    shots: baseCaps.shots,
                    risk,
                    activeRework: activeReworkPrs.includes(pr.number),
                    activeRefresh: activeRefreshPrs.includes(pr.number),
                    reworkRequired: projectTick.followups.actions.some(
                      (action) => (action.type === "rework" || action.type === "escalate") && action.pr.number === pr.number,
                    ),
                    refreshRequired: projectTick.followups.actions.some(
                      (action) => action.type === "refresh" && action.pr.number === pr.number,
                    ),
                  });
                  followups.recordShadowDecision({
                    at: tick.scheduledAt,
                    project: name,
                    issue: pr.issue,
                    pr: pr.number,
                    ...(pr.url === "" ? {} : { url: pr.url }),
                    ...(pr.head === "" ? {} : { head: pr.head }),
                    decision: decision.decision,
                    reasons: decision.reasons,
                  });
                }
              }
              const started: Array<string> = [];
              const skipped: Array<string> = projectTick.followups.skipped.map(
                (entry) => `${entry.issue}: ${entry.reason}`,
              );
              const failed: Array<string> = [];
              const failedKeys = new Set<string>();
              for (const action of projectTick.followups.actions) {
                try {
                  if (action.type === "after-merge") {
                    await t3cli.startFollowupRun(
                      "after-merge",
                      `${name}/${action.key}`,
                      {
                        repoPath: name,
                        issue: action.pr.issue,
                        pr: action.pr.number,
                        url: action.pr.url,
                        ...(action.pr.mergedAt === undefined ? {} : { mergedAt: action.pr.mergedAt }),
                      },
                      home,
                    );
                    started.push(`after-merge ${action.pr.issue}`);
                  } else if (action.type === "refresh") {
                    await t3cli.startFollowupRun(
                      "refresh",
                      `${name}/${action.key}`,
                      {
                        repoPath: name,
                        issue: action.pr.issue,
                        pr: action.pr.number,
                        url: action.pr.url,
                        branch: action.pr.branch,
                        head: action.pr.head,
                        base: action.pr.base,
                        ...(action.pr.behindBy === undefined ? {} : { behindBy: action.pr.behindBy }),
                        ...(action.pr.baseHead === undefined ? {} : { baseHead: action.pr.baseHead }),
                      },
                      home,
                    );
                    started.push(`refresh ${action.pr.issue}`);
                  } else if (action.type === "rework") {
                    await t3cli.startFollowupRun(
                      "rework",
                      `${name}/${action.key}`,
                      {
                        repoPath: name,
                        issue: action.pr.issue,
                        pr: action.pr.number,
                        url: action.pr.url,
                        branch: action.pr.branch,
                        head: action.pr.head,
                        check: action.check.name,
                        ...(action.check.link === undefined ? {} : { checkLink: action.check.link }),
                      },
                      home,
                    );
                    started.push(`rework ${action.pr.issue} (${action.check.name})`);
                  } else if (action.type === "escalate") {
                    await followups.reportHuman(
                      project.path,
                      project.remote,
                      caps.tickets.labels.prOpen,
                      { issue: action.pr.issue, comment: followups.escalationComment(action) },
                    );
                    skipped.push(`${action.pr.issue}: ready-for-human (${action.check.name})`);
                  } else {
                    await followups.reportHuman(
                      project.path,
                      project.remote,
                      caps.tickets.labels.prOpen,
                      { issue: action.pr.issue, comment: followups.conflictComment(action) },
                    );
                    skipped.push(`${action.pr.issue}: ready-for-human (conflit avec ${action.pr.base})`);
                  }
                } catch (error) {
                  failedKeys.add(action.key);
                  failed.push(
                    `${action.type} ${action.pr.issue}: ${error instanceof Error ? error.message : String(error)}`,
                  );
                }
              }
              // Une action en échec n'est pas marquée traitée : le tick suivant la rejoue.
              followups.writeFollowupState(name, {
                handled: projectTick.followups.state.handled.filter((key) => !failedKeys.has(key)),
                attempts: projectTick.followups.state.attempts.filter((attempt) => !failedKeys.has(attempt.key)),
              });
              for (const skip of projectTick.ratchet.skipped) {
                skipped.push(`ratchet ${skip.ref}: ${skip.reason}`);
              }
              // Ratchet du jour (#233) : le jour n'est consommé que si le run démarre.
              if (projectTick.ratchet.action !== undefined) {
                const action = projectTick.ratchet.action;
                try {
                  await t3cli.startFollowupRun(
                    "ratchet",
                    `${name}/${action.key}`,
                    {
                      repoPath: name,
                      baseline: action.entry.baseline,
                      file: action.entry.file,
                      rule: action.entry.rule,
                      count: action.entry.count,
                    },
                    home,
                  );
                  ratchet.writeRatchetState(name, projectTick.ratchet.state);
                  started.push(`ratchet ${action.entry.file} (${action.entry.rule})`);
                } catch (error) {
                  failed.push(
                    `ratchet ${action.entry.file}: ${error instanceof Error ? error.message : String(error)}`,
                  );
                }
              }
              poolFree = projectTick.tickets.poolFree;
              machineFree = projectTick.tickets.machineFree;
              const fetched = new Map<string, tickets.Ticket>();
              const execution = await dispatch.executeDispatch(projectTick.tickets, {
                claim: async (ticket) => {
                  const full = await port.fetch(project.path, ticket.ref);
                  fetched.set(ticket.ref, full);
                  await port.claim(project.path, full);
                },
                start: async (ticket) => {
                  try {
                    // Le label humain `allow-guard-changes` suit le ticket : sans lui, aucune levée.
                    const label = caps.tickets.labels.allowGuardChanges ?? "allow-guard-changes";
                    const lift = (ticket.labels ?? []).includes(label);
                    await t3cli.startTicketRun(name, ticket.ref, home, lift);
                  } catch (error) {
                    const full = fetched.get(ticket.ref);
                    if (full !== undefined) {
                      await port.release(
                        project.path,
                        full,
                        error instanceof Error ? error.message : String(error),
                      );
                    }
                    throw error;
                  }
                },
              });
              core.recordDispatch(name, tick.scheduledAt);
              out.push({
                project: name,
                started: [...started, ...execution.started],
                skipped: [...skipped, ...projectTick.tickets.skipped.map((skip) => `${skip.ref}: ${skip.reason}`)],
                failed: [
                  ...failed,
                  ...execution.failed.map((failure) => `${failure.ref} (${failure.step}): ${failure.error}`),
                ],
              });
            } catch (error) {
              out.push({
                project: name,
                started: [],
                skipped: [],
                failed: [error instanceof Error ? error.message : String(error)],
                reason: "erreur",
              });
            }
          }
          return out;
        })),
      );
    }

    // Le disjoncteur a pu poser la pause pendant le step dispatch : le step notify la voit et la
    // signale tout de suite (priorité haute), puis le tick sort en skip comme toute pause.
    if (pause === undefined) pause = core.readDispatchPause();

    // Notifications humaines à chaque tick, que les projets soient dus ou non, et même quand le
    // dispatch est en pause : une pause prolongée est une attente humaine (#247). Un échec de
    // lecture ou d'envoi n'échoue jamais le dispatch : il est rendu dans le rapport.
    const notified = yield* step(
      "notify",
      {
        returns: NotifyReport,
        retry: { times: 0 },
      },
      io(() => t3cli.withRunCache(async () => {
        const delivered: Array<{
          key: string;
          title: string;
          body: string;
          url?: string;
          tags: Array<string>;
        }> = [];
        try {
          const home = core.agentHome();
          const names = core.readDispatchProjects(home);
          const prs: Array<notify.NotifyPr> = [];
          const projects: Array<notify.NotifyProjectState> = [];
          const inProgress: Array<notify.NotifyInProgress> = [];
          const waitingHuman: Array<notify.NotifyWaitingHuman> = [];
          const unlinkedPrs: Array<notify.NotifyUnlinkedPr> = [];
          const glanceProjects: Array<glance.GlanceProject> = [];
          const readyForHuman: Array<glance.GlanceTicket> = [];
          const agentFailed: Array<glance.GlanceTicket> = [];
          for (const name of names) {
            try {
              const project = core.resolveProject(name, home);
              const contract = capabilities.readCapabilities(project.path);
              const wip =
                contract.ok && contract.capabilities?.dispatch !== undefined
                  ? contract.capabilities.dispatch.wip
                  : 0;
              const details = await core.listOpenAgentPrs(project.path, project.remote);
              for (const pr of details) {
                prs.push({
                  project: name,
                  number: pr.number,
                  title: pr.title,
                  url: pr.url,
                  isDraft: pr.isDraft,
                  headSha: pr.headSha,
                  reasons: notify.parseWatchReasons(pr.body),
                });
              }
              const activeRuns = await t3cli.activeDispatchRuns(name).catch(() => 0);
              let retainedReady = 0;
              if (wip - activeRuns - details.length <= 0 && contract.ok && contract.capabilities !== undefined) {
                try {
                  const forge = core.forgeOf(project.remote);
                  const port = tickets.ticketPort(
                    contract.capabilities.tickets,
                    forge?.kind === "github" ? { slug: forge.slug } : {},
                  );
                  const ready = await port.listReady(project.path);
                  retainedReady = ready.filter((ticket) => ticket.blockedBy.length === 0).length;
                } catch {
                  retainedReady = 0;
                }
              }
              // Tickets en cours (#315) et issues qui attendent un humain (#373 : `agent:failed`
              // et `ready-for-human`) : lus par le port du kind ; illisibles ou kind sans lecture
              // (`recipe`), la détection n'en invente aucun ce tick-ci.
              let queue: ReadonlyArray<glance.GlanceQueueTicket> | undefined;              if (contract.ok && contract.capabilities !== undefined) {
                try {
                  const forge = core.forgeOf(project.remote);
                  const port = tickets.ticketPort(
                    contract.capabilities.tickets,
                    forge?.kind === "github" ? { slug: forge.slug } : {},
                  );
                  try {
                    for (const ticket of (await port.listInProgress?.(project.path)) ?? []) {
                      inProgress.push({
                        project: name,
                        ref: ticket.ref,
                        title: ticket.title,
                        ...(ticket.url === undefined ? {} : { url: ticket.url }),
                        ...(ticket.labeledAt === undefined ? {} : { labeledAt: ticket.labeledAt }),
                      });
                    }
                  } catch {
                    // Tracker illisible : déjà signalé pour les PR ci-dessus, rien à ajouter ici.
                  }
                  try {
                    for (const ticket of (await port.listWaitingHuman?.(project.path)) ?? []) {
                      waitingHuman.push({
                        project: name,
                        ref: ticket.ref,
                        title: ticket.title,
                        ...(ticket.url === undefined ? {} : { url: ticket.url }),
                        state: ticket.state,
                        label: ticket.label,
                        ...(ticket.labeledAt === undefined ? {} : { labeledAt: ticket.labeledAt }),
                      });
                    }
                  } catch {
                    // Tracker illisible : les notifications d'attente humaine ne sont pas alimentées.
                  }
                  // File du Glance (#372) : prêts débloqués vs bloqués ; absent si le port ne
                  // sait pas lire la file (jamais un zéro inventé).
                  try {
                    const listed = await port.listQueue?.(project.path);
                    if (listed !== undefined) {
                      queue = listed.map((ticket) => ({
                        ref: ticket.ref,
                        ...(ticket.title === undefined ? {} : { title: ticket.title }),
                        ...(ticket.url === undefined ? {} : { url: ticket.url }),
                        blockedBy: ticket.blockedBy,
                      }));
                    }
                  } catch {
                    queue = undefined;
                  }
                  // Tickets escaladés à un humain : ready-for-human et agent:failed.
                  try {
                    const escalated = await port.listEscalated?.(project.path);
                    if (escalated !== undefined) {
                      for (const ticket of escalated.readyForHuman) {
                        readyForHuman.push({
                          project: name,
                          ref: ticket.ref,
                          title: ticket.title,
                          ...(ticket.url === undefined ? {} : { url: ticket.url }),
                          ...(ticket.labeledAt === undefined ? {} : { labeledAt: ticket.labeledAt }),
                        });
                      }
                      for (const ticket of escalated.failed) {
                        agentFailed.push({
                          project: name,
                          ref: ticket.ref,
                          title: ticket.title,
                          ...(ticket.url === undefined ? {} : { url: ticket.url }),
                          ...(ticket.labeledAt === undefined ? {} : { labeledAt: ticket.labeledAt }),
                        });
                      }
                    }
                  } catch {
                    // Tracker illisible : aucun ticket escaladé inventé ce tick.
                  }
                } catch {
                  // Port ou forge injoignable : rien d'inventé ce tick-ci.
                }
              }
              // PR ouvertes qui ferment une issue sans label `agent:*` (#335) : alerte seule,
              // jamais de mutation au tick ; une PR déjà rattachée (clé `linked:<PR>`) est ignorée
              // pour ne pas combattre un retrait humain ou une escalade ready-for-human.
              const forge = core.forgeOf(project.remote);
              if (forge?.kind === "github") {
                try {
                  for (const pr of await prLink.readGithubUnlinkedPrs(project.path, { slug: forge.slug })) {
                    if (followups.isPrLinked(name, pr.number)) continue;
                    unlinkedPrs.push({
                      project: name,
                      number: pr.number,
                      title: pr.title,
                      url: pr.url,
                      headSha: pr.head,
                      ...(pr.updatedAt === undefined ? {} : { updatedAt: pr.updatedAt }),
                      issues: pr.issues,
                    });
                  }
                } catch {
                  // Forge illisible : aucune alerte devinée ce tick.
                }
              }
              projects.push({ name, wip, activeRuns, openAgentPrs: details.length, retainedReady });
              glanceProjects.push({
                name,
                wip,
                activeRuns,
                openAgentPrs: details.length,
                ...(queue === undefined ? {} : { ready: queue }),
              });
            } catch {
              // Projet illisible : déjà signalé dans le rapport dispatch, ignoré ici.
            }
          }

          const runs: Array<notify.NotifyRun> = [];
          const byId = new Map<string, { readonly updatedAt?: string; readonly subjectUrl?: string }>();
          for (const status of ["running", "paused", "waiting"] as const) {
            let listed: ReadonlyArray<t3cli.RunSummary> = [];
            try {
              listed = await t3cli.listRuns(status);
            } catch {
              listed = [];
            }
            for (const summary of listed) {
              if (!summary.workflow) continue;
              const runId = String(summary.runId);
              if (runs.some((run) => run.runId === runId)) continue;
              let steps: Array<notify.NotifyStep> = [];
              let rawSteps: ReadonlyArray<t3cli.RunStep> = [];
              try {
                const shown = await t3cli.showRun(runId);
                rawSteps = shown.steps ?? [];
                steps = rawSteps.map((step, index) => ({
                  name: typeof step.name === "string" && step.name !== "" ? step.name : `étape-${String(index)}`,
                  kind: String(step.kind ?? ""),
                  status: String(step.status ?? ""),
                  ...(step.detail == null || String(step.detail) === "" ? {} : { detail: String(step.detail) }),
                  ...(typeof step.startedAt === "string" ? { startedAt: step.startedAt } : {}),
                  ...(typeof step.endedAt === "string" ? { endedAt: step.endedAt } : {}),
                }));
              } catch {
                steps = [];
              }
              const updatedAt =
                typeof summary.updatedAt === "string" ? summary.updatedAt : tick.scheduledAt;
              const subjectUrl = core.webUrl(summary.subject?.url);
              // Projet et référence du ticket (#315) : lus sur le run déjà chargé (titre en
              // file, sujet d'issue, étape `resolve`), jamais devinés — ils couvrent les
              // tickets en cours de la détection d'orphelins.
              const ticketRef = ticketRefOf(summary, rawSteps);
              const runProject = projectOfRun(summary, rawSteps);
              runs.push({
                runId,
                workflow: String(summary.workflow),
                version: typeof summary.version === "number" ? summary.version : -1,
                title: String(summary.title ?? runId),
                ...(runProject === undefined ? {} : { project: runProject }),
                ...(ticketRef === undefined ? {} : { ref: ticketRef }),
                status: summary.status === "paused" ? "paused" : summary.status === "waiting" ? "waiting" : "running",
                ...(summary.detail == null || String(summary.detail) === "" ? {} : { detail: String(summary.detail) }),
                ...(subjectUrl === undefined ? {} : { subjectUrl }),
                updatedAt,
                steps,
              });
              byId.set(runId, { updatedAt, ...(subjectUrl === undefined ? {} : { subjectUrl }) });
            }
          }

          let questions: Array<notify.NotifyQuestion> = [];
          try {
            const open = await t3cli.openQuestions();
            questions = open
              .filter((question) => typeof question.name === "string" && question.name !== "")
              .map((question) => {
                const runId = String(question.runId);
                const fallback = byId.get(runId);
                return {
                  runId,
                  name: String(question.name),
                  title: String(question.request?.title ?? question.name ?? "question"),
                  ...((typeof question.createdAt === "string" || typeof question.askedAt === "string" || fallback?.updatedAt !== undefined)
                    ? { createdAt: String(question.createdAt ?? question.askedAt ?? fallback?.updatedAt) }
                    : {}),
                  ...((question as { subjectUrl?: unknown }).subjectUrl !== undefined || fallback?.subjectUrl !== undefined
                    ? { subjectUrl: String((question as { subjectUrl?: unknown }).subjectUrl ?? fallback?.subjectUrl) }
                    : {}),
                };
              });
          } catch {
            questions = [];
          }

          // Runs échoués/arrêtés récents pour l'action humaine du Glance (#372) : fenêtre 24 h,
          // jamais tout l'historique du store.
          const glanceRuns: Array<glance.GlanceRun> = runs.map((run) => ({ ...run }));
          try {
            const recent = await t3cli.recentRuns();
            const nowMs = Date.parse(tick.scheduledAt);
            for (const summary of recent) {
              if (summary.workflow === undefined) continue;
              const status = String(summary.status ?? "");
              if (status !== "failed" && status !== "stopped") continue;
              const runId = String(summary.runId);
              if (glanceRuns.some((run) => run.runId === runId)) continue;
              const endedAt =
                typeof summary.endedAt === "string"
                  ? summary.endedAt
                  : typeof summary.updatedAt === "string"
                    ? summary.updatedAt
                    : undefined;
              const endedMs = endedAt === undefined ? Number.NaN : Date.parse(endedAt);
              if (
                Number.isFinite(endedMs) &&
                Number.isFinite(nowMs) &&
                nowMs - endedMs > glance.FAILED_RUN_WINDOW_MS
              ) {
                continue;
              }
              const raw = summary as unknown as RawRun;
              const runProject = projectOfRun(raw, []);
              const ticketRef = ticketRefOf(raw, []);
              const subjectUrl = core.webUrl(summary.subject?.url);
              glanceRuns.push({
                runId,
                workflow: String(summary.workflow),
                ...(typeof summary.version === "number" ? { version: summary.version } : {}),
                title: String(summary.title ?? runId),
                ...(runProject === undefined ? {} : { project: runProject }),
                ...(ticketRef === undefined ? {} : { ref: ticketRef }),
                status,
                ...(summary.detail == null || String(summary.detail) === ""
                  ? {}
                  : { detail: String(summary.detail) }),
                ...(subjectUrl === undefined ? {} : { subjectUrl }),
                updatedAt: typeof summary.updatedAt === "string" ? summary.updatedAt : tick.scheduledAt,
                steps: [],
              });
            }
          } catch {
            // Store illisible : aucun run échoué inventé pour le Glance.
          }

          // Snapshot Glance (#372, AC-2) : écrit atomiquement à chaque tick, même en pause, avant
          // les notifications ; un échec d'écriture n'échoue jamais le tick.
          let glanceSnapshot: glance.GlanceSnapshot | undefined;
          try {
            glanceSnapshot = glance.projectGlance({
              now: tick.scheduledAt,
              runs: glanceRuns,
              questions,
              prs,
              projects: glanceProjects,
              readyForHuman,
              agentFailed,
              lastTickAt: tick.scheduledAt,
              ...(pause === undefined ? {} : { pause }),
            });
            core.writeStatusSnapshot(glanceSnapshot);
          } catch {
            glanceSnapshot = undefined;
          }

          // Échecs du tick qui vient de tourner (#314, AC-2) : sans cette projection, un tick en
          // erreur (contrat models.json invalide…) tournait en boucle sans aucune alerte.
          const dispatchFailures = dispatch.dispatchFailures(report);
          const sent = core.readNotifyJournal();
          const digest =
            glanceSnapshot === undefined
              ? undefined
              : glance.morningDigest(glanceSnapshot, sent, tick.scheduledAt);
          const messages = [
            ...notify.computeNotifications(
              {
                prs,
                projects,
                runs,
                questions,
                inProgress,
                waitingHuman,
                unlinkedPrs,
                known: knownWorkflows(),
                now: tick.scheduledAt,
                ...(pause === undefined ? {} : { pause }),
                ...(dispatchFailures.length > 0 ? { dispatchFailures } : {}),
              },
              sent,
            ),
            ...(digest === undefined ? [] : [digest]),
          ];          // Sans sujet, le rapport du tick est le seul canal : la clé y est livrée une fois, sinon
          // chaque tick répéterait les mêmes notifications et ne serait plus jamais `skipped`.
          const topic = (process.env.NTFY_TOPIC_URL ?? "").trim();
          const token = (process.env.NTFY_ACCESS_TOKEN ?? "").trim() || undefined;
          for (const message of messages) {
            const ok = topic === "" ? true : await postNtfy(topic, message, token);
            if (ok) {
              core.recordNotifySent(message.key, tick.scheduledAt);
              delivered.push({ ...message, tags: [...message.tags] });
            }
          }
          return delivered;
        } catch {
          return delivered;
        }
      })),
    );

    yield* tags(["dispatch"]);
    // Pause : le tick reste un skip et aucun run n'a été lancé, mais le step notify vient de
    // livrer et journaliser ce qui attend un humain (#247, AC-1 et AC-2).
    if (pause !== undefined) return yield* skip(`dispatch en pause : ${pause.reason}`);
    const idle = dispatch.dispatchIdleReason(report);
    if (idle !== undefined && notified.length === 0) return yield* skip(idle);
    if (notified.length === 0) return report;
    return { projects: report, notifications: notified };
  }),
);
