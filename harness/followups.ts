/**
 * Tâches de suivi d'une PR, déclenchées par le tick de `dispatch` : `rework` (check requis en échec),
 * `refresh` (branche en retard sur la base, ADR 0029) et `after-merge` (PR mergée). La décision est
 * pure et testable ; la lecture de la forge et les effets (labels, commentaires, journal, ntfy) sont
 * injectables.
 *
 * Un run n'attend jamais un humain (ADR 0025) : chaque tick relit l'état de la forge et ne relance
 * que ce qu'un changement d'état justifie. L'idempotence de `rework` est la clé (PR, SHA de tête,
 * check) ; celle de `refresh` est (PR, SHA de tête, SHA de base comparée) ; celle d'`after-merge`
 * est le retrait du label `agent:pr-open` (ou `ready-for-human` après une escalade), doublé d'un
 * journal local.
 *
 * Aucune dépendance, aucun import d'adapter : TypeScript effaçable uniquement.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { forgeOf, mergeDecision, parsePrProofFacts, uiFilesTouched } from "./core.ts";
import type { BlastRisk, MergeDecision, MergeDecisionInput, MergeDecisionResult, ProofLevel } from "./core.ts";
import type { PrCapabilities, ShotsCapabilities } from "./capabilities.ts";
import { ntfyHeaders, PRIORITY_LOW } from "./notify.ts";
import { commandRunner, type CommandRunner } from "./tickets.ts";
import {
  emptyFollowupState,
  isPrLinked,
  linkedKey,
  markPrLinked,
  prNumberFromUrl,
  readFollowupState,
  stateDir,
  writeFollowupState,
} from "./followup-state.ts";
import type { FollowupAttempt, FollowupState } from "./followup-state.ts";

export { emptyFollowupState, isPrLinked, linkedKey, markPrLinked, prNumberFromUrl, readFollowupState, writeFollowupState };
export type { FollowupAttempt, FollowupState };
export { mergeDecision };
export type { MergeDecision, MergeDecisionInput, MergeDecisionResult };

export const CHECK_STATES = ["pass", "fail", "pending", "skipping"] as const;
export type CheckState = (typeof CHECK_STATES)[number];

/** Label humain qui désigne la prochaine PR à rafraîchir (ADR 0036). */
export const MERGE_NEXT_LABEL = "merge-next";

/** Check requis d'une PR, tel que la forge le rapporte sur la tête. */
export interface RequiredCheck {
  readonly name: string;
  readonly state: CheckState;
  readonly link?: string;
}

export type Mergeability = "mergeable" | "conflicting" | "unknown";

/** État d'une PR rattachée à une issue qui porte `agent:pr-open`. */
export interface FollowupPr {
  readonly issue: string;
  readonly number: string;
  readonly url: string;
  readonly branch: string;
  readonly base: string;
  readonly head: string;
  readonly merged: boolean;
  /** Date de merge rapportée par la forge (`mergedAt`), quand elle existe. */
  readonly mergedAt?: string;
  readonly closed: boolean;
  /** Issue passée de `agent:pr-open` à `ready-for-human` : seul l'`after-merge` la suit encore. */
  readonly escalated?: boolean;
  /** Issue fermée sur la forge ; seule condition où un `after-merge` manqué se rejoue sans risque. */
  readonly issueClosed?: boolean;
  readonly mergeable: Mergeability;
  /** Checks requis lus sur la tête ; la liste complète est exposée (tous états). */
  readonly checks: ReadonlyArray<RequiredCheck>;
  /** Brouillon de la forge (`isDraft`), si lu. */
  readonly isDraft?: boolean;
  /** Labels de la PR, si lus (veto, levée du guard). */
  readonly labels?: ReadonlyArray<string>;
  /** Corps brut de la PR, si lu (preuve, `## À regarder`, `## Levée de guard`, captures). */
  readonly body?: string;
  /** Fichiers du diff de la PR, si lus (déclenchement de la preuve visuelle UI). */
  readonly files?: ReadonlyArray<string>;
  /** Commits de la base absents de la tête (compare de la forge) ; absent = inconnu, aucun refresh. */
  readonly behindBy?: number;
  /** SHA de pointe de la branche de base résolue par la compare ; entre dans la clé de refresh. */
  readonly baseHead?: string;
}

export interface FollowupSkip {
  readonly issue: string;
  readonly pr: string;
  readonly reason: string;
}

export type FollowupAction =
  | { readonly type: "after-merge"; readonly pr: FollowupPr; readonly key: string }
  | { readonly type: "rework"; readonly pr: FollowupPr; readonly check: RequiredCheck; readonly key: string }
  | { readonly type: "refresh"; readonly pr: FollowupPr; readonly key: string }
  | {
      readonly type: "escalate";
      readonly pr: FollowupPr;
      readonly check: RequiredCheck;
      readonly key: string;
      readonly attempts: ReadonlyArray<FollowupAttempt>;
    }
  | { readonly type: "conflict"; readonly pr: FollowupPr; readonly key: string };

export interface FollowupPlan {
  readonly actions: ReadonlyArray<FollowupAction>;
  readonly skipped: ReadonlyArray<FollowupSkip>;
  /** État à persister : clés traitées et tentatives ajoutées par ce plan. */
  readonly state: FollowupState;
}

export interface FollowupPlanOptions {
  /** Nombre de suivis lançables ce tick (places libres du pool et du plafond machine). */
  readonly slots?: number;
  /** PR dont un rework tourne déjà : jamais deux reworks sur la même PR. */
  readonly activeReworkPrs?: ReadonlyArray<string>;
  /** PR dont un refresh tourne déjà : jamais deux refreshs sur la même PR. */
  readonly activeRefreshPrs?: ReadonlyArray<string>;
  /** Deux corrections automatiques ; le 3e échec du même check passe à un humain (AC-2). */
  readonly maxAttempts?: number;
  /** Horloge du plan ; borne le rejeu et le rattrapage des `after-merge`. */
  readonly now?: Date;
}

export const reworkKey = (pr: FollowupPr, check: RequiredCheck): string =>
  `rework:${pr.number}:${pr.head}:${check.name}`;

export const afterMergeKey = (pr: FollowupPr): string => `after-merge:${pr.number}`;

/** Unique rejeu d'un `after-merge` dont le run n'a pas abouti. */
export const afterMergeRetryKey = (pr: FollowupPr): string => `${afterMergeKey(pr)}:retry`;

const HOUR_MS = 3_600_000;
/** Délai laissé au premier `after-merge` avant de conclure qu'il n'a pas abouti. */
const AFTER_MERGE_RETRY_MS = HOUR_MS;
/** Au-delà, un merge manqué n'est plus rattrapé : l'historique ancien ne se rejoue pas. */
const AFTER_MERGE_CATCH_UP_MS = 14 * 24 * HOUR_MS;

/** Millisecondes depuis le merge ; date absente ou illisible = `undefined`. */
const mergeAge = (mergedAt: string | undefined, now: Date): number | undefined => {
  const at = Date.parse(mergedAt ?? "");
  return Number.isNaN(at) ? undefined : now.getTime() - at;
};

/** Merge de plus de 24 h : son `after-merge` écrit le journal sans envoyer de notification. */
export const isLateMerge = (mergedAt: string | undefined, now: Date = new Date()): boolean =>
  (mergeAge(mergedAt, now) ?? 0) > 24 * HOUR_MS;

export const refreshKey = (pr: FollowupPr): string =>
  `refresh:${pr.number}:${pr.head}:${pr.baseHead ?? ""}`;

export const conflictKey = (pr: FollowupPr): string => `conflict:${pr.number}:${pr.head}`;

export const escalationKey = (pr: FollowupPr, check: RequiredCheck): string =>
  `escalate:${pr.number}:${pr.head}:${check.name}`;

const prNumber = (pr: FollowupPr): number => Number(pr.number);

/**
 * Plan déterministe des tâches de suivi. Un seul rework par PR et par tick, une clé déjà traitée ne
 * repart jamais, et le 3e échec du même check escalade sans run. Un retard sur la base sans check
 * rouge déclenche un refresh (fusion mécanique de la base, ADR 0029) ; un check rouge reste
 * prioritaire, car le rework va changer la tête de toute façon.
 */
export const planFollowups = (
  prs: ReadonlyArray<FollowupPr>,
  state: FollowupState,
  options: FollowupPlanOptions = {},
): FollowupPlan => {
  const handled = new Set(state.handled);
  const attempts = [...state.attempts];
  const actions: Array<FollowupAction> = [];
  const skipped: Array<FollowupSkip> = [];
  const slots = options.slots ?? Number.POSITIVE_INFINITY;
  const activeReworkPrs = options.activeReworkPrs ?? [];
  const activeRefreshPrs = options.activeRefreshPrs ?? [];
  const maxAttempts = options.maxAttempts ?? 2;
  const now = options.now ?? new Date();
  let started = 0;
  const refreshCandidates: Array<{ readonly pr: FollowupPr; readonly key: string; readonly mergeNext: boolean }> = [];

  for (const pr of [...prs].sort((a, b) => prNumber(a) - prNumber(b))) {
    if (pr.merged) {
      const age = mergeAge(pr.mergedAt, now);
      const recent = age !== undefined && age <= AFTER_MERGE_CATCH_UP_MS;
      if (pr.escalated === true && !recent) {
        skipped.push({ issue: pr.issue, pr: pr.number, reason: "merge escaladé trop ancien pour être rattrapé" });
        continue;
      }
      // Un `after-merge` abouti retire le label : une issue fermée encore suivie une heure après le
      // merge prouve un run manqué. Une issue rouverte n'est jamais rejouée, elle serait refermée.
      const missed =
        handled.has(afterMergeKey(pr)) && pr.issueClosed === true && recent && age >= AFTER_MERGE_RETRY_MS;
      const key = missed ? afterMergeRetryKey(pr) : afterMergeKey(pr);
      if (handled.has(key)) {
        skipped.push({ issue: pr.issue, pr: pr.number, reason: "merge déjà journalisé" });
        continue;
      }
      actions.push({ type: "after-merge", pr, key });
      handled.add(key);
      continue;
    }
    if (pr.closed) {
      skipped.push({ issue: pr.issue, pr: pr.number, reason: "PR fermée sans merge" });
      continue;
    }
    if (pr.mergeable === "conflicting") {
      const key = conflictKey(pr);
      if (handled.has(key)) {
        skipped.push({ issue: pr.issue, pr: pr.number, reason: "conflit déjà signalé" });
        continue;
      }
      actions.push({ type: "conflict", pr, key });
      handled.add(key);
      continue;
    }
    const check = pr.checks.find((entry) => entry.state === "fail");
    if (check === undefined) {
      if ((pr.behindBy ?? 0) <= 0 || (pr.baseHead ?? "") === "") {
        skipped.push({ issue: pr.issue, pr: pr.number, reason: "aucun check requis en échec" });
        continue;
      }
      if (activeReworkPrs.includes(pr.number)) {
        skipped.push({ issue: pr.issue, pr: pr.number, reason: "rework déjà en cours" });
        continue;
      }
      if (activeRefreshPrs.includes(pr.number)) {
        skipped.push({ issue: pr.issue, pr: pr.number, reason: "refresh déjà en cours" });
        continue;
      }
      const key = refreshKey(pr);
      if (handled.has(key)) {
        skipped.push({ issue: pr.issue, pr: pr.number, reason: "refresh déjà tenté pour cette tête et cette base" });
        continue;
      }
      const labels = pr.labels;
      if (
        typeof pr.isDraft !== "boolean" ||
        !Array.isArray(labels) ||
        !labels.every((label) => typeof label === "string") ||
        pr.mergeable !== "mergeable"
      ) {
        skipped.push({ issue: pr.issue, pr: pr.number, reason: "état de PR illisible : aucun refresh" });
        continue;
      }
      const mergeNext = labels.includes(MERGE_NEXT_LABEL);
      if (pr.isDraft && !mergeNext) {
        skipped.push({ issue: pr.issue, pr: pr.number, reason: "brouillon sans label merge-next" });
        continue;
      }
      refreshCandidates.push({ pr, key, mergeNext });
      continue;
    }
    if (activeRefreshPrs.includes(pr.number)) {
      skipped.push({ issue: pr.issue, pr: pr.number, reason: "refresh déjà en cours" });
      continue;
    }
    if (activeReworkPrs.includes(pr.number)) {
      skipped.push({ issue: pr.issue, pr: pr.number, reason: "rework déjà en cours" });
      continue;
    }
    const key = reworkKey(pr, check);
    if (handled.has(key) || attempts.some((attempt) => attempt.key === key)) {
      skipped.push({ issue: pr.issue, pr: pr.number, reason: `déjà tenté (${check.name})` });
      continue;
    }
    const prior = attempts.filter((attempt) => attempt.pr === pr.number && attempt.check === check.name);
    if (prior.length >= maxAttempts) {
      const key = escalationKey(pr, check);
      if (handled.has(key)) {
        skipped.push({ issue: pr.issue, pr: pr.number, reason: `escalade déjà signalée (${check.name})` });
        continue;
      }
      actions.push({ type: "escalate", pr, check, key, attempts: prior });
      handled.add(key);
      continue;
    }
    if (started >= slots) {
      skipped.push({ issue: pr.issue, pr: pr.number, reason: "aucune place pour un rework (rework prioritaire)" });
      continue;
    }
    actions.push({ type: "rework", pr, check, key });
    handled.add(key);
    attempts.push({ key, pr: pr.number, check: check.name, head: pr.head });
    started++;
  }
  const orderedCandidates = [...refreshCandidates].sort((a, b) => {
    if (a.mergeNext !== b.mergeNext) return a.mergeNext ? -1 : 1;
    return prNumber(a.pr) - prNumber(b.pr);
  });
  const candidate = orderedCandidates[0];
  if (candidate !== undefined) {
    if (started >= slots) {
      skipped.push({ issue: candidate.pr.issue, pr: candidate.pr.number, reason: "aucune place pour un refresh" });
    } else {
      actions.push({ type: "refresh", pr: candidate.pr, key: candidate.key });
      handled.add(candidate.key);
      started++;
    }
    for (const other of orderedCandidates.slice(1)) {
      skipped.push({
        issue: other.pr.issue,
        pr: other.pr.number,
        reason: "refresh unique par tick : une autre PR est prioritaire",
      });
    }
  }
  return { actions, skipped, state: { attempts, handled: [...handled] } };
};

const shortSha = (sha: string): string => sha.slice(0, 8);

/** Commentaire d'escalade : nomme le check et les deux essais automatiques (AC-2). */
export const escalationComment = (
  action: Extract<FollowupAction, { readonly type: "escalate" }>,
): string =>
  [
    `rework : le check requis « ${action.check.name} » a encore échoué après ${action.attempts.length} tentative(s) automatique(s) (${action.attempts.map((attempt) => shortSha(attempt.head)).join(", ")}).`,
    "Passage à un humain : le check et les essais sont nommés ci-dessus, la PR reste ouverte.",
  ].join("\n");

/** Commentaire de conflit : nomme la branche à rebaser, sans jamais rebaser (AC-3). */
export const conflictComment = (action: Extract<FollowupAction, { readonly type: "conflict" }>): string =>
  [
    `rework : conflit avec la base « ${action.pr.base} » sur la branche « ${action.pr.branch} ».`,
    `Rebaser la branche sur ${action.pr.base} puis remettre l'issue en ready-for-agent. Aucun rebase automatique, aucun changement de base, aucun force-push.`,
  ].join("\n");

/** Message de notification d'after-merge (AC-4). */
export const mergeMessage = (next: string | undefined): string =>
  next === undefined || next.trim() === ""
    ? "mergé, rien de prêt"
    : `mergé, prochain ticket prêt : ${next.trim()}`;

// ── Lecture de la forge ───────────────────────────────────────────────────────

export interface GithubFollowupOptions {
  /** `owner/repo` de la forge. */
  readonly slug: string;
  /** Label d'issue qui déclenche le suivi ; `agent:pr-open` par défaut. */
  readonly prOpenLabel?: string;
  readonly run?: CommandRunner;
}

const issueNumber = (ref: string): string => {
  const number = /^(?:#|https?:\/\/.+\/issues\/)?(\d+)$/.exec(ref.trim())?.[1];
  if (number === undefined) throw new Error(`référence d'issue invalide : ${ref} (attendu #N)`);
  return number;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const records = (raw: unknown, what: string): Array<Record<string, unknown>> => {
  if (!Array.isArray(raw) || !raw.every(isRecord)) throw new Error(`${what} : tableau JSON attendu`);
  return raw;
};

const json = (stdout: string, what: string): unknown => {
  try {
    return JSON.parse(stdout) as unknown;
  } catch {
    throw new Error(`${what} : réponse JSON illisible`);
  }
};

const checkState = (bucket: unknown, state: unknown): CheckState => {
  const value = String(bucket ?? state ?? "").toLowerCase();
  if (value === "pass" || value === "success") return "pass";
  if (value === "skipping" || value === "skipped" || value === "neutral") return "skipping";
  if (value === "pending" || value === "queued" || value === "in_progress") return "pending";
  return "fail";
};

const mergeability = (raw: unknown): Mergeability => {
  const value = String(raw ?? "").toUpperCase();
  if (value === "MERGEABLE") return "mergeable";
  if (value === "CONFLICTING") return "conflicting";
  return "unknown";
};

/** Label posé par `reportHuman` à la place de `agent:pr-open`. */
const ESCALATED_LABEL = "ready-for-human";

/**
 * Lit les PR des issues qui portent `agent:pr-open` : état, tête, mergeabilité et checks requis.
 * Une issue fermée qui porte `ready-for-human` ne rend que sa PR mergée : l'escalade retire
 * `agent:pr-open`, mais le merge humain qui suit doit encore déclencher `after-merge`.
 * `gh pr checks` sort non zéro quand un check échoue mais écrit quand même son JSON : on le lit.
 */
export const readGithubFollowups = async (
  repo: string,
  options: GithubFollowupOptions,
): Promise<ReadonlyArray<FollowupPr>> => {
  const run = options.run ?? commandRunner;
  const label = options.prOpenLabel ?? "agent:pr-open";
  const gh = async (args: ReadonlyArray<string>): Promise<string> => {
    const result = await run("gh", args, repo);
    if (result.code !== 0) throw new Error(`gh ${args.join(" ")} → ${result.code}\n${result.stderr}`);
    return result.stdout;
  };

  const issues = records(
    json(
      await gh([
        "issue",
        "list",
        "--repo",
        options.slug,
        "--state",
        "all",
        "--label",
        label,
        "--json",
        "number,state",
      ]),
      "issues",
    ),
    "issues",
  );
  const labeled = new Set(issues.map((issue) => String(issue.number)));
  const closedIssues = new Set(
    issues.filter((issue) => String(issue.state ?? "").toUpperCase() === "CLOSED").map((issue) => String(issue.number)),
  );
  const escalatedIssues = new Set(
    records(
      json(
        await gh([
          "issue",
          "list",
          "--repo",
          options.slug,
          "--state",
          "closed",
          "--label",
          ESCALATED_LABEL,
          "--limit",
          "100",
          "--json",
          "number",
        ]),
        "issues escaladées",
      ),
      "issues escaladées",
    )
      .map((issue) => String(issue.number))
      .filter((number) => !labeled.has(number)),
  );
  const prs = records(
    json(
      await gh([
        "pr",
        "list",
        "--repo",
        options.slug,
        "--state",
        "all",
        "--limit",
        "100",
        "--json",
        "number,url,headRefName,headRefOid,baseRefName,state,mergedAt,mergeable,closingIssuesReferences,isDraft,labels,body,files",
      ]),
      "PR",
    ),
    "PR",
  );

  const labelNames = (raw: unknown): ReadonlyArray<string> => {
    if (!Array.isArray(raw)) return [];
    const names: Array<string> = [];
    for (const entry of raw) {
      const name =
        typeof entry === "string"
          ? entry.trim()
          : isRecord(entry) && typeof entry.name === "string"
            ? entry.name.trim()
            : "";
      if (name !== "" && !names.includes(name)) names.push(name);
    }
    return names;
  };
  const filePaths = (raw: unknown): ReadonlyArray<string> =>
    parseMergeFiles(raw);

  const facts: Array<FollowupPr> = [];
  for (const pr of prs) {
    const refs = Array.isArray(pr.closingIssuesReferences) ? pr.closingIssuesReferences : [];
    const state = String(pr.state ?? "").toUpperCase();
    const merged = state === "MERGED" || String(pr.mergedAt ?? "") !== "";
    const numbers = refs.filter(isRecord).map((ref) => String(ref.number ?? ""));
    const issue =
      numbers.find((number) => labeled.has(number)) ??
      (merged ? numbers.find((number) => escalatedIssues.has(number)) : undefined);
    if (issue === undefined) continue;
    const escalated = escalatedIssues.has(issue);
    const closed = state === "CLOSED";
    let checks: ReadonlyArray<RequiredCheck> = [];
    let checksReadable = true;
    if (!merged && !closed) {
      const result = await run(
        "gh",
        ["pr", "checks", String(pr.url), "--required", "--json", "name,state,bucket,link"],
        repo,
      );
      const raw = result.stdout.trim();
      if (raw.startsWith("[")) {
        checks = records(json(raw, "checks"), "checks")
          .map((check) => ({
            name: String(check.name ?? ""),
            state: checkState(check.bucket, check.state),
            ...(typeof check.link === "string" && check.link.trim() !== "" ? { link: check.link.trim() } : {}),
          }))
          .filter((check) => check.name !== "");
      } else {
        // Sans check, `gh` sort en code 1, stdout vide et ce message : liste vide, pas une erreur.
        checksReadable = /^no (required )?checks reported\b/m.test(result.stderr);
      }
    }
    // Retard sur la base (ADR 0029) : compare de la branche de base (résolue à l'appel, jamais un
    // SHA de liste possiblement figé) à la tête — best-effort, et seulement quand elle peut servir :
    // ni conflit, ni check rouge (le rework ou le conflit partent avant le refresh). Un retard
    // inconnu ne doit ni perdre la PR ni déclencher un refresh à l'aveugle. La clé porte la pointe
    // de base de la réponse (`base_commit.sha`) : quand la base avance, elle change et un nouveau
    // refresh redevient lançable sur la même tête.
    let behindBy: number | undefined;
    let baseHead: string | undefined;
    const headOid = String(pr.headRefOid ?? "");
    const baseName = String(pr.baseRefName ?? "");
    const mergeableValue = mergeability(pr.mergeable);
    if (
      !merged &&
      !closed &&
      checksReadable &&
      mergeableValue === "mergeable" &&
      !checks.some((check) => check.state === "fail") &&
      baseName !== "" &&
      headOid !== ""
    ) {
      const compared = await run("gh", ["api", `repos/${options.slug}/compare/${baseName}...${headOid}`], repo);
      if (compared.code === 0) {
        try {
          const parsed = JSON.parse(compared.stdout) as {
            behind_by?: unknown;
            base_commit?: { sha?: unknown };
          };
          if (typeof parsed.behind_by === "number") {
            behindBy = parsed.behind_by;
            const baseCommit = parsed.base_commit?.sha;
            if (typeof baseCommit === "string" && baseCommit !== "") baseHead = baseCommit;
          }
        } catch {
          // Réponse illisible : le retard reste inconnu, aucun refresh ne partira.
        }
      }
    }
    facts.push({
      issue: `#${issue}`,
      number: String(pr.number),
      url: String(pr.url ?? ""),
      branch: String(pr.headRefName ?? ""),
      base: String(pr.baseRefName ?? ""),
      head: String(pr.headRefOid ?? ""),
      merged,
      ...(typeof pr.mergedAt === "string" && pr.mergedAt.trim() !== "" ? { mergedAt: pr.mergedAt } : {}),
      closed,
      ...(escalated ? { escalated } : {}),
      issueClosed: escalated || closedIssues.has(issue),
      mergeable: mergeableValue,
      checks,
      ...(typeof pr.isDraft === "boolean" ? { isDraft: pr.isDraft } : {}),
      ...(Array.isArray(pr.labels) ? { labels: labelNames(pr.labels) } : {}),
      body: typeof pr.body === "string" ? pr.body : "",
      files: filePaths(pr.files),
      ...(behindBy === undefined ? {} : { behindBy }),
      ...(baseHead === undefined ? {} : { baseHead }),
    });
  }
  return facts;
};

/** Lit les suivis d'une forge : GitHub seulement pour l'instant (le reste ne déclenche rien). */
export const readFollowups = async (
  repo: string,
  remote: string,
  prOpenLabel = "agent:pr-open",
  options: { readonly run?: CommandRunner } = {},
): Promise<ReadonlyArray<FollowupPr>> => {
  const forge = forgeOf(remote);
  if (forge?.kind !== "github") return [];
  return readGithubFollowups(repo, { slug: forge.slug, prOpenLabel, ...options });
};

/** Mergeabilité d'une PR relue au démarrage d'un rework ; une lecture impossible n'empêche rien. */
export const prMergeability = async (
  repo: string,
  remote: string,
  url: string,
  options: { readonly run?: CommandRunner } = {},
): Promise<Mergeability> => {
  const forge = forgeOf(remote);
  if (forge?.kind !== "github") return "unknown";
  const run = options.run ?? commandRunner;
  const result = await run("gh", ["pr", "view", url, "--json", "mergeable"], repo);
  if (result.code !== 0) return "unknown";
  try {
    return mergeability((JSON.parse(result.stdout) as { mergeable?: unknown }).mergeable);
  } catch {
    return "unknown";
  }
};

/** Borne du journal de CI joint au brief d'un rework sandboxé. */
export const MAX_CHECK_LOG = 20_000;

/**
 * Journal d'un check GitHub Actions en échec, lu par l'hôte : la Cage n'a ni `gh` ni accès à la
 * forge. Un lien d'un autre service ou une lecture impossible rend `""` : l'agent reproduit alors.
 */
export const failedCheckLog = async (
  repo: string,
  link: string | undefined,
  options: { readonly run?: CommandRunner } = {},
): Promise<string> => {
  const match = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/actions\/runs\/(\d+)\/job\/(\d+)/.exec(link ?? "");
  if (match === null) return "";
  const run = options.run ?? commandRunner;
  const result = await run("gh", ["run", "view", match[2] ?? "", "--repo", match[1] ?? "", "--job", match[3] ?? "", "--log-failed"], repo);
  return result.code === 0 ? result.stdout.trim().slice(-MAX_CHECK_LOG) : "";
};

/** État d'une PR pour le reaper de suivis : toute lecture impossible rend `unknown` (aucun reap). */
export type ReapPrState = "merged" | "closed" | "open" | "unknown";

/** Un run de suivi (`refresh`/`rework`) lu en statut `paused`, résumé pour le reaper. */
export interface PausedFollowupRun {
  readonly runId: string;
  readonly workflow: string;
  readonly project?: string;
  readonly pr?: string;
  /** Dernière étape du run en échec : le run est figé sur cet échec, pas en attente d'un humain. */
  readonly lastStepFailed: boolean;
  readonly updatedAt?: string;
}

/** Un run que le tick doit annuler avant de compter les places (voir `planReapFollowups`). */
export interface ReapCandidate {
  readonly runId: string;
  readonly workflow: string;
  readonly pr: string;
  readonly reason: string;
}

const prLifecycle = (state: unknown, mergedAt: unknown): ReapPrState => {
  if (typeof mergedAt === "string" && mergedAt.trim() !== "") return "merged";
  const value = String(state ?? "").toUpperCase();
  if (value === "MERGED") return "merged";
  if (value === "CLOSED") return "closed";
  if (value === "OPEN") return "open";
  return "unknown";
};

/**
 * État d'une PR relue pour le reaper ; illisible ou hors GitHub = `unknown`, jamais un reap.
 * (GitHub seulement pour l'instant, comme `readFollowups`.)
 */
export const prLifecycleState = async (
  repo: string,
  remote: string,
  number: string,
  options: { readonly run?: CommandRunner } = {},
): Promise<ReapPrState> => {
  const forge = forgeOf(remote);
  if (forge?.kind !== "github") return "unknown";
  const run = options.run ?? commandRunner;
  const result = await run(
    "gh",
    ["pr", "view", number, "--repo", forge.slug, "--json", "state,mergedAt"],
    repo,
  );
  if (result.code !== 0) return "unknown";
  try {
    const parsed: unknown = JSON.parse(result.stdout);
    if (!isRecord(parsed)) return "unknown";
    return prLifecycle(parsed.state, parsed.mergedAt);
  } catch {
    return "unknown";
  }
};

export const REAP_GRACE_MS = 15 * 60_000;
export const REAP_MAX_PER_TICK = 3;

/**
 * Décide les annulations de runs de suivi figés en pause sur un échec alors que leur PR est close
 * (mergée ou fermée) : sans cela, un `refresh` dont la branche a disparu après merge reste en
 * `paused` indéfiniment et tient une place du pool et du WIP (incident du 2026-12-12, ~64 h).
 * Décision pure et fermée par défaut : seuls `refresh`/`rework` en pause, dernière étape en échec,
 * pause plus ancienne que la grâce, PR confirmée `merged`/`closed` — un état inconnu ou illisible
 * garde le run. Plafond par tick, ordre d'entrée conservé.
 */
export const planReapFollowups = (
  runs: ReadonlyArray<PausedFollowupRun>,
  prStates: Readonly<Record<string, ReapPrState>>,
  now: string,
  options: { readonly graceMs?: number; readonly max?: number } = {},
): ReadonlyArray<ReapCandidate> => {
  const graceMs = options.graceMs ?? REAP_GRACE_MS;
  const max = options.max ?? REAP_MAX_PER_TICK;
  const nowMs = Date.parse(now);
  const out: Array<ReapCandidate> = [];
  for (const run of runs) {
    if (out.length >= max) break;
    if (run.workflow !== "refresh" && run.workflow !== "rework") continue;
    if (!run.lastStepFailed || run.project === undefined || run.pr === undefined) continue;
    const state = prStates[`${run.project ?? ""}:${run.pr}`];
    if (state !== "merged" && state !== "closed") continue;
    const updatedMs = run.updatedAt === undefined ? Number.NaN : Date.parse(run.updatedAt);
    if (!Number.isFinite(updatedMs) || !Number.isFinite(nowMs) || nowMs - updatedMs < graceMs) continue;
    out.push({
      runId: run.runId,
      workflow: run.workflow,
      pr: run.pr,
      reason: `PR #${run.pr} ${state} : run ${run.workflow} paused en échec depuis ${run.updatedAt}`,
    });
  }
  return out;
};

// ── Mémoire locale et effets ──────────────────────────────────────────────────

const ghWrite = async (
  repo: string,
  args: ReadonlyArray<string>,
  run: CommandRunner,
): Promise<void> => {
  const result = await run("gh", args, repo);
  if (result.code !== 0) throw new Error(`gh ${args.join(" ")} → ${result.code}\n${result.stderr}`);
};

/** Passe l'issue à un humain : label `ready-for-human`, retrait de `agent:pr-open`, commentaire. */
export const reportHuman = async (
  repo: string,
  remote: string,
  prOpenLabel: string,
  report: { readonly issue: string; readonly comment: string },
  options: { readonly run?: CommandRunner } = {},
): Promise<void> => {
  const forge = forgeOf(remote);
  if (forge?.kind !== "github") return;
  const run = options.run ?? commandRunner;
  const number = issueNumber(report.issue);
  await ghWrite(
    repo,
    [
      "issue",
      "edit",
      number,
      "--repo",
      forge.slug,
      "--add-label",
      "ready-for-human",
      "--remove-label",
      prOpenLabel,
    ],
    run,
  );
  await ghWrite(repo, ["issue", "comment", number, "--repo", forge.slug, "--body", report.comment], run);
};

/** Commente une issue (journal du rework publié), sans changer ses labels. */
export const commentIssue = async (
  repo: string,
  remote: string,
  issue: string,
  body: string,
  options: { readonly run?: CommandRunner } = {},
): Promise<void> => {
  const forge = forgeOf(remote);
  if (forge?.kind !== "github") return;
  const run = options.run ?? commandRunner;
  await ghWrite(repo, ["issue", "comment", issueNumber(issue), "--repo", forge.slug, "--body", body], run);
};

/** Ferme l'issue d'une PR mergée si elle est encore ouverte, puis retire `agent:pr-open` (AC-4). */
export const closeMergedIssue = async (
  repo: string,
  remote: string,
  issue: string,
  prOpenLabel: string,
  options: { readonly run?: CommandRunner } = {},
): Promise<{ readonly closed: boolean }> => {
  const forge = forgeOf(remote);
  if (forge?.kind !== "github") return { closed: false };
  const run = options.run ?? commandRunner;
  const number = issueNumber(issue);
  const view = await run("gh", ["issue", "view", number, "--repo", forge.slug, "--json", "state,labels"], repo);
  const facts = view.code === 0 ? (JSON.parse(view.stdout) as { state?: unknown; labels?: unknown }) : {};
  const state = String(facts.state ?? "").toUpperCase();
  // `gh` refuse de retirer un label absent du dépôt : `ready-for-human` ne part que s'il est porté.
  const escalated =
    Array.isArray(facts.labels) && facts.labels.some((label) => isRecord(label) && label.name === ESCALATED_LABEL);
  let closed = false;
  if (state === "OPEN") {
    await ghWrite(repo, ["issue", "close", number, "--repo", forge.slug, "--reason", "completed"], run);
    closed = true;
  }
  const labels = escalated ? `${prOpenLabel},${ESCALATED_LABEL}` : prOpenLabel;
  await ghWrite(repo, ["issue", "edit", number, "--repo", forge.slug, "--remove-label", labels], run);
  return { closed };
};

export type MergeMode = "auto" | "human";
export type MergeProofLevel = ProofLevel | "unknown";

export interface MergeRecord {
  /** Horodatage du run (journal). */
  readonly at: string;
  readonly issue: string;
  readonly pr: string;
  readonly url: string;
  /** Nom du Projet (table `## Projets`). */
  readonly project?: string;
  /** Titre de la PR ; `unknown` si illisible (PR ancienne). */
  readonly title?: string;
  /** `auto` seulement si la trace de la tâche `auto-merge` le prouve ; sinon `human`. */
  readonly mode?: MergeMode;
  readonly risk?: BlastRisk;
  readonly proofLevel?: MergeProofLevel;
  /** Changement visible au sens de `cliff.toml`. */
  readonly visible?: boolean;
  /** Le diff touche un chemin UI déclaré par le Projet (`shots.uiPaths`). */
  readonly ui?: boolean;
  /** Le corps de la PR porte un bloc `Non prouvé` non vide et non neutre. */
  readonly unproven?: boolean;
  /** Date de merge rapportée par la forge, si lue. */
  readonly mergedAt?: string;
  readonly message: string;
  readonly channel: "ntfy" | "journal";
}

/** Ligne de journal produite par `after-merge` : tous les champs enrichis sont présents. */
export interface EnrichedMergeRecord extends MergeRecord {
  readonly project: string;
  readonly title: string;
  readonly mode: MergeMode;
  readonly risk: BlastRisk;
  readonly proofLevel: MergeProofLevel;
  readonly visible: boolean;
  readonly ui: boolean;
  readonly unproven: boolean;
}

// ── Journal enrichi et notification d'après-merge ─────────────────────────────

const CONVENTIONAL_HEADER = /^([A-Za-z]+)(?:\(([^)]*)\))?(!)?:\s*(.*)$/;
const EXCLUDED_CHANGE_TYPES = new Set(["refactor", "docs", "test", "ci", "build", "style", "chore"]);
const VISIBLE_CHANGE_TYPES = new Set(["feat", "fix", "perf", "revert"]);
const VISIBLE_DESCRIPTION = /^(?:deprecate|déprécie|remove|drop|delete|supprime|retire)\b/i;
const BREAKING_FOOTER = /(?:^|\n)BREAKING[ -]CHANGE:\s/i;
const UNPROVEN_LINE = /^\s*(?:[-*]\s+)?\*{0,2}\s*Non prouvé\s*:\s*\*{0,2}\s*(.*)$/i;
const NEUTRAL_UNPROVEN = /^(?:rien|aucun|aucune|néant|none|n\/a|-|—)\.?$/i;

/**
 * Changement visible au sens de `cliff.toml` : `feat`, `fix`, `perf`, `revert`, `security`, les
 * mots-clés de suppression/dépréciation et tout commit breaking ; `docs`, `chore`, `test`,
 * `refactor`, `ci`, `build`, `style` exclus sauf breaking.
 */
export const isVisibleChange = (title: string, body = ""): boolean => {
  const raw = title.replace(/\r\n/g, "\n").trim();
  if (raw === "") return false;
  const firstLine = raw.split("\n")[0]?.trim() ?? "";
  const match = CONVENTIONAL_HEADER.exec(firstLine);
  if (match === null) return /^[Rr]evert\b/.test(firstLine);
  const type = (match[1] ?? "").toLowerCase();
  const scope = (match[2] ?? "").trim().toLowerCase();
  const breaking =
    match[3] !== undefined ||
    BREAKING_FOOTER.test(raw) ||
    BREAKING_FOOTER.test(body.replace(/\r\n/g, "\n"));
  if (type === "chore" && scope === "release") return false;
  if (breaking) return true;
  if (EXCLUDED_CHANGE_TYPES.has(type)) return false;
  if (scope === "security") return true;
  if (VISIBLE_DESCRIPTION.test((match[4] ?? "").trim())) return true;
  return VISIBLE_CHANGE_TYPES.has(type);
};

/** Bloc `Non prouvé` non vide et non neutre dans le corps de la PR (marqueurs `rien`/`aucun` exclus). */
export const hasUnproven = (body: string | undefined): boolean => {
  if (body === undefined || body.trim() === "") return false;
  for (const line of body.replace(/\r\n/g, "\n").split("\n")) {
    const match = UNPROVEN_LINE.exec(line);
    if (match === null) continue;
    const value = (match[1] ?? "").replace(/^\*+|\*+$/g, "").trim();
    if (value !== "" && !NEUTRAL_UNPROVEN.test(value)) return true;
  }
  return false;
};

export interface MergePrFacts {
  readonly title: string;
  readonly body: string;
  readonly files: ReadonlyArray<string>;
  readonly mergedAt?: string;
}

const emptyMergeFacts = (): MergePrFacts => ({ title: "", body: "", files: [] });

const parseMergeFiles = (raw: unknown): ReadonlyArray<string> => {
  if (!Array.isArray(raw)) return [];
  const files: Array<string> = [];
  for (const entry of raw) {
    if (typeof entry === "string" && entry.trim() !== "") files.push(entry.trim());
    else if (isRecord(entry) && typeof entry.path === "string" && entry.path.trim() !== "") {
      files.push(entry.path.trim());
    }
  }
  return files;
};

/**
 * Faits de la PR mergée lus sur la forge (titre, corps, fichiers, date de merge). PR ancienne,
 * réponse illisible ou forge non GitHub : faits vides, jamais une erreur qui ferait échouer le suivi.
 */
export const readMergeFacts = async (
  repo: string,
  remote: string,
  url: string,
  options: { readonly run?: CommandRunner } = {},
): Promise<MergePrFacts> => {
  const forge = forgeOf(remote);
  const target = url.trim();
  if (forge?.kind !== "github" || target === "") return emptyMergeFacts();
  const run = options.run ?? commandRunner;
  try {
    const result = await run(
      "gh",
      ["pr", "view", target, "--json", "title,body,files,mergedAt"],
      repo,
    );
    if (result.code !== 0) return emptyMergeFacts();
    const raw: unknown = JSON.parse(result.stdout);
    if (!isRecord(raw)) return emptyMergeFacts();
    const title = typeof raw.title === "string" ? raw.title.trim() : "";
    const body = typeof raw.body === "string" ? raw.body : "";
    const files = parseMergeFiles(raw.files);
    const mergedAt =
      typeof raw.mergedAt === "string" && raw.mergedAt.trim() !== "" ? raw.mergedAt.trim() : undefined;
    return { title, body, files, ...(mergedAt === undefined ? {} : { mergedAt }) };
  } catch {
    return emptyMergeFacts();
  }
};

export interface MergeEnrichment {
  readonly title: string;
  readonly mode: MergeMode;
  readonly risk: BlastRisk;
  readonly proofLevel: MergeProofLevel;
  readonly visible: boolean;
  readonly ui: boolean;
  readonly unproven: boolean;
}

/** Parse les faits de la PR en champs de journal ; tout champ absent ou illisible dégrade. */
export const enrichMergeFacts = (
  facts: MergePrFacts,
  options: { readonly uiPaths?: ReadonlyArray<string>; readonly mode?: MergeMode } = {},
): MergeEnrichment => {
  const title = facts.title.trim() === "" ? "unknown" : facts.title.trim();
  const proof = parsePrProofFacts(facts.body);
  const uiPaths = options.uiPaths ?? [];
  return {
    title,
    mode: options.mode ?? "human",
    risk: proof.risk ?? "unknown",
    proofLevel: proof.proofLevel ?? "unknown",
    visible: facts.title.trim() !== "" && isVisibleChange(facts.title, facts.body),
    ui: uiPaths.length > 0 && uiFilesTouched(facts.files, uiPaths).length > 0,
    unproven: hasUnproven(facts.body),
  };
};

/** Trace locale laissée par la tâche `auto-merge` pour un merge réussi (hors dépôt, append-only). */
export const autoMergeTraceFile = (): string => join(stateDir(), "followups", "auto-merge.jsonl");

export interface AutoMergeTrace {
  readonly at: string;
  readonly project: string;
  readonly pr: string;
  readonly url?: string;
}

export const recordAutoMergeTrace = (trace: AutoMergeTrace, file?: string): string => {
  const target = file ?? autoMergeTraceFile();
  mkdirSync(dirname(target), { recursive: true });
  appendFileSync(target, `${JSON.stringify({ ...trace, mode: "auto" })}\n`);
  return target;
};

// ── Décision d'auto-merge et mode shadow (T3) ────────────────────────────────

export interface MergeDecisionForPrOptions {
  readonly prCapabilities: Pick<PrCapabilities, "gate" | "merge">;
  readonly shots?: ShotsCapabilities;
  readonly risk: BlastRisk;
  readonly activeRework?: boolean;
  readonly activeRefresh?: boolean;
  readonly reworkRequired?: boolean;
  readonly refreshRequired?: boolean;
  readonly followupActions?: ReadonlyArray<{ readonly type: string; readonly pr: FollowupPr }>;
}

/** Décision d'auto-merge pour une PR de suivi : même fonction pure que le tick et la tâche. */
export const mergeDecisionForPr = (
  pr: FollowupPr,
  options: MergeDecisionForPrOptions,
): MergeDecisionResult =>
  mergeDecision({
    config: { gate: options.prCapabilities.gate, merge: options.prCapabilities.merge },
    ...(options.shots === undefined ? {} : { shots: options.shots }),
    pr: {
      issue: pr.issue,
      number: pr.number,
      url: pr.url,
      branch: pr.branch,
      base: pr.base,
      head: pr.head,
      isDraft: pr.isDraft,
      merged: pr.merged,
      closed: pr.closed,
      mergeable: pr.mergeable,
      ...(pr.behindBy === undefined ? {} : { behindBy: pr.behindBy }),
      checks: pr.checks,
      ...(pr.labels === undefined ? {} : { labels: pr.labels }),
      ...(pr.body === undefined ? {} : { body: pr.body }),
      ...(pr.files === undefined ? {} : { files: pr.files }),
    },
    risk: options.risk,
    ...(options.activeRework === undefined ? {} : { activeRework: options.activeRework }),
    ...(options.activeRefresh === undefined ? {} : { activeRefresh: options.activeRefresh }),
    ...(options.reworkRequired === undefined ? {} : { reworkRequired: options.reworkRequired }),
    ...(options.refreshRequired === undefined ? {} : { refreshRequired: options.refreshRequired }),
    ...(options.followupActions === undefined ? {} : { followupActions: options.followupActions }),
  });

/** Journal local du mode `shadow` : décisions calculées sans aucun effet de forge. */
export const shadowDecisionJournalFile = (): string => join(stateDir(), "followups", "shadow.jsonl");

export interface ShadowDecisionRecord {
  readonly at: string;
  readonly project: string;
  readonly issue: string;
  readonly pr: string;
  readonly url?: string;
  readonly head?: string;
  readonly decision: MergeDecision;
  readonly reasons: ReadonlyArray<string>;
}

export const recordShadowDecision = (record: ShadowDecisionRecord, file?: string): string => {
  const target = file ?? shadowDecisionJournalFile();
  mkdirSync(dirname(target), { recursive: true });
  appendFileSync(target, `${JSON.stringify(record)}\n`);
  return target;
};

/** Relit le journal shadow (JSONL, append-only) ; fichier absent ou ligne illisible ignoré. */
export const readShadowDecisions = (file?: string): ReadonlyArray<ShadowDecisionRecord> => {
  const target = file ?? shadowDecisionJournalFile();
  if (!existsSync(target)) return [];
  const out: Array<ShadowDecisionRecord> = [];
  for (const line of readFileSync(target, "utf8").split(/\r?\n/)) {
    if (line.trim() === "") continue;
    try {
      const raw: unknown = JSON.parse(line);
      if (!isRecord(raw) || typeof raw.decision !== "string") continue;
      out.push(raw as unknown as ShadowDecisionRecord);
    } catch {
      // Ligne illisible ignorée : le journal reste lisible.
    }
  }
  return out;
};

/** Mode d'un merge : `auto` si la trace de `auto-merge` correspond au projet et à la PR, sinon `human`. */
export const mergeModeOf = (
  project: string,
  pr: string,
  options: { readonly url?: string; readonly file?: string } = {},
): MergeMode => {
  const target = options.file ?? autoMergeTraceFile();
  if (!existsSync(target)) return "human";
  try {
    const wantedPr = prNumberFromUrl(pr) ?? pr.replace(/^#/, "").trim();
    const wantedUrl = options.url?.trim() ?? "";
    for (const line of readFileSync(target, "utf8").split(/\r?\n/)) {
      if (line.trim() === "") continue;
      let parsed: unknown;
      try {
        parsed = JSON.parse(line);
      } catch {
        continue;
      }
      if (!isRecord(parsed) || parsed.mode !== "auto") continue;
      const recProject = typeof parsed.project === "string" ? parsed.project.trim() : "";
      if (recProject !== "" && recProject !== project) continue;
      const rawPr = typeof parsed.pr === "string" || typeof parsed.pr === "number" ? String(parsed.pr) : "";
      const recPr = prNumberFromUrl(rawPr) ?? rawPr.replace(/^#/, "").trim();
      const recUrl = typeof parsed.url === "string" ? parsed.url.trim() : "";
      if ((recPr !== "" && recPr === wantedPr) || (wantedUrl !== "" && recUrl !== "" && recUrl === wantedUrl)) {
        return "auto";
      }
    }
  } catch {
    return "human";
  }
  return "human";
};

export interface MergeNotification {
  readonly title: string;
  readonly body: string;
  readonly url?: string;
  readonly tags: ReadonlyArray<string>;
  readonly priority: number;
}

/** Notification informative d'après-merge : projet · titre · auto|humain · risque · lien + suite. */
export const mergeNotification = (input: {
  readonly project: string;
  readonly title: string;
  readonly mode: MergeMode;
  readonly risk: BlastRisk;
  readonly url: string;
  readonly next?: string;
}): MergeNotification => {
  const project = input.project.trim() === "" ? "unknown" : input.project.trim();
  const title = input.title.trim() === "" ? "unknown" : input.title.trim();
  const modeLabel = input.mode === "auto" ? "auto" : "humain";
  const summary = `${project} · ${title} · ${modeLabel} · ${input.risk}`;
  const link = input.url.trim();
  return {
    title: summary,
    body: [`${summary}${link === "" ? "" : ` · ${link}`}`, mergeMessage(input.next)].join("\n"),
    ...(link === "" ? {} : { url: link }),
    tags: ["white_check_mark"],
    priority: PRIORITY_LOW,
  };
};

/** Journal local des merges : toujours écrit, même sans notification (AC-4). */
export const recordMerge = (record: MergeRecord, file?: string): string => {
  const target = file ?? join(stateDir(), "followups", "merges.jsonl");
  mkdirSync(dirname(target), { recursive: true });
  appendFileSync(target, `${JSON.stringify(record)}\n`);
  return target;
};

export interface DeliverMergeInput {
  readonly project: string;
  readonly repo: string;
  readonly remote: string;
  readonly issue: string;
  readonly pr: string;
  readonly url: string;
  readonly mergedAt?: string;
  readonly next?: string;
  readonly uiPaths?: ReadonlyArray<string>;
  readonly at?: string;
  readonly ntfyUrl?: string;
  readonly ntfyToken?: string;
  readonly fetch?: FetchLike;
  readonly run?: CommandRunner;
  readonly journalFile?: string;
  readonly traceFile?: string;
}

export interface DeliveredMerge {
  readonly record: EnrichedMergeRecord;
  readonly notification: MergeNotification;
  readonly channel: "ntfy" | "journal";
  readonly journal: string;
}

/**
 * Clôture la journalisation d'un merge : relit la PR sur la forge, dégrade sans échouer si la
 * lecture manque, tente ntfy (priorité 2, lien cliquable) sans jamais bloquer le journal, puis
 * ajoute la ligne enrichie en append-only.
 */
export const deliverMerge = async (input: DeliverMergeInput): Promise<DeliveredMerge> => {
  const facts = await readMergeFacts(input.repo, input.remote, input.url, {
    ...(input.run === undefined ? {} : { run: input.run }),
  });
  const mode = mergeModeOf(input.project, input.pr, {
    url: input.url,
    ...(input.traceFile === undefined ? {} : { file: input.traceFile }),
  });
  const enrichment = enrichMergeFacts(facts, {
    mode,
    ...(input.uiPaths === undefined ? {} : { uiPaths: input.uiPaths }),
  });
  const notification = mergeNotification({
    project: input.project,
    title: enrichment.title,
    mode: enrichment.mode,
    risk: enrichment.risk,
    url: input.url,
    ...(input.next === undefined ? {} : { next: input.next }),
  });
  let channel: "ntfy" | "journal" = "journal";
  try {
    channel = await publishNtfy(input.ntfyUrl, notification.body, {
      ...(input.fetch === undefined ? {} : { fetch: input.fetch }),
      ...(input.ntfyToken === undefined ? {} : { token: input.ntfyToken }),
      title: notification.title,
      ...(notification.url === undefined ? {} : { url: notification.url }),
      tags: notification.tags,
      priority: notification.priority,
    });
  } catch {
    channel = "journal";
  }
  const mergedAt = input.mergedAt ?? facts.mergedAt;
  const record: EnrichedMergeRecord = {
    at: input.at ?? new Date().toISOString(),
    issue: input.issue,
    pr: input.pr,
    url: input.url,
    project: input.project,
    title: enrichment.title,
    mode: enrichment.mode,
    risk: enrichment.risk,
    proofLevel: enrichment.proofLevel,
    visible: enrichment.visible,
    ui: enrichment.ui,
    unproven: enrichment.unproven,
    ...(mergedAt === undefined ? {} : { mergedAt }),
    message: notification.body,
    channel,
  };
  const journal = recordMerge(record, input.journalFile);
  return { record, notification, channel, journal };
};

/** Message d'alerte quand `link-ticket` échoue après l'ouverture de la PR (AC-2). */
export const linkFailureMessage = (prUrl: string, reason = ""): string => {
  const ref = prNumberFromUrl(prUrl) ?? prUrl;
  const detail = reason.trim().replace(/\s+/g, " ").slice(0, 300);
  return `PR ouverte mais ticket non rattaché : ${prUrl}${detail === "" ? "" : ` (${detail})`}. Action : just pr-link ${ref}`;
};

/** Journal local des échecs de rattachement : même schéma que le journal `after-merge` (AC-2). */
export const recordLinkAlert = (record: MergeRecord, file?: string): string => {
  const target = file ?? join(stateDir(), "followups", "links.jsonl");
  mkdirSync(dirname(target), { recursive: true });
  appendFileSync(target, `${JSON.stringify(record)}\n`);
  return target;
};

type FetchLike = (url: string | URL | Request, init?: RequestInit) => Promise<Response>;

export interface PublishOptions {
  readonly fetch?: FetchLike;
  /** Jeton d'accès ntfy de l'hôte (`NTFY_ACCESS_TOKEN`) ; absent = aucun en-tête d'auth. */
  readonly token?: string;
  /** En-tête ntfy `Title` (défaut `agent-kit`, encodé RFC 2047 si non ASCII). */
  readonly title?: string;
  /** Lien cliquable en en-tête `Click`. */
  readonly url?: string;
  readonly tags?: ReadonlyArray<string>;
  readonly priority?: number;
}

/**
 * Notifie sur ntfy si l'hôte fournit l'URL du sujet ; sinon la notification reste au journal.
 * Message informatif d'après-merge : priorité basse (2), comme les autres canaux informatifs.
 */
export const publishNtfy = async (
  url: string | undefined,
  message: string,
  options: PublishOptions = {},
): Promise<"ntfy" | "journal"> => {
  const target = url?.trim() ?? "";
  if (target === "") return "journal";
  const doFetch = options.fetch ?? fetch;
  const token = options.token?.trim() ?? "";
  const click = options.url?.trim() ?? "";
  const headers = ntfyHeaders({
    title: options.title ?? "agent-kit",
    ...(click === "" ? {} : { url: click }),
    tags: options.tags ?? ["white_check_mark"],
    priority: options.priority ?? PRIORITY_LOW,
  });
  const response = await doFetch(target, {
    method: "POST",
    headers: {
      ...headers,
      ...(token === "" ? {} : { Authorization: `Bearer ${token}` }),
    },
    body: message,
  });
  if (!response.ok) throw new Error(`ntfy → ${response.status}`);
  return "ntfy";
};
