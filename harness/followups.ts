/**
 * Tâches de suivi d'une PR, déclenchées par le tick de `dispatch` : `rework` (check requis en échec),
 * `refresh` (branche en retard sur la base, ADR 0029) et `after-merge` (PR mergée). La décision est
 * pure et testable ; la lecture de la forge et les effets (labels, commentaires, journal, ntfy) sont
 * injectables.
 *
 * Un run n'attend jamais un humain (ADR 0025) : chaque tick relit l'état de la forge et ne relance
 * que ce qu'un changement d'état justifie. L'idempotence de `rework` est la clé (PR, SHA de tête,
 * check) ; celle de `refresh` est (PR, SHA de tête, SHA de base comparée) ; celle d'`after-merge`
 * est le retrait du label `agent:pr-open`, doublé d'un journal local.
 *
 * Aucune dépendance, aucun import d'adapter : TypeScript effaçable uniquement.
 */
import { appendFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { forgeOf } from "./core.ts";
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

export const CHECK_STATES = ["pass", "fail", "pending", "skipping"] as const;
export type CheckState = (typeof CHECK_STATES)[number];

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
  readonly mergeable: Mergeability;
  /** Checks requis lus sur la tête ; seuls les `fail` déclenchent un rework. */
  readonly checks: ReadonlyArray<RequiredCheck>;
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
}

export const reworkKey = (pr: FollowupPr, check: RequiredCheck): string =>
  `rework:${pr.number}:${pr.head}:${check.name}`;

export const afterMergeKey = (pr: FollowupPr): string => `after-merge:${pr.number}`;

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
  let started = 0;

  for (const pr of [...prs].sort((a, b) => prNumber(a) - prNumber(b))) {
    if (pr.merged) {
      const key = afterMergeKey(pr);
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
      if (started >= slots) {
        skipped.push({ issue: pr.issue, pr: pr.number, reason: "aucune place pour un refresh" });
        continue;
      }
      actions.push({ type: "refresh", pr, key });
      handled.add(key);
      started++;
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

/**
 * Lit les PR des issues qui portent `agent:pr-open` : état, tête, mergeabilité et checks requis.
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
        "number",
      ]),
      "issues",
    ),
    "issues",
  );
  const labeled = new Set(issues.map((issue) => String(issue.number)));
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
        "number,url,headRefName,headRefOid,baseRefName,state,mergedAt,mergeable,closingIssuesReferences",
      ]),
      "PR",
    ),
    "PR",
  );

  const facts: Array<FollowupPr> = [];
  for (const pr of prs) {
    const refs = Array.isArray(pr.closingIssuesReferences) ? pr.closingIssuesReferences : [];
    const issue = refs
      .filter(isRecord)
      .map((ref) => String(ref.number ?? ""))
      .find((number) => labeled.has(number));
    if (issue === undefined) continue;
    const state = String(pr.state ?? "").toUpperCase();
    const merged = state === "MERGED" || String(pr.mergedAt ?? "") !== "";
    const closed = state === "CLOSED";
    let checks: ReadonlyArray<RequiredCheck> = [];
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
          .filter((check) => check.name !== "" && check.state === "fail");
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
      mergeableValue !== "conflicting" &&
      checks.length === 0 &&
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
      mergeable: mergeableValue,
      checks,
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
  const view = await run("gh", ["issue", "view", number, "--repo", forge.slug, "--json", "state"], repo);
  const state =
    view.code === 0
      ? String((JSON.parse(view.stdout) as { state?: unknown }).state ?? "").toUpperCase()
      : "";
  let closed = false;
  if (state === "OPEN") {
    await ghWrite(repo, ["issue", "close", number, "--repo", forge.slug, "--reason", "completed"], run);
    closed = true;
  }
  await ghWrite(repo, ["issue", "edit", number, "--repo", forge.slug, "--remove-label", prOpenLabel], run);
  return { closed };
};

export interface MergeRecord {
  /** Horodatage du run (journal). */
  readonly at: string;
  readonly issue: string;
  readonly pr: string;
  readonly url: string;
  /** Date de merge rapportée par la forge, si lue. */
  readonly mergedAt?: string;
  readonly message: string;
  readonly channel: "ntfy" | "journal";
}

/** Journal local des merges : toujours écrit, même sans notification (AC-4). */
export const recordMerge = (record: MergeRecord, file?: string): string => {
  const target = file ?? join(stateDir(), "followups", "merges.jsonl");
  mkdirSync(dirname(target), { recursive: true });
  appendFileSync(target, `${JSON.stringify(record)}\n`);
  return target;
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
  const response = await doFetch(target, {
    method: "POST",
    headers: {
      Title: "agent-kit",
      Tags: "white_check_mark",
      Priority: "2",
      ...(token === "" ? {} : { Authorization: `Bearer ${token}` }),
    },
    body: message,
  });
  if (!response.ok) throw new Error(`ntfy → ${response.status}`);
  return "ntfy";
};
