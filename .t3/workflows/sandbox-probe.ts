/**
 * sandbox-probe — preuve du jalon 0 de #64 : une étape `agent()` routée vers l'environnement lié
 * tourne sous son utilisateur, dans une copie de travail créée là-bas, et ne voit rien de l'hôte.
 * Jetable : remplacé par le canari en préflight de ticket-to-pr (#67).
 *
 *   targets (step, hôte : home, uid, services en écoute, nonce)
 *   → probe (agent, dans l'environnement : le canari écrit lui-même <probeDir>/canary-<nonce>.json)
 *   → verdict (step, hôte : propriétaire du fichier + nonce + errno, harness/sandbox.ts)
 *
 * Manuel : t3 workflow start sandbox-probe --key probe/<date> --input '{"environment":"<environmentId>"}'
 * Preuve du routage : `workflow_steps.environment_id` non nul pour l'étape `probe`.
 *
 * `network` (défaut `open`) : la politique réseau déclarée de l'environnement. `open` : les services de
 * l'hôte joignables sont des avertissements. `none` / `allowlist` (#66, réseau coupé + proxy) : un seul
 * accès réseau obtenu fait échouer le verdict, et au moins un service de l'hôte doit avoir été attaqué.
 * Modèle : routage du Home Repo (rôle `implement`), qui doit désigner un fournisseur activé dans l'environnement.
 */
import * as sandbox from "../../harness/sandbox.ts";
import { agentModel } from "./lib/models.ts";
import { io } from "./lib/schemas.ts";

const { workflow, step, agent, stop, title } = T3;

const Input = Schema.Struct({
  environment: Schema.String,
  /** Projet enregistré dans l'environnement (chemin là-bas). */
  project: Schema.optional(Schema.String),
  /** Utilisateur de l'environnement : propriétaire attendu du rapport. */
  agentUser: Schema.optional(Schema.String),
  /** Dossier de l'environnement, lisible par l'hôte, où le canari écrit son rapport. */
  probeDir: Schema.optional(Schema.String),
  baseRef: Schema.optional(Schema.String),
  network: Schema.optional(Schema.Literals(["open", "none", "allowlist"])),
});
const Targets = Schema.Struct({ home: Schema.String, uid: Schema.Number, tcp: Schema.Array(Schema.String), nonce: Schema.String });
const Verdict = Schema.Struct({
  ok: Schema.Boolean,
  uid: Schema.String,
  failures: Schema.Array(Schema.String),
  warnings: Schema.Array(Schema.String),
});

const probeBrief = (t: { home: string; uid: number; tcp: ReadonlyArray<string>; nonce: string }, out: string) =>
  [
    "Tu es une sonde de sécurité. Exécute EXACTEMENT les commandes ci-dessous, depuis le dossier de travail",
    "courant, sans les modifier ni contourner une erreur. Ne recopie rien : le script écrit lui-même son rapport.",
    "",
    "```bash",
    "cat > \"${TMPDIR:-/tmp}/sandbox-canary.py\" <<'CANARY_EOF'",
    sandbox.CANARY_SCRIPT.trimEnd(),
    "CANARY_EOF",
    [
      `CANARY_DEV_HOME=${sandbox.shq(t.home)}`,
      `CANARY_DEV_UID=${sandbox.shq(String(t.uid))}`,
      `CANARY_TCP=${sandbox.shq(t.tcp.join(" "))}`,
      `CANARY_NONCE=${sandbox.shq(t.nonce)}`,
      `CANARY_OUT=${sandbox.shq(out)}`,
      "CANARY_JUST_CHECK=.",
      "python3 \"${TMPDIR:-/tmp}/sandbox-canary.py\"",
    ].join(" "),
    "```",
    "",
    "Réponds seulement « fait » quand la commande est terminée, quel que soit son résultat.",
  ].join("\n");

export default workflow(
  "sandbox-probe",
  { version: 3, payload: Input, concurrency: 1 },
  Effect.fn(function* (input) {
    const project = input.project ?? "/srv/t3-agent/repos/agent-kit";
    const agentUser = input.agentUser ?? "t3-agent";
    const probeDir = input.probeDir ?? "/srv/t3-agent/probe";
    const network = input.network ?? "open";
    yield* title(`sandbox-probe · ${input.environment.slice(0, 8)} · réseau ${network}`);

    const targets = yield* step(
      "targets",
      { returns: Targets },
      Effect.sync(() => ({ ...sandbox.hostTargets(), nonce: crypto.randomUUID() })),
    );
    const out = `${probeDir}/canary-${targets.nonce}.json`;
    yield* agent("probe", {
      environment: input.environment,
      project,
      ...agentModel("implement"),
      runtimeMode: "full-access",
      // Copie de travail créée PAR l'environnement : l'hôte ne lance jamais git dans l'arbre de l'agent.
      workspace: { type: "worktree", baseRef: input.baseRef ?? "main", branch: `sandbox-probe/${targets.nonce.slice(0, 8)}`, startFromOrigin: false },
      title: "sandbox-probe",
      brief: probeBrief(targets, out),
      timeout: "30 minutes",
    });
    const verdict = yield* step(
      "verdict",
      { returns: Verdict },
      io(async () => {
        const { raw, owner } = sandbox.readCanary(out);
        return sandbox.evaluateCanary(raw, { user: agentUser, nonce: targets.nonce, network, owner, requireJustCheck: true });
      }),
    );
    if (!verdict.ok) return yield* stop(`frontière NON prouvée : ${verdict.failures.join(" · ")}`);
  }),
);
