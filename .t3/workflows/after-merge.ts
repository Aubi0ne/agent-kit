/**
 * after-merge — adapter T3. Déclenché par le tick de `dispatch` quand l'issue porte encore
 * `agent:pr-open` et que sa PR est mergée : ferme l'issue si elle est ouverte, retire le label,
 * enrichit le journal du merge (projet, titre, mode, risque, preuve, signaux à tester) et notifie
 * le prochain ticket prêt (ntfy priorité 2 avec lien cliquable si l'hôte fournit l'URL du sujet,
 * sinon journal seul). Retirer `agent:pr-open` rend la tâche idempotente (ADR 0025). Un merge de
 * plus de 24 h (rattrapage) n'écrit que le journal.
 *
 * Ne merge jamais, n'active jamais l'auto-merge et ne ferme jamais la PR (AC-6).
 */
import * as core from "../../harness/core.ts";
import * as capabilities from "../../harness/capabilities.ts";
import * as followups from "../../harness/followups.ts";
import * as tickets from "../../harness/tickets.ts";
import { ntfyAccessToken, ntfyTopicUrl } from "./lib/service-env.ts";
import { Resolved, io } from "./lib/schemas.ts";

const { workflow, step, stop, title, tags } = T3;

const Payload = Schema.Struct({
  repoPath: Schema.String,
  issue: Schema.String,
  pr: Schema.String,
  url: Schema.String,
  mergedAt: Schema.optional(Schema.String),
});

const Closed = Schema.Struct({ closed: Schema.Boolean });
const Channel = Schema.Literals(["ntfy", "journal"]);
const Delivered = Schema.Struct({
  channel: Channel,
  journal: Schema.String,
  message: Schema.String,
});

/** Ni agent ni code du Projet : forge et journal seulement. Un Projet sandboxé n'exige pas d'Exécuteur ici. */
const noCageNeeded: core.ExecutorProbe = async () => ({ ok: true, detail: "after-merge : forge et journal, sans code du Projet" });

export default workflow(
  "after-merge",
  { version: 4, payload: Payload, concurrency: 1 },
  Effect.fn(function* (input) {
    const resolved = yield* step.try("resolve", { returns: Resolved }, io(() => core.resolveTicket(input.repoPath, input.issue, undefined, undefined, noCageNeeded)));
    if (resolved.outcome === "failed") return yield* stop(`contrat du projet non rempli : ${resolved.reason}`);
    const r = resolved.value;
    yield* title(`after-merge ${r.name} · ${input.issue}`);
    yield* tags(["after-merge", r.name]);

    const contract = capabilities.readCapabilities(r.repo);
    if (!contract.ok || contract.capabilities === undefined) {
      return yield* stop(`contrat invalide : ${contract.errors.join(" ; ")}`);
    }
    const prOpenLabel = contract.capabilities.tickets.labels.prOpen;
    const uiPaths =
      contract.capabilities.shots.kind === "recipe" ? contract.capabilities.shots.uiPaths : undefined;
    const closed = yield* step("close-issue", { returns: Closed }, io(() =>
      followups.closeMergedIssue(r.repo, r.remote, input.issue, prOpenLabel),
    ));

    // Le prochain ticket est lu après la fermeture : l'issue qui vient d'être livrée ne compte plus.
    const next = yield* step("next-ready", { returns: Schema.optional(Schema.String) }, io(async () => {
      const forge = core.forgeOf(r.remote);
      const port = tickets.ticketPort(contract.capabilities.tickets, {
        ...(forge?.kind === "github" ? { slug: forge.slug } : {}),
      });
      const ready = await port.listReady(r.repo);
      return ready[0]?.ref;
    }));
    const token = ntfyAccessToken();
    const delivered = yield* step("deliver", { returns: Delivered }, io(async () => {
      const result = await followups.deliverMerge({
        project: r.name,
        repo: r.repo,
        remote: r.remote,
        issue: input.issue,
        pr: input.pr,
        url: input.url,
        ...(input.mergedAt === undefined ? {} : { mergedAt: input.mergedAt }),
        ...(next === undefined ? {} : { next }),
        ...(uiPaths === undefined ? {} : { uiPaths }),
        ntfyUrl: followups.isLateMerge(input.mergedAt) ? undefined : ntfyTopicUrl(),
        ...(token === undefined ? {} : { ntfyToken: token }),
      });
      return { channel: result.channel, journal: result.journal, message: result.notification.body };
    }));
    return {
      closed: closed.closed,
      next: next ?? null,
      message: delivered.message,
      channel: delivered.channel,
      journal: delivered.journal,
    };
  }),
);
