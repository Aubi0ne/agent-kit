/**
 * ticket-to-pr — adapter T3 Code. Un ticket clair → une PR ; l'humain n'intervient qu'au gate final
 * (`pr.gate: human` de harness.json, défaut) ou sur escalade ; en `auto`, aucune question : la PR
 * s'ouvre prête, ou en brouillon avec une section `## À regarder` quand `core.prGateReasons` en
 * liste (ADR 0020). L'humain garde le merge. Séquence et verdicts : harness/core.ts (indépendant de
 * T3). Ce fichier n'ajoute que la durabilité T3 : étapes journalisées, threads d'agents, questions,
 * store.
 *
 * Mode Cage (ADR 0019) : quand `harness.json` déclare `sandbox.required: true`, `implement`,
 * `gate`, `gate-fix`, `mutate` et `verify` passent par l'Exécuteur. Les agents de review restent des
 * threads T3 dans un clone de lecture jetable : ils ne lisent que le diff importé et n'exécutent
 * aucun code du Projet sur l'hôte. Une Cage est fermée avant chaque `ask` ; le clone et la session
 * sont journalisés dans le résultat de l'étape et repris par la Cage suivante.
 *
 * Versionnage : T3 identifie la définition par `name@version`. Toute modification de ce fichier
 * exige un bump de `version` et la mise à jour de `.t3/workflows/versions.json`
 * (voir docs/agents/workflows.md).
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
import { CAGE_PROOF_ROOT, mapCageProof, type CageRun } from "../../harness/cage.ts";
import { agentModel, cageModel } from "./lib/models.ts";
import * as t3cli from "./lib/t3-cli.ts";
import { POOL_CONCURRENCY } from "../../harness/pool.ts";
import {
  CageFix,
  CageImplementation,
  CageProof,
  Checked,
  Gate,
  Implementation,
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

/**
 * Un tour d'agent qui meurt sur une erreur transitoire est relancé une fois, dans le même run et la
 * même place du pool : `agent.try` rend l'échec sans mettre le run en pause, un court backoff laisse
 * passer l'incident, puis le chemin normal reprend (second échec = pause, comportement inchangé).
 * Un `stop` métier ne passe jamais par ici.
 */
const agentRetry = (name: string, options: Parameters<typeof agent>[1]) =>
  Effect.gen(function* () {
    const first = yield* agent.try(`${name}/try`, options);
    if (first.outcome === "done") return first;
    yield* Effect.sleep("15 seconds");
    return yield* agent(name, options);
  });

const Payload = Schema.Struct({
  repoPath: Schema.String, // nom de la table ## Projets, ou chemin
  ticketPath: Schema.String, // relatif au repo, ou absolu
  baseBranch: Schema.optional(Schema.String),
  allowGuardChanges: Schema.optional(Schema.Boolean), // levée HUMAINE (ex. durcissement validé en weekly-retro)
});

export default workflow(
  "ticket-to-pr",
  { version: 8, payload: Payload, concurrency: POOL_CONCURRENCY, asks: { blocked: "Bloqué : décision humaine", gate: "PR à valider" } },
  Effect.fn(function* (input, run) {
    let allow = input.allowGuardChanges === true;
    let guardFiles: ReadonlyArray<string> = [];
    let guardOrigin: core.GuardOverride["origin"] = input.allowGuardChanges === true ? "input" : "human";

    // 0. Contrat du projet + worktree isolé (ou clone de Cage).
    const resolved = yield* step.try("resolve", { returns: Resolved }, io(() => core.resolveTicket(input.repoPath, input.ticketPath, input.baseBranch, undefined, t3cli.sandboxAvailable)));
    if (resolved.outcome === "failed") return yield* stop(`contrat du projet non rempli : ${resolved.reason}`);
    const r = resolved.value;
    yield* title(`${r.name} · ${r.ticketTitle}`);
    yield* tags(["ticket-to-pr", r.name]);
    const ticketSubject = core.webUrl(r.ticketUrl);
    if (ticketSubject !== undefined) yield* subject(ticketSubject);
    const sandboxed = r.sandbox?.required === true;
    const wt = sandboxed
      ? yield* step("sandbox", { returns: Worktree, retry: { times: 2, schedule: Schedule.exponential("10 seconds") } }, io(() => core.createSandbox(r, run.id)))
      : yield* step("worktree", { returns: Worktree, retry: { times: 2, schedule: Schedule.exponential("10 seconds") } }, io(() => core.createWorktree(r, run.id)));
    // Le préflight a déjà vérifié la configuration de l'Exécuteur : une erreur ici est un bug d'hôte.
    const cage: CageRun | undefined = sandboxed ? t3cli.cageFor(r, wt, run.id, cageModel("implement", r.name)) : undefined;
    const where = {
      project: r.repo,
      workspace: { type: "existing_worktree", worktreePath: wt.path, branch: wt.branch },
      runtimeMode: "full-access",
    };

    // 1. Implémentation TDD ; le thread de l'auteur est repris pour toutes les corrections.
    let authorThread: unknown;
    let authorSession: string | undefined;
    let head = "";
    let implValue: { summary: string; prTitle: string };
    if (cage === undefined) {
      const impl = yield* agentRetry("implement", { ...where, ...agentModel("implement", r.name), title: `implement · ${r.ticketTitle}`, brief: brief.implement(r, wt), returns: Implementation, timeout: "3 hours" });
      authorThread = impl.thread;
      implValue = impl.value;
    } else {
      const impl = yield* step.try(
        "implement",
        { returns: CageImplementation },
        io(() =>
          cage
            .withModel(cageModel("implement", r.name))
            .agent("implement", brief.withResult(brief.implement(r, wt), "summary (string), prTitle (string)")),
        ),
      );
      if (impl.outcome === "failed") return yield* stop(`implémentation dans la Cage impossible : ${impl.reason}`);
      authorSession = impl.value.sessionId;
      head = impl.value.head;
      implValue = impl.value.output;
    }

    // 2. Barrière mécanique : MAX_GATE_FIXES corrections, puis humain. Un échec du guard limité à
    //    des fichiers protégés ne se corrige pas : en `pr.gate: auto`, le contrat vaut délégation
    //    écrite (levée sans question, ADR 0020) ; en `human`, la levée est proposée tout de suite.
    const gateStep = (label: string) => (cage === undefined ? core.runGate(r, wt, allow) : cage.gate(label, allow));
    const fixAgent = (name: string, prompt: string) =>
      Effect.gen(function* () {
        if (cage === undefined) {
          const fix = yield* agentRetry(name, { thread: authorThread as string, brief: prompt, timeout: "1 hour" });
          return String(fix.value ?? "");
        }
        const fix = yield* step(name, { returns: CageFix }, io(() => cage.withModel(cageModel("implement", r.name)).agent(name, brief.withResult(prompt, "summary (string)"), { sessionId: authorSession })));
        authorSession = fix.value.sessionId ?? authorSession;
        if (fix.value.head !== "") head = fix.value.head;
        return String(fix.value.output.summary ?? "");
      });
    const green = (label: string) =>
      Effect.gen(function* () {
        for (let attempt = 0; ; attempt++) {
          const gate = yield* step(`gate/${label}/${attempt}`, { returns: Gate }, io(() => gateStep(label)));
          if (gate.ok) return gate.head;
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
              data: { worktree: wt.path, branch: wt.branch, stderr: gate.stderr, guard: gate.soft },
              choices: [
                {
                  value: "Lever le guard",
                  description: "Décision humaine : relancer la gate avec ALLOW_GUARD_CHANGES=1 pour la suite du run",
                },
                { value: "Abandonner", requireReason: true },
              ],
            });
            if (Option.isNone(answer) || answer.value.choice !== "Lever le guard") {
              return yield* stop(`gate ${label} : levée du guard refusée (${files})`);
            }
            allow = true;
            guardFiles = gate.soft.files;
            guardOrigin = "human";
            continue;
          }
          if (gate.soft !== undefined) {
            return yield* stop(`gate ${label} : échec levable persistant malgré ALLOW_GUARD_CHANGES (${gate.soft.files.join(", ")})`);
          }
          if (attempt < MAX_GATE_FIXES) {
            yield* fixAgent(`gate-fix/${label}/${attempt + 1}`, brief.gateFix(gate.stderr));
            continue;
          }
          const answer = yield* ask(`gate-blocked/${label}/${attempt}`, {
            kind: "blocked",
            title: `${r.name} : guard/check rouges après ${MAX_GATE_FIXES} corrections`,
            data: { worktree: wt.path, branch: wt.branch, stderr: gate.stderr },
            choices: [{ value: "Re-tester", description: cage === undefined ? "J'ai corrigé à la main dans le worktree" : "J'ai corrigé et commité la branche du run sur l'hôte" }, { value: "Abandonner", requireReason: true }],
          });
          if (Option.isNone(answer) || answer.value.choice !== "Re-tester") return yield* stop(`gate ${label} abandonné`);
        }
      });
    head = yield* green("implement");

    // 2b. Mutation testing incrémental (`just mutate`, optionnel) : MAX_GATE_FIXES corrections, puis humain.
    const mutated = (label: string) =>
      Effect.gen(function* () {
        for (let attempt = 0; ; attempt++) {
          const m = yield* step(`mutate/${label}/${attempt}`, { returns: Gate }, io(() => (cage === undefined ? core.runMutate(r, wt, allow) : cage.mutate(`mutate/${label}/${attempt}`, allow))));
          if (m.ok) return m.head;
          if (attempt < MAX_GATE_FIXES) {
            yield* fixAgent(`mutate-fix/${label}/${attempt + 1}`, brief.gateFix(m.stderr));
            yield* green(`mutate-fix/${label}/${attempt + 1}`);
            continue;
          }
          const answer = yield* ask(`mutate-blocked/${label}/${attempt}`, {
            kind: "blocked",
            title: `${r.name} : just mutate rouge après ${MAX_GATE_FIXES} corrections`,
            data: { worktree: wt.path, branch: wt.branch, stderr: m.stderr },
            choices: [{ value: "Re-tester", description: cage === undefined ? "J'ai corrigé à la main dans le worktree" : "J'ai corrigé et commité la branche du run sur l'hôte" }, { value: "Abandonner", requireReason: true }],
          });
          if (Option.isNone(answer) || answer.value.choice !== "Re-tester") return yield* stop(`mutate ${label} abandonné`);
          yield* green(`mutate-human/${label}/${attempt}`);
        }
      });
    head = yield* mutated("implement");
    let mutatedSha = head;

    // 3. Preuve /verify par un vérificateur frais : 1 correction, puis humain.
    const proveOnce = (label: string, sha: string) =>
      Effect.gen(function* () {
        if (cage !== undefined) {
          const dir = yield* step(`verify-dir/${label}`, { returns: Schema.String }, Effect.sync(() => cage.proofDir(label)));
          const v = yield* step(
            `verify/${label}`,
            { returns: CageProof },
            io(() =>
              cage
                .withModel(cageModel("verify", r.name))
                .agent(`verify/${label}`, brief.withResult(brief.verify(r, CAGE_PROOF_ROOT), "passed (bool), proofSummary (string), artifacts (chemins absolus sous /run/evidence), proofLevel?, before?, after?, unproven?"), { expectedHead: sha, evidenceOut: dir, bundle: false }),
            ),
          );
          const proof = mapCageProof(v.output, dir);
          return yield* step(`verify-check/${label}`, { returns: Checked }, io(() => core.checkProof(wt, proof, sha, r.ticket, { restore: (expected) => cage.restore(`verify-check/${label}`, expected) })));
        }
        const dir = yield* step(`verify-dir/${label}`, { returns: Schema.String }, Effect.sync(() => core.proofDir(wt, label)));
        const v = yield* agentRetry(`verify/${label}`, { ...where, ...agentModel("verify", r.name), title: `verify · ${r.ticketTitle}`, brief: brief.verify(r, dir), returns: Proof, timeout: "1 hour" });
        return yield* step(`verify-check/${label}`, { returns: Checked }, io(() => core.checkProof(wt, v.value, sha, r.ticket)));
      });
    let verifyRetried = false; // une preuve corrigée suffit à redemander l'humain en pr.gate auto
    const proven = (label: string) =>
      Effect.gen(function* () {
        let v = yield* proveOnce(`${label}/1`, head);
        if (v.passed) return v;
        verifyRetried = true;
        yield* fixAgent(`verify-fix/${label}`, brief.verifyFix(v));
        head = yield* green(`verify-fix/${label}`);
        v = yield* proveOnce(`${label}/2`, head);
        for (let n = 1; !v.passed; n++) {
          const answer = yield* ask(`verify-blocked/${label}/${n}`, {
            kind: "blocked",
            title: `${r.name} : /verify échoue après correction`,
            data: { worktree: wt.path, proof: v },
            choices: [{ value: "Re-vérifier", description: cage === undefined ? "J'ai corrigé à la main dans le worktree" : "J'ai corrigé et commité la branche du run sur l'hôte" }, { value: "Abandonner", requireReason: true }],
          });
          if (Option.isNone(answer) || answer.value.choice !== "Re-vérifier") return yield* stop(`/verify ${label} abandonné`);
          head = yield* green(`verify-human/${label}/${n}`);
          v = yield* proveOnce(`${label}/human-${n}`, head);
        }
        return v;
      });
    let proof = yield* proven("implement");

    // 4. Review : reviewers frais, plafond dur ; registre tenu par le cœur. Les preuves existantes
    //    retouchées (tests, cartes de feature) passent en plus par un audit STD-034 dédié.
    //    En Cage, les reviewers lisent un clone jetable : aucun worktree du dépôt principal, et
    //    aucun code du Projet exécuté sur l'hôte.
    let ledger: ReadonlyArray<core.Tracked> = [];
    let lastReviewedSha = wt.baseSha;
    let authorNote = "";
    let rounds = 0;
    for (let round = 1; round <= MAX_REVIEW_ROUNDS; round++) {
      if (round > 1) {
        const blockers = core.openBlockers(ledger);
        if (blockers.length === 0) break;
        authorNote = yield* fixAgent(`review-fix/${round}`, brief.reviewFix(blockers));
        head = yield* green(`review-fix/${round}`);
      }
      const reviewDir =
        cage === undefined
          ? undefined
          : yield* step(`review-clone/${round}`, { returns: Schema.String, retry: { times: 2, schedule: Schedule.exponential("10 seconds") } }, io(() => core.createReviewClone(r, cage.options.runId, wt.branch, wt.artifacts)));
      const reviewWhere =
        reviewDir === undefined
          ? where
          : { project: r.repo, workspace: { type: "existing_worktree", worktreePath: reviewDir, branch: "review" }, runtimeMode: "full-access" };
      const range = `${lastReviewedSha}..${head}`;
      const proofDiff =
        cage === undefined
          ? yield* step(`proof-diff/${round}`, { returns: Schema.String }, io(() => core.modifiedProofDiff(wt, lastReviewedSha, head)))
          : yield* step(`proof-diff/${round}`, { returns: Schema.String }, io(() => cage.proofDiff(lastReviewedSha, head)));
      const audit =
        proofDiff === ""
          ? undefined
          : yield* agentRetry(`proof-audit/${round}`, {
              ...reviewWhere,
              ...agentModel("review", r.name),
              title: `audit des preuves ${round} · ${r.ticketTitle}`,
              brief: brief.testAudit(r, proofDiff),
              returns: Review,
              timeout: "20 minutes",
            });
      const review = yield* agentRetry(`review/${round}`, {
        ...reviewWhere,
        ...agentModel("review", r.name),
        title: `review ${round} · ${r.ticketTitle}`,
        brief: brief.review(r, round, range, ledger, authorNote),
        returns: Review,
        timeout: "45 minutes",
      });
      if (cage === undefined) {
        yield* step(`review-untouched/${round}`, { returns: Schema.Array(Schema.String) }, io(() => core.restoreIfTouched(wt, head)));
      } else {
        yield* step(`review-untouched/${round}`, { returns: Schema.Array(Schema.String) }, Effect.sync(() => {
          core.discardReviewClone(reviewDir as string);
          return [];
        }));
      }
      ledger = core.mergeReview(ledger, audit === undefined ? review.value : core.combineReviews(review.value, audit.value), round);
      lastReviewedSha = head;
      rounds = round;
    }
    const stillOpen = core.openBlockers(ledger);
    if (stillOpen.length > 0) {
      const answer = yield* ask("review-blocked", {
        kind: "blocked",
        title: `${r.name} : ${MAX_REVIEW_ROUNDS} passes échouées — approche à revoir`,
        data: { worktree: wt.path, blockers: stillOpen },
        choices: [{ value: "Abandonner", requireReason: true }, { value: "Continuer vers le gate PR", description: "Je prends en charge les blockers ouverts" }],
      });
      if (Option.isNone(answer) || answer.value.choice !== "Continuer vers le gate PR") return yield* stop("review non convergente");
    }
    if (mutatedSha !== head) head = yield* mutated("final");
    if (proof.sha !== head) proof = yield* proven("final"); // la preuve porte sur le commit livré

    yield* step(
      "record-findings",
      { returns: Schema.Void },
      Effect.suspend(() =>
        store.entry(`review-findings/${r.name}/${run.id}`, ReviewRecord).set({
          repo: r.name,
          ticket: core.ticketRelative(r),
          finishedAt: new Date().toISOString(), // horloge lue dans le step : journalisée
          rounds,
          findings: ledger,
        }),
      ),
    );

    // 5. Gate avant tout effet externe. En `pr.gate: human`, l'humain valide. En `auto`, aucune
    //    question : PR prête si aucune raison, sinon PR en brouillon avec `## À regarder` (ADR 0020).
    // Rayon d'impact du commit livré : en Cage, recalculé par le risk.mjs du commit de base sur
    // l'hôte, après import du bundle (AC-2) ; sinon par le script du worktree.
    const risk = yield* step(
      "blast-radius",
      { returns: Schema.Literals(["low", "medium", "high", "unknown"]) },
      io(() => (cage === undefined ? core.blastRadius(wt.path, wt.baseSha) : cage.blastRadius("blast-radius", head))),
    );
    const prGate = core.prGateDecision(r.prGate, { openBlockers: stillOpen.length, allowGuardChanges: allow, verifyRetried, risk });
    if (prGate.ask) {
      const decision = yield* ask("open-pr", {
        kind: "gate",
        title: `Ouvrir la PR « ${implValue.prTitle} » sur ${r.name} ?`,
        data: {
          reasons: prGate.reasons,
          ticket: { file: core.ticketRelative(r), title: r.ticketTitle, excerpt: r.ticket.slice(0, 1_500) },
          summary: implValue.summary,
          branch: wt.branch,
          head,
          verify: proof,
          review: { rounds, resolved: ledger.filter((f) => f.status === "resolved").length, openBlockers: stillOpen, nonBlocking: ledger.filter((f) => f.severity !== "blocker") },
          allowGuardChanges: allow,
          risk,
        },
        choices: [{ value: "Créer la PR", description: `push ${wt.branch} puis PR vers ${r.base}` }, { value: "Abandonner", requireReason: true }],
      });
      if (Option.isNone(decision) || decision.value.choice !== "Créer la PR") return yield* stop("PR refusée au gate");
    }

    const body = core.prBody({
      summary: implValue.summary,
      ticket: core.ticketRelative(r),
      ticketUrl: r.ticketUrl,
      risk,
      proof,
      rounds,
      ledger,
      allowGuardChanges: allow,
      draftReasons: prGate.draft ? prGate.reasons : [],
      ...(allow ? { guardOverride: { files: guardFiles, origin: guardOrigin, label: r.allowGuardLabel ?? "allow-guard-changes" } } : {}),
      runRef: `Run T3 \`${run.id}\``,
    });
    const labels = allow ? [r.allowGuardLabel ?? "allow-guard-changes"] : [];
    const pr = yield* step(
      "push-and-pr",
      { returns: Schema.String, retry: { times: 2, schedule: Schedule.exponential("30 seconds") } },
      io(() =>
        cage === undefined
          ? core.openPullRequest(r, wt, implValue.prTitle, body, { draft: prGate.draft, labels })
          : core.openPullRequestFromRef(r, cage.pullRequestSource(head), implValue.prTitle, body, { draft: prGate.draft, labels }),
      ),
    );
    const prSubject = core.webUrl(pr);
    if (prSubject !== undefined) yield* subject(prSubject);
    // Le ticket suit la PR (label prOpen, lien) ; un échec ici ne défait pas la PR, il se lit dans le résultat.
    const linked = yield* step.try("link-ticket", { returns: Schema.Void }, io(() => core.linkTicketPr(r, pr)));
    // Un clone de run ne survit pas à une PR ouverte : la purge du Home reste le filet d'un échec.
    if (cage !== undefined) {
      yield* step.try("cage-cleanup", { returns: Schema.Void }, io(() => cage.cleanup("cage-cleanup")));
    }
    return { pr, branch: wt.branch, head, ticketLinked: linked.outcome !== "failed" };
  }),
);
