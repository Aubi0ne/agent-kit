#!/usr/bin/env node
/**
 * Spike jetable (2026-12-10) — projette la factory d'agent-kit en arbre Open Factory Spec v0.1.
 *
 * Source de vérité inchangée : `harness.json`, `$AGENT_HOME/models.json`, `.t3/workflows/versions.json`,
 * `.agents/skills/`, `bench/fixture/fixture.json`. Ce script ne fait que LIRE et écrire `out/`.
 * Zéro dépendance, comme le reste du kit ; ce n'est pas un adaptateur, c'est une preuve de
 * faisabilité : si `out/` valide contre les schémas OFS, la factory est exprimable dans le standard.
 *
 * Usage : node export-ofs.mjs [--out <dir>]
 */
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const KIT = resolve(HERE, "../../..");
const HOME = process.env.AGENT_HOME?.trim() || "/home/dev/workspace/home-perso";
const OUT = process.argv.includes("--out") ? resolve(process.argv[process.argv.indexOf("--out") + 1]) : join(HERE, "out");

// --- projection de modèles : provider T3 → type de harness OFS -------------------------------
const HARNESS_TYPE = { opencode: "opencode", claudeAgent: "claude-code", antigravity: "gemini", codex: "codex" };
const ROLE_TO_OFS = { implement: "implement", verify: "verify", review: "review", "design-review": "custom", analyse: "custom" };

// --- émetteur YAML minimal (les scalaires JSON sont des scalaires YAML valides) ---------------
const isScalar = (v) => v === null || typeof v !== "object";
const scalar = (v) => (v === null ? "null" : typeof v === "string" ? JSON.stringify(v) : String(v));

const yamlBlock = (value, indent = 0) => {
  const pad = " ".repeat(indent);
  if (Array.isArray(value)) {
    if (value.length === 0) return `${pad}[]`;
    if (value.every(isScalar)) return `${pad}[${value.map(scalar).join(", ")}]`;
    return value.map((item) => `${pad}- ${yamlBlock(item, indent + 2).slice(indent + 2)}`).join("\n");
  }
  if (value && typeof value === "object") {
    const keys = Object.keys(value).filter((k) => value[k] !== undefined);
    if (keys.length === 0) return `${pad}{}`;
    return keys
      .map((k) => {
        const v = value[k];
        if (isScalar(v)) return `${pad}${k}: ${scalar(v)}`;
        if (Array.isArray(v) && (v.length === 0 || v.every(isScalar))) return `${pad}${k}: ${yamlBlock(v, 0)}`;
        return `${pad}${k}:\n${yamlBlock(v, indent + 2)}`;
      })
      .join("\n");
  }
  return `${pad}${scalar(value)}`;
};

const yaml = (value) => `${yamlBlock(value)}\n`;
const frontmatter = (fm, body) => `---\n${yamlBlock(fm)}\n---\n\n${body.trim()}\n`;

const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));
const readJsonIf = (path) => (existsSync(path) ? readJson(path) : undefined);

// --- 1. lecture de la source de vérité --------------------------------------------------------
const harness = readJson(join(KIT, "harness.json"));
const versions = readJson(join(KIT, ".t3/workflows/versions.json"));
const models = readJson(join(HOME, "models.json"));
const fixture = readJsonIf(join(KIT, "bench/fixture/fixture.json"));
const remote = execFileSync("git", ["remote", "get-url", "origin"], { cwd: KIT, encoding: "utf8" }).trim();
const repoName = remote.replace(/\.git$/, "").split(/[/:]/).pop();
const repoOwner = remote.replace(/\.git$/, "").split(/[/:]/).at(-2);

const forgeOf = () => (remote.includes("github.com") ? "github" : remote.includes("gitlab") ? "gitlab" : "github");
const forge = forgeOf();
const harnessOf = (spec) => ({
  type: HARNESS_TYPE[spec.provider] ?? spec.provider,
  model: spec.model,
  ...(spec.options?.effort ? { reasoningLevel: spec.options.effort } : {}),
  ...(spec.options?.variant ? { reasoningLevel: spec.options.variant } : {}),
});

// --- 2. workers : foreman + un worker par rôle de models.json ---------------------------------
const workers = {
  foreman: {
    description: "Orchestre un run de bout en bout : résolution du ticket, vérifications, review, gate de PR.",
    workerRole: "foreman",
    body: `Le prompt du foreman vit dans le code : \`harness/core.ts\` (séquence) et \`harness/briefs.ts\`.
OFS attend un prompt en Markdown : c'est ici le principal écart de forme de la projection.`,
  },
};

for (const [role, spec] of Object.entries(models.roles ?? {})) {
  workers[role] = {
    description: `Rôle \`${role}\` : modèle ${spec.provider}/${spec.model}${spec.options?.effort ? ` (effort ${spec.options.effort})` : ""}${spec.options?.variant ? ` (variant ${spec.options.variant})` : ""}.`,
    workerRole: ROLE_TO_OFS[role] ?? "custom",
    harness: harnessOf(spec),
    xAgentKit: {
      fallback: (spec.fallback ?? []).map((f) => `${f.provider}/${f.model}`),
      brief: `harness/briefs.ts (${role})`,
    },
    body: `Prompt de rôle construit en code (\`harness/briefs.ts\`, rôle \`${role}\`), borné et filtré (INV-11).
Les repli(s) de modèle de models.json n'ont pas de champ OFS : portés par \`x-agent-kit.fallback\`.`,
  };
}

// --- 3. blueprint : la séquence de harness/core.ts, gate humaine comprise ----------------------
const stages = {
  resolve: {
    worker: "foreman",
    description: "Résout le ticket (corps + commentaires allowlistés), vérifie le contrat du dépôt.",
    prompt: { file: "stages/resolve.md" },
    to: "worktree",
  },
  worktree: {
    worker: "foreman",
    description: "Crée le worktree dédié `<parent>/.worktrees/<projet>/<slug>`.",
    prompt: { file: "stages/worktree.md" },
    to: "implement",
  },
  implement: {
    worker: "implement",
    description: "TDD dans le worktree, commits Conventional Commits sur une branche agent/*.",
    prompt: { file: "stages/implement.md" },
    to: "gate",
  },
  gate: {
    worker: "foreman",
    description: "Gate machine : `just guard && just check` (le Harness lance la commande, pas un agent).",
    prompt: { file: "stages/gate.md" },
    to: [
      { stage: "verify", when: "just guard && just check sont verts" },
      { stage: "fix", when: "gate rouge et moins de 3 corrections déjà faites" },
      { stage: "end", when: "gate rouge après 3 corrections : escalade humaine" },
    ],
  },
  fix: {
    worker: "implement",
    description: "Correction minimale à partir du stderr du gate, puis retour au gate.",
    prompt: { file: "stages/fix.md" },
    to: "gate",
  },
  verify: {
    worker: "verify",
    description: "Vérification boîte noire : plan par AC-n, journal machine, verdict typé pass | defect | incomplete.",
    prompt: { file: "stages/verify.md" },
    to: [
      { stage: "review", when: "verdict pass et HEAD inchangé" },
      { stage: "fix", when: "verdict defect" },
      { stage: "end", when: "verdict incomplete avec journal vert : PR motivée" },
    ],
  },
  review: {
    worker: "review",
    description: "Review standards + spec, blockers prouvés, 3 tours maximum.",
    prompt: { file: "stages/review.md" },
    to: [
      { stage: "pr", when: "aucun blocker ouvert" },
      { stage: "fix", when: "blocker ouvert et moins de 3 tours" },
      { stage: "end", when: "blocker non levable : escalade humaine" },
    ],
  },
  pr: {
    worker: "foreman",
    description: "Gate humain puis ouverture de PR (ADR 0020 : en `auto`, aucune question et PR prête).",
    prompt: { file: "stages/pr.md" },
    gates: {
      approve: {
        when: harness.pr?.gate === "human" ? "toujours en `pr.gate: human`" : "seulement si core.prGateReasons liste une raison",
        prompt: "Relire le diff, la preuve /verify et la review ; décider de l'ouverture de la PR.",
        outputs: "merge | hold",
      },
    },
    to: "end",
  },
};

// --- 4. automations : les workflows T3 (dont la cadence réelle est dans harness.json) ----------
const automations = {
  dispatch: {
    displayName: `Dispatch (tick ${harness.dispatch?.every ?? "2 minutes"})`,
    workers: "foreman",
    triggers: [{ provider: "schedule", event: "cron_fired", schedule: { cron: "*/2 * * * *" } }],
    "x-agent-kit": { source: `.t3/workflows/dispatch.ts@${versions.dispatch?.version}`, cadence: harness.dispatch?.every },
    body: "Un tick unique : détecte les runs dus, distribue dans la file FIFO, applique le plafond WIP.",
  },
  "ticket-to-pr": {
    displayName: `ticket-to-pr ${versions["ticket-to-pr"]?.version}`,
    worker: "foreman",
    triggers: [{ provider: "webhook", event: "received", filter: { kind: "ticket-to-pr" } }],
    "x-agent-kit": { source: `.t3/workflows/ticket-to-pr.ts@${versions["ticket-to-pr"]?.version}`, note: "OFS n'a pas de déclencheur « lancement manuel/CLI » : projection honnête = webhook." },
    body: "Un ticket clair → une PR. L'humain n'intervient qu'au gate final ou sur escalade.",
  },
  rework: {
    displayName: `rework ${versions.rework?.version}`,
    worker: "implement",
    triggers: [{ provider: forge, event: "check_suite_completed", filter: { conclusion: "failure" } }],
    "x-agent-kit": { source: `.t3/workflows/rework.ts@${versions.rework?.version}`, note: "Déclenché par le tick de dispatch sous la clé (PR, SHA de tête, check)." },
    body: "Corrige uniquement le check requis en échec d'une PR ouverte, sans rebase ni force-push.",
  },
  "after-merge": {
    displayName: `after-merge ${versions["after-merge"]?.version}`,
    worker: "foreman",
    triggers: [{ provider: forge, event: "pull_request", filter: { action: "closed", merged: true } }],
    "x-agent-kit": { source: `.t3/workflows/after-merge.ts@${versions["after-merge"]?.version}` },
    body: "Ferme l'issue, retire agent:pr-open, journalise le merge, notifie le prochain ticket prêt.",
  },
  "weekly-retro": {
    displayName: `weekly-retro ${versions["weekly-retro"]?.version}`,
    worker: "analyse",
    triggers: [{ provider: "schedule", event: "cron_fired", schedule: { cron: "0 6 * * 1" } }],
    "x-agent-kit": { source: `.t3/workflows/weekly-retro.ts@${versions["weekly-retro"]?.version}`, cadence: "non déclarée dans le dépôt : cron inventé pour la projection" },
    body: "Lit les faits de rétro, propose un ticket de durcissement, un seul.",
  },
};

// --- 5. runners, scorers, benchmarks ----------------------------------------------------------
const runners = {
  "cage-linux": {
    description: "Cage Docker (ADR 0019) : image fournie par machine.json / AGENT_KIT_SANDBOX_IMAGE, réseau allowlist derrière le proxy sortant.",
    platform: { os: "linux", arch: "x86_64", linux: { dockerImage: "agent-kit:dev" } },
    "x-agent-kit": { egressProxy: "harness/egress-proxy.ts", sandboxRequired: harness.sandbox?.required, network: harness.sandbox?.network },
  },
};

const scorers = {
  "gate-verdict": {
    name: "gate-verdict",
    description: "Verdict machine du run (déterministe) — pas un juge LLM : OFS n'a que le champ `scorer`, d'où le porter ici.",
    scopeMode: "task",
    labels: [
      { value: "pass", score: 1, description: "just guard && just check verts, /verify pass, review sans blocker." },
      { value: "blocked", score: 0, description: "Un blocker prouvé, une preuve incomplète ou un gate rouge." },
    ],
    passingScore: 0.5,
    "x-agent-kit": { deterministic: true, source: "harness/core.ts (checkProof, mergeReview)" },
    body: `Rubrique : le run passe si (1) \`just guard && just check\` sont verts sur le même commit que la preuve,
(2) \`just verify\` a rendu pass et le journal machine est cité, (3) aucun blocker n'est resté ouvert en review.
Sinon \`blocked\`, avec la cause exacte dans le journal — jamais une appréciation.`,
  },
};

const benchmarks = {
  "banc-ab": {
    name: "Banc A/B du Harness",
    description: "Compare deux configurations du Harness sur une fixture immuable.",
    worker: "foreman",
    tasks: [],
    "x-agent-kit": {
      fixture: fixture?.tag,
      fixtureCommit: fixture?.commit,
      fixtureSha256: fixture?.archive?.sha256,
      gap: "Le corpus de tâches (oracles indépendants) est le chantier #69 : `tasks: []` est l'état réel, pas un oubli.",
    },
  },
};

// --- 6. écriture de l'arbre -------------------------------------------------------------------
rmSync(OUT, { recursive: true, force: true });
const write = (rel, text) => {
  const path = join(OUT, rel);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
};

write(
  "factory.yaml",
  `# GÉNÉRÉ par export-ofs.mjs depuis harness.json + $AGENT_HOME/models.json — ne pas éditer.
${yaml({
    schemaVersion: "0.1",
    name: "agent-kit",
    description: "Kit d'ingénierie agentique : ticket → PR, preuve machine, gate humain.",
    codeForges: [forge],
    repositories: [{ owner: repoOwner, name: repoName }],
    workerDefaults: { harness: harnessOf(models.default) },
    "x-agent-kit": {
      prGate: harness.pr?.gate,
      dispatch: { every: harness.dispatch?.every, wip: harness.dispatch?.wip },
      sandbox: { required: harness.sandbox?.required, network: harness.sandbox?.network },
      ci: harness.ci?.kind,
      tickets: harness.tickets?.kind,
      models: { source: `${HOME}/models.json`, version: models.version, default: `${models.default.provider}/${models.default.model}` },
    },
    blueprint: { worker: "foreman", start: { to: "resolve" }, stages },
  })}`,
);

for (const [name, w] of Object.entries(workers)) {
  write(`workers/${name}/worker.md`, frontmatter({ description: w.description, workerRole: w.workerRole, ...(w.harness ? { harness: w.harness } : {}), ...(w.xAgentKit ? { "x-agent-kit": w.xAgentKit } : {}) }, w.body));
}

for (const [name, a] of Object.entries(automations)) {
  const fm = { displayName: a.displayName, ...(a.worker ? { worker: a.worker } : {}), ...(a.workers ? { worker: a.workers } : {}), triggers: a.triggers, ...(a.xAgentKit ? { "x-agent-kit": a.xAgentKit } : {}) };
  write(`automations/${name}/automation.md`, frontmatter(fm, a.body));
}

for (const [name, r] of Object.entries(runners)) write(`runners/${name}.yaml`, `# GÉNÉRÉ par export-ofs.mjs — ne pas éditer.\n${yaml(r)}`);

for (const [slug, s] of Object.entries(scorers)) {
  const { body, ...fm } = s;
  write(`scorers/${slug}/scorer.md`, frontmatter(fm, body));
}

for (const [slug, suite] of Object.entries(benchmarks)) write(`benchmarks/${slug}/suite.yaml`, `# GÉNÉRÉ par export-ofs.mjs — ne pas éditer.\n${yaml(suite)}`);

// skills : SKILL.md seulement (les sous-fichiers de référence ne sont pas projetés — constat du spike)
const skillsDir = join(KIT, ".agents/skills");
let skills = 0;
let skillSubfiles = 0;
for (const entry of readdirSync(skillsDir, { withFileTypes: true })) {
  if (!entry.isDirectory()) continue;
  const src = join(skillsDir, entry.name, "SKILL.md");
  if (!existsSync(src)) continue;
  write(`skills/${entry.name}/SKILL.md`, readFileSync(src, "utf8"));
  const extra = readdirSync(join(skillsDir, entry.name)).filter((f) => f !== "SKILL.md");
  if (extra.length > 0) skillSubfiles += 1;
  skills += 1;
}

// stages : prompts courts, sourcés depuis la séquence documentée en tête de harness/core.ts
const stageDocs = {
  resolve: "Lis le ticket (corps + commentaires allowlistés), vérifie `just guard`, `just check` et le skill `verify` du dépôt. Aucune modification.",
  worktree: "Crée `<parent>/.worktrees/<projet>/<slug>` depuis la branche par défaut. Jamais dans le checkout principal.",
  implement: "TDD : test rouge, code minimal, refactor. Commit Conventional Commits sur `agent/*`. Ne lance jamais `just fix` ni `--no-verify`.",
  gate: "Le Harness lance `just guard && just check`. Rouge : le stderr seul repart à l'auteur, aucune reformulation.",
  fix: "Corrige uniquement ce que le stderr nomme, puis rends la main au gate.",
  verify: "Agent frais, boîte noire : plan par AC-n avant toute sonde, puis lecture du journal machine. Verdict typé pass | defect | incomplete.",
  review: "Relis standards (STD-xxx) et spec. Un blocker sans preuve recevable est rétrogradé en warning non prouvé.",
  pr: "Gate humain selon ADR 0020, puis ouverture de PR avec le pied de PR standard. Le merge reste humain.",
};
for (const [name, text] of Object.entries(stageDocs)) {
  write(`stages/${name}.md`, `<!-- GÉNÉRÉ par export-ofs.mjs — issu de la séquence de harness/core.ts -->\n\n${text}\n`);
}

// --- 7. rapport --------------------------------------------------------------------------------
const report = {
  out: OUT,
  workers: Object.keys(workers).length,
  stages: Object.keys(stages).length,
  automations: Object.keys(automations).length,
  runners: Object.keys(runners).length,
  scorers: Object.keys(scorers).length,
  skills,
  skillsWithSubfiles: skillSubfiles,
};
console.log(JSON.stringify(report, null, 1));
