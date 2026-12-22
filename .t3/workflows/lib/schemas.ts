// Schémas Effect de l'adapter T3 : la validation que T3 applique aux sorties d'agents et au journal.
// Les formes et les listes fermées viennent du cœur (harness/core.ts), seule source de vérité.
// `Schema` est le global injecté par T3 : ne jamais importer `effect`.
import { PR_GATES, SANDBOX_NETWORKS, SHOTS_KINDS, SHOTS_PUBLISH } from "../../../harness/capabilities.ts";
import { BUG_CLASSES, FAILURE_REASONS, MACHINE_OUTCOMES, OUTCOME_KINDS, RETRY_KEYS, RUN_MODEL_ROLES, SEVERITIES, VERDICTS } from "../../../harness/core.ts";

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
/** Preuve d'un blocker : commande exécutée (`run`) ou extrait exact du diff (`citation`). */
export const FindingProof = Schema.Union([
  Schema.Struct({
    kind: Schema.Literals(["run"]),
    command: Schema.String,
    observed: Schema.String,
    expected: Schema.String,
  }),
  Schema.Struct({
    kind: Schema.Literals(["citation"]),
    file: Schema.String,
    line: Schema.Number,
    excerpt: Schema.String,
  }),
]);
const findingFields = {
  id: Schema.String,
  severity: Schema.Literals(SEVERITIES),
  bugClass: Schema.Literals(BUG_CLASSES),
  file: Schema.String,
  line: Schema.Number,
  rule: Schema.String,
  summary: Schema.String,
  // Optionnel au schéma : le cœur rétrograde un blocker sans preuve recevable (AC-2), il ne
  // rejette pas la review entière.
  proof: Schema.optional(FindingProof),
};

/** Verdict de l'analyse `blast-radius` d'un rayon high : le fait unique, son niveau de preuve et ses angles morts. */
export const BlastVerdict = Schema.Struct({
  fact: Schema.String,
  proofLevel: Schema.Literals([1, 2, 3, 4, 5]),
  unproven: Schema.String,
});

/** Contexte de vérification des preuves `citation` d'un tour : diff `from..to` et grille design au SHA relu. */
export const CitationEvidence = Schema.Struct({
  diff: Schema.optional(Schema.String),
  diffTruncated: Schema.optional(Schema.Boolean),
  designGrid: Schema.optional(Schema.String),
});

export const Finding = Schema.Struct(findingFields);
export const Review = Schema.Struct({
  standardsIssues: Schema.Array(Finding),
  specIssues: Schema.Array(Finding),
  // Absent des sorties de code review : seul le relecteur de design le remplit.
  designIssues: Schema.optional(Schema.Array(Finding)),
  resolvedIds: Schema.Array(Schema.String),
});
export const Tracked = Schema.Struct({
  ...findingFields,
  axis: Schema.Literals(["standards", "spec", "design"]),
  round: Schema.Number,
  status: Schema.Literals(["open", "resolved"]),
});
const ModelRef = Schema.Struct({
  provider: Schema.String,
  model: Schema.String,
  // Options déjà validées par `models.json` : le journal conserve la valeur telle quelle.
  options: Schema.optional(Schema.Record(Schema.String, Schema.Any)),
});
const RetryCounts = Schema.Struct(Object.fromEntries(RETRY_KEYS.map((key) => [key, Schema.Number])));
export const ReviewRecord = Schema.Struct({
  repo: Schema.String,
  ticket: Schema.String,
  finishedAt: Schema.String,
  rounds: Schema.Number,
  findings: Schema.Array(Tracked),
  // Absents des runs journalisés avant #98 : « non mesuré » pour la rétro, jamais zéro.
  modelByRole: Schema.optional(Schema.Struct(Object.fromEntries(RUN_MODEL_ROLES.map((role) => [role, Schema.optional(ModelRef)])))),
  retries: Schema.optional(RetryCounts),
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
  // Commentaires allowlistés figés à la résolution (#195) : sans cette entrée, le décodage
  // d'Effect les retire et les briefs / la preuve du run les perdent silencieusement.
  comments: Schema.optional(
    Schema.Array(
      Schema.Struct({
        id: Schema.String,
        author: Schema.String,
        body: Schema.String,
        association: Schema.String,
      }),
    ),
  ),
  prGate: Schema.optional(Schema.Literals(PR_GATES)), // absent des runs journalisés avant pr.gate = human
  allowGuardLabel: Schema.optional(Schema.String), // label du contrat (défaut allow-guard-changes)
  // Exigence d'isolation (ADR 0019) ; absente des runs journalisés avant son ajout = non sandboxé.
  sandbox: Schema.optional(
    Schema.Struct({
      required: Schema.Boolean,
      network: Schema.Literals(SANDBOX_NETWORKS),
      profile: Schema.optional(Schema.String),
    }),
  ),
  // DESIGN.md présent à la résolution (#297) : sans cette entrée, le décodage le retire et le
  // brief implement perd le rappel du contrat de design. Absent avant #297 = aucun rappel.
  hasDesign: Schema.optional(Schema.Boolean),
  // Capacité de captures (absent des runs journalisés avant #150 = aucune passe de design).
  shots: Schema.optional(
    Schema.Struct({
      kind: Schema.Literals(SHOTS_KINDS),
      run: Schema.optional(Schema.String),
      publish: Schema.optional(Schema.Literals(SHOTS_PUBLISH)),
      uiPaths: Schema.optional(Schema.Array(Schema.String)),
    }),
  ),
});
/** Clone jetable de l'Exécuteur : tout le contexte d'un run sandboxé, figé à sa création. */
export const CageRef = Schema.Struct({
  runId: Schema.String,
  runDir: Schema.String,
  branch: Schema.String,
  base: Schema.String, // SHA figé
  start: Schema.optional(Schema.String), // tête de PR reprise par un rework
  image: Schema.String,
  authFile: Schema.optional(Schema.String), // absent sans rôle OpenCode (#293)
  claudeEnvFile: Schema.optional(Schema.String), // absent sans rôle Claude Code (#294)
  policyFile: Schema.String,
  hostRepo: Schema.String,
  artifacts: Schema.String,
});
export const Worktree = Schema.Struct({
  path: Schema.String,
  branch: Schema.String,
  baseSha: Schema.String,
  artifacts: Schema.String,
  headRef: Schema.optional(Schema.String), // ref importé du bundle en mode Cage
  cage: Schema.optional(CageRef),
});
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
export const CageImplementation = Schema.Struct({
  summary: Schema.String,
  prTitle: Schema.String,
  head: Schema.String,
  sessionId: Schema.optional(Schema.String),
});
export const CageTurn = Schema.Struct({ text: Schema.String, head: Schema.String, sessionId: Schema.optional(Schema.String) });
export const Proof = Schema.Struct(proofFields);
export const CageProof = Schema.Struct({ ...proofFields, head: Schema.String, sessionId: Schema.optional(Schema.String) });
export const CageReview = Schema.Struct({
  standardsIssues: Schema.Array(Finding),
  specIssues: Schema.Array(Finding),
  designIssues: Schema.optional(Schema.Array(Finding)),
  resolvedIds: Schema.Array(Schema.String),
  head: Schema.String,
  sessionId: Schema.optional(Schema.String),
});
export const CageHarvest = Schema.Struct({ head: Schema.String });
/** Décision de la passe de design ; une raison non vide est journalisée quand elle est sautée. */
export const DesignPlan = Schema.Struct({ run: Schema.Boolean, reason: Schema.String });
export const ShotCapture = Schema.Struct({ path: Schema.String, caption: Schema.String });
export const CageShots = Schema.Struct({
  ok: Schema.Boolean,
  dir: Schema.String,
  captures: Schema.Array(ShotCapture),
  log: Schema.String,
});
export const CageBlast = Schema.Struct({
  fact: Schema.String,
  proofLevel: Schema.Literals([1, 2, 3, 4, 5]),
  unproven: Schema.String,
  head: Schema.String,
  sessionId: Schema.optional(Schema.String),
});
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
/** Outcome post-merge (#311) : événement lié ou non à sa PR d'origine, risk/preuve/bugClass de la PR. */
export const Outcome = Schema.Struct({
  kind: Schema.Literals(OUTCOME_KINDS),
  repo: Schema.String,
  id: Schema.String,
  subject: Schema.String,
  at: Schema.String,
  pr: Schema.optional(Schema.String),
  prUrl: Schema.optional(Schema.String),
  risk: Schema.Literals(["low", "medium", "high", "unknown"]),
  proofLevel: Schema.optional(Schema.Literals([1, 2, 3, 4, 5])),
  bugClasses: Schema.Array(Schema.String),
  files: Schema.Array(Schema.String),
  daysAfterMerge: Schema.optional(Schema.Number),
});
export const OutcomeFacts = Schema.Struct({
  window_days: Schema.Number,
  total: Schema.Number,
  by_kind: Schema.Record(Schema.String, Schema.Struct({ count: Schema.Number, ids: Schema.Array(Schema.String) })),
  by_risk: Schema.Record(Schema.String, Schema.Number),
  unlinked: Schema.Number,
  ids: Schema.Array(Schema.String),
  outcomes: Schema.Array(Outcome),
  skipped: Schema.Array(Schema.String),
});
export const RetroFacts = Schema.Struct({
  since: Schema.String,
  dir: Schema.String,
  file: Schema.String,
  prs: Schema.Number,
  findings: Schema.Number,
  skipped: Schema.Array(Schema.String),
  outcomes: OutcomeFacts,
});

/**
 * Travail du cœur → Effect T3 ; un rejet ou un `throw` fait échouer l'étape (pause, ou
 * `outcome: failed` en `.try`). `f` peut être synchrone : `Effect.tryPromise` exige une promesse et
 * échoue sur `undefined.then` si on lui passe une fonction synchrone — le wrapper async ferme ce
 * piège pour tous les appelants.
 */
export const io = <A>(f: () => A | Promise<A>) =>
  Effect.tryPromise({ try: async () => f(), catch: (e) => (e instanceof Error ? e : new Error(String(e))) });
