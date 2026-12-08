// Schémas Effect de l'adapter T3 : la validation que T3 applique aux sorties d'agents et au journal.
// Les formes et les listes fermées viennent du cœur (harness/core.ts), seule source de vérité.
// `Schema` est le global injecté par T3 : ne jamais importer `effect`.
import { PR_GATES } from "../../../harness/capabilities.ts";
import { BUG_CLASSES, FAILURE_REASONS, MACHINE_OUTCOMES, SEVERITIES, VERDICTS } from "../../../harness/core.ts";

const findingFields = {
  id: Schema.String,
  severity: Schema.Literals(SEVERITIES),
  bugClass: Schema.Literals(BUG_CLASSES),
  file: Schema.String,
  line: Schema.Number,
  rule: Schema.String,
  summary: Schema.String,
};
const proofFields = {
  verdict: Schema.Literals(VERDICTS),
  proofSummary: Schema.String,
  artifacts: Schema.Array(Schema.String),
  // `defect` exige un artefact non vide qui montre le défaut (`harness/core.ts` reclasse sinon).
  defects: Schema.optional(Schema.Array(Schema.Struct({ ac: Schema.String, artifact: Schema.String, observed: Schema.String }))),
  unprovenIds: Schema.optional(Schema.Array(Schema.String)),
  // Optionnels : `harness/core.ts` les déduit quand le vérificateur ne les fournit pas.
  proofLevel: Schema.optional(Schema.Literals([1, 2, 3, 4, 5])),
  before: Schema.optional(Schema.String),
  after: Schema.optional(Schema.String),
  unproven: Schema.optional(Schema.String),
};

/** Verdict de l'analyse `blast-radius` d'un rayon high : le fait unique, son niveau de preuve et ses angles morts. */
export const BlastVerdict = Schema.Struct({
  fact: Schema.String,
  proofLevel: Schema.Literals([1, 2, 3, 4, 5]),
  unproven: Schema.String,
});

export const Finding = Schema.Struct(findingFields);
export const Review = Schema.Struct({
  standardsIssues: Schema.Array(Finding),
  specIssues: Schema.Array(Finding),
  resolvedIds: Schema.Array(Schema.String),
});
export const Tracked = Schema.Struct({
  ...findingFields,
  axis: Schema.Literals(["standards", "spec"]),
  round: Schema.Number,
  status: Schema.Literals(["open", "resolved"]),
});
export const ReviewRecord = Schema.Struct({
  repo: Schema.String,
  ticket: Schema.String,
  finishedAt: Schema.String,
  rounds: Schema.Number,
  findings: Schema.Array(Tracked),
});

export const Resolved = Schema.Struct({
  name: Schema.String,
  repo: Schema.String,
  remote: Schema.String,
  base: Schema.String,
  ticketFile: Schema.optional(Schema.String),
  ticketUrl: Schema.optional(Schema.String),
  ticket: Schema.String,
  ticketTitle: Schema.String,
  prGate: Schema.optional(Schema.Literals(PR_GATES)), // absent des runs journalisés avant pr.gate = human
  allowGuardLabel: Schema.optional(Schema.String), // label du contrat (défaut allow-guard-changes)
});
export const Worktree = Schema.Struct({ path: Schema.String, branch: Schema.String, baseSha: Schema.String, artifacts: Schema.String });
const guardSoft = Schema.Struct({ findings: Schema.Array(Schema.String), files: Schema.Array(Schema.String) });

export const Gate = Schema.Struct({
  ok: Schema.Boolean,
  stderr: Schema.String,
  head: Schema.String,
  // Échec du guard limité à des fichiers protégés : aucune correction d'agent ne peut le résoudre.
  soft: Schema.optional(guardSoft),
  // Constats « fichier protégé » couverts par la levée bornée du gate (gate vert).
  lifted: Schema.optional(guardSoft),
  // Guard du projet antérieur à `protected` : mise à jour requise, le workflow s'arrête.
  outdatedGuard: Schema.optional(Schema.Boolean),
});
export const Implementation = Schema.Struct({ summary: Schema.String, prTitle: Schema.String });
export const Proof = Schema.Struct(proofFields);
const MachineOutcome = Schema.Literals(MACHINE_OUTCOMES);
export const Checked = Schema.Struct({
  ...proofFields,
  passed: Schema.Boolean,
  problems: Schema.Array(Schema.String),
  sha: Schema.String,
  machine: Schema.optional(MachineOutcome),
});
export const MachineVerify = Schema.Struct({ outcome: MachineOutcome, code: Schema.Number, log: Schema.String, tail: Schema.String, sha: Schema.String });

/** Résultat d'un run en échec en `pr.gate: auto` : aucune PR, branche poussée, issue signalée (ADR 0020). */
export const FailureResult = Schema.Struct({
  failed: Schema.Literals(FAILURE_REASONS),
  branch: Schema.String,
  compare: Schema.String,
  commit: Schema.optional(Schema.String),
});

export const Proposal = Schema.Struct({
  id: Schema.String,
  repo: Schema.String,
  target: Schema.Literals(["standards", "lint", "guard", "verify", "prune"]),
  file: Schema.String,
  change: Schema.String,
  rationale: Schema.String,
  evidence: Schema.Array(Schema.String),
});
export const Analysis = Schema.Struct({ summary: Schema.String, proposals: Schema.Array(Proposal) });
export const RetroFacts = Schema.Struct({
  since: Schema.String,
  dir: Schema.String,
  file: Schema.String,
  prs: Schema.Number,
  findings: Schema.Number,
  skipped: Schema.Array(Schema.String),
});

/**
 * Travail du cœur → Effect T3 ; un rejet ou un `throw` fait échouer l'étape (pause, ou
 * `outcome: failed` en `.try`). `f` peut être synchrone : `Effect.tryPromise` exige une promesse et
 * échoue sur `undefined.then` si on lui passe une fonction synchrone — le wrapper async ferme ce
 * piège pour tous les appelants.
 */
export const io = <A>(f: () => A | Promise<A>) =>
  Effect.tryPromise({ try: async () => f(), catch: (e) => (e instanceof Error ? e : new Error(String(e))) });
