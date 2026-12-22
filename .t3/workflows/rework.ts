/**
 * rework — adapter T3. Corrige UNIQUEMENT le check requis en échec d'une PR déjà ouverte, repasse
 * `just guard && just check` puis `just verify` machine, et pousse un commit normal sur la branche
 * de la PR. Jamais de rebase, de changement de base ni de force-push (ADR 0025).
 *
 * Déclenché par le tick de `dispatch` sous la clé `(PR, SHA de tête, check)` : un seul run par clé,
 * un seul rework à la fois par PR. Un conflit avec la base ou une gate rouge escalade à un humain
 * (`ready-for-human`) sans jamais réécrire l'historique.
 *
 * Mode Cage (ADR 0019) : avec `sandbox.required: true`, l'agent, la gate et `just verify` tournent
 * dans un clone jetable parti de la tête de la PR. L'hôte lit le journal du check, importe le bundle
 * et pousse le commit qui a passé la gate.
 */
import * as core from "../../harness/core.ts";
import * as capabilities from "../../harness/capabilities.ts";
import * as brief from "../../harness/briefs.ts";
import * as followups from "../../harness/followups.ts";
import * as cage from "../../harness/cage.ts";
import { createCageExecutor } from "./lib/executor.ts";
import { agentModel, cageAgent } from "./lib/models.ts";
import * as t3cli from "./lib/t3-cli.ts";
import { CageHarvest, CageTurn, Gate, MachineVerify, Resolved, Worktree, io } from "./lib/schemas.ts";

const { workflow, step, agent, stop, title, tags } = T3;

const Payload = Schema.Struct({
  repoPath: Schema.String,
  issue: Schema.String,
  pr: Schema.String,
  url: Schema.String,
  branch: Schema.String,
  head: Schema.String,
  check: Schema.String,
  checkLink: Schema.optional(Schema.String),
});

const Fix = Schema.Struct({ text: Schema.String });
const HeadCheck = Schema.Struct({ moved: Schema.Boolean, current: Schema.String });
const PushResult = Schema.Struct({ pushed: Schema.Boolean, sha: Schema.String });

export default workflow(
  "rework",
  { version: 3, payload: Payload, concurrency: 1 },
  Effect.fn(function* (input, run) {
    const resolved = yield* step.try("resolve", { returns: Resolved }, io(() => core.resolveTicket(input.repoPath, input.issue, undefined, undefined, t3cli.sandboxReadyFor)));
    if (resolved.outcome === "failed") return yield* stop(`contrat du projet non rempli : ${resolved.reason}`);
    const r = resolved.value;
    yield* title(`rework ${r.name} · PR #${input.pr} · ${input.check}`);
    yield* tags(["rework", r.name]);

    const contract = capabilities.readCapabilities(r.repo);
    if (!contract.ok || contract.capabilities === undefined) {
      return yield* stop(`contrat invalide : ${contract.errors.join(" ; ")}`);
    }
    const prOpenLabel = contract.capabilities.tickets.labels.prOpen;
    const pr: followups.FollowupPr = {
      issue: input.issue,
      number: input.pr,
      url: input.url,
      branch: input.branch,
      base: r.base,
      head: input.head,
      merged: false,
      closed: false,
      mergeable: "unknown",
      checks: [],
    };
    let blocked = 0;
    const markHuman = (label: string, comment: string) =>
      Effect.gen(function* () {
        blocked++;
        yield* step.try(`ready-for-human/${label}/${blocked}`, { returns: Schema.Void }, io(() =>
          followups.reportHuman(r.repo, r.remote, prOpenLabel, { issue: input.issue, comment }),
        ));
        return yield* stop(comment);
      });

    const sandboxed = r.sandbox?.required === true;
    // Branche disparue sur origin (PR mergée ou fermée) : arrêt propre, jamais une pause
    // indéfinie qui tiendrait une place du pool (même incident que refresh, 2026-12-12).
    const branchState = yield* step(
      "branch",
      {
        returns: Schema.Literals(["present", "absent"]),
        retry: { times: 1, schedule: Schedule.exponential("10 seconds") },
      },
      io(() => core.remoteBranchState(r, input.branch)),
    );
    if (branchState === "absent") {
      return yield* stop(
        `branche ${input.branch} supprimée sur origin (PR mergée ou fermée) : rien à faire`,
      );
    }
    const wt = yield* step(
      "worktree",
      { returns: Worktree, retry: { times: 1, schedule: Schedule.exponential("10 seconds") } },
      io(() =>
        sandboxed
          ? cage.createCageRun(r, run.id, cage.cageConfigFromEnv(), { prBranch: input.branch })
          : core.createBranchWorktree(r, input.branch, run.id),
      ),
    );
    // Une tête qui a bougé n'est pas un échec : arrêt propre (stop), jamais d'étape en throw — un
    // run en pause bloquerait le rework de cette PR en tenant une place (même incident que refresh).
    const head = yield* step("head", { returns: HeadCheck }, io(async () => {
      const current = sandboxed ? ((wt as cage.CageWorktree).cage.start ?? "") : await core.headOf(wt);
      return { moved: current !== input.head, current };
    }));
    if (head.moved) {
      return yield* stop(
        `la PR a bougé (${head.current.slice(0, 8)} ≠ ${input.head.slice(0, 8)}) : le tick suivant reprend la nouvelle tête`,
      );
    }
    const mergeable = yield* step(
      "mergeable",
      { returns: Schema.Literals(["mergeable", "conflicting", "unknown"]) },
      io(() => followups.prMergeability(r.repo, r.remote, input.url)),
    );
    if (mergeable === "conflicting") {
      return yield* markHuman("conflit", followups.conflictComment({ type: "conflict", pr, key: "" }));
    }

    const execute = sandboxed ? createCageExecutor() : undefined;
    const cwt = sandboxed ? (wt as cage.CageWorktree) : undefined;
    const where = {
      project: r.repo,
      workspace: { type: "existing_worktree", worktreePath: wt.path, branch: wt.branch },
      runtimeMode: "full-access",
    };
    const spec = sandboxed ? cageAgent("implement", r.name) : undefined;
    let session: string | undefined;
    const fix = (name: string, text: string) =>
      Effect.gen(function* () {
        if (spec === undefined) {
          const done = yield* agent(name, {
            ...where,
            ...agentModel("implement", r.name),
            title: `rework ${input.check} · ${r.ticketTitle}`,
            brief: text,
            returns: Fix,
            timeout: "1 hour",
          });
          return done.value.text;
        }
        const turn = yield* step(name, { returns: CageTurn }, io(() =>
          cage.cageFix(execute!, cwt!, {
            step: name,
            prompt: brief.cageResult(text, brief.CAGE_TEXT),
            model: spec.model,
            provider: spec.provider,
            ...(spec.effort === undefined ? {} : { effort: spec.effort }),
            role: "implement",
            ...(session === undefined ? {} : { sessionId: session }),
            timeoutMs: 60 * 60_000,
          }),
        ));
        session = turn.sessionId;
        return turn.text;
      });
    const runGate = (name: string) =>
      step(name, { returns: Gate }, io(() => (sandboxed ? cage.cageGate(execute!, cwt!, false, name) : core.runGate(r, wt, false))));

    // La Cage n'a ni `gh` ni accès à la forge : l'hôte lit le journal du check pour l'agent.
    const log = sandboxed
      ? yield* step("check-log", { returns: Schema.String }, io(() => followups.failedCheckLog(r.repo, input.checkLink)))
      : undefined;
    const summary = yield* fix(
      "fix",
      brief.rework(r, { ...wt, branch: input.branch }, {
        check: input.check,
        prUrl: input.url,
        head: input.head,
        ...(input.checkLink === undefined ? {} : { link: input.checkLink }),
        ...(log === undefined ? {} : { log }),
      }),
    );
    let gate = yield* runGate("gate");
    if (!gate.ok) {
      yield* fix("gate-fix", brief.gateFix(gate.stderr));
      gate = yield* runGate("gate-retry");
      if (!gate.ok) {
        return yield* markHuman(
          "gate",
          `rework : le check « ${input.check} » a été corrigé mais la gate reste rouge ; passage à un humain.\n\n${gate.stderr}`,
        );
      }
    }
    const dir = yield* step("verify-dir", { returns: Schema.String }, Effect.sync(() => core.proofDir(wt, "rework")));
    const machine = yield* step("verify-machine", { returns: MachineVerify }, io(() => (sandboxed ? cage.cageVerifyMachine(execute!, cwt!, dir, "verify-machine") : core.runVerify(wt, dir))));
    if (!core.machineGreen(machine.outcome)) {
      return yield* markHuman(
        "verify",
        `rework : le check « ${input.check} » a été corrigé mais \`just verify\` est ${machine.outcome} ; passage à un humain.\n\n${machine.tail}`,
      );
    }
    if (sandboxed) {
      const harvested = yield* step("harvest", { returns: CageHarvest }, io(() => cage.cageHarvest(execute!, cwt!, "harvest")));
      if (harvested.head !== gate.head || harvested.head === input.head) {
        return yield* markHuman(
          "harvest",
          harvested.head === input.head
            ? `rework : l'agent n'a commité aucune correction pour le check « ${input.check} » ; passage à un humain.\n\n${summary}`
            : `rework : le commit importé (${harvested.head.slice(0, 8)}) n'est pas celui qui a passé la gate (${gate.head.slice(0, 8)}) ; rien n'a été poussé, passage à un humain.`,
        );
      }
    }
    const push = yield* step("push", { returns: PushResult }, io(async () => {
      try {
        if (sandboxed) {
          await cage.cagePush(cwt!, input.branch, gate.head);
          return { pushed: true, sha: gate.head };
        }
        await core.pushNormal(wt, input.branch);
        return { pushed: true, sha: await core.headOf(wt) };
      } catch {
        return { pushed: false, sha: "" };
      }
    }));
    if (!push.pushed) {
      return yield* stop(
        `push refusé : la branche ${input.branch} a avancé entre-temps ; le tick suivant reprend la nouvelle tête`,
      );
    }
    const sha = push.sha;
    yield* step.try("comment", { returns: Schema.Void }, io(() =>
      followups.commentIssue(
        r.repo,
        r.remote,
        input.issue,
        `rework : check « ${input.check} » corrigé et poussé sur la branche \`${input.branch}\` (commit ${sha.slice(0, 8)}).`,
      ),
    ));
    if (sandboxed) yield* step.try("finish-cage", { returns: Schema.Void }, io(() => cage.cageFinish(execute!, cwt!, "finish")));
    return { summary, sha, check: input.check, branch: input.branch };
  }),
);
