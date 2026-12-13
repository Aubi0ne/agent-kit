/**
 * weekly-retro — adapter T3 Code. Chaque semaine, transforme les retours de review et les
 * outcomes post-merge en durcissements mécaniques ; rien n'est appliqué sans validation humaine.
 * Faits et tickets : harness/core.ts.
 *
 *   facts (step) → analyse (agent, lecture seule) → approve (ask) → dispatch (step : ticket-to-pr)
 *
 * Manuel : t3 workflow start weekly-retro --key retro/<AAAA-MM-JJ> --input '{"scheduledAt":"<ISO 8601>"}'
 * Prérequis : CLI de la forge authentifiée (gh) pour l'utilisateur du serveur T3 ; AGENT_HOME défini
 * (service.env) et Home Repo enregistré comme projet T3.
 *
 * T3 v0.1.13 : `concurrency: 1` sérialise les rétros ; la clé `retro/<date>` rend un rejeu
 * idempotent (pas de seconde rétro le même jour).
 */
import * as core from "../../harness/core.ts";
import * as brief from "../../harness/briefs.ts";
import { agentModel } from "./lib/models.ts";
import { Analysis, RetroFacts, ReviewRecord, io } from "./lib/schemas.ts";

const { workflow, step, agent, ask, stop, skip, title, daily, store, Tick } = T3;

const MAX_PROPOSALS = 5;
const RETRO_AT = "09:00"; // heure locale du serveur
const RETRO_DAY = 1; // lundi (0 = dimanche)

const Dispatched = Schema.Array(Schema.Struct({ repo: Schema.String, ticket: Schema.String, start: Schema.String }));

export default workflow(
  "weekly-retro",
  { version: 5, payload: Tick, concurrency: 1, triggers: [daily(RETRO_AT, { weekdays: [RETRO_DAY] })] },
  Effect.fn(function* (tick) {
    const home = core.agentHome();
    yield* title(`Rétro du ${tick.scheduledAt.slice(0, 10)}`);

    const facts = yield* step(
      "facts",
      { returns: RetroFacts, retry: { times: 2, schedule: Schedule.exponential("1 minute") } },
      Effect.gen(function* () {
        const recorded = (yield* store.entries("review-findings/", ReviewRecord)).map((e) => e.value);
        return yield* io(() => core.collectRetroFacts(tick.scheduledAt, recorded, home));
      }),
    );
    if (facts.prs === 0 && facts.findings === 0 && facts.outcomes.total === 0) return yield* skip("aucune PR mergée, finding ni outcome cette semaine");

    const before = yield* step("home-before", { returns: Schema.String }, io(() => core.homeState(home)));
    const analysis = yield* agent("analyse", {
      project: home,
      ...agentModel("analyse", undefined, home),
      runtimeMode: "full-access",
      title: `rétro ${tick.scheduledAt.slice(0, 10)}`,
      brief: brief.analyse(facts, MAX_PROPOSALS, home),
      returns: Analysis,
      timeout: "1 hour",
    });
    // Lecture seule : on constate, sans rien annuler du travail local de l'humain.
    const after = yield* step("home-after", { returns: Schema.String }, io(() => core.homeState(home)));
    const warnings = [...facts.skipped, ...(after === before ? [] : ["⚠ l'analyste a modifié le Home Repo : vérifier git status"])];

    const proposals = analysis.value.proposals.slice(0, MAX_PROPOSALS);
    if (proposals.length === 0) return yield* stop(`aucun durcissement proposé — ${analysis.value.summary}`);

    const answer = yield* ask("approve", {
      title: `Rétro : ${proposals.length} durcissement(s) proposé(s)`,
      data: { summary: analysis.value.summary, proposals, facts: facts.file, warnings },
      choices: [
        {
          value: "Tout appliquer",
          description: "Un ticket par dépôt : GitHub = commande gh issue create à lancer ; files/recipe = run ticket-to-pr",
        },
        { value: "Sélection", description: "Raison = ids à appliquer, ex. « P1,P3 »", requireReason: true },
        { value: "Rejeter", requireReason: true },
      ],
      timeout: "6 days",
    });
    if (Option.isNone(answer) || answer.value.choice === "Rejeter") return yield* stop("durcissements non validés");
    const picked = answer.value.choice === "Sélection" ? new Set((answer.value.reason ?? "").split(/[\s,;]+/).filter(Boolean)) : undefined;
    const approved = proposals.filter((p) => picked === undefined || picked.has(p.id));
    if (approved.length === 0) return yield* stop("sélection vide");

    // Un ticket par dépôt → un run ticket-to-pr (clé idempotente : un rejeu ne duplique rien).
    const started = yield* step(
      "dispatch",
      { returns: Dispatched },
      io(async () => {
        const out: Array<{ repo: string; ticket: string; start: string }> = [];
        for (const repo of [...new Set(approved.map((p) => p.repo))]) {
          const mine = approved.filter((p) => p.repo === repo);
          const ticket = core.writeRetroTicket(facts, repo, mine);
          const plan = core.retroDispatchPlan(repo, home);
          if (plan.mode === "manual") {
            const title = JSON.stringify(core.retroTicketTitle(facts));
            const body = JSON.stringify(ticket);
            out.push({
              repo,
              ticket,
              start: `humain : cd ${plan.path} && gh issue create --title ${title} --body-file ${body} --label needs-triage`,
            });
            continue;
          }
          const input = JSON.stringify({ repoPath: repo, ticketPath: ticket, allowGuardChanges: core.needsGuardOverride(mine) });
          const res = await core.exec("t3", ["workflow", "start", "ticket-to-pr", "--key", `retro/${facts.since.slice(0, 10)}/${repo}`, "--input", input], { cwd: home, timeoutMs: 60_000 });
          out.push({ repo, ticket, start: res.code === 0 ? core.tail(res.stdout, 200) : `ÉCHEC : ${core.tail(res.stderr, 300)}` });
        }
        return out;
      }),
    );
    return { approved: approved.map((p) => p.id), started };
  }),
);
