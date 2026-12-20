/**
 * Rattachement d'une PR GitHub hors run (`just pr-link <pr>`, #335) : résolution pure PR → issue,
 * lecture forge injectable et clé locale d'idempotence `linked:<PR>`.
 *
 * `agent:pr-open` est un consentement : il arme `rework`, qui pousse des commits sur la branche.
 * Ce module refuse donc tout fork, toute PR fermée ou mergée, tout auteur hors allowlist, et
 * n'accepte qu'une issue ouverte du même dépôt, résolue depuis le corps (`Closes #N`) et le lien
 * officiel `closingIssuesReferences`, jamais depuis les commentaires. `--issue #N` force la cible.
 *
 * Aucune dépendance, aucun import d'adapter : TypeScript effaçable uniquement.
 */
import { commandRunner, type CommandRunner, type TicketPort } from "./tickets.ts";
import { isPrLinked, markPrLinked } from "./followup-state.ts";

export const PR_LINK_ASSOCIATIONS = ["OWNER", "MEMBER", "COLLABORATOR"] as const;

/** Erreur actionnable : le CLI la rend telle quelle et sort en code non nul. */
export class PrLinkError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PrLinkError";
  }
}

export interface ClosingIssueRef {
  readonly number: string;
  readonly repository?: string;
}

export interface PrLinkPull {
  readonly number: string;
  readonly url: string;
  readonly state: string;
  readonly merged: boolean;
  readonly crossRepository: boolean;
  readonly body: string;
  readonly authorAssociation: string;
  readonly closingIssues: ReadonlyArray<ClosingIssueRef>;
  readonly head?: string;
  readonly updatedAt?: string;
}

export interface PrLinkIssue {
  readonly number: string;
  readonly state: string;
  readonly url?: string;
  readonly labels?: ReadonlyArray<string>;
}

export interface PrLinkSelectionOptions {
  readonly slug: string;
  readonly issue?: string;
}

export interface PrLinkRunOptions extends PrLinkSelectionOptions {
  readonly repo: string;
  readonly project: string;
  readonly port: TicketPort;
  readonly pr: string;
  readonly run?: CommandRunner;
}

export interface PrLinkResult {
  readonly status: "linked" | "already-linked";
  readonly pr: string;
  readonly url: string;
  readonly issue?: string;
  readonly message: string;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const nonEmpty = (value: unknown): string =>
  typeof value === "string"
    ? value.trim()
    : typeof value === "number" && Number.isFinite(value)
      ? String(value)
      : "";

/** `owner/repo` depuis une URL GitHub de PR ou d'issue, sinon `undefined`. */
export const githubSlugFromUrl = (url: string): string | undefined =>
  /^https?:\/\/github\.com\/([^/\s]+\/[^/\s]+)\/(?:pull|issues)\/\d+(?:[/?#]|$)/i.exec(url.trim())?.[1];

const repositoryOfRef = (ref: Record<string, unknown>): string | undefined => {
  const repository = ref.repository;
  if (typeof repository === "string" && repository.trim() !== "") return repository.trim();
  if (isRecord(repository)) {
    const owner = isRecord(repository.owner) ? nonEmpty(repository.owner.login) : "";
    const name = nonEmpty(repository.name);
    if (owner !== "" && name !== "") return `${owner}/${name}`;
  }
  const url = nonEmpty(ref.url);
  if (url !== "") return githubSlugFromUrl(url);
  return undefined;
};

const closingRefsOfArray = (value: unknown): Array<ClosingIssueRef> => {
  if (!Array.isArray(value)) return [];
  const out: Array<ClosingIssueRef> = [];
  for (const entry of value) {
    if (!isRecord(entry)) continue;
    const number = nonEmpty(entry.number);
    if (number === "") continue;
    const repository = repositoryOfRef(entry);
    out.push(repository === undefined ? { number } : { number, repository });
  }
  return out;
};

const CLOSING_URL =
  /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\b:?\s+https?:\/\/github\.com\/([^/\s]+\/[^/\s]+)\/issues\/(\d+)/gi;
const CLOSING_SHORT =
  /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\b:?\s+(?:([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+))?#(\d+)/gi;

/** Issues fermées citées dans le corps : mots-clés GitHub (`Closes`/`Fixes`/`Resolves`). */
export const parseClosingIssueRefs = (body: string): Array<ClosingIssueRef> => {
  const out: Array<ClosingIssueRef> = [];
  for (const match of body.matchAll(CLOSING_URL)) {
    const repository = match[1];
    const number = match[2];
    if (repository !== undefined && number !== undefined) out.push({ number, repository });
  }
  for (const match of body.matchAll(CLOSING_SHORT)) {
    const repository = match[1];
    const number = match[2];
    if (number === undefined) continue;
    out.push(repository === undefined ? { number } : { number, repository });
  }
  return out;
};

const sameRepository = (candidate: string | undefined, slug: string): boolean =>
  candidate === undefined || candidate.toLowerCase() === slug.toLowerCase();

/**
 * Issues candidates d'une PR dans `slug` : corps + `closingIssuesReferences`, jamais les
 * commentaires ; les références hors dépôt sont écartées et les doublons fusionnés.
 */
export const closingIssueRefsOf = (pull: PrLinkPull, slug: string): Array<ClosingIssueRef> => {
  const all = [...parseClosingIssueRefs(pull.body), ...pull.closingIssues];
  const seen = new Map<string, ClosingIssueRef>();
  for (const ref of all) {
    if (!sameRepository(ref.repository, slug)) continue;
    if (seen.has(ref.number)) continue;
    seen.set(ref.number, ref);
  }
  return [...seen.values()];
};

/** Référence `#N`, `N` ou URL d'issue → `N`, sinon erreur actionnable. */
export const parseIssueRef = (value: string): string => {
  const number = /^(?:#|https?:\/\/.+\/issues\/)?(\d+)$/.exec(value.trim())?.[1];
  if (number === undefined) {
    throw new PrLinkError(`référence d'issue invalide : ${value} (attendu #N)`);
  }
  return number;
};

/** Valide l'état de la PR, son dépôt et l'association de son auteur (avant toute écriture). */
export const assertPrLinkAllowed = (pull: PrLinkPull, slug: string): void => {
  const number = pull.number;
  const state = pull.state.trim().toUpperCase();
  if (pull.merged || state === "MERGED") {
    throw new PrLinkError(`PR #${number} mergée : rien à rattacher`);
  }
  if (state !== "OPEN") {
    throw new PrLinkError(`PR #${number} fermée (état ${state === "" ? "inconnu" : state}) : rien à rattacher`);
  }
  if (pull.crossRepository) {
    throw new PrLinkError(`PR #${number} d'un fork (isCrossRepository) : refusée, jamais rattachée`);
  }
  const urlSlug = githubSlugFromUrl(pull.url);
  if (urlSlug !== undefined && urlSlug.toLowerCase() !== slug.toLowerCase()) {
    throw new PrLinkError(`PR #${number} hors du dépôt ${slug} (${urlSlug}) : refusée`);
  }
  const association = pull.authorAssociation.trim().toUpperCase();
  if (!(PR_LINK_ASSOCIATIONS as ReadonlyArray<string>).includes(association)) {
    throw new PrLinkError(
      `auteur de la PR #${number} non allowlisté (${association === "" ? "association inconnue" : association}) : attendu ${PR_LINK_ASSOCIATIONS.join(", ")}`,
    );
  }
};

/**
 * Sélectionne l'unique issue à rattacher. Pure : `issues` porte les faits déjà lus (état, labels).
 * Refuse 0 ou plusieurs issues sans `--issue`, et exige une issue ouverte du même dépôt.
 */
export const selectPrLinkIssue = (
  pull: PrLinkPull,
  issues: ReadonlyMap<string, PrLinkIssue>,
  options: PrLinkSelectionOptions,
): PrLinkIssue => {
  assertPrLinkAllowed(pull, options.slug);
  let target: string;
  if (options.issue !== undefined && options.issue.trim() !== "") {
    target = parseIssueRef(options.issue);
  } else {
    const refs = closingIssueRefsOf(pull, options.slug);
    if (refs.length === 0) {
      throw new PrLinkError(
        `aucune issue fermée par la PR #${pull.number} dans ${options.slug} : utiliser --issue #N pour forcer`,
      );
    }
    if (refs.length > 1) {
      throw new PrLinkError(
        `plusieurs issues fermées par la PR #${pull.number} (${refs.map((ref) => `#${ref.number}`).join(", ")}) : utiliser --issue #N pour forcer`,
      );
    }
    target = refs[0]!.number;
  }
  const issue = issues.get(target);
  if (issue === undefined) {
    throw new PrLinkError(`issue #${target} introuvable dans ${options.slug}`);
  }
  const state = issue.state.trim().toUpperCase();
  if (state !== "OPEN") {
    throw new PrLinkError(
      `issue #${target} fermée (${state === "" ? "état inconnu" : state}) : une issue ouverte du même dépôt est requise`,
    );
  }
  return issue;
};

const labelsOf = (value: unknown): Array<string> => {
  if (!Array.isArray(value)) return [];
  const out: Array<string> = [];
  for (const entry of value) {
    if (typeof entry === "string") {
      if (entry.trim() !== "") out.push(entry.trim());
    } else if (isRecord(entry)) {
      const name = nonEmpty(entry.name);
      if (name !== "") out.push(name);
    }
  }
  return out;
};

const ghRunner = (repo: string, run: CommandRunner) => async (args: ReadonlyArray<string>): Promise<string> => {
  const result = await run("gh", args, repo);
  if (result.code !== 0) {
    throw new PrLinkError(`gh ${args.join(" ")} → ${result.code}\n${result.stderr.trim()}`.trim());
  }
  return result.stdout;
};

const parseJsonObject = (raw: string, what: string): Record<string, unknown> => {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) throw new Error("objet attendu");
    return parsed;
  } catch (error) {
    throw new PrLinkError(`${what} : réponse JSON illisible (${error instanceof Error ? error.message : String(error)})`);
  }
};

const parseJsonArray = (raw: string, what: string): Array<Record<string, unknown>> => {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) throw new Error("tableau attendu");
    return parsed.filter(isRecord);
  } catch (error) {
    throw new PrLinkError(`${what} : réponse JSON illisible (${error instanceof Error ? error.message : String(error)})`);
  }
};

const readAuthorAssociation = async (
  gh: (args: ReadonlyArray<string>) => Promise<string>,
  slug: string,
  number: string,
): Promise<string> => {
  const raw = (await gh(["api", `repos/${slug}/pulls/${number}`, "--jq", ".author_association"])).trim();
  if (raw.startsWith("{")) {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    return nonEmpty(parsed.author_association).toUpperCase();
  }
  return raw.replace(/^["']|["']$/g, "").trim().toUpperCase();
};

/** Lit la PR (état, dépôt, auteur, corps, lien officiel) via `gh` injectable. */
export const readGithubPrLink = async (
  repo: string,
  options: { readonly slug: string; readonly pr: string; readonly run?: CommandRunner },
): Promise<PrLinkPull> => {
  const run = options.run ?? commandRunner;
  const gh = ghRunner(repo, run);
  const raw = parseJsonObject(
    await gh([
      "pr",
      "view",
      String(options.pr),
      "--repo",
      options.slug,
      "--json",
      "number,url,state,isCrossRepository,body,closingIssuesReferences,mergedAt,headRefOid,updatedAt",
    ]),
    `PR ${options.pr}`,
  );
  const number = nonEmpty(raw.number);
  if (number === "") throw new PrLinkError(`PR ${options.pr} : numéro absent de la réponse gh`);
  const state = nonEmpty(raw.state).toUpperCase();
  const mergedAt = nonEmpty(raw.mergedAt);
  const authorAssociation = await readAuthorAssociation(gh, options.slug, number);
  const head = nonEmpty(raw.headRefOid);
  const updatedAt = nonEmpty(raw.updatedAt);
  return {
    number,
    url: nonEmpty(raw.url),
    state,
    merged: state === "MERGED" || mergedAt !== "",
    crossRepository: raw.isCrossRepository === true,
    body: typeof raw.body === "string" ? raw.body : "",
    authorAssociation,
    closingIssues: closingRefsOfArray(raw.closingIssuesReferences),
    ...(head === "" ? {} : { head }),
    ...(updatedAt === "" ? {} : { updatedAt }),
  };
};

/** Lit l'état et les labels d'une issue via `gh` injectable. */
export const readGithubIssueFacts = async (
  repo: string,
  options: { readonly slug: string; readonly number: string; readonly run?: CommandRunner },
): Promise<PrLinkIssue> => {
  const run = options.run ?? commandRunner;
  const gh = ghRunner(repo, run);
  const raw = parseJsonObject(
    await gh([
      "issue",
      "view",
      options.number,
      "--repo",
      options.slug,
      "--json",
      "number,state,url,labels",
    ]),
    `issue #${options.number}`,
  );
  return {
    number: nonEmpty(raw.number) || options.number,
    state: nonEmpty(raw.state).toUpperCase(),
    ...(nonEmpty(raw.url) === "" ? {} : { url: nonEmpty(raw.url) }),
    labels: labelsOf(raw.labels),
  };
};

/** PR ouverte qui ferme une ou plusieurs issues sans aucun label `agent:*` (#335, alerte seule). */
export interface UnlinkedPr {
  readonly number: string;
  readonly title: string;
  readonly url: string;
  readonly head: string;
  readonly updatedAt?: string;
  readonly issues: ReadonlyArray<string>;
}

/**
 * Lit les PR ouvertes qui ferment une issue sans label `agent:*`. Lecture seule : aucune mutation,
 * jamais de commentaires lus. Une issue illisible écarte la PR (pas d'alerte devinée).
 */
export const readGithubUnlinkedPrs = async (
  repo: string,
  options: { readonly slug: string; readonly run?: CommandRunner },
): Promise<ReadonlyArray<UnlinkedPr>> => {
  const run = options.run ?? commandRunner;
  const gh = ghRunner(repo, run);
  const raw = parseJsonArray(
    await gh([
      "pr",
      "list",
      "--repo",
      options.slug,
      "--state",
      "open",
      "--limit",
      "100",
      "--json",
      "number,title,url,headRefOid,updatedAt,body,closingIssuesReferences",
    ]),
    "PR ouvertes",
  );
  const out: Array<UnlinkedPr> = [];
  for (const entry of raw) {
    const number = nonEmpty(entry.number);
    if (number === "") continue;
    const pull: PrLinkPull = {
      number,
      url: nonEmpty(entry.url),
      state: "OPEN",
      merged: false,
      crossRepository: false,
      body: typeof entry.body === "string" ? entry.body : "",
      authorAssociation: "",
      closingIssues: closingRefsOfArray(entry.closingIssuesReferences),
    };
    const refs = closingIssueRefsOf(pull, options.slug);
    if (refs.length === 0) continue;
    const unlinkedIssues: Array<string> = [];
    let readable = true;
    for (const ref of refs) {
      try {
        const issue = await readGithubIssueFacts(repo, {
          slug: options.slug,
          number: ref.number,
          ...(options.run === undefined ? {} : { run: options.run }),
        });
        if (!(issue.labels ?? []).some((label) => label.startsWith("agent:"))) {
          unlinkedIssues.push(`#${ref.number}`);
        }
      } catch {
        readable = false;
        break;
      }
    }
    if (!readable || unlinkedIssues.length === 0) continue;
    const head = nonEmpty(entry.headRefOid);
    const updatedAt = nonEmpty(entry.updatedAt);
    out.push({
      number,
      title: nonEmpty(entry.title),
      url: nonEmpty(entry.url),
      head,
      ...(updatedAt === "" ? {} : { updatedAt }),
      issues: unlinkedIssues,
    });
  }
  return out;
};

/**
 * Geste explicite `just pr-link <pr>` : vérifie la PR, résout une issue ouverte du même dépôt,
 * appelle `ticketPort.linkPr`, puis enregistre la clé locale `linked:<PR>`. Idempotent : la clé
 * locale déjà présente (retrait humain, escalade) ou un label `agent:pr-open` déjà posé n'écrit rien.
 */
export const linkPullRequest = async (options: PrLinkRunOptions): Promise<PrLinkResult> => {
  const pull = await readGithubPrLink(options.repo, {
    slug: options.slug,
    pr: options.pr,
    ...(options.run === undefined ? {} : { run: options.run }),
  });
  if (isPrLinked(options.project, pull.number)) {
    return {
      status: "already-linked",
      pr: pull.number,
      url: pull.url,
      message: `PR #${pull.number} déjà rattachée (${`linked:${pull.number}`}) : aucune action.`,
    };
  }
  assertPrLinkAllowed(pull, options.slug);
  let candidates: ReadonlyArray<string>;
  if (options.issue !== undefined && options.issue.trim() !== "") {
    candidates = [parseIssueRef(options.issue)];
  } else {
    const refs = closingIssueRefsOf(pull, options.slug);
    if (refs.length === 0) {
      throw new PrLinkError(
        `aucune issue fermée par la PR #${pull.number} dans ${options.slug} : utiliser --issue #N pour forcer`,
      );
    }
    if (refs.length > 1) {
      throw new PrLinkError(
        `plusieurs issues fermées par la PR #${pull.number} (${refs.map((ref) => `#${ref.number}`).join(", ")}) : utiliser --issue #N pour forcer`,
      );
    }
    candidates = [refs[0]!.number];
  }
  const issues = new Map<string, PrLinkIssue>();
  for (const number of candidates) {
    issues.set(
      number,
      await readGithubIssueFacts(options.repo, {
        slug: options.slug,
        number,
        ...(options.run === undefined ? {} : { run: options.run }),
      }),
    );
  }
  const issue = selectPrLinkIssue(pull, issues, {
    slug: options.slug,
    ...(options.issue === undefined ? {} : { issue: options.issue }),
  });
  // GitHub : linkPr n'a besoin que de la référence ; ne pas relire le ticket ni ses commentaires.
  const ticket =
    options.port.kind === "github"
      ? { ref: `#${issue.number}`, title: "", body: "", status: "OPEN", blockedBy: [] }
      : await options.port.fetch(options.repo, `#${issue.number}`);
  await options.port.linkPr(options.repo, ticket, pull.url);
  markPrLinked(options.project, pull.number);
  return {
    status: "linked",
    pr: pull.number,
    url: pull.url,
    issue: issue.number,
    message: `PR #${pull.number} rattachée à l'issue #${issue.number} (agent:pr-open).`,
  };
};
