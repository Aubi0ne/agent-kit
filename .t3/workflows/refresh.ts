/**
 * refresh — adapter T3. Fusionne mécaniquement la base dans la branche d'une PR déjà ouverte et
 * en retard sur elle, puis pousse un commit normal : la CI repart sur une tête à jour et le merge
 * redevient possible sans geste manuel (ADR 0029). Aucun agent : la fusion est déterministe
 * (`core.mergeBase`), un conflit avorte et escalade à un humain sans jamais réécrire l'historique.
 *
 * Déclenché par le tick de `dispatch` sous la clé `(PR, SHA de tête, SHA de base)` : un seul run
 * par clé, un seul refresh à la fois par PR. Ne merge jamais la PR elle-même.
 */
import * as core from "../../harness/core.ts";
import * as capabilities from "../../harness/capabilities.ts";
import * as followups from "../../harness/followups.ts";
import { Resolved, Worktree, io } from "./lib/schemas.ts";

const { workflow, step, stop, title, tags } = T3;

const Payload = Schema.Struct({
  repoPath: Schema.String,
  issue: Schema.String,
  pr: Schema.String,
  url: Schema.String,
  branch: Schema.String,
  head: Schema.String,
  base: Schema.String,
  behindBy: Schema.optional(Schema.Number),
  baseHead: Schema.optional(Schema.String),
});

const MergeBase = Schema.Union([
  Schema.Struct({ outcome: Schema.Literals(["merged"]), sha: Schema.String }),
  Schema.Struct({ outcome: Schema.Literals(["up-to-date"]), sha: Schema.String }),
  Schema.Struct({ outcome: Schema.Literals(["conflict"]), detail: Schema.String }),
  Schema.Struct({ outcome: Schema.Literals(["error"]), detail: Schema.String }),
]);
const HeadCheck = Schema.Struct({ moved: Schema.Boolean, current: Schema.String });
const PushResult = Schema.Struct({ pushed: Schema.Boolean, sha: Schema.String });

/** Ni agent ni code du Projet : git seul, hooks neutralisés. Un Projet sandboxé n'exige pas d'Exécuteur ici. */
const noCageNeeded: core.ExecutorProbe = async () => ({ ok: true, detail: "refresh : fusion git sans code du Projet" });

export default workflow(
  "refresh",
  { version: 3, payload: Payload, concurrency: 1 },
  Effect.fn(function* (input, run) {
    const resolved = yield* step.try("resolve", { returns: Resolved }, io(() => core.resolveTicket(input.repoPath, input.issue, undefined, undefined, noCageNeeded)));
    if (resolved.outcome === "failed") return yield* stop(`contrat du projet non rempli : ${resolved.reason}`);
    const r = resolved.value;
    yield* title(`refresh ${r.name} · PR #${input.pr}`);
    yield* tags(["refresh", r.name]);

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
      base: input.base,
      head: input.head,
      merged: false,
      closed: false,
      mergeable: "unknown",
      checks: [],
      ...(input.behindBy === undefined ? {} : { behindBy: input.behindBy }),
      ...(input.baseHead === undefined ? {} : { baseHead: input.baseHead }),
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

    // Branche disparue sur origin (PR mergée, branche supprimée) : arrêt propre, jamais une pause
    // indéfinie qui tiendrait une place du pool (incident du 2026-12-12, refresh figé 64 h).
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
      io(() => core.createBranchWorktree(r, input.branch, run.id, { setup: false })),
    );
    // Une tête qui a bougé entre le plan et le run n'est pas un échec : le tick suivant repart sur
    // la nouvelle tête. Arrêt propre (stop), jamais d'étape en throw — un run en pause bloquerait
    // le refresh de cette PR et notifierait un humain pour une course attendue.
    const head = yield* step("head", { returns: HeadCheck }, io(async () => {
      const current = await core.headOf(wt);
      return { moved: current !== input.head, current };
    }));
    if (head.moved) {
      return yield* stop(
        `la PR a bougé (${head.current.slice(0, 8)} ≠ ${input.head.slice(0, 8)}) : le tick suivant reprend la nouvelle tête`,
      );
    }
    const merged = yield* step("merge", { returns: MergeBase }, io(() => core.mergeBase(wt, input.base)));
    if (merged.outcome === "conflict") {
      return yield* markHuman(
        "conflit",
        `${followups.conflictComment({ type: "conflict", pr, key: "" })}\n\nLa fusion mécanique de « ${input.base} » a été tentée et avortée :\n${merged.detail}`,
      );
    }
    if (merged.outcome === "error") {
      return yield* markHuman(
        "merge-error",
        `refresh : la fusion de « ${input.base} » dans « ${input.branch} » a échoué sans conflit détecté ; aucun commit n'a été poussé.\n\n${merged.detail}\n\nPassage à un humain : corriger la cause (configuration de l'hôte ou état du dépôt), puis remettre l'issue en ready-for-agent.`,
      );
    }
    if (merged.outcome === "up-to-date") {
      return { summary: `refresh : la branche contenait déjà ${input.base}, rien à pousser.`, sha: merged.sha, branch: input.branch };
    }
    const push = yield* step("push", { returns: PushResult }, io(async () => {
      try {
        await core.pushNormal(wt, input.branch, { hooks: false });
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
        `refresh : branche mise à jour avec « ${input.base} »${input.behindBy === undefined ? "" : ` (${input.behindBy} commit(s) rattrapé(s))`} et poussée sur \`${input.branch}\` (commit ${sha.slice(0, 8)}) ; la CI repart sur la tête à jour.`,
      ),
    ));
    return {
      summary: `refresh : ${input.base} fusionné dans ${input.branch}, commit ${sha.slice(0, 8)} poussé.`,
      sha,
      branch: input.branch,
    };
  }),
);
