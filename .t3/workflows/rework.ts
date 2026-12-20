/**
 * rework — adapter T3. Corrige UNIQUEMENT le check requis en échec d'une PR déjà ouverte, repasse
 * `just guard && just check` puis `just verify` machine, et pousse un commit normal sur la branche
 * de la PR. Jamais de rebase, de changement de base ni de force-push (ADR 0025).
 *
 * Déclenché par le tick de `dispatch` sous la clé `(PR, SHA de tête, check)` : un seul run par clé,
 * un seul rework à la fois par PR. Un conflit avec la base ou une gate rouge escalade à un humain
 * (`ready-for-human`) sans jamais réécrire l'historique.
 */
import * as core from "../../harness/core.ts";
import * as capabilities from "../../harness/capabilities.ts";
import * as brief from "../../harness/briefs.ts";
import * as followups from "../../harness/followups.ts";
import { agentModel } from "./lib/models.ts";
import { Gate, MachineVerify, Resolved, Worktree, io } from "./lib/schemas.ts";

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
  { version: 2, payload: Payload, concurrency: 1 },
  Effect.fn(function* (input, run) {
    const resolved = yield* step.try("resolve", { returns: Resolved }, io(() => core.resolveTicket(input.repoPath, input.issue)));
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

    if (r.sandbox?.required === true) {
      return yield* markHuman(
        "sandbox",
        `rework : le Projet exige l'isolation (sandbox.required: true) et cette tâche courte n'a pas de Cage ; la PR reste à un humain.`,
      );
    }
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
      io(() => core.createBranchWorktree(r, input.branch, run.id)),
    );
    // Une tête qui a bougé n'est pas un échec : arrêt propre (stop), jamais d'étape en throw — un
    // run en pause bloquerait le rework de cette PR en tenant une place (même incident que refresh).
    const head = yield* step("head", { returns: HeadCheck }, io(async () => {
      const current = await core.headOf(wt);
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

    const where = {
      project: r.repo,
      workspace: { type: "existing_worktree", worktreePath: wt.path, branch: wt.branch },
      runtimeMode: "full-access",
    };
    const fix = (name: string, text: string) =>
      agent(name, {
        ...where,
        ...agentModel("implement", r.name),
        title: `rework ${input.check} · ${r.ticketTitle}`,
        brief: text,
        returns: Fix,
        timeout: "1 hour",
      });

    const fixed = yield* fix(
      "fix",
      brief.rework(r, wt, {
        check: input.check,
        prUrl: input.url,
        head: input.head,
        ...(input.checkLink === undefined ? {} : { link: input.checkLink }),
      }),
    );
    let gate = yield* step("gate", { returns: Gate }, io(() => core.runGate(r, wt, false)));
    if (!gate.ok) {
      yield* fix("gate-fix", brief.gateFix(gate.stderr));
      gate = yield* step("gate-retry", { returns: Gate }, io(() => core.runGate(r, wt, false)));
      if (!gate.ok) {
        return yield* markHuman(
          "gate",
          `rework : le check « ${input.check} » a été corrigé mais la gate reste rouge ; passage à un humain.\n\n${gate.stderr}`,
        );
      }
    }
    const dir = yield* step("verify-dir", { returns: Schema.String }, Effect.sync(() => core.proofDir(wt, "rework")));
    const machine = yield* step("verify-machine", { returns: MachineVerify }, io(() => core.runVerify(wt, dir)));
    if (!core.machineGreen(machine.outcome)) {
      return yield* markHuman(
        "verify",
        `rework : le check « ${input.check} » a été corrigé mais \`just verify\` est ${machine.outcome} ; passage à un humain.\n\n${machine.tail}`,
      );
    }
    const push = yield* step("push", { returns: PushResult }, io(async () => {
      try {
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
    return { summary: fixed.value.text, sha, check: input.check, branch: input.branch };
  }),
);
