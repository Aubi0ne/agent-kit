/**
 * Mode Cage d'un run `ticket-to-pr` (ADR 0019) : l'Exécuteur fait tourner l'agent et le code du
 * Projet dans un clone jetable ; l'hôte ne reçoit qu'un bundle importé et des fichiers réguliers.
 *
 * Ce module est le cœur déterministe du mode cage : il compose les requêtes du contrat JSON de
 * l'Exécuteur (`executors/sandcastle/`), juge ses réponses et n'exécute JAMAIS de commande du Projet
 * sur l'hôte. Les seules commandes hôte sont `git` dans le dépôt du Projet (clone, bundle, risque du
 * commit de base) et `node` sur le `scripts/risk.mjs` du **SHA de base**, jamais sur celui de l'agent.
 * Le port `CageExecutor` est injecté : un faux Exécuteur suffit à prouver la séquence sans Docker.
 *
 * Aucune cage ne survit à un `ask` : chaque opération ferme sa cage avant de rendre la main, le clone
 * et la session restent sur disque (journalisés par l'adapter T3) et une nouvelle cage reprend la
 * conversation.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join, resolve, sep } from "node:path";
import {
  DESIGN_REVIEW_FILE,
  MAX_AUDIT_DIFF,
  MAX_REVIEW_DIFF,
  CHECK_REUSE_JUST_WRAPPER,
  OUTDATED_GUARD_MESSAGE,
  VERIFY_ENV_EXIT_CODE,
  VERIFY_LOG,
  VERIFY_TIMEOUT_MS,
  checkReuseCitation,
  clearGateCheck,
  exec,
  gateCheckKey,
  liftedGuardFindings,
  modifiedProofFiles,
  readGateCheck,
  recordGateCheck,
  recordTicketComments,
  shotCaptures,
  softGuardFailure,
  stateDir,
  tail,
  worktreeIdentity,
  writeGateCheckLog,
  type BlastRisk,
  type BlastVerdict,
  type CageRef,
  type CitationEvidence,
  type Gate,
  type MachineOutcome,
  type MachineVerify,
  type Proof,
  type Resolved,
  type Review,
  type ShotCapture,
  type Worktree,
} from "./core.ts";
import { shq } from "./sandbox.ts";

export const CAGE_ENV = {
  image: "AGENT_KIT_SANDBOX_IMAGE",
  auth: "AGENT_KIT_SANDBOX_AUTH",
  claudeEnv: "AGENT_KIT_SANDBOX_CLAUDE_ENV",
  policy: "AGENT_KIT_SANDBOX_POLICY",
  runs: "AGENT_KIT_RUNS",
  executor: "AGENT_KIT_EXECUTOR",
} as const;

export interface CageConfig {
  readonly image: string;
  /** Auth OpenCode dédiée : exigée seulement si un rôle routé vers `opencode` tourne en Cage (#293, AC-4). */
  readonly authFile?: string;
  /** Fichier d'identifiants de Claude Code : exigé seulement si un rôle routé vers `claudeAgent` tourne en Cage (#294). */
  readonly claudeEnvFile?: string;
  readonly policyFile: string;
  readonly runsRoot: string;
}

export type CageWorktree = Worktree & { readonly headRef: string; readonly cage: CageRef };

/** Opérations du contrat de l'Exécuteur (`docs/agents/executors.md`). */
export type CageOp = "loop" | "resume" | "exec" | "gate" | "harvest" | "finish";

export interface CageEvidence {
  readonly paths?: ReadonlyArray<string>;
  readonly maxFiles?: number;
  readonly maxBytes?: number;
  /** Fusionne dans `evidenceOut` au lieu d'exiger un dossier vide (rejeu, logs machine + agent). */
  readonly merge?: boolean;
}

export interface CageRequest {
  readonly op: CageOp;
  readonly runId: string;
  readonly step: string;
  readonly runDir: string;
  readonly repo?: string;
  readonly hostRepo?: string;
  readonly branch?: string;
  readonly base?: string;
  /** Commit de départ du clone quand il diffère de `base` (tête de PR d'un rework). */
  readonly start?: string;
  readonly image?: string;
  readonly model?: string;
  /** Provider de la route (`opencode`, `claudeAgent`, `codex`) : choisit l'agent Cage (#293). */
  readonly provider?: string;
  /** Effort de l'agent Claude Code/Codex (`options.effort` de la route), jamais pour OpenCode. */
  readonly effort?: string;
  /** Rôle du tour (`implement`, `review`, `design-review`…) : nommé dans les refus de l'Exécuteur. */
  readonly role?: string;
  readonly prompt?: string;
  readonly gateCommand?: string;
  readonly checkCommand?: string;
  readonly authFile?: string;
  readonly claudeEnvFile?: string;
  readonly policyFile?: string;
  readonly sessionId?: string;
  readonly command?: string;
  readonly allowGuardChanges?: boolean;
  readonly retain?: boolean;
  readonly evidence?: CageEvidence;
  readonly evidenceOut?: string;
  /** Dossier hôte copié dans `/run/evidence` après le balayage (journal machine du vérificateur). */
  readonly evidenceSeed?: string;
  readonly timeoutMs?: number;
}

export interface CageExecResult {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}

export interface CageAttempt {
  readonly attempt: number;
  readonly sessionId?: string;
  readonly output?: unknown;
  readonly gate?: CageExecResult;
}

export interface CageResponse {
  readonly ok: boolean;
  readonly runId?: string;
  readonly base?: string;
  readonly branch?: string;
  readonly head?: string;
  readonly sessionId?: string;
  readonly output?: unknown;
  readonly attempts?: ReadonlyArray<CageAttempt>;
  readonly exitCode?: number;
  readonly stdout?: string;
  readonly stderr?: string;
  readonly dirty?: string;
  readonly guard?: CageExecResult;
  readonly check?: CageExecResult;
  readonly evidence?: { readonly files: number; readonly bytes: number };
  readonly evidenceOut?: string;
  readonly removed?: boolean;
  readonly error?: { readonly code: string; readonly message: string };
}

/** Port de l'Exécuteur : l'adapter T3 l'implémente par `runner.mjs`, les tests par un faux. */
export type CageExecutor = (request: CageRequest) => Promise<CageResponse>;

export interface CageAgentOptions {
  readonly step: string;
  readonly prompt: string;
  /** Modèle prêt pour l'agent : `provider/modèle#variante` (OpenCode) ou nu (Claude Code, Codex). */
  readonly model: string;
  /** Provider de la route : sans lui, le tour est un tour OpenCode legacy. */
  readonly provider?: string;
  /** Effort Claude Code/Codex ; ignoré et non transmis pour OpenCode. */
  readonly effort?: string;
  /** Rôle du tour, pour les refus qui nomment le rôle et le provider. */
  readonly role?: string;
  readonly sessionId?: string;
  readonly timeoutMs?: number;
  readonly evidenceSeed?: string;
  /** Dossier hôte où récolter les preuves du tour (défaut de l'Exécuteur sinon). */
  readonly evidenceOut?: string;
}

export interface CageImplementation {
  readonly summary: string;
  readonly prTitle: string;
  readonly head: string;
  readonly sessionId?: string;
}

export interface CageTurn {
  readonly text: string;
  readonly head: string;
  readonly sessionId?: string;
}

export type CageReview = Review & { readonly head: string; readonly sessionId?: string };

export interface CageHarvestResult {
  readonly head: string;
}

const SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

/**
 * Git de l'hôte sur des objets venus de la Cage : hooks neutralisés (AC-6, ADR 0019). Un
 * `core.hooksPath` relatif résoudrait sinon dans l'arbre importé — `worktree add` du HEAD de
 * l'agent exécuterait son `post-checkout`, un `fetch` de bundle son `reference-transaction`.
 */
const hostGit = (cwd: string, args: ReadonlyArray<string>, timeoutMs?: number) =>
  exec("git", ["-c", "core.hooksPath=/dev/null", ...args], {
    cwd,
    ...(timeoutMs === undefined ? {} : { timeoutMs }),
  });

const hostGitSh = async (cwd: string, args: ReadonlyArray<string>, timeoutMs?: number): Promise<string> => {
  const out = await hostGit(cwd, args, timeoutMs);
  if (out.code !== 0) throw new Error(`git ${args.join(" ")} → ${out.code}\n${tail(out.stderr, 2_000)}`);
  return out.stdout.trim();
};

const nonEmpty = (value: unknown, name: string, step: string): string => {
  if (typeof value !== "string" || value === "") {
    throw new Error(`Exécuteur (${step}) : réponse sans « ${name} »`);
  }
  return value;
};

const record = (value: unknown, step: string): Record<string, unknown> => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error(`Exécuteur (${step}) : la balise <result> ne contient pas un objet JSON`);
  }
  return value as Record<string, unknown>;
};

/** Réponse d'erreur = échec ; une réponse `ok: false` sans erreur (gate rouge) reste une donnée. */
const call = async (execute: CageExecutor, request: CageRequest): Promise<CageResponse> => {
  const response = await execute(request);
  if (response.error !== undefined) {
    throw new Error(`Exécuteur ${response.error.code} (${request.step}) : ${response.error.message}`);
  }
  return response;
};

/** Étiquette de Cage : le contrat n'accepte que `[A-Za-z0-9][A-Za-z0-9._-]{0,63}`. */
export const executorStep = (label: string): string => {
  const cleaned = label.replace(/[^A-Za-z0-9._-]/g, "-").replace(/^[^A-Za-z0-9]+/g, "");
  return (cleaned === "" ? "step" : cleaned).slice(0, 64);
};

/** Identifiant de run de l'Exécuteur (labels Docker, refs de bundle), déterministe. */
export const executorRunId = (runId: string): string => {
  const cleaned = runId.replace(/[^A-Za-z0-9._-]/g, "").slice(0, 64);
  if (/^[A-Za-z0-9]/.test(cleaned)) return cleaned;
  return `run-${cleaned}`.slice(0, 64);
};

const requiredEnv = (env: NodeJS.ProcessEnv, name: string, why: string): string => {
  const value = env[name]?.trim();
  if (value === undefined || value === "") {
    throw new Error(`${name} absent : ${why} (ADR 0019). Le Home fournit l'image du profil, le fichier d'authentification dédié et la politique d'egress.`);
  }
  return value;
};

const requiredPath = (env: NodeJS.ProcessEnv, name: string, why: string): string => {
  const value = requiredEnv(env, name, why);
  if (!isAbsolute(value)) throw new Error(`${name} doit être un chemin absolu : ${JSON.stringify(value)}`);
  return value;
};

/**
 * Configuration d'hôte de la Cage : portée par le Home, jamais par le dépôt du ticket. L'auth
 * OpenCode n'est exigée que si un rôle routé vers `opencode` tourne en Cage (#293, AC-4) : ici,
 * elle est validée quand elle est configurée, et refusée au premier tour OpenCode sinon.
 */
export const cageConfigFromEnv = (env: NodeJS.ProcessEnv = process.env): CageConfig => {
  const auth = env[CAGE_ENV.auth]?.trim() ?? "";
  const claudeEnv = env[CAGE_ENV.claudeEnv]?.trim() ?? "";
  return {
    image: requiredEnv(env, CAGE_ENV.image, "image Docker du profil de Cage"),
    ...(auth === "" ? {} : { authFile: requiredPath(env, CAGE_ENV.auth, "fichier auth.json dédié, monté en lecture seule") }),
    ...(claudeEnv === "" ? {} : { claudeEnvFile: requiredPath(env, CAGE_ENV.claudeEnv, "fichier d'identifiants de Claude Code, monté en lecture seule") }),
    policyFile: requiredPath(env, CAGE_ENV.policy, "politique d'egress du Home, portée par le proxy"),
    runsRoot: (env[CAGE_ENV.runs]?.trim() ?? "") === "" ? resolve(stateDir(), "cages") : requiredPath(env, CAGE_ENV.runs, "racine des clones de l'Exécuteur"),
  };
};

const cageHeadRef = (cage: CageRef): string => `refs/agent-kit/${cage.runId}/${cage.branch}`;

const parseCageRef = (file: string): CageRef => {
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
  } catch (error) {
    throw new Error(`cage.json illisible (${file}) : ${(error as Error).message}`);
  }
  for (const name of ["runId", "runDir", "branch", "base", "image", "policyFile", "hostRepo", "artifacts"]) {
    if (typeof raw[name] !== "string" || (raw[name] as string) === "") {
      throw new Error(`cage.json (${file}) : champ « ${name} » absent ou vide`);
    }
  }
  // authFile est optionnel depuis #293 (absent quand aucun rôle OpenCode ne tourne en Cage) ;
  // présent, il doit rester une chaîne non vide.
  if (raw.authFile !== undefined && (typeof raw.authFile !== "string" || raw.authFile === "")) {
    throw new Error(`cage.json (${file}) : champ « authFile » absent ou vide`);
  }
  if (raw.claudeEnvFile !== undefined && (typeof raw.claudeEnvFile !== "string" || raw.claudeEnvFile === "")) {
    throw new Error(`cage.json (${file}) : champ « claudeEnvFile » absent ou vide`);
  }
  if (!SHA.test(String(raw.base))) throw new Error(`cage.json (${file}) : base non figée (${String(raw.base)})`);
  if (raw.start !== undefined && !SHA.test(String(raw.start))) throw new Error(`cage.json (${file}) : départ non figé (${String(raw.start)})`);
  return raw as unknown as CageRef;
};

/**
 * Prépare (ou retrouve, si l'étape est rejouée) le clone du run. Aucun worktree n'est créé : `path`
 * est le dépôt hôte, réservé aux commandes de forge et au `scripts/risk.mjs` du SHA de base.
 * Le SHA de base, la branche et le dossier du clone sont écrits une fois puis relus : un rejeu après
 * crash garde exactement la même base, même si `main` a bougé entre-temps.
 * `prBranch` (rework) : le clone part de la tête de cette branche ; `base` est alors son ancêtre
 * commun avec la base, pour que le guard et le bundle couvrent toute la PR.
 */
export const createCageRun = async (
  r: Resolved,
  runId: string,
  config: CageConfig,
  options: { readonly prBranch?: string } = {},
): Promise<CageWorktree> => {
  const { branch, slug, id } = worktreeIdentity(r, runId);
  const artifacts = join(stateDir(), "runs", id);
  mkdirSync(artifacts, { recursive: true });
  recordTicketComments(artifacts, r);
  const metaFile = join(artifacts, "cage.json");
  const cage: CageRef = existsSync(metaFile)
    ? parseCageRef(metaFile)
    : await (async () => {
        const hasOrigin = (await hostGit(r.repo, ["remote", "get-url", "origin"])).code === 0;
        if (hasOrigin) await hostGitSh(r.repo, ["fetch", "--quiet", "origin", r.base], 120_000);
        const remoteRef = (name: string): string => (hasOrigin ? `origin/${name}` : name);
        const tip = await hostGitSh(r.repo, ["rev-parse", "--verify", `${remoteRef(r.base)}^{commit}`]);
        let start: string | undefined;
        if (options.prBranch !== undefined) {
          if (hasOrigin) await hostGitSh(r.repo, ["fetch", "--quiet", "origin", options.prBranch], 120_000);
          start = await hostGitSh(r.repo, ["rev-parse", "--verify", `${remoteRef(options.prBranch)}^{commit}`]);
        }
        const base = start === undefined ? tip : await hostGitSh(r.repo, ["merge-base", tip, start]);
        const frozen: CageRef = {
          runId: executorRunId(runId),
          runDir: join(config.runsRoot, `${slug}-${id}`),
          branch,
          base,
          ...(start === undefined ? {} : { start }),
          image: config.image,
          ...(config.authFile === undefined ? {} : { authFile: config.authFile }),
          ...(config.claudeEnvFile === undefined ? {} : { claudeEnvFile: config.claudeEnvFile }),
          policyFile: config.policyFile,
          hostRepo: r.repo,
          artifacts,
        };
        writeFileSync(metaFile, `${JSON.stringify(frozen, null, 2)}\n`);
        return frozen;
      })();
  return {
    path: r.repo,
    branch: cage.branch,
    baseSha: cage.base,
    artifacts: cage.artifacts,
    headRef: cageHeadRef(cage),
    cage,
  };
};

const baseRequest = (wt: CageWorktree, op: CageOp, step: string): CageRequest => ({
  op,
  step: executorStep(step),
  runId: wt.cage.runId,
  runDir: wt.cage.runDir,
  repo: wt.cage.hostRepo,
  hostRepo: wt.cage.hostRepo,
  branch: wt.cage.branch,
  base: wt.cage.base,
  ...(wt.cage.start === undefined ? {} : { start: wt.cage.start }),
  image: wt.cage.image,
});

/**
 * Un tour d'agent dans la Cage ; le gate interne vaut `true`, le workflow garde son propre gate.
 * L'auth OpenCode ne voyage que pour un tour routé vers OpenCode (provider absent = legacy
 * OpenCode) ; Claude Code et Codex n'en reçoivent jamais (#293, AC-4).
 */
const cageTurn = async (execute: CageExecutor, wt: CageWorktree, options: CageAgentOptions, op: "loop" | "resume"): Promise<CageResponse> =>
  call(execute, {
    ...baseRequest(wt, op, options.step),
    model: options.model,
    ...(options.provider === undefined ? {} : { provider: options.provider }),
    ...(options.effort === undefined || options.provider === "opencode" ? {} : { effort: options.effort }),
    ...(options.role === undefined ? {} : { role: options.role }),
    prompt: options.prompt,
    gateCommand: "true",
    retain: true,
    ...(options.provider === undefined || options.provider === "opencode"
      ? wt.cage.authFile === undefined
        ? {}
        : { authFile: wt.cage.authFile }
      : {}),
    ...(options.provider === "claudeAgent" && wt.cage.claudeEnvFile !== undefined ? { claudeEnvFile: wt.cage.claudeEnvFile } : {}),
    policyFile: wt.cage.policyFile,
    ...(options.sessionId === undefined ? {} : { sessionId: options.sessionId }),
    ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
    ...(options.evidenceSeed === undefined ? {} : { evidenceSeed: options.evidenceSeed }),
    ...(options.evidenceOut === undefined ? {} : { evidenceOut: options.evidenceOut, evidence: { paths: ["."], merge: true } }),
  });

const requireTurn = (response: CageResponse, step: string): { head: string; sessionId?: string; output: Record<string, unknown> } => {
  if (!response.ok) throw new Error(`Exécuteur (${step}) : tour d'agent en échec`);
  const head = nonEmpty(response.head, "head", step);
  return {
    head,
    ...(typeof response.sessionId === "string" && response.sessionId !== "" ? { sessionId: response.sessionId } : {}),
    output: record(response.output, step),
  };
};

/** Étape `implement` : l'agent travaille dans le clone, l'hôte ne reçoit que le bundle. */
export const cageImplement = async (execute: CageExecutor, wt: CageWorktree, options: CageAgentOptions): Promise<CageImplementation> => {
  const turn = await cageTurn(execute, wt, options, "loop");
  const parsed = requireTurn(turn, options.step);
  return {
    summary: nonEmpty(parsed.output.summary, "summary", options.step),
    prTitle: nonEmpty(parsed.output.prTitle, "prTitle", options.step),
    head: parsed.head,
    ...(parsed.sessionId === undefined ? {} : { sessionId: parsed.sessionId }),
  };
};

/** Reprise de la session de l'auteur (correction de gate, de review ou de verify), même clone. */
export const cageFix = async (execute: CageExecutor, wt: CageWorktree, options: CageAgentOptions & { readonly sessionId?: string }): Promise<CageTurn> => {
  const turn = await cageTurn(execute, wt, options, "resume");
  const parsed = requireTurn(turn, options.step);
  return {
    text: typeof parsed.output.text === "string" ? parsed.output.text : "",
    head: parsed.head,
    ...(parsed.sessionId === undefined ? {} : { sessionId: parsed.sessionId }),
  };
};

/**
 * Gate mécanique dans une Cage : arbre propre, `just guard`, `just check`, head. `AGENT_GUARD_BASE`
 * est le SHA de base figé (posé par l'Exécuteur), jamais une branche. Sans réseau : le proxy n'est
 * pas démarré. Un `just check` vert sur le même commit propre est réutilisé : la commande de check
 * de la Cage ne relance `just check` que si l'arbre courant diffère de la clé calculée par le
 * Harness (commit + propreté).
 */
export const cageGate = async (execute: CageExecutor, wt: CageWorktree, allowGuardChanges: boolean, step: string, timeoutMs = 45 * 60_000): Promise<Gate> => {
  const cached = readGateCheck(wt);
  const checkCommand =
    cached === undefined
      ? undefined
      : `if [ "$(git rev-parse HEAD)" = ${shq(cached.sha)} ] && [ -z "$(git status --porcelain)" ]; then exit 0; else just check; fi`;
  const response = await call(execute, {
    ...baseRequest(wt, "gate", step),
    allowGuardChanges,
    ...(checkCommand === undefined ? {} : { checkCommand }),
    timeoutMs,
  });
  const dirty = typeof response.dirty === "string" ? response.dirty : "";
  const guard = response.guard;
  const check = response.check;
  if (guard === undefined || check === undefined) throw new Error(`Exécuteur (${step}) : gate sans résultat guard/check`);
  const errors: Array<string> = [];
  if (dirty.trim() !== "") errors.push(`arbre non propre — commite ou ignore :\n${dirty}`);
  let soft = guard.exitCode === 0 ? undefined : softGuardFailure(guard.stderr);
  let lifted = guard.exitCode === 0 ? liftedGuardFindings(guard.stderr) : undefined;
  if (guard.exitCode !== 0) errors.push(`just guard → code ${guard.exitCode}\n${guard.stderr}`);
  const head = nonEmpty(response.head, "head", step);
  const key = gateCheckKey(head, dirty);
  const reuseCheck = cached !== undefined && check.exitCode === 0 && cached.key === key;
  if (check.exitCode !== 0) {
    errors.push(`just check → code ${check.exitCode}\n${check.stderr}`);
    soft = undefined; // un check rouge se corrige d'abord : rien à lever tant qu'il échoue
    lifted = undefined;
    clearGateCheck(wt);
  } else if (dirty.trim() !== "") {
    soft = undefined;
    lifted = undefined;
    clearGateCheck(wt);
  } else if (!reuseCheck) {
    const log = writeGateCheckLog(wt, head, check.exitCode, check.stdout, check.stderr);
    recordGateCheck(wt, { key, sha: head, log });
  }
  const outdatedGuard = allowGuardChanges && soft !== undefined;
  if (outdatedGuard) errors.push(OUTDATED_GUARD_MESSAGE);
  return {
    ok: errors.length === 0,
    stderr: tail(errors.join("\n\n")),
    head,
    ...(soft === undefined ? {} : { soft }),
    ...(lifted === undefined ? {} : { lifted }),
    ...(outdatedGuard ? { outdatedGuard: true } : {}),
  };
};

/** `just mutate` dans la Cage ; recette absente = vert sans exécution. */
export const cageMutate = async (execute: CageExecutor, wt: CageWorktree, allowGuardChanges: boolean, step: string, timeoutMs = 15 * 60_000): Promise<Gate> => {
  const command = "if just --summary 2>/dev/null | tr ' ' '\\n' | grep -qx mutate; then just mutate; else echo AGENT_KIT_MUTATE_ABSENT; fi";
  const response = await call(execute, { ...baseRequest(wt, "exec", step), command, allowGuardChanges, timeoutMs });
  const head = nonEmpty(response.head, "head", step);
  if ((response.stdout ?? "").includes("AGENT_KIT_MUTATE_ABSENT")) return { ok: true, stderr: "", head };
  if (response.exitCode === 0) return { ok: true, stderr: "", head };
  const detail = [String(response.stderr ?? "").trim(), String(response.stdout ?? "").trim()].filter(Boolean).join("\n");
  return { ok: false, stderr: tail(`just mutate → code ${response.exitCode ?? 1}\n${detail}`), head };
};

const INTERRUPTED: ReadonlyArray<number> = [124, 137, 143];

/**
 * `just verify` par la machine DANS la Cage, journal complet dans le dossier de preuves hôte.
 * Même contrat que `core.runVerify` : absent, vert, rouge, interrompu, ou code 69 = environnement
 * (ADR 0023). `ALLOW_GUARD_CHANGES` n'est jamais transmis (une preuve peut vérifier que le guard mord).
 * La recette `verify` tourne toujours ; seul son appel interne `just check` est court-circuité par
 * une enveloppe `just` et un signal d'environnement fournis par le Harness hors worktree quand un
 * `just check` vert existe sur le même commit propre. `verify.log` cite alors le journal d'origine.
 */
export const cageVerifyMachine = async (
  execute: CageExecutor,
  wt: CageWorktree,
  dir: string,
  step: string,
  timeoutMs = VERIFY_TIMEOUT_MS,
): Promise<MachineVerify> => {
  const cached = readGateCheck(wt);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const seconds = String(Math.max(1, Math.round(timeoutMs / 1000)));
  const reuseSetup =
    cached === undefined
      ? []
      : [
          `export AGENT_KIT_CHECK_REUSE_KEY=${shq(cached.key)}`,
          "export AGENT_KIT_CHECK_REUSE_LOG=/run/evidence/check-reuse-origin.log",
          "export AGENT_KIT_CHECK_REUSE_MARKER=/tmp/agent-kit-verify-check-reuse.used",
          'rm -f "$AGENT_KIT_CHECK_REUSE_MARKER"',
          "trap 'rm -f /run/evidence/check-reuse-origin.log' EXIT",
          "mkdir -p /tmp/agent-kit-verify-bin",
          "cat > /tmp/agent-kit-verify-bin/just <<'AGENT_KIT_CHECK_REUSE_WRAPPER'",
          ...CHECK_REUSE_JUST_WRAPPER.trimEnd().split("\n"),
          "AGENT_KIT_CHECK_REUSE_WRAPPER",
          "chmod +x /tmp/agent-kit-verify-bin/just",
          'export AGENT_KIT_REAL_JUST="$(command -v just)"',
          'export PATH="/tmp/agent-kit-verify-bin:$PATH"',
        ];
  const command = [
    "export AGENT_KIT_CAGE=1",
    "export VERIFY_ARTIFACTS_DIR=/run/evidence",
    // Même contrat que `core.runVerify` : la recette du Projet ne reçoit ni la base de gate de
    // l'hôte ni une levée héritée (le dépôt jetable de `verify` a sa propre base `main`).
    'export ALLOW_GUARD_CHANGES=""',
    "unset AGENT_GUARD_BASE AGENT_GUARD_PROTECTED_EXTRA",
    ...reuseSetup,
    "if just --summary 2>/dev/null | tr ' ' '\\n' | grep -qx verify; then",
    `  timeout -k 30 ${seconds} just verify > /run/evidence/${VERIFY_LOG} 2>&1`,
    "  status=$?",
    // Le dossier `scratch/` est le dépôt jetable du test du guard : jamais une preuve, et ses
    // liens symboliques font refuser la récolte (les recettes antérieures au nettoyage le laissaient).
    "  rm -rf /run/evidence/scratch",
    ...(cached === undefined
      ? []
      : [
          '  if [ -f "$AGENT_KIT_CHECK_REUSE_MARKER" ]; then echo AGENT_KIT_VERIFY_CHECK_REUSED; rm -f "$AGENT_KIT_CHECK_REUSE_MARKER"; fi',
        ]),
    "  exit $status",
    "else",
    `  echo '[runVerify] recette verify absente' > /run/evidence/${VERIFY_LOG}`,
    "  echo AGENT_KIT_VERIFY_ABSENT",
    "fi",
  ].join("\n");
  let seedDir: string | undefined;
  if (cached !== undefined) {
    mkdirSync(wt.artifacts, { recursive: true });
    seedDir = mkdtempSync(join(wt.artifacts, "reuse-seed-"));
    writeFileSync(join(seedDir, "check-reuse-origin.log"), readFileSync(cached.log, "utf8"));
  }
  let response: CageResponse;
  try {
    response = await call(execute, {
      ...baseRequest(wt, "exec", step),
      command,
      timeoutMs: timeoutMs + 120_000,
      evidence: { paths: ["."], merge: true },
      evidenceOut: dir,
      ...(seedDir === undefined ? {} : { evidenceSeed: seedDir }),
    });
  } finally {
    if (seedDir !== undefined) rmSync(seedDir, { recursive: true, force: true });
  }
  const sha = nonEmpty(response.head, "head", step);
  const stdout = response.stdout ?? "";
  if (stdout.includes("AGENT_KIT_VERIFY_ABSENT")) {
    return { outcome: "absent", code: 0, log: "", tail: "", sha };
  }
  const log = join(dir, VERIFY_LOG);
  const code = typeof response.exitCode === "number" ? response.exitCode : 1;
  let text = existsSync(log) ? readFileSync(log, "utf8") : "";
  if (text.trim() === "") {
    text = `[runVerify] just verify → code ${code} (sortie vide)\n`; // un journal vide n'est pas une preuve
  }
  if (
    cached !== undefined &&
    stdout.includes("AGENT_KIT_VERIFY_CHECK_REUSED") &&
    !text.includes(`journal d'origine : ${cached.log}`)
  ) {
    const original = readFileSync(cached.log, "utf8");
    const citation = checkReuseCitation(cached.log, sha, original);
    text = `${text}${text.endsWith("\n") ? "" : "\n"}${citation}`;
  }
  writeFileSync(log, text);
  const outcome: MachineOutcome =
    code === 0 ? "pass" : code === VERIFY_ENV_EXIT_CODE ? "env" : INTERRUPTED.includes(code) ? "interrupted" : "fail";
  return { outcome, code, log, tail: tail(text, 6_000), sha };
};

/** Chemin `/run/evidence/…` rendu à l'hôte, sous le dossier de preuves ; rien hors de ce dossier. */
const hostArtifact = (path: unknown, dir: string): unknown => {
  if (typeof path !== "string" || !path.startsWith("/run/evidence")) return path;
  const rest = path === "/run/evidence" ? "" : path.slice("/run/evidence/".length);
  const target = resolve(dir, rest);
  if (target !== dir && !target.startsWith(`${dir}${sep}`)) return path;
  return rest === "" ? dir : target;
};

const mapProof = (output: Record<string, unknown>, dir: string, head: string): Proof & { readonly head: string } => {
  const artifacts = Array.isArray(output.artifacts) ? output.artifacts.map((a) => hostArtifact(a, dir)) : [];
  const defects = Array.isArray(output.defects)
    ? output.defects.map((d) => {
        if (typeof d !== "object" || d === null || Array.isArray(d)) return d;
        const defect = d as Record<string, unknown>;
        return { ...defect, artifact: hostArtifact(defect.artifact, dir) };
      })
    : undefined;
  return {
    ...(output as unknown as Proof),
    artifacts: artifacts as ReadonlyArray<string>,
    ...(defects === undefined ? {} : { defects: defects as Proof["defects"] }),
    head,
  };
};

/**
 * Vérificateur frais dans la Cage : il lit le journal machine (`verify.log`) seedé dans
 * `/run/evidence`, écrit son plan et ses sondes au même endroit, et rend un verdict typé. Les
 * chemins d'artefacts rendus sont traduits vers le dossier de preuves hôte après récolte.
 */
export const cageVerify = async (
  execute: CageExecutor,
  wt: CageWorktree,
  options: CageAgentOptions & { readonly dir: string },
): Promise<Proof & { readonly head: string }> => {
  mkdirSync(options.dir, { recursive: true });
  const turn = await cageTurn(
    execute,
    wt,
    { ...options, evidenceSeed: options.dir, evidenceOut: options.dir, timeoutMs: options.timeoutMs ?? 60 * 60_000 },
    "loop",
  );
  const parsed = requireTurn(turn, options.step);
  return mapProof(parsed.output, options.dir, parsed.head);
};

/** Reviewer frais dans la Cage (lecture seule) : le workflow restaure ensuite le clone. */
export const cageReview = async (execute: CageExecutor, wt: CageWorktree, options: CageAgentOptions): Promise<CageReview> => {
  const turn = await cageTurn(execute, wt, { ...options, timeoutMs: options.timeoutMs ?? 45 * 60_000 }, "loop");
  const parsed = requireTurn(turn, options.step);
  return {
    ...(parsed.output as unknown as Review),
    head: parsed.head,
    ...(parsed.sessionId === undefined ? {} : { sessionId: parsed.sessionId }),
  };
};

/**
 * Analyse `blast-radius` dans la Cage (lecture seule) : même contrat qu'un reviewer, mais le verdict
 * est le fait unique qui rend le changement sûr, son niveau de preuve et son angle mort.
 */
export const cageBlast = async (
  execute: CageExecutor,
  wt: CageWorktree,
  options: CageAgentOptions,
): Promise<BlastVerdict & { readonly head: string; readonly sessionId?: string }> => {
  const turn = await cageTurn(execute, wt, { ...options, timeoutMs: options.timeoutMs ?? 20 * 60_000 }, "loop");
  const parsed = requireTurn(turn, options.step);
  const level = parsed.output.proofLevel;
  if (level !== 1 && level !== 2 && level !== 3 && level !== 4 && level !== 5) {
    throw new Error(`Exécuteur (${options.step}) : proofLevel invalide (${String(level)})`);
  }
  return {
    fact: nonEmpty(parsed.output.fact, "fact", options.step),
    proofLevel: level,
    unproven: typeof parsed.output.unproven === "string" ? parsed.output.unproven : "",
    head: parsed.head,
    ...(parsed.sessionId === undefined ? {} : { sessionId: parsed.sessionId }),
  };
};

/**
 * Diff des preuves EXISTANTES, calculé DANS la Cage (jamais `git` dans l'arbre de l'agent). Le
 * filtrage et la troncature restent le même code pur que `core.modifiedProofDiff`.
 */
export const cageProofDiff = async (execute: CageExecutor, wt: CageWorktree, from: string, to: string, step: string): Promise<string> => {
  if (!SHA.test(from) || !SHA.test(to)) {
    throw new Error(`diff des preuves refusé : SHA attendu invalide (${JSON.stringify(from)}, ${JSON.stringify(to)})`);
  }
  const range = shq(`${from}..${to}`);
  const gitDiff = async (label: string, command: string): Promise<string> => {
    const response = await call(execute, { ...baseRequest(wt, "exec", label), command });
    if (response.exitCode !== 0) {
      const code = typeof response.exitCode === "number" ? response.exitCode : "absent";
      throw new Error(`Exécuteur (${label}) : git diff → code ${code}\n${tail(`${response.stderr ?? ""}${response.stdout ?? ""}`, 1_000)}`);
    }
    return response.stdout ?? "";
  };
  const numstat = await gitDiff(`${step}/numstat`, `git diff --numstat --no-renames --diff-filter=M ${range}`);
  const files = modifiedProofFiles(numstat);
  if (files.length === 0) return "";
  const text = await gitDiff(`${step}/diff`, `git diff --no-renames ${range} -- ${files.map((f) => shq(f)).join(" ")}`);
  return text.length > MAX_AUDIT_DIFF ? `${text.slice(0, MAX_AUDIT_DIFF)}\n… (diff tronqué)` : text;
};

/**
 * Diff de la review `from..to` et grille de design au SHA `to`, lus DANS la Cage par `git`
 * (aucune commande du Projet sur l'hôte). Le plafond est signalé pour le fail-closed de `mergeReview`.
 */
export const cageCitationEvidence = async (
  execute: CageExecutor,
  wt: CageWorktree,
  from: string,
  to: string,
  step: string,
): Promise<CitationEvidence> => {
  if (!SHA.test(from) || !SHA.test(to)) {
    throw new Error(`preuve de review refusée : SHA attendu invalide (${JSON.stringify(from)}, ${JSON.stringify(to)})`);
  }
  const git = async (label: string, command: string, description: string): Promise<CageResponse> => {
    const response = await call(execute, { ...baseRequest(wt, "exec", label), command });
    if (response.exitCode !== 0) {
      const code = typeof response.exitCode === "number" ? response.exitCode : "absent";
      throw new Error(`Exécuteur (${label}) : ${description} → code ${code}\n${tail(`${response.stderr ?? ""}${response.stdout ?? ""}`, 1_000)}`);
    }
    return response;
  };
  const diff = (await git(`${step}/diff`, `git diff --no-ext-diff --no-renames ${shq(`${from}..${to}`)}`, "git diff")).stdout ?? "";
  const diffTruncated = diff.length > MAX_REVIEW_DIFF;
  let designGrid: string | undefined;
  try {
    designGrid = (await git(`${step}/design-grid`, `git show ${shq(`${to}:${DESIGN_REVIEW_FILE}`)}`, "git show")).stdout ?? "";
  } catch {
    designGrid = undefined; // grille absente : la citation design sera « non prouvée » en aval
  }
  return {
    diff: diffTruncated ? diff.slice(0, MAX_REVIEW_DIFF) : diff,
    ...(diffTruncated ? { diffTruncated: true } : {}),
    ...(designGrid === undefined ? {} : { designGrid }),
  };
};

/** Fichiers du diff `base..head`, lus DANS la Cage (jamais git dans l'arbre de l'agent sur l'hôte). */
export const cageChangedFiles = async (execute: CageExecutor, wt: CageWorktree, base: string, head: string, step: string): Promise<ReadonlyArray<string>> => {
  if (!SHA.test(base) || !SHA.test(head)) {
    throw new Error(`fichiers du diff refusés : SHA attendu invalide (${JSON.stringify(base)}, ${JSON.stringify(head)})`);
  }
  const response = await call(execute, {
    ...baseRequest(wt, "exec", step),
    command: `git diff --name-only --no-renames ${shq(base)}..${shq(head)}`,
  });
  if (response.exitCode !== 0) {
    throw new Error(`Exécuteur (${step}) : git diff --name-only → code ${response.exitCode ?? "absent"}\n${tail(`${response.stderr ?? ""}${response.stdout ?? ""}`, 1_000)}`);
  }
  return (response.stdout ?? "").split("\n").map((line) => line.trim()).filter((line) => line !== "");
};

/** Recette `shots` : nom de recette nu transformé en `just <recette>`, commande `just …` gardée. */
export const shotsCommand = (run: string): string => (/^\s*just(?:\s|$)/.test(run) ? run.trim() : `just ${run.trim()}`);

export interface CageShotsResult {
  readonly ok: boolean;
  /** Dossier hôte des captures (`<dir>/shots/*.png`). */
  readonly dir: string;
  readonly captures: ReadonlyArray<ShotCapture>;
  /** Queue du journal de la recette ; vide si le projet n'en écrit pas. */
  readonly log: string;
}

/**
 * Lance la recette `shots` DANS la Cage (jamais sur l'hôte) et récolte les PNG comme fichiers
 * réguliers. La recette reçoit `SHOTS_DIR=/run/evidence/shots` ; un échec est une donnée (la passe
 * de design est sautée, journalisée), jamais une écriture dans l'arbre de l'agent.
 */
export const cageShots = async (
  execute: CageExecutor,
  wt: CageWorktree,
  options: { readonly step: string; readonly run: string; readonly dir: string; readonly timeoutMs?: number },
): Promise<CageShotsResult> => {
  rmSync(options.dir, { recursive: true, force: true });
  mkdirSync(options.dir, { recursive: true });
  const command = [
    "export SHOTS_DIR=/run/evidence/shots",
    'rm -rf "$SHOTS_DIR"',
    'mkdir -p "$SHOTS_DIR"',
    `(${shotsCommand(options.run)}) > /run/evidence/shots.log 2>&1`,
    "code=$?",
    'echo "AGENT_KIT_SHOTS_EXIT=$code"',
    "exit $code",
  ].join("\n");
  const response = await call(execute, {
    ...baseRequest(wt, "exec", options.step),
    command,
    timeoutMs: options.timeoutMs ?? 30 * 60_000,
    evidence: { paths: ["shots", "shots.log"], merge: true },
    evidenceOut: options.dir,
  });
  const logFile = join(options.dir, "shots.log");
  const log = existsSync(logFile) ? readFileSync(logFile, "utf8") : "";
  return {
    ok: response.exitCode === 0,
    dir: options.dir,
    captures: shotCaptures(options.dir),
    log: tail(log === "" ? `${response.stderr ?? ""}${response.stdout ?? ""}` : log, 4_000),
  };
};

/** Récolte le clone : bundle `base..HEAD` importé dans le dépôt hôte (`refs/agent-kit/…`). */
export const cageHarvest = async (execute: CageExecutor, wt: CageWorktree, step: string): Promise<CageHarvestResult> => {
  const response = await call(execute, { ...baseRequest(wt, "harvest", step) });
  return { head: nonEmpty(response.head, "head", step) };
};

/**
 * Restaure le clone à `expected` si un reviewer y a écrit ou commité (même geste que
 * `core.restoreIfTouched`). Le ref importé est rafraîchi quand HEAD a bougé : la PR ne peut pas
 * pointer sur un commit d'agent hors périmètre.
 */
export const cageRestore = async (execute: CageExecutor, wt: CageWorktree, expected: string, step: string): Promise<Array<string>> => {
  if (!SHA.test(expected)) throw new Error(`restauration refusée : SHA attendu invalide (${JSON.stringify(expected)})`);
  const command = [
    "h=$(git rev-parse HEAD)",
    "n=$(git status --porcelain | wc -l | tr -d ' ')",
    `if [ "$h" = ${shq(expected)} ] && [ "$n" = 0 ]; then`,
    "  echo AGENT_KIT_CLEAN",
    "else",
    `  git reset --quiet --hard ${shq(expected)} && git clean -fdq`,
    '  echo "AGENT_KIT_RESTORED $h $n"',
    "fi",
  ].join("\n");
  const response = await call(execute, { ...baseRequest(wt, "exec", step), command });
  if (response.exitCode !== 0) {
    throw new Error(`Exécuteur (${step}) : restauration échouée (code ${response.exitCode})\n${tail(`${response.stderr ?? ""}${response.stdout ?? ""}`, 1_000)}`);
  }
  const output = (response.stdout ?? "").trim();
  if (output.startsWith("AGENT_KIT_CLEAN")) return [];
  const match = /^AGENT_KIT_RESTORED (\S+) (\d+)$/.exec(output);
  if (match === null || match[1] === undefined || match[2] === undefined) {
    throw new Error(`Exécuteur (${step}) : réponse de restauration illisible (${JSON.stringify(output)})`);
  }
  const [head, count] = [match[1], match[2]];
  if (head !== expected) await cageHarvest(execute, wt, `${step}/harvest`);
  return [`clone modifié (HEAD ${head.slice(0, 8)}, ${count} fichier(s)) : restauré à ${expected.slice(0, 8)}`];
};

/** Résout une ref (branche, `refs/agent-kit/…`) ou un SHA en commit, sans jamais l'interpréter. */
const resolveCommit = async (repo: string, ref: string): Promise<string | undefined> => {
  if (typeof ref !== "string" || ref.trim() === "") return undefined;
  const out = await hostGit(repo, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`], 60_000);
  const sha = out.stdout.trim();
  return out.code === 0 && SHA.test(sha) ? sha : undefined;
};

/**
 * Risque recalculé SUR L'HÔTE, après import du bundle, par le `scripts/risk.mjs` du commit de base
 * (`git show <base>:scripts/risk.mjs`). Le script tourne depuis un arbre de la base (ses dépendances
 * relatives sont celles de la base) et classe l'arbre du HEAD importé : ni le `risk.mjs` de l'agent,
 * ni un `main` déplacé dans son clone ne peuvent l'abaisser. Une ref (`refs/agent-kit/…`) est résolue
 * en SHA avant tout usage ; une base ou une tête introuvable, un script absent ou une sortie
 * illisible rendent `unknown` (donc humain).
 */
export const hostRisk = async (repo: string, base: string, head: string): Promise<BlastRisk> => {
  const baseSha = await resolveCommit(repo, base);
  const headSha = await resolveCommit(repo, head);
  if (baseSha === undefined || headSha === undefined) return "unknown";
  const script = await hostGit(repo, ["show", `${baseSha}:scripts/risk.mjs`], 60_000);
  if (script.code !== 0 || script.stdout.trim() === "") return "unknown";
  const dir = mkdtempSync(join(tmpdir(), "agent-kit-risk-"));
  const baseTree = join(dir, "base");
  const headTree = join(dir, "head");
  const addTree = (tree: string, sha: string) =>
    hostGit(repo, ["worktree", "add", "--detach", "--quiet", tree, sha], 120_000);
  const removeTree = (tree: string) => hostGit(repo, ["worktree", "remove", "--force", tree], 60_000);
  try {
    // Le script tourne depuis l'arbre de la BASE : ses dépendances relatives (le wrapper du kit
    // délègue au modèle du Socle) sont celles du commit de base, jamais celles de l'agent.
    const baseAdded = await addTree(baseTree, baseSha);
    if (baseAdded.code !== 0) return "unknown";
    try {
      const headAdded = await addTree(headTree, headSha);
      if (headAdded.code !== 0) return "unknown";
      try {
        const out = await exec("node", [join(baseTree, "scripts/risk.mjs"), baseSha, "--json"], { cwd: headTree, timeoutMs: 60_000 });
        if (out.code !== 0) return "unknown";
        try {
          const risk = (JSON.parse(out.stdout) as { risk?: unknown }).risk;
          return risk === "low" || risk === "medium" || risk === "high" ? risk : "unknown";
        } catch {
          return "unknown";
        }
      } finally {
        await removeTree(headTree);
      }
    } finally {
      await removeTree(baseTree);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

/**
 * Pousse sur la branche d'une PR le commit importé de la Cage, en fast-forward et sans hook. Le ref
 * importé doit être exactement `expected`, le commit qui a passé la gate.
 */
export const cagePush = async (wt: CageWorktree, branch: string, expected: string): Promise<void> => {
  const head = await resolveCommit(wt.cage.hostRepo, wt.headRef);
  if (head === undefined || head !== expected) {
    throw new Error(`push refusé : le commit importé (${String(head).slice(0, 8)}) n'est pas celui de la gate (${expected.slice(0, 8)})`);
  }
  await hostGitSh(wt.cage.hostRepo, ["push", "--quiet", "origin", `${expected}:refs/heads/${branch}`], 120_000);
};

/** Succès du run : le clone et ses sessions sont supprimés, les preuves restent. */
export const cageFinish = async (execute: CageExecutor, wt: CageWorktree, step: string): Promise<void> => {
  await call(execute, { ...baseRequest(wt, "finish", step) });
};
