/**
 * ticket-to-pr — adapter T3 Code. Un ticket clair → une PR ; l'humain n'intervient qu'au gate final
 * (`pr.gate: human` de harness.json, défaut) ou sur escalade ; en `auto`, aucune question : la PR
 * s'ouvre prête, ou en brouillon avec une section `## À regarder` quand `core.prGateReasons` en
 * liste (ADR 0020). Un run qui n'aboutit pas en `auto` n'ouvre aucune PR : commit de sauvegarde,
 * branche poussée, issue commentée avec le lien `compare`, label `agent:failed`, résultat
 * `{ failed, branch, compare }`. L'humain garde le merge. Séquence et verdicts : harness/core.ts
 * (indépendant de T3). Ce fichier n'ajoute que la durabilité T3 : étapes journalisées, threads
 * d'agents, questions, store.
 *
 * Mode Cage (ADR 0019) : `harness.json` avec `sandbox.required: true` fait passer implement, gate,
 * gate-fix, mutate, verify, review et les corrections par l'Exécuteur (`harness/cage.ts`). L'hôte
 * ne reçoit qu'un bundle importé et des fichiers réguliers ; aucune commande du Projet n'y tourne.
 * Aucune Cage ne survit à un `ask` : le clone et le `sessionId` sont journalisés avant la question,
 * une nouvelle cage reprend la session après la réponse. `step()` rend la valeur directement : seul
 * `step.try` porte `{ outcome, value }` (le bug de #143 lisait `.value` partout).
 *
 * Versionnage : T3 identifie la définition par `name@version`. Toute modification de ce fichier
 * exige un bump de `version` et la mise à jour de `.t3/workflows/versions.json`
 * (voir `docs/agents/workflows.md`).
 *
 * Lancer : t3 workflow start ticket-to-pr --key <projet>/<ticket> \
 *            --input '{"repoPath":"<projet>","ticketPath":"docs/tickets/<ticket>.md"}'
 * Contrat du repo cible (posé par /init-project) : `just guard`, `just check`, skill `verify`,
 * repo enregistré comme projet T3 (`t3 project add <chemin>`).
 *
 * T3 v0.1.13 borne les runs simultanés (`concurrency: POOL_CONCURRENCY`, une seule source avec
 * le dispatch, file FIFO) ; la clé de run
 * (`<projet>/<ticket>`) reste la déduplication. Un run qui attend un humain garde sa place :
 * le plafond compte donc aussi les gates ouverts (passer à `within` pour relâcher avant `ask`).
 * Le WIP du dispatch, lui, libère la place d'un run au gate et compte les PR agent ouvertes.
 */
import * as core from "../../harness/core.ts";
import * as brief from "../../harness/briefs.ts";
import * as cage from "../../harness/cage.ts";
import * as followups from "../../harness/followups.ts";
import * as quota from "../../harness/quota.ts";
import { join } from "node:path";
import { agentModels, cageAgent, designReviewCageAgent, reportedModel, verifyUiCageAgent } from "./lib/models.ts";
import type { CageAgentSpec, T3Model } from "./lib/models.ts";
import type { WorkflowRole } from "../../harness/models.ts";
import * as t3cli from "./lib/t3-cli.ts";
import { createCageExecutor } from "./lib/executor.ts";
import { ntfyAccessToken, ntfyTopicUrl } from "./lib/service-env.ts";
import { POOL_CONCURRENCY } from "../../harness/pool.ts";
import {
  BlastVerdict,
  CageBlast,
  CageHarvest,
  CageImplementation,
  CageProof,
  CageReview,
  CageShots,
  CageTurn,
  Checked,
  CitationEvidence,
  DesignPlan,
  FailureResult,
  Gate,
  Implementation,
  MachineVerify,
  Proof,
  Resolved,
  Review,
  ReviewRecord,
  Worktree,
  io,
} from "./lib/schemas.ts";

const { workflow, step, agent, ask, stop, title, tags, subject, store } = T3;

const MAX_GATE_FIXES = 3;
const MAX_REVIEW_ROUNDS = 3;

/** Un helper du run rend soit son résultat normal, soit la sortie d'échec en `pr.gate: auto`. */
const isFailure = (value: unknown): value is core.FailureResult =>
  typeof value === "object" && value !== null && "failed" in value;

/**
 * Un tour d'agent qui meurt sur une erreur transitoire est relancé une fois, dans le même run et la
 * même place du pool : `agent.try` rend l'échec sans mettre le run en pause, un court backoff laisse
 * passer l'incident, puis le chemin normal reprend (second échec = pause, comportement inchangé).
 * Un `stop` métier ne passe jamais par ici.
 *
 * `usage_limit` bascule sur le premier fallback disponible du rôle, dans l'ordre déclaré, sans
 * passer par le dispatch : même run, même place. Le compartiment de quota du modèle est refroidi
 * dans `core.stateDir()` ; si tout est refroidi, une étape `quota-wait` met le run en pause avec
 * « quotas épuisés : … » et ne le relance qu'une fois un compartiment réellement libéré. Les étapes
 * `thread: author` relaient le travail à un agent neuf, sur le fallback, avec le diff courant.
 */
type AgentOptions = Parameters<typeof agent>[1];

interface AgentRoute {
  readonly role: WorkflowRole;
  readonly project?: string;
  readonly where: Readonly<Record<string, unknown>>;
  readonly worktree: Worktree;
  /** Modèle du thread repris (`options.thread`), pour savoir quel compartiment refroidir. */
  readonly threadModel?: T3Model;
}

const modelSpec = (model: T3Model) => ({ provider: model.instanceId, model: model.model });
const modelKey = (model: T3Model): string => `${model.instanceId}\u0000${model.model}`;

const uniqueModels = (models: ReadonlyArray<T3Model | undefined>): ReadonlyArray<T3Model> => {
  const seen = new Set<string>();
  const out: Array<T3Model> = [];
  for (const model of models) {
    if (model === undefined || seen.has(modelKey(model))) continue;
    seen.add(modelKey(model));
    out.push(model);
  }
  return out;
};

const agentRetry = (name: string, route: AgentRoute, options: AgentOptions) =>
  Effect.gen(function* () {
    const configured = agentModels(route.role, route.project);
    const ordered = uniqueModels([configured.model, ...configured.fallback]);
    const attempted = new Map<string, T3Model>();
    let thread = options.thread;
    let threadModel = route.threadModel ?? configured.model;
    const relay = options.thread !== undefined;

    const coolingSet = (stepName: string) =>
      Effect.gen(function* () {
        const state = yield* step.try(stepName, { returns: Schema.Array(Schema.String) }, io(() => quota.activeQuotaCooldowns()));
        return new Set<string>(state.outcome === "done" ? state.value : []);
      });

    const isCooling = (model: T3Model | undefined, cooling: ReadonlySet<string>): boolean =>
      model !== undefined && quota.isQuotaCooling(modelSpec(model), cooling);

    const cold = (stepName: string, model: T3Model | undefined) =>
      model === undefined
        ? Effect.sync(() => undefined)
        : step(stepName, { returns: Schema.Void }, io(() => quota.markQuotaExhausted(modelSpec(model))));

    const warm = (stepName: string, model: T3Model | undefined) =>
      model === undefined
        ? Effect.sync(() => undefined)
        : step(stepName, { returns: Schema.Void }, io(() => quota.clearQuotaCooldown(modelSpec(model))));

    const prepared = (attemptName: string, model: T3Model | undefined, continueThread: boolean, resume: boolean) =>
      Effect.gen(function* () {
        if (continueThread) return { options: { ...options }, model: model ?? threadModel };
        const base = { ...options } as Record<string, unknown>;
        delete base.thread;
        delete base.model;
        let text = typeof base.brief === "string" ? base.brief : "";
        if (resume) {
          const diff = yield* step.try(`${attemptName}/diff`, { returns: Schema.String }, io(() => core.worktreeDiff(route.worktree)));
          text = brief.resumeAfterQuota(diff.outcome === "done" ? diff.value : "(diff indisponible)", text);
        }
        return {
          options: { ...route.where, ...base, ...(model === undefined ? {} : { model }), brief: text },
          model: model ?? threadModel,
        };
      });

    const attempt = (attemptName: string, model: T3Model | undefined, continueThread: boolean, resume: boolean) =>
      Effect.gen(function* () {
        const call = yield* prepared(attemptName, model, continueThread, resume);
        const first = yield* agent.try(attemptName, call.options);
        if (first.outcome === "done") {
          yield* warm(`${attemptName}/warm`, call.model);
          return { outcome: "done" as const, value: first.value, thread: first.thread, model: call.model };
        }
        let detail = "";
        if (first.thread !== undefined) {
          const probed = yield* step.try(`${attemptName}/thread-error`, { returns: Schema.String }, io(() => t3cli.threadError(first.thread.threadId)));
          if (probed.outcome === "done") detail = probed.value;
        }
        const failure = quota.classifyAgentFailure({ reason: first.reason, detail });
        // Un usage_limit sans compartiment (gratuit, ou projet sans models.json) ne peut pas refroidir :
        // il suit la relance sur place actuelle.
        const compartment = call.model === undefined ? undefined : quota.quotaCompartment(modelSpec(call.model));
        if (failure === "usage_limit" && compartment !== undefined) {
          yield* cold(`${attemptName}/cold`, call.model);
          return { outcome: "usage_limit" as const, model: call.model };
        }
        yield* Effect.sleep("15 seconds");
        const second = yield* agent(`${attemptName}/again`, call.options);
        yield* warm(`${attemptName}/warm`, call.model);
        return { outcome: "done" as const, value: second.value, thread: second.thread, model: call.model };
      });

    const initialCooling = yield* coolingSet(`${name}/quota-state/initial`);
    const continueThread = thread !== undefined && (threadModel === undefined || !isCooling(threadModel, initialCooling));
    if (continueThread) {
      const first = yield* attempt(`${name}/try`, undefined, true, false);
      if (first.outcome === "done") return first;
      if (threadModel !== undefined) attempted.set(modelKey(threadModel), threadModel);
      thread = undefined;
    } else if (ordered.length === 0) {
      thread = undefined; // aucun routage : le projet garde son modèle par défaut
      const first = yield* attempt(`${name}/try`, undefined, false, false);
      if (first.outcome === "done") return first;
    } else {
      const next = ordered.find((model) => !isCooling(model, initialCooling) && !attempted.has(modelKey(model)));
      if (next !== undefined) {
        const first = yield* attempt(`${name}/try`, next, false, relay);
        if (first.outcome === "done") return first;
        attempted.set(modelKey(next), next);
      }
    }

    for (let round = 1; ; round++) {
      const cooling = yield* coolingSet(`${name}/quota-state/${round}`);
      const next = ordered.find((model) => !isCooling(model, cooling) && !attempted.has(modelKey(model)));
      if (next !== undefined) {
        const result = yield* attempt(`${name}/try/${round}`, next, false, relay);
        if (result.outcome === "done") return result;
        attempted.set(modelKey(next), next);
        continue;
      }
      const paused = new Set<string>();
      // Les modèles déjà tentés ont tous échoué en usage_limit (sinon on aurait rendu ou pausé) :
      // leurs compartiments comptent, y compris celui que `cold` vient de marquer et que `cooling`,
      // lu avant la tentative, ne connaît pas encore.
      for (const model of attempted.values()) {
        const compartment = quota.quotaCompartment(modelSpec(model));
        if (compartment !== undefined) paused.add(compartment);
      }
      for (const model of ordered) {
        const compartment = quota.quotaCompartment(modelSpec(model));
        if (compartment !== undefined && isCooling(model, cooling)) paused.add(compartment);
      }
      // Pause explicite : l'étape échoue et rejoue sur resume, où elle relit l'état partagé. Elle ne
      // réussit que si un compartiment refroidi s'est réellement libéré, jamais pour reboucler.
      yield* step(`${name}/quota-wait/${round}`, { returns: Schema.Boolean }, Effect.gen(function* () {
        const fresh = new Set<string>(yield* io(() => quota.activeQuotaCooldowns()));
        const recovered = [...paused].some((compartment) => !fresh.has(compartment));
        if (!recovered) {
          return yield* Effect.fail(new Error(quota.quotaExhaustedReason([...attempted.values(), ...ordered.filter((model) => isCooling(model, fresh))])));
        }
        return true;
      }));
      attempted.clear();
    }
  });

const Payload = Schema.Struct({
  repoPath: Schema.String, // nom de la table ## Projets, ou chemin
  ticketPath: Schema.String, // relatif au repo, ou absolu
  baseBranch: Schema.optional(Schema.String),
  allowGuardChanges: Schema.optional(Schema.Boolean), // levée HUMAINE (ex. durcissement validé en weekly-retro)
});

export default workflow(
  "ticket-to-pr",
  { version: 30, payload: Payload, concurrency: POOL_CONCURRENCY, asks: { blocked: "Bloqué : décision humaine", gate: "PR à valider" } },
  Effect.fn(function* (input, run) {
    let allow = input.allowGuardChanges === true;
    let guardFiles: ReadonlyArray<string> = [];
    let guardOrigin: core.GuardOverride["origin"] = input.allowGuardChanges === true ? "input" : "human";

    // 0. Contrat du projet + espace de travail. `sandbox.required` : clone jetable de l'Exécuteur,
    //    aucun worktree de l'hôte ; sinon comportement historique.
    const resolved = yield* step.try("resolve", { returns: Resolved }, io(() => core.resolveTicket(input.repoPath, input.ticketPath, input.baseBranch, undefined, t3cli.sandboxReadyFor)));
    if (resolved.outcome === "failed") {
      // #313 AC-1 : le dispatch a déjà claimé le ticket ; un resolve mort ne doit pas le laisser
      // en agent:in-progress. Le signalement n'exige pas un resolve réussi (contrat illisible).
      yield* step.try("resolve-failure", { returns: Schema.Boolean }, io(() => core.failResolveTicket(input.repoPath, input.ticketPath, resolved.reason)));
      return yield* stop(`contrat du projet non rempli : ${resolved.reason}`);
    }
    const r = resolved.value;
    const sandboxed = r.sandbox?.required === true;
    yield* title(`${r.name} · ${r.ticketTitle}`);
    yield* tags(["ticket-to-pr", r.name]);
    const ticketSubject = core.webUrl(r.ticketUrl);
    if (ticketSubject !== undefined) yield* subject(ticketSubject);
    const wt = yield* step(
      "worktree",
      { returns: Worktree, retry: { times: 2, schedule: Schedule.exponential("10 seconds") } },
      io(() => (sandboxed ? cage.createCageRun(r, run.id, cage.cageConfigFromEnv()) : core.createWorktree(r, run.id))),
    );
    const execute = sandboxed ? createCageExecutor() : undefined;
    const cwt = sandboxed ? (wt as cage.CageWorktree) : undefined;
    const where = {
      project: r.repo,
      workspace: { type: "existing_worktree", worktreePath: wt.path, branch: wt.branch },
      runtimeMode: "full-access",
    };
    // Agents de Cage résolus au démarrage (#293) : le provider de chaque route choisit l'agent
    // Sandcastle (OpenCode, Claude Code ou Codex) ; un provider sans agent Cage (antigravity)
    // refuse le run avant la boucle, en nommant le rôle et le provider.
    const cageAgents = sandboxed
      ? { implement: cageAgent("implement", r.name), verify: cageAgent("verify", r.name), review: cageAgent("review", r.name) }
      : undefined;
    const forRole = (agent: CageAgentSpec, role: string) => ({
      model: agent.model,
      provider: agent.provider,
      ...(agent.effort === undefined ? {} : { effort: agent.effort }),
      role,
    });
    // AC-3 : le routage du relecteur de design est résolu au démarrage (rôle design-review, repli
    // review) ; un modèle absent échoue avant la boucle. La capacité multimodale relève du modèle
    // configuré par le Home.
    const designAgent = sandboxed && r.shots?.kind === "recipe" ? designReviewCageAgent(r.name) : undefined;
    // #298 : verify-ui est un rôle de Cage routé par le Projet ; son agent est résolu au démarrage
    // (repli review) pour refuser un provider sans agent Cage avant l'implémentation.
    const verifyUiAgent = sandboxed ? verifyUiCageAgent(r.name) : undefined;
    // Ce que l'humain peut corriger à la main : le worktree local, ou le clone de la Cage.
    const humanWorkspace = sandboxed ? join(cwt!.cage.runDir, "clone") : wt.path;
    const humanFix = sandboxed
      ? `J'ai corrigé et commité la branche ${wt.branch} dans ${humanWorkspace}, puis remis le clone détaché (git -C ${humanWorkspace} checkout --detach ${wt.baseSha})`
      : "J'ai corrigé à la main dans le worktree";

    // En `pr.gate: auto`, un run qui n'aboutit pas ne pose plus de question (ADR 0020) : sauvegarde,
    // branche poussée, issue commentée, `agent:failed`, et le run rend `{ failed, branch, compare }`.
    // En Cage, le bundle est récolté avant la sauvegarde : l'hôte ne reçoit qu'un ref importé.
    const autoGate = core.autoFailsRun(r.prGate);
    const failRun = (reason: core.FailureReason, failingStep: string, detail: string) =>
      Effect.gen(function* () {
        if (sandboxed) {
          yield* step.try(
            `save-failure/${failingStep}/harvest`,
            { returns: CageHarvest },
            io(() => cage.cageHarvest(execute!, cwt!, `save-failure-${failingStep}`)),
          );
        }
        return yield* step(
          `save-failure/${failingStep}`,
          { returns: FailureResult },
          io(() => core.saveRunFailure(r, wt, { reason, step: failingStep, detail }, run.id)),
        );
      });
    // #313 AC-2 : tout stop() post-resolve sans PR transitionne le ticket AVANT de s'arrêter —
    // panne de préflight/config → agent:failed, abandon sur décision humaine → ready-for-human.
    // Un échec de la transition est capturé par step.try : il ne retient pas l'arrêt du run.
    const stopWithTicket = (transition: core.StopTransition) =>
      Effect.gen(function* () {
        yield* step.try(`stop-ticket/${transition.step}`, { returns: Schema.Void }, io(() => core.transitionStoppedTicket(r, transition)));
        return yield* stop(transition.reason);
      });
    const describeProof = (v: Checked): string =>
      [
        v.proofSummary,
        ...v.problems,
        ...(v.defects ?? []).map((d) => `${d.ac} (${d.artifact}) : ${d.observed}`),
      ]
        .filter((line) => line.trim() !== "")
        .join("\n");
    const describeBlockers = (blockers: ReadonlyArray<core.Tracked>): string =>
      blockers
        .map((f) => `${f.id} ${f.severity} · ${f.rule} · \`${f.file}:${f.line}\` — ${f.summary}`)
        .join("\n");

    // 1. Implémentation TDD ; le thread (ou la session de Cage) de l'auteur est repris pour toutes
    //    les corrections. En Cage, l'agent écrit dans le clone et le bundle est importé à l'hôte.
    const impl = sandboxed
      ? yield* step(
          "implement",
          { returns: CageImplementation },
          io(() =>
            cage.cageImplement(execute!, cwt!, {
              step: "implement",
              prompt: brief.cageResult(brief.implement(r, wt), brief.CAGE_IMPLEMENT),
              ...forRole(cageAgents!.implement, "implement"),
              timeoutMs: 3 * 60 * 60_000,
            }),
          ),
        )
      : yield* agentRetry("implement", { role: "implement", project: r.name, where, worktree: wt }, { title: `implement · ${r.ticketTitle}`, brief: brief.implement(r, wt), returns: Implementation, timeout: "3 hours" });
    const implSummary = sandboxed ? impl.summary : impl.value.summary;
    const implTitle = sandboxed ? impl.prTitle : impl.value.prTitle;
    let author: AgentOptions["thread"] = sandboxed ? undefined : impl.thread;
    let authorModel: T3Model | undefined = sandboxed ? undefined : impl.model;
    let authorSession: string | undefined = sandboxed ? impl.sessionId : undefined;
    // Compteurs du banc (#71), incrémentés à chaque correction réellement exécutée ; zéro est une
    // mesure, pas une absence (les runs journalisés avant #98 n'ont pas le champ).
    let retries: core.RetryCounts = core.zeroRetries;

    // Une correction de l'auteur : reprise de session dans une nouvelle Cage, ou thread T3 local.
    const stageFix = (stepName: string, prompt: string, timeoutMs = 60 * 60_000) =>
      step(
        stepName,
        { returns: CageTurn },
        io(() =>
          cage.cageFix(execute!, cwt!, {
            step: stepName,
            prompt: brief.cageResult(prompt, brief.CAGE_TEXT),
            ...forRole(cageAgents!.implement, "implement"),
            ...(authorSession === undefined ? {} : { sessionId: authorSession }),
            timeoutMs,
          }),
        ),
      );
    const fixAuthor = (stepName: string, prompt: string, timeout: "1 hour" | "2 hours" = "1 hour") => {
      retries = core.countRetry(retries, stepName);
      return sandboxed
        ? stageFix(stepName, prompt, timeout === "2 hours" ? 2 * 60 * 60_000 : 60 * 60_000)
        : agentRetry(stepName, { role: "implement", project: r.name, where, worktree: wt, threadModel: authorModel }, { thread: author, brief: prompt, timeout });
    };
    const recordFix = (fixed: { readonly sessionId?: string; readonly thread?: AgentOptions["thread"]; readonly model?: T3Model }) => {
      if (sandboxed) authorSession = fixed.sessionId;
      else {
        author = fixed.thread;
        authorModel = fixed.model ?? authorModel;
      }
    };

    // 2. Barrière mécanique : MAX_GATE_FIXES corrections, puis humain. Un échec du guard limité à
    //    des fichiers protégés ne se corrige pas : en `pr.gate: auto`, le contrat vaut délégation
    //    écrite (levée sans question, ADR 0020) ; en `human`, la levée est proposée tout de suite.
    //    La levée est BORNÉE aux fichiers protégés et recalculée à chaque gate : un constat non
    //    protégé (assertion retirée, test supprimé, suppression inline…) reste rouge, même après
    //    une levée accordée plus tôt.
    const gateOnce = (label: string, attempt: number) =>
      sandboxed
        ? step(`gate/${label}/${attempt}`, { returns: Gate }, io(() => cage.cageGate(execute!, cwt!, allow, `gate-${label}-${attempt}`)))
        : step(`gate/${label}/${attempt}`, { returns: Gate }, io(() => core.runGate(r, wt, allow)));
    const green = (label: string) =>
      Effect.gen(function* () {
        for (let attempt = 0; ; attempt++) {
          const gate = yield* gateOnce(label, attempt);
          if (gate.ok) {
            if (allow) {
              const lift = core.guardLiftCheck(guardOrigin, guardFiles, gate.lifted?.files ?? []);
              guardFiles = lift.files; // le diff du gate courant, pas celui qui a motivé la levée
              if (lift.pending.length > 0) {
                const files = lift.pending.join(", ");
                const answer = yield* ask(`gate-lift/${label}/guard`, {
                  kind: "blocked",
                  title: `${r.name} : nouveau fichier protégé (${files})`,
                  data: { worktree: humanWorkspace, branch: wt.branch, files: lift.pending, guard: gate.lifted },
                  choices: [
                    { value: "Lever le guard", description: `Étendre la levée aux fichiers protégés : ${files}` },
                    { value: "Abandonner", requireReason: true },
                  ],
                });
                if (Option.isNone(answer) || answer.value.choice !== "Lever le guard") {
                  return yield* stopWithTicket({ outcome: "human", step: `gate-lift/${label}/guard`, reason: `gate ${label} : levée du guard refusée pour ${files}` });
                }
              }
            }
            return gate.head;
          }
          if (gate.soft !== undefined && !allow) {
            const files = gate.soft.files.join(", ") || "fichiers protégés";
            if (core.autoLiftsSoftGuard(r.prGate)) {
              allow = true;
              guardFiles = gate.soft.files;
              guardOrigin = "auto";
              continue;
            }
            const answer = yield* ask(`gate-blocked/${label}/guard`, {
              kind: "blocked",
              title: `${r.name} : levée du guard manquante (${files})`,
              data: { worktree: humanWorkspace, branch: wt.branch, stderr: gate.stderr, guard: gate.soft },
              choices: [
                {
                  value: "Lever le guard",
                  description: "Décision humaine : les gates suivants lèvent uniquement les fichiers protégés (ALLOW_GUARD_CHANGES=protected)",
                },
                { value: "Abandonner", requireReason: true },
              ],
            });
            if (Option.isNone(answer) || answer.value.choice !== "Lever le guard") {
              return yield* stopWithTicket({ outcome: "human", step: `gate-blocked/${label}/guard`, reason: `gate ${label} : levée du guard refusée (${files})` });
            }
            allow = true;
            guardFiles = gate.soft.files;
            guardOrigin = "human";
            continue;
          }
          if (gate.soft !== undefined) {
            if (gate.outdatedGuard === true) return yield* stopWithTicket({ outcome: "failed", step: `gate/${label}`, reason: `gate ${label} : ${core.OUTDATED_GUARD_MESSAGE}` });
            return yield* stopWithTicket({ outcome: "failed", step: `gate/${label}`, reason: `gate ${label} : échec levable persistant malgré la levée bornée (${gate.soft.files.join(", ")})` });
          }
          if (attempt < MAX_GATE_FIXES) {
            const fixed = yield* fixAuthor(`gate-fix/${label}/${attempt + 1}`, brief.gateFix(gate.stderr));
            recordFix(fixed);
            continue;
          }
          if (autoGate) return yield* failRun("gate", `gate/${label}/${attempt}`, gate.stderr);
          const answer = yield* ask(`gate-blocked/${label}/${attempt}`, {
            kind: "blocked",
            title: `${r.name} : guard/check rouges après ${MAX_GATE_FIXES} corrections`,
            data: { worktree: humanWorkspace, branch: wt.branch, stderr: gate.stderr },
            choices: [{ value: "Re-tester", description: humanFix }, { value: "Abandonner", requireReason: true }],
          });
          if (Option.isNone(answer) || answer.value.choice !== "Re-tester") return yield* stopWithTicket({ outcome: "human", step: `gate-blocked/${label}/${attempt}`, reason: `gate ${label} abandonné` });
        }
      });
    const implemented = yield* green("implement");
    if (isFailure(implemented)) return implemented;
    let head = implemented;

    // 2b. Mutation testing incrémental (`just mutate`, optionnel) : MAX_GATE_FIXES corrections, puis humain.
    const mutated = (label: string) =>
      Effect.gen(function* () {
        for (let attempt = 0; ; attempt++) {
          const m = sandboxed
            ? yield* step(`mutate/${label}/${attempt}`, { returns: Gate }, io(() => cage.cageMutate(execute!, cwt!, allow, `mutate-${label}-${attempt}`)))
            : yield* step(`mutate/${label}/${attempt}`, { returns: Gate }, io(() => core.runMutate(r, wt, allow)));
          if (m.ok) return m.head;
          if (attempt < MAX_GATE_FIXES) {
            const fixed = yield* fixAuthor(`mutate-fix/${label}/${attempt + 1}`, brief.gateFix(m.stderr));
            recordFix(fixed);
            const fixedHead = yield* green(`mutate-fix/${label}/${attempt + 1}`);
            if (isFailure(fixedHead)) return fixedHead;
            continue;
          }
          if (autoGate) return yield* failRun("mutate", `mutate/${label}/${attempt}`, m.stderr);
          const answer = yield* ask(`mutate-blocked/${label}/${attempt}`, {
            kind: "blocked",
            title: `${r.name} : just mutate rouge après ${MAX_GATE_FIXES} corrections`,
            data: { worktree: humanWorkspace, branch: wt.branch, stderr: m.stderr },
            choices: [{ value: "Re-tester", description: humanFix }, { value: "Abandonner", requireReason: true }],
          });
          if (Option.isNone(answer) || answer.value.choice !== "Re-tester") return yield* stopWithTicket({ outcome: "human", step: `mutate-blocked/${label}/${attempt}`, reason: `mutate ${label} abandonné` });
          const retested = yield* green(`mutate-human/${label}/${attempt}`);
          if (isFailure(retested)) return retested;
        }
      });
    const mutatedHead = yield* mutated("implement");
    if (isFailure(mutatedHead)) return mutatedHead;
    head = mutatedHead;
    let mutatedSha = head;

    // 3. Preuve /verify : `just verify` par la machine, puis un vérificateur frais qui lit son journal
    //    et rend un verdict typé. Routage par le cœur (`core.verifyRoute`) : seul un défaut observé
    //    renvoie l'auteur corriger (1 fois), puis l'humain peut renvoyer à l'auteur (borné, #187) ou
    //    re-vérifier après un commit ; une preuve incomplète est re-vérifiée une fois, puis acceptée
    //    avec une raison de PR si `just verify` est vert.
    const verifyRolesUsed = new Set<core.RunModelRole>();
    const proveOnce = (label: string, sha: string) =>
      Effect.gen(function* () {
        const dir = yield* step(`verify-dir/${label}`, { returns: Schema.String }, Effect.sync(() => core.proofDir(wt, label)));
        const machine = sandboxed
          ? yield* step(`verify-machine/${label}`, { returns: MachineVerify }, io(() => cage.cageVerifyMachine(execute!, cwt!, dir, `verify-machine-${label}`)))
          : yield* step(`verify-machine/${label}`, { returns: MachineVerify }, io(() => core.runVerify(wt, dir)));
        if (!core.machineGreen(machine.outcome)) {
          return yield* step(`verify-check/${label}`, { returns: Checked }, Effect.sync(() => core.machineProof(machine)));
        }
        // Cartes de feature ciblées par le diff : le vérificateur lit en priorité celles qui portent
        // les critères observables ; leurs références visuelles imposent une capture au même viewport.
        const cards = yield* step(`feature-cards/${label}`, { returns: Schema.Array(Schema.String) }, io(() => core.matchFeatureCards(wt.path, wt.baseSha, wt.headRef ?? sha)));
        const visuals = yield* step(
          `feature-visuals/${label}`,
          { returns: Schema.Array(Schema.Struct({ card: Schema.String, reference: Schema.String, viewport: Schema.String })) },
          io(() => core.featureCardVisuals(wt.path, cards, wt.headRef ?? sha)),
        );
        // AC-2 (#298) : le diff touche shots.uiPaths ou une carte ciblée porte une référence
        // visuelle ⇒ vérificateur UI (multimodal, repli review) ; sinon le rôle verify inchangé.
        const files = yield* step(`verify-files/${label}`, { returns: Schema.Array(Schema.String) }, io(() =>
          sandboxed
            ? cage.cageChangedFiles(execute!, cwt!, wt.baseSha, sha, `verify-files-${label}`)
            : Promise.resolve(core.changedFiles(wt.path, wt.baseSha, sha)),
        ));
        const role = core.verifyRole({ files, shots: r.shots, visuals });
        verifyRolesUsed.add(role);
        // Le nom de l'étape porte le rôle servi : la projection `just run <id>` lit `stepRole` et
        // affiche le modèle demandé de `verify-ui` (sans le confondre avec `verify`).
        const verifyStep = role === "verify-ui" ? "verify-ui" : "verify";
        // Hors Cage, le rôle passe par l'agent T3 (`agentRetry`) : aucun agent Sandcastle à résoudre.
        const verifyAgent = sandboxed
          ? role === "verify-ui"
            ? verifyUiAgent
            : cageAgents?.verify
          : undefined;
        // Dans la Cage, le vérificateur lit le journal machine pré-seedé dans /run/evidence ; les
        // chemins d'artefacts qu'il rend sont traduits vers le dossier de preuves hôte.
        const restore = sandboxed
          ? (expected: string) => cage.cageRestore(execute!, cwt!, expected, `verify-check-${label}`)
          : undefined;
        const v = sandboxed
          ? yield* step(
              `${verifyStep}/${label}`,
              { returns: CageProof },
              io(() =>
                cage.cageVerify(execute!, cwt!, {
                  step: `verify-${label}`,
                  prompt: brief.cageResult(
                    brief.verify(r, "/run/evidence", machine.outcome === "absent" ? machine : { ...machine, log: "/run/evidence/verify.log" }, cards, visuals),
                    brief.CAGE_PROOF,
                  ),
                  ...forRole(verifyAgent!, role),
                  dir,
                  timeoutMs: 60 * 60_000,
                }),
              ),
            )
          : yield* agentRetry(`${verifyStep}/${label}`, { role, project: r.name, where, worktree: wt }, { title: `verify · ${r.ticketTitle}`, brief: brief.verify(r, dir, machine, cards, visuals), returns: Proof, timeout: "1 hour" });
        const proofValue = sandboxed ? v : v.value;
        return yield* step(`verify-check/${label}`, { returns: Checked }, io(() => core.checkProof(wt, proofValue, sha, r.ticket, machine.outcome, restore)));
      });
    let verifyRetried = false; // un défaut corrigé suffit à redemander l'humain en pr.gate auto
    const proven = (label: string) =>
      Effect.gen(function* () {
        let tried: core.VerifyTried = { fixed: false, reverified: false, sent: 0 };
        let blocked = 0;
        for (let attempt = 1; ; attempt++) {
          const v = yield* proveOnce(`${label}/${attempt}`, head);
          const route = core.verifyRoute(v, tried);
          if (route === "accept") return v;
          if (route === "reverify") {
            tried = { ...tried, reverified: true };
            continue;
          }
          if (route === "fix") {
            verifyRetried = true;
            tried = { ...tried, fixed: true, reverified: false };
            const fixed = yield* fixAuthor(`verify-fix/${label}`, brief.verifyFix(v));
            recordFix(fixed);
            const fixedHead = yield* green(`verify-fix/${label}`);
            if (isFailure(fixedHead)) return fixedHead;
            head = fixedHead;
            continue;
          }
          if (autoGate) return yield* failRun("verify", `${verifyStep}/${label}/${attempt}`, describeProof(v));
          // Bloqué : question humaine. « Renvoyer à l'auteur » est proposé sur un défaut, borné par le
          // cœur ; sur un défaut stable, « Re-vérifier » sans nouveau commit repose la question sans
          // relancer gate ni vérificateur (#187).
          let unchangedNotice = false;
          for (;;) {
            blocked++;
            const view = core.verifyBlocked(v, tried);
            const answer = yield* ask(`verify-blocked/${label}/${blocked}`, {
              kind: "blocked",
              title: `${r.name} : ${core.verifyBlockedTitle(v, unchangedNotice)}`,
              data: { worktree: humanWorkspace, head, proof: v, unchanged: unchangedNotice },
              choices: [
                ...(view.choices.includes("send")
                  ? [{ value: "Renvoyer à l'auteur", requireReason: true, description: `Nouvelle correction par le même auteur avec les défauts observés (${core.MAX_VERIFY_SENDS - (tried.sent ?? 0)} renvoi(s) restant(s))` }]
                  : []),
                { value: "Re-vérifier", description: "J'ai commité une correction dans le worktree (ou rétabli l'environnement)" },
                { value: "Abandonner", requireReason: true },
              ],
            });
            if (Option.isNone(answer)) return yield* stopWithTicket({ outcome: "human", step: `verify-blocked/${label}/${blocked}`, reason: `/verify ${label} abandonné` });
            if (answer.value.choice === "Renvoyer à l'auteur") {
              if (core.verifyRoute(v, tried, "send") !== "fix") return yield* stopWithTicket({ outcome: "human", step: `verify-blocked/${label}/${blocked}`, reason: `/verify ${label} : renvoi à l'auteur refusé (borne ${core.MAX_VERIFY_SENDS} atteinte)` });
              const reason = (answer.value.reason ?? "").trim();
              verifyRetried = true;
              tried = { ...tried, sent: (tried.sent ?? 0) + 1, fixed: true, reverified: false };
              const fixed = yield* fixAuthor(`verify-fix/${label}/${blocked}`, brief.verifyFix(v, reason));
              recordFix(fixed);
              const sentHead = yield* green(`verify-fix/${label}/${blocked}`);
              if (isFailure(sentHead)) return sentHead;
              head = sentHead;
              break;
            }
            if (answer.value.choice !== "Re-vérifier") return yield* stopWithTicket({ outcome: "human", step: `verify-blocked/${label}/${blocked}`, reason: `/verify ${label} abandonné` });
            // HEAD est relu après la réponse : l'humain a pu commiter pendant qu'il répondait.
            // En Cage, la récolte importe ce commit et rend le HEAD du clone.
            const current = yield* step(
              `verify-head/${label}/${blocked}`,
              { returns: Schema.String },
              io(() => (sandboxed ? cage.cageHarvest(execute!, cwt!, `verify-head-${label}-${blocked}`).then((h) => h.head) : core.headOf(wt))),
            );
            head = current;
            if (core.reverifyRoute(v, current) === "unchanged") {
              unchangedNotice = true;
              continue;
            }
            const retested = yield* green(`verify-human/${label}/${blocked}`);
            if (isFailure(retested)) return retested;
            head = retested;
            tried = { ...tried, reverified: false }; // une correction déjà faite le reste ; sinon un vrai défaut y a droit
            break;
          }
        }
      });
    const implementedProof = yield* proven("implement");
    if (isFailure(implementedProof)) return implementedProof;
    let proof = implementedProof;

    // 4. Review : reviewers frais, plafond dur ; registre tenu par le cœur. Les preuves existantes
    //    retouchées (tests, cartes de feature) passent en plus par un audit STD-034 dédié. En Cage,
    //    le diff des preuves est calculé dans le clone et le reviewer remis à l'état audité par
    //    l'Exécuteur : `git` ne touche jamais un arbre de l'agent sur l'hôte.
    let ledger: ReadonlyArray<core.Tracked> = [];
    let lastReviewedSha = wt.baseSha;
    let authorNote = "";
    let rounds = 0;
    // Captures du dernier tour : publiées seulement si elles portent sur le commit livré (AC-8).
    let captures: ReadonlyArray<core.ShotCapture> = [];
    let capturesSha: string | undefined;
    const designTokens = yield* step("design-tokens", { returns: Schema.Array(Schema.String) }, io(() => core.designTokenFiles(r.repo)));
    for (let round = 1; round <= MAX_REVIEW_ROUNDS; round++) {
      if (round > 1) {
        const blockers = core.openBlockers(ledger);
        if (blockers.length === 0) break;
        const fix = yield* fixAuthor(`review-fix/${round}`, brief.reviewFix(blockers), "2 hours");
        authorNote = sandboxed ? String(fix.text) : String(fix.value);
        recordFix(fix);
        const fixedHead = yield* green(`review-fix/${round}`);
        if (isFailure(fixedHead)) return fixedHead;
        head = fixedHead;
      }
      const range = `${lastReviewedSha}..${head}`;
      const cards = yield* step(`feature-cards/review/${round}`, { returns: Schema.Array(Schema.String) }, io(() => core.matchFeatureCards(wt.path, wt.baseSha, wt.headRef ?? head)));
      const proofDiff = sandboxed
        ? yield* step(`proof-diff/${round}`, { returns: Schema.String }, io(() => cage.cageProofDiff(execute!, cwt!, lastReviewedSha, head, `proof-diff-${round}`)))
        : yield* step(`proof-diff/${round}`, { returns: Schema.String }, io(() => core.modifiedProofDiff(wt, lastReviewedSha, head)));
      const audit =
        proofDiff === ""
          ? undefined
          : sandboxed
            ? yield* step(
                `proof-audit/${round}`,
                { returns: CageReview },
                io(() =>
                  cage.cageReview(execute!, cwt!, {
                    step: `proof-audit-${round}`,
                    prompt: brief.cageResult(brief.testAudit(r, proofDiff), brief.CAGE_REVIEW),
                    ...forRole(cageAgents!.review, "review"),
                    timeoutMs: 20 * 60_000,
                  }),
                ),
              )
            : yield* agentRetry(`proof-audit/${round}`, { role: "review", project: r.name, where, worktree: wt }, {
                title: `audit des preuves ${round} · ${r.ticketTitle}`,
                brief: brief.testAudit(r, proofDiff),
                returns: Review,
                timeout: "20 minutes",
              });
      const review = sandboxed
        ? yield* step(
            `review/${round}`,
            { returns: CageReview },
            io(() =>
              cage.cageReview(execute!, cwt!, {
                step: `review-${round}`,
                prompt: brief.cageResult(brief.review(r, round, range, ledger, authorNote, cards), brief.CAGE_REVIEW),
                ...forRole(cageAgents!.review, "review"),
                timeoutMs: 45 * 60_000,
              }),
            ),
          )
        : yield* agentRetry(`review/${round}`, { role: "review", project: r.name, where, worktree: wt }, {
            title: `review ${round} · ${r.ticketTitle}`,
            brief: brief.review(r, round, range, ledger, authorNote, cards),
            returns: Review,
            timeout: "45 minutes",
          });
      yield* step(`review-untouched/${round}`, { returns: Schema.Array(Schema.String) }, io(() =>
        sandboxed ? cage.cageRestore(execute!, cwt!, head, `review-untouched-${round}`) : core.restoreIfTouched(wt, head),
      ));
      const reviewValue = sandboxed ? review : review.value;
      const auditValue = audit === undefined ? undefined : sandboxed ? audit : audit.value;

      // Passe de design (AC-2) : uniquement sur un diff UI, dans la Cage, avec un relecteur frais
      // qui ne voit jamais les findings de code. Un blocker `DR-n` entre dans le même registre ;
      // le tour suivant le corrige via `review-fix`, puis recapture et relecture (AC-4).
      captures = [];
      capturesSha = undefined;
      const designConfigured = r.shots?.kind === "recipe";
      const changed = designConfigured
        ? yield* step(`design-files/${round}`, { returns: Schema.Array(Schema.String) }, io(() =>
            sandboxed ? cage.cageChangedFiles(execute!, cwt!, wt.baseSha, head, `design-files-${round}`) : core.changedFiles(wt.path, wt.baseSha, head),
          ))
        : [];
      const plan = yield* step(`design-plan/${round}`, { returns: DesignPlan }, io(() =>
        core.designPassPlan({ ...(r.shots === undefined ? {} : { shots: r.shots }), sandboxed, repo: r.repo, files: changed }),
      ));
      let designReviewValue: Review | undefined;
      if (plan.run && r.shots?.kind === "recipe" && designAgent !== undefined) {
        const shots = yield* step(`shots/${round}`, { returns: CageShots }, io(() =>
          cage.cageShots(execute!, cwt!, {
            step: `shots-${round}`,
            run: r.shots?.kind === "recipe" ? r.shots.run : "",
            dir: core.proofDir(wt, `shots/${round}`),
          }),
        ));
        if (!shots.ok || shots.captures.length === 0) {
          yield* step(`design-skip/${round}`, { returns: Schema.String }, io(() =>
            !shots.ok
              ? `design : sautée — la recette shots a échoué (${shots.log})`
              : "design : sautée — la recette shots n'a produit aucune capture PNG",
          ));
        } else {
          captures = shots.captures;
          capturesSha = head;
          const previous = ledger.filter((finding) => finding.axis === "design" && finding.status === "open");
          const design = yield* step(`design-review/${round}`, { returns: CageReview }, io(() =>
            cage.cageReview(execute!, cwt!, {
              step: `design-review-${round}`,
              prompt: brief.cageResult(
                brief.designReview(r, "/run/evidence/shots", shots.captures, designTokens, previous, authorNote),
                brief.CAGE_DESIGN,
              ),
              ...forRole(designAgent, "design-review"),
              evidenceSeed: shots.dir,
              evidenceOut: shots.dir,
              timeoutMs: 30 * 60_000,
            }),
          ));
          designReviewValue = design;
          yield* step(`design-untouched/${round}`, { returns: Schema.Array(Schema.String) }, io(() =>
            cage.cageRestore(execute!, cwt!, head, `design-untouched-${round}`),
          ));
        }
      } else {
        yield* step(`design-skip/${round}`, { returns: Schema.String }, io(() => plan.reason));
      }
      const citationEvidence = yield* step(
        `citation-evidence/${round}`,
        { returns: CitationEvidence },
        io(() =>
          sandboxed
            ? cage.cageCitationEvidence(execute!, cwt!, lastReviewedSha, head, `citation-evidence-${round}`)
            : core.reviewCitationEvidence(wt, lastReviewedSha, head),
        ),
      );
      const reviewed = auditValue === undefined ? reviewValue : core.combineReviews(reviewValue, auditValue);
      ledger = core.mergeReview(ledger, designReviewValue === undefined ? reviewed : core.combineReviews(reviewed, designReviewValue), round, citationEvidence);
      lastReviewedSha = head;
      rounds = round;
    }
    const stillOpen = core.openBlockers(ledger);
    if (stillOpen.length > 0) {
      if (autoGate) return yield* failRun("review", "review", describeBlockers(stillOpen));
      const answer = yield* ask("review-blocked", {
        kind: "blocked",
        title: `${r.name} : ${MAX_REVIEW_ROUNDS} passes échouées — approche à revoir`,
        data: { worktree: humanWorkspace, blockers: stillOpen },
        choices: [{ value: "Abandonner", requireReason: true }, { value: "Continuer vers le gate PR", description: "Je prends en charge les blockers ouverts" }],
      });
      if (Option.isNone(answer) || answer.value.choice !== "Continuer vers le gate PR") return yield* stopWithTicket({ outcome: "human", step: "review-blocked", reason: "review non convergente" });
    }
    if (mutatedSha !== head) {
      const finalMutated = yield* mutated("final");
      if (isFailure(finalMutated)) return finalMutated;
      head = finalMutated;
    }
    if (proof.sha !== head) {
      const finalProof = yield* proven("final"); // la preuve porte sur le commit livré
      if (isFailure(finalProof)) return finalProof;
      proof = finalProof;
    }
    // En Cage, le ref importé reçoit le commit exact qui a passé les gates et la preuve. Un HEAD
    // différent signalerait une écriture hors périmètre : on s'arrête plutôt que de livrer autre chose.
    if (sandboxed) {
      const harvested = yield* step("harvest", { returns: CageHarvest }, io(() => cage.cageHarvest(execute!, cwt!, "harvest")));
      if (harvested.head !== head) {
        return yield* stopWithTicket({ outcome: "failed", step: "harvest", reason: `Cage : le commit importé (${harvested.head.slice(0, 8)}) n'est pas celui qui a passé les gates (${head.slice(0, 8)})` });
      }
    }

    yield* step(
      "record-findings",
      { returns: Schema.Void },
      Effect.suspend(() => {
        const usedRoles: Array<core.RunModelRole> = [
          "implement",
          ...core.RUN_MODEL_ROLES.filter(
            (role) => (role === "verify" || role === "verify-ui") && verifyRolesUsed.has(role),
          ),
          "review",
        ];
        const modelByRole = core.modelsByRole(r.name, undefined, usedRoles);
        return store.entry(`review-findings/${r.name}/${run.id}`, ReviewRecord).set({
          repo: r.name,
          ticket: core.ticketRelative(r),
          finishedAt: new Date().toISOString(), // horloge lue dans le step : journalisée
          rounds,
          findings: ledger,
          // Absents d'un run sans routage : la rétro les comptera « non mesuré », jamais zéro.
          ...(Object.keys(modelByRole).length === 0 ? {} : { modelByRole }),
          retries,
        });
      }),
    );

    // 5. Gate avant tout effet externe. En `pr.gate: human`, l'humain valide. En `auto`, aucune
    //    question : PR prête si aucune raison, sinon PR en brouillon avec `## À regarder` (ADR 0020).
    //    Rayon d'impact du commit livré (scripts/risk.mjs du projet) : en Cage, recalculé sur l'hôte
    //    par le `risk.mjs` du SHA de base ; seul un rayon low s'ouvre prête.
    const risk = sandboxed
      ? yield* step("blast-radius", { returns: Schema.Literals(["low", "medium", "high", "unknown"]) }, io(() => cage.hostRisk(r.repo, wt.baseSha, wt.headRef ?? "")))
      : yield* step("blast-radius", { returns: Schema.Literals(["low", "medium", "high", "unknown"]) }, io(() => core.blastRadius(wt.path, wt.baseSha)));
    // Un rayon high ouvre une analyse dédiée, en contexte frais et en lecture seule : le fait unique
    // qui rend le changement sûr, son niveau de preuve et ses angles morts. Jamais pour low/medium.
    const analyzeBlast = core.needsBlastRadius(risk);
    const blast = analyzeBlast
      ? sandboxed
        ? (yield* step(
            "blast-radius-agent",
            { returns: CageBlast },
            io(() =>
              cage.cageBlast(execute!, cwt!, {
                step: "blast-radius-agent",
                prompt: brief.cageResult(brief.blastRadius(r, `${wt.baseSha}..${head}`, proof), brief.CAGE_BLAST),
                ...forRole(cageAgents!.review, "review"),
                timeoutMs: 20 * 60_000,
              }),
            ),
          ))
        : (yield* agentRetry("blast-radius-agent", { role: "review", project: r.name, where, worktree: wt }, {
            title: `blast-radius · ${r.ticketTitle}`,
            brief: brief.blastRadius(r, `${wt.baseSha}..${head}`, proof),
            returns: BlastVerdict,
            timeout: "20 minutes",
          })).value
      : undefined;
    if (analyzeBlast) {
      yield* step("blast-radius-untouched", { returns: Schema.Array(Schema.String) }, io(() =>
        sandboxed ? cage.cageRestore(execute!, cwt!, head, "blast-radius-untouched") : core.restoreIfTouched(wt, head),
      ));
    }
    // La levée ne pèse sur la PR que si le dernier gate couvre encore des fichiers protégés :
    // la liste est recalculée à chaque gate, et un fichier revenu à la base sort de la levée.
    const guardLift = allow && guardFiles.length > 0;
    const prGate = core.prGateDecision(r.prGate, { openBlockers: stillOpen.length, allowGuardChanges: guardLift, verifyRetried, proofIncomplete: proof.verdict === "incomplete", risk });
    if (prGate.ask) {
      const decision = yield* ask("open-pr", {
        kind: "gate",
        title: `Ouvrir la PR « ${implTitle} » sur ${r.name} ?`,
        data: {
          reasons: prGate.reasons,
          ticket: { file: core.ticketRelative(r), title: r.ticketTitle, excerpt: r.ticket.slice(0, 1_500) },
          summary: implSummary,
          branch: wt.branch,
          head,
          verify: proof,
          review: { rounds, resolved: ledger.filter((f) => f.status === "resolved").length, openBlockers: stillOpen, nonBlocking: ledger.filter((f) => f.severity !== "blocker") },
          allowGuardChanges: guardLift,
          risk,
          ...(blast === undefined ? {} : { blastRadius: blast }),
        },
        choices: [{ value: "Créer la PR", description: `push ${wt.branch} puis PR vers ${r.base}` }, { value: "Abandonner", requireReason: true }],
      });
      if (Option.isNone(decision) || decision.value.choice !== "Créer la PR") return yield* stopWithTicket({ outcome: "human", step: "open-pr", reason: "PR refusée au gate" });
    }

    const publishedCaptures =
      r.shots?.kind === "recipe" && r.shots.publish === "pr-attach" && capturesSha === head ? captures : [];
    const body = core.prBody({
      summary: implSummary,
      problem: core.ticketProblem(r.ticket),
      models: {
        implement: reportedModel("implement", r.name),
        ...(verifyRolesUsed.has("verify") ? { verify: reportedModel("verify", r.name) } : {}),
        ...(verifyRolesUsed.has("verify-ui") ? { "verify-ui": reportedModel("verify-ui", r.name) } : {}),
        review: reportedModel("review", r.name),
      },
      ticket: core.ticketRelative(r),
      ticketUrl: r.ticketUrl,
      risk,
      ...(blast === undefined ? {} : { blastRadius: blast }),
      proof,
      rounds,
      ledger,
      allowGuardChanges: guardLift,
      draftReasons: prGate.draft ? prGate.reasons : [],
      ...(guardLift ? { guardOverride: { files: guardFiles, origin: guardOrigin, label: r.allowGuardLabel ?? "allow-guard-changes" } } : {}),
      ...(publishedCaptures.length === 0 ? {} : { captures: publishedCaptures }),
      runRef: `Run T3 \`${run.id}\``,
    });
    const labels = guardLift ? [r.allowGuardLabel ?? "allow-guard-changes"] : [];
    const pr = yield* step("push-and-pr", { returns: Schema.String, retry: { times: 2, schedule: Schedule.exponential("30 seconds") } }, io(() =>
      core.openPullRequest(r, wt, implTitle, body, {
        draft: prGate.draft,
        labels,
        ...(publishedCaptures.length === 0 || r.shots?.kind !== "recipe"
          ? {}
          : { shots: { publish: r.shots.publish, captures: publishedCaptures } }),
      }),
    ));
    const prSubject = core.webUrl(pr);
    if (prSubject !== undefined) yield* subject(prSubject);
    // Le ticket suit la PR (label prOpen, lien) ; un échec après un retry court ne défait pas la
    // PR : le run rend `ticketLinked: false` et alerte (ntfy + journal local, #335 AC-2).
    const linked = yield* step.try(
      "link-ticket",
      { returns: Schema.Void, retry: { times: 2, schedule: Schedule.exponential("5 seconds") } },
      io(() => core.linkTicketPr(r, pr)),
    );
    if (linked.outcome === "failed") {
      const message = followups.linkFailureMessage(pr, linked.reason);
      const delivered = yield* step.try(
        "link-alert/notify",
        { returns: Schema.Literals(["ntfy", "journal"]) },
        io(() => followups.publishNtfy(ntfyTopicUrl(), message, { token: ntfyAccessToken() })),
      );
      const channel: "ntfy" | "journal" = delivered.outcome === "done" ? delivered.value : "journal";
      yield* step.try(
        "link-alert/journal",
        { returns: Schema.String },
        io(() =>
          followups.recordLinkAlert({
            at: new Date().toISOString(),
            issue: core.ticketRelative(r),
            pr: followups.prNumberFromUrl(pr) ?? pr,
            url: pr,
            message,
            channel,
          }),
        ),
      );
    }
    // Succès : la Cage peut disparaître (clone et sessions), les preuves restent. Un échec ici ne
    // défait pas la PR : le balayage des runs finira le ménage.
    if (sandboxed) yield* step.try("finish-cage", { returns: Schema.Void }, io(() => cage.cageFinish(execute!, cwt!, "finish")));
    return { pr, branch: wt.branch, head, ticketLinked: linked.outcome !== "failed" };
  }),
);
