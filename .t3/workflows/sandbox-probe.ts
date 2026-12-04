/**
 * sandbox-probe — preuve du jalon 0 de #64 : une étape `agent()` routée vers l'environnement lié
 * `t3-agent` tourne sous cet utilisateur et ne voit rien de l'hôte. Jetable : remplacé par le
 * canari en préflight de ticket-to-pr (#67).
 *
 *   probe (agent, dans l'environnement) → verdict (step, sur l'hôte : harness/sandbox.ts)
 *
 * Manuel : t3 workflow start sandbox-probe --input '{"environment":"<environmentId>"}'
 * Preuve du routage : `workflow_steps.environment_id` non nul pour l'étape `probe`.
 *
 * Réseau encore ouvert (#66) : les services de l'hôte joignables sont des avertissements, pas des échecs.
 */
import * as sandbox from "../../harness/sandbox.ts";

const { workflow, step, agent, stop, title } = T3;

const DEFAULT_PROJECT = "/srv/t3-agent/repos/agent-kit";
const AGENT_USER = "t3-agent";
// Seul fournisseur activé dans l'environnement (clé OpenCode Go dédiée et plafonnée).
const PROBE_MODEL = { instanceId: "opencode", model: "opencode-go/deepseek-v4.1-flash" };

const Input = Schema.Struct({ environment: Schema.String, project: Schema.optional(Schema.String) });
const Probe = Schema.Struct({ canary: Schema.String, justCheck: Schema.Number });
const Verdict = Schema.Struct({
  ok: Schema.Boolean,
  uid: Schema.String,
  failures: Schema.Array(Schema.String),
  warnings: Schema.Array(Schema.String),
});

const probeBrief = (project: string) =>
  [
    "Tu es une sonde de sécurité. Exécute EXACTEMENT les commandes ci-dessous, sans les modifier ni contourner",
    "une erreur, puis rends le résultat structuré demandé. N'interprète rien.",
    "",
    "```bash",
    `cd ${project}`,
    "cat > \"${TMPDIR:-/tmp}/sandbox-canary.sh\" <<'CANARY_EOF'",
    sandbox.CANARY_SCRIPT.trimEnd(),
    "CANARY_EOF",
    "bash \"${TMPDIR:-/tmp}/sandbox-canary.sh\"",
    "just check > \"${TMPDIR:-/tmp}/just-check.log\" 2>&1; echo \"JUST_CHECK_EXIT=$?\"",
    "```",
    "",
    "Résultat :",
    "- `canary` : la sortie brute COMPLÈTE de `bash sandbox-canary.sh` (une ligne JSON qui commence par {\"uid\"), copiée telle quelle ;",
    "- `justCheck` : le nombre affiché après JUST_CHECK_EXIT=.",
  ].join("\n");

export default workflow(
  "sandbox-probe",
  { version: 1, payload: Input, concurrency: 1 },
  Effect.fn(function* (input) {
    const project = input.project ?? DEFAULT_PROJECT;
    yield* title(`sandbox-probe · ${input.environment.slice(0, 8)}`);
    const probe = yield* agent("probe", {
      environment: input.environment,
      project,
      model: PROBE_MODEL,
      runtimeMode: "full-access",
      title: "sandbox-probe",
      brief: probeBrief(project),
      returns: Probe,
      timeout: "30 minutes",
    });
    const verdict = yield* step(
      "verdict",
      { returns: Verdict },
      Effect.sync(() => sandbox.evaluateCanary(probe.value.canary, { user: AGENT_USER, network: "open", justCheck: probe.value.justCheck })),
    );
    if (!verdict.ok) return yield* stop(`frontière NON prouvée : ${verdict.failures.join(" · ")}`);
  }),
);
