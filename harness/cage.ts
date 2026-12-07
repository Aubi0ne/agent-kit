/**
 * Exécuteur vu par le cœur (ADR 0019) : une Cage par phase active, un clone jetable par run.
 *
 * `harness/` ne connaît ni binaire, ni chemin d'Exécuteur : l'adapter fournit un `CageTransport`
 * (contrat JSON sur stdin, réponse sur la dernière ligne de stdout). Ce module construit les
 * requêtes et interprète les réponses. Toute commande qui lit l'arbre de l'agent passe par la Cage ;
 * seules deux opérations hôte restent, et elles ne lisent que des données importées :
 *   - `blastRadius` exécute le `scripts/risk.mjs` du commit de base sur un worktree détaché au HEAD
 *     importé (AC-2) ;
 *   - `proofDiff` lit le diff entre deux commits importés (`git diff`, aucun code du Projet exécuté).
 *
 * Aucune dépendance : TypeScript effaçable uniquement.
 */
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  exec as coreExec,
  modifiedProofDiff,
  softGuardFailure,
  tail,
  type BlastRisk,
  type Exec,
  type Gate,
  type GuardSoft,
  type PullRequestSource,
} from "./core.ts";
import { shq } from "./sandbox.ts";

/** Racine des preuves vues de la Cage : le staging de l'Exécuteur, monté en `/run/evidence`. */
export const CAGE_PROOF_ROOT = "/run/evidence";

/** Contrat de l'Exécuteur, injecté par l'adapter : une requête JSON, une réponse JSON. */
export interface CageTransport {
  call(request: Readonly<Record<string, unknown>>): Promise<Record<string, unknown>>;
}

export interface CageOptions {
  /** Dépôt hôte : source du clone, et lecture des données importées (bundle, risque de base). */
  readonly repo: string;
  readonly runId: string;
  /** Dossier du run : `runDir/clone` est créé par l'Exécuteur. */
  readonly runDir: string;
  readonly branch: string;
  /** SHA de base figé au début du run : jamais un nom de branche. */
  readonly baseSha: string;
  /** Dossier des artefacts du run, hors du clone. */
  readonly artifacts: string;
  readonly image: string;
  /** `provider/modèle#variante`, déjà normalisé par l'adapter. */
  readonly model: string;
  readonly authFile: string;
  readonly policyFile: string;
  readonly memory?: string;
  readonly pidsLimit?: number;
  readonly transport: CageTransport;
}

export interface CageAgentOptions {
  /** Session à reprendre ; absente = nouveau clone/session (`loop`). */
  readonly sessionId?: string;
  /** HEAD attendu quand l'agent ne commite pas (vérificateur, reviewer). */
  readonly expectedHead?: string;
  /** Dossier de preuves hôte à remplir par la récolte (le staging est vide avant chaque Cage). */
  readonly evidenceOut?: string;
  /** `false` pour une phase en lecture seule : ne pas créer ni importer de bundle. */
  readonly bundle?: boolean;
}

export interface CageAgentResult {
  readonly head: string;
  readonly sessionId?: string;
  readonly output: Record<string, unknown>;
}

/** Traduit les chemins d'artefacts vus par la Cage (`/run/evidence/...`) vers le dossier récolté. */
export const mapCageProof = <T extends { readonly artifacts: ReadonlyArray<string> }>(proof: T, hostRoot: string): T => ({
  ...proof,
  artifacts: proof.artifacts.map((path) => {
    if (path === CAGE_PROOF_ROOT) return hostRoot;
    if (path.startsWith(`${CAGE_PROOF_ROOT}/`)) return join(hostRoot, path.slice(CAGE_PROOF_ROOT.length + 1));
    return path;
  }),
});

const STEP = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

/** Sandcastle et Docker n'acceptent que des étiquettes étroites : on normalise le libellé de l'étape. */
export const cageStep = (label: string): string => {
  if (STEP.test(label)) return label;
  const cleaned = label.replace(/[^A-Za-z0-9._-]/g, "-").replace(/^[^A-Za-z0-9]+/, "").slice(0, 64);
  return cleaned === "" ? "step" : cleaned;
};

const asString = (value: unknown): string | undefined => (typeof value === "string" && value !== "" ? value : undefined);
const asNumber = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isFinite(value) ? value : undefined;

/** Erreur rendue par le contrat JSON de l'Exécuteur (`{ok:false,error:{code,message}}`). */
export class CageError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "CageError";
    this.code = code;
  }
}

const responseError = (response: Readonly<Record<string, unknown>>): never => {
  const error = response.error;
  if (typeof error === "object" && error !== null) {
    const record = error as Record<string, unknown>;
    throw new CageError(String(record.code ?? "EEXEC"), String(record.message ?? "Exécuteur en échec"));
  }
  throw new CageError("EEXEC", `Exécuteur en échec : ${tail(JSON.stringify(response), 2_000)}`);
};

export class CageRun {
  readonly options: CageOptions;

  constructor(options: CageOptions) {
    this.options = options;
  }

  /** Même run et même clone, avec le modèle `provider/modèle#variante` d'un autre rôle. */
  withModel(model: string): CageRun {
    return new CageRun({ ...this.options, model });
  }

  /** Dossier des preuves d'une vérification, côté hôte (la Cage écrit dans `CAGE_PROOF_ROOT`). */
  proofDir(label: string): string {
    const dir = join(this.options.artifacts, "verify", cageStep(label));
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    return dir;
  }

  /** Source de la PR : push du commit importé depuis le dépôt hôte, jamais depuis un worktree d'agent. */
  pullRequestSource(head: string): PullRequestSource {
    return { cwd: this.options.repo, branch: this.options.branch, head, artifacts: this.options.artifacts };
  }

  private async exec(label: string, command: string): Promise<Exec> {
    const response = await this.options.transport.call({
      op: "exec",
      runId: this.options.runId,
      step: cageStep(label),
      runDir: this.options.runDir,
      branch: this.options.branch,
      base: this.options.baseSha,
      image: this.options.image,
      command,
    });
    if (response.ok !== true) responseError(response);
    return {
      code: asNumber(response.exitCode) ?? 1,
      stdout: String(response.stdout ?? ""),
      stderr: String(response.stderr ?? ""),
    };
  }

  /**
   * Un tour d'agent dans sa Cage. Le gate vaut `true` : la barrière mécanique est un step séparé
   * (`gate`), comme sur l'hôte, et l'agent ne peut pas la contourner. La Cage est fermée au retour ;
   * un `ask` peut donc suivre sans Cage vivante (AC-3).
   */
  async agent(label: string, prompt: string, options: CageAgentOptions = {}): Promise<CageAgentResult> {
    const resume = options.sessionId !== undefined;
    // Un rejeu de step réutilise le dossier de preuves journalisé : la récolte refuse un dossier
    // non vide, donc la nouvelle Cage part d'un dossier vide.
    if (options.evidenceOut !== undefined) {
      rmSync(options.evidenceOut, { recursive: true, force: true });
      mkdirSync(options.evidenceOut, { recursive: true });
    }
    const response = await this.options.transport.call({
      op: resume ? "resume" : "loop",
      runId: this.options.runId,
      step: cageStep(label),
      repo: this.options.repo,
      runDir: this.options.runDir,
      branch: this.options.branch,
      base: this.options.baseSha,
      image: this.options.image,
      model: this.options.model,
      prompt,
      gateCommand: "true",
      authFile: this.options.authFile,
      policyFile: this.options.policyFile,
      ...(this.options.memory === undefined ? {} : { memory: this.options.memory }),
      ...(this.options.pidsLimit === undefined ? {} : { pidsLimit: this.options.pidsLimit }),
      maxAttempts: 1,
      retain: true,
      ...(resume ? { sessionId: options.sessionId } : {}),
      ...(options.bundle === false ? { bundle: false } : {}),
      ...(options.evidenceOut === undefined
        ? {}
        : { evidenceOut: options.evidenceOut, evidence: { paths: ["."], maxFiles: 500, maxBytes: 32 * 1024 * 1024 } }),
    });
    if (response.ok !== true) responseError(response);
    const output = response.output;
    if (typeof output !== "object" || output === null || Array.isArray(output)) {
      throw new CageError("EOUTPUT", "l'agent n'a pas rendu d'objet JSON dans sa balise <result>");
    }
    const sessionId = asString(response.sessionId) ?? options.sessionId;
    return {
      head: asString(response.head) ?? options.expectedHead ?? "",
      ...(sessionId === undefined ? {} : { sessionId }),
      output: output as Record<string, unknown>,
    };
  }

  /** Gate mécanique dans la Cage : arbre propre, `just guard`, `just check`, SHA de base figé. */
  async gate(label: string, allowGuardChanges: boolean): Promise<Gate> {
    const env = `export AGENT_GUARD_BASE=${shq(this.options.baseSha)};${allowGuardChanges ? " export ALLOW_GUARD_CHANGES=1;" : ""}`;
    const dirty = await this.exec(`${label}/dirty`, "git status --porcelain");
    const head = await this.exec(`${label}/head`, "git rev-parse HEAD");
    const errors: Array<string> = [];
    if (dirty.stdout.trim() !== "") errors.push(`arbre non propre — commite ou ignore :\n${dirty.stdout.trim()}`);
    let soft: GuardSoft | undefined;
    const guard = await this.exec(`${label}/guard`, `${env} just guard`);
    if (guard.code !== 0) {
      errors.push(`just guard → code ${guard.code}\n${guard.stderr}`);
      soft = softGuardFailure(guard.stderr);
    }
    const check = await this.exec(`${label}/check`, `${env} just check`);
    if (check.code !== 0) {
      errors.push(`just check → code ${check.code}\n${check.stderr}`);
      soft = undefined; // un check rouge se corrige d'abord : rien à lever tant qu'il échoue
    }
    if (dirty.stdout.trim() !== "") soft = undefined;
    return {
      ok: errors.length === 0,
      stderr: tail(errors.join("\n\n")),
      head: head.stdout.trim(),
      ...(soft === undefined ? {} : { soft }),
    };
  }

  /** Mutation testing dans la Cage (`just mutate`, optionnel) : absent ⇒ vert sans exécution. */
  async mutate(label: string, allowGuardChanges: boolean): Promise<Gate> {
    const head = await this.head(`${label}/head`);
    const summary = await this.exec(`${label}/recipes`, "just --summary");
    const recipes = summary.code === 0 ? summary.stdout.trim().split(/\s+/).filter(Boolean) : [];
    if (!recipes.includes("mutate")) return { ok: true, stderr: "", head };
    const env = `export AGENT_GUARD_BASE=${shq(this.options.baseSha)};${allowGuardChanges ? " export ALLOW_GUARD_CHANGES=1;" : ""}`;
    const out = await this.exec(`${label}/run`, `${env} just mutate`);
    if (out.code === 0) return { ok: true, stderr: "", head };
    const detail = [out.stderr.trim(), out.stdout.trim()].filter(Boolean).join("\n");
    return { ok: false, stderr: tail(`just mutate → code ${out.code}\n${detail}`), head };
  }

  /** HEAD du clone, lu dans la Cage (aucun git hôte dans l'arbre de l'agent). */
  async head(label: string): Promise<string> {
    const out = await this.exec(`${label}/head`, "git rev-parse HEAD");
    if (out.code !== 0) throw new CageError("EHEAD", `git rev-parse HEAD → ${out.code}\n${tail(out.stderr, 1_000)}`);
    return out.stdout.trim();
  }

  /**
   * Vérificateurs et reviewers n'écrivent pas dans le clone. S'ils l'ont fait, on le remet dans
   * l'état audité **dans la Cage** et on le signale (même contrat que `restoreIfTouched`).
   */
  async restore(label: string, expected: string): Promise<Array<string>> {
    const head = await this.head(`${label}/head`);
    const dirty = await this.exec(`${label}/status`, "git status --porcelain");
    if (head === expected && dirty.stdout.trim() === "") return [];
    const reset = await this.exec(`${label}/reset`, `git reset --quiet --hard ${shq(expected)} && git clean -fdq`);
    if (reset.code !== 0) {
      throw new CageError("ERESTORE", `restauration du clone impossible : ${tail(reset.stderr || reset.stdout, 1_000)}`);
    }
    return [
      `clone modifié (HEAD ${head.slice(0, 8)}, ${dirty.stdout.split("\n").filter(Boolean).length} fichier(s)) : restauré à ${expected.slice(0, 8)}`,
    ];
  }

  /**
   * Rayon d'impact recalculé sur l'hôte, après import du bundle : le `scripts/risk.mjs` du **commit
   * de base** s'exécute sur un worktree détaché au HEAD importé. Un agent qui déplace `main` dans son
   * clone ou modifie `risk.mjs` ne peut donc pas obtenir `low` (AC-2).
   */
  async blastRadius(label: string, head: string): Promise<BlastRisk> {
    const script = await coreExec("git", ["show", `${this.options.baseSha}:scripts/risk.mjs`], {
      cwd: this.options.repo,
      timeoutMs: 60_000,
    });
    if (script.code !== 0) return "unknown";
    const dir = join(this.options.artifacts, "risk", cageStep(label));
    const tree = join(dir, "tree");
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "risk.mjs"), script.stdout);
    const added = await coreExec("git", ["worktree", "add", "--quiet", "--detach", tree, head], {
      cwd: this.options.repo,
      timeoutMs: 60_000,
    });
    if (added.code !== 0) {
      rmSync(dir, { recursive: true, force: true });
      return "unknown";
    }
    try {
      const out = await coreExec("node", [join(dir, "risk.mjs"), this.options.baseSha, "--json"], {
        cwd: tree,
        timeoutMs: 60_000,
      });
      if (out.code !== 0) return "unknown";
      try {
        const risk = (JSON.parse(out.stdout) as { risk?: unknown }).risk;
        return risk === "low" || risk === "medium" || risk === "high" ? risk : "unknown";
      } catch {
        return "unknown";
      }
    } finally {
      await coreExec("git", ["worktree", "remove", "--force", tree], { cwd: this.options.repo, timeoutMs: 60_000 });
      rmSync(dir, { recursive: true, force: true });
    }
  }

  /** Diff des preuves existantes entre deux commits importés, lu sur l'hôte (données seulement). */
  async proofDiff(from: string, to: string): Promise<string> {
    return modifiedProofDiff(this.options.repo, from, to);
  }

  /** Supprime le run et son clone après une PR ouverte (un échec reste balayé par la purge du Home). */
  async cleanup(label: string): Promise<void> {
    const response = await this.options.transport.call({
      op: "cleanup",
      runId: this.options.runId,
      step: cageStep(label),
      runDir: this.options.runDir,
    });
    if (response.ok !== true) responseError(response);
  }
}
