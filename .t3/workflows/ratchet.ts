/**
 * ratchet — adapter T3. Run quotidien (#233) : résorbe UNE entrée de la dette enregistrée du
 * Projet (baseline déclarée dans `ratchet.files` de `harness.json`). L'agent corrige le fichier
 * jusqu'à ce que la règle passe et abaisse la baseline (`just debt-update`) ; le harness repasse
 * `just guard && just check` puis `just verify` machine, vérifie mécaniquement que l'entrée a bien
 * disparu de la baseline, et ouvre la PR — en brouillon si le rayon d'impact n'est pas `low`
 * (sémantique `pr.gate: auto`, ADR 0020 : aucun humain n'attend, le merge reste humain).
 *
 * Déclenché par le tick de `dispatch` sous la clé `ratchet:<jour>:<entrée>` : au plus un run par
 * jour et par Projet, jamais deux PR sur la même entrée (marqueur en tête du corps de PR). Pas de
 * Cage pour cette tâche courte : un Projet `sandbox.required: true` est refusé, comme `rework`.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import * as core from "../../harness/core.ts";
import * as brief from "../../harness/briefs.ts";
import * as ratchet from "../../harness/ratchet.ts";
import { agentModel } from "./lib/models.ts";
import { Gate, MachineVerify, Resolved, Worktree, io } from "./lib/schemas.ts";

const { workflow, step, agent, stop, title, tags } = T3;

const Payload = Schema.Struct({
  repoPath: Schema.String,
  baseline: Schema.String,
  file: Schema.String,
  rule: Schema.String,
  count: Schema.Number,
});

const Fix = Schema.Struct({ text: Schema.String });
const DebtPresent = Schema.Struct({ present: Schema.Boolean });
const PrOpened = Schema.Struct({ pr: Schema.String });

export default workflow(
  "ratchet",
  { version: 1, payload: Payload, concurrency: 1 },
  Effect.fn(function* (input, run) {
    const entry: ratchet.RatchetEntry = {
      baseline: input.baseline,
      file: input.file,
      rule: input.rule,
      count: input.count,
    };
    const marker = ratchet.ratchetEntryMarker(entry);
    const resolved = yield* step.try(
      "resolve",
      { returns: Resolved },
      io(() =>
        core.resolveSyntheticTicket(input.repoPath, {
          ref: ratchet.ratchetRef(entry),
          title: `ratchet : résorber « ${entry.rule} » dans ${entry.file}`,
          body: `# ratchet : résorber « ${entry.rule} » dans ${entry.file}\n\n${marker}\n\nBaseline : \`${entry.baseline}\` — ${entry.count} violation(s) encore enregistrée(s) pour \`${entry.file}\` / \`${entry.rule}\`.\n`,
        }),
      ),
    );
    if (resolved.outcome === "failed") return yield* stop(`contrat du projet non rempli : ${resolved.reason}`);
    const r = resolved.value;
    yield* title(`ratchet ${r.name} · ${entry.file} · ${entry.rule}`);
    yield* tags(["ratchet", r.name]);

    if (r.sandbox?.required === true) {
      return yield* stop(
        `ratchet : le Projet exige l'isolation (sandbox.required: true) et cette tâche courte n'a pas de Cage (ADR 0019) ; aucun run, aucune PR.`,
      );
    }
    const wt = yield* step(
      "worktree",
      { returns: Worktree, retry: { times: 1, schedule: Schedule.exponential("10 seconds") } },
      io(() => core.createWorktree(r, run.id)),
    );
    // L'entrée peut avoir été résorbée entre le plan du tick et ce run : rien à faire, arrêt propre.
    const stillThere = (path: string): DebtPresent => {
      const file = join(path, entry.baseline);
      if (!existsSync(file)) return { present: false };
      const present = ratchet
        .parseRatchetBaseline(readFileSync(file, "utf8"), entry.baseline)
        .some((candidate) => ratchet.ratchetEntryKey(candidate) === ratchet.ratchetEntryKey(entry));
      return { present };
    };
    const before = yield* step("debt-before", { returns: DebtPresent }, io(() => stillThere(wt.path)));
    if (!before.present) {
      return yield* stop(`ratchet : l'entrée « ${ratchet.ratchetEntryKey(entry)} » n'est plus dans la baseline ; aucun run.`);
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
        title: `ratchet ${entry.rule} · ${entry.file}`,
        brief: text,
        returns: Fix,
        timeout: "1 hour",
      });

    const fixed = yield* fix("fix", brief.ratchet(r, wt, entry));
    let gate = yield* step("gate", { returns: Gate }, io(() => core.runGate(r, wt, false)));
    if (!gate.ok) {
      yield* fix("gate-fix", brief.gateFix(gate.stderr));
      gate = yield* step("gate-retry", { returns: Gate }, io(() => core.runGate(r, wt, false)));
      if (!gate.ok) {
        return yield* stop(`ratchet : la gate reste rouge après correction ; aucune PR.\n\n${gate.stderr}`);
      }
    }
    // La gate passe aussi si l'agent a oublié d'abaisser la baseline : l'entrée doit avoir disparu.
    const after = yield* step("debt-after", { returns: DebtPresent }, io(() => stillThere(wt.path)));
    if (after.present) {
      return yield* stop(
        `ratchet : l'entrée « ${ratchet.ratchetEntryKey(entry)} » est toujours dans \`${entry.baseline}\` après correction ; aucune PR (relancer le run ne devrait pas suffire : abaisser la baseline avec \`just debt-update\`).`,
      );
    }
    const dir = yield* step("verify-dir", { returns: Schema.String }, Effect.sync(() => core.proofDir(wt, "ratchet")));
    const machine = yield* step("verify-machine", { returns: MachineVerify }, io(() => core.runVerify(wt, dir)));
    if (!core.machineGreen(machine.outcome)) {
      return yield* stop(`ratchet : \`just verify\` est ${machine.outcome} après correction ; aucune PR.\n\n${machine.tail}`);
    }
    const sha = yield* step("head", { returns: Schema.String }, io(() => core.headOf(wt)));
    const risk = yield* step(
      "risk",
      { returns: Schema.Literals(["low", "medium", "high", "unknown"]) },
      io(() => core.blastRadius(wt, r.base)),
    );
    const facts: core.PrGateFacts = { openBlockers: 0, allowGuardChanges: false, verifyRetried: false, risk };
    const decision = core.prGateDecision("auto", facts);
    const prTitle = `chore(ratchet): résorber « ${entry.rule} » dans ${entry.file}`.slice(0, 72);
    const body = [
      marker,
      "",
      `## Changement`,
      `Résorbe l'entrée de dette de \`${entry.baseline}\` : \`${entry.file}\` — règle \`${entry.rule}\` (${entry.count} violation(s) corrigée(s), baseline abaissée par \`just debt-update\`).`,
      "",
      fixed.value.text.trim(),
      "",
      `## Risque & Preuves`,
      `- **Risque :** **${risk}** — \`just risk ${r.base}\``,
      `- gate : \`just guard && just check\` vert (commit ${sha.slice(0, 8)})`,
      `- verify machine : ${machine.outcome} (\`just verify\`)`,
      ...(decision.draft
        ? ["", `## À regarder`, ...core.prGateReasons("auto", facts).map((reason) => `- ${reason}`)]
        : []),
      "",
      `Run T3 \`${run.id}\` · \`ratchet\``,
    ].join("\n");
    const opened = yield* step(
      "push-and-pr",
      { returns: PrOpened, retry: { times: 2, schedule: Schedule.exponential("30 seconds") } },
      io(async () => ({ pr: await core.openPullRequest(r, wt, prTitle, body, { draft: decision.draft }) })),
    );
    return { pr: opened.pr, branch: wt.branch, sha, entry: ratchet.ratchetEntryKey(entry) };
  }),
);
