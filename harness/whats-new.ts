/**
 * Veille des nouveautés (#397) : `just whats-new` croise le journal local `after-merge`
 * (`followups/merges.jsonl`, hors dépôt) et les commits visibles du dépôt (mêmes règles de
 * visibilité que `cliff.toml`, via `isVisibleChange`). Lecture seule par défaut ; le curseur « vu »
 * par Projet vit dans l'état runtime du Home (`whats-new/<projet>.json`) et `--ack` l'avance.
 * Aucun LLM, aucun réseau, aucune écriture dans le dépôt.
 *
 * Aucune dépendance d'adapter : TypeScript effaçable uniquement.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { forgeOf, readProjects, type BlastRisk } from "./core.ts";
import { isVisibleChange } from "./followups.ts";
import type { MergeMode } from "./followups.ts";
import { prNumberFromUrl, stateDir } from "./followup-state.ts";

export const WHATS_NEW_SCHEMA_VERSION = 1 as const;

export const mergeJournalFile = (): string => join(stateDir(), "followups", "merges.jsonl");
export const defaultCursorDir = (): string => join(stateDir(), "whats-new");

export type WhatsNewSource = "journal" | "commit";

export interface RepoCommit {
  readonly sha: string;
  readonly at: string;
  readonly subject: string;
  readonly body: string;
}

export interface WhatsNewEntry {
  readonly id: string;
  readonly project: string;
  readonly title: string;
  readonly url: string;
  readonly mode: MergeMode;
  readonly risk: BlastRisk;
  readonly source: WhatsNewSource;
  readonly visible: boolean;
  readonly ui: boolean;
  readonly unproven: boolean;
  readonly toTest: boolean;
  readonly toTestReasons: ReadonlyArray<string>;
  readonly at: string;
}

export interface WhatsNewCursor {
  readonly at: string;
  readonly id: string;
  /** Identifiants déjà vus : un nouvel arrivant à date ancienne n'est jamais masqué par le curseur. */
  readonly seen?: ReadonlyArray<string>;
}

export type JournalRead =
  | { readonly status: "ok"; readonly file: string; readonly records: ReadonlyArray<Record<string, unknown>> }
  | { readonly status: "absent"; readonly file: string }
  | { readonly status: "invalid"; readonly file: string; readonly error: string };

export type CursorRead =
  | { readonly status: "ok"; readonly file: string; readonly cursor: WhatsNewCursor }
  | { readonly status: "absent"; readonly file: string }
  | { readonly status: "invalid"; readonly file: string; readonly error: string };

export type GitRead =
  | {
      readonly status: "ok";
      readonly root: string;
      readonly remote: string;
      readonly commits: ReadonlyArray<RepoCommit>;
    }
  | { readonly status: "not-repo" }
  | { readonly status: "invalid"; readonly error: string };

export type WhatsNewState = "ok" | "empty" | "journal-absent" | "cursor-absent";
export type CursorStatus = "ok" | "absent" | "ignored";

export interface WhatsNewCursorProject {
  readonly project: string;
  readonly status: CursorStatus;
  readonly file: string;
  readonly cursor: WhatsNewCursor | null;
}

/** Rapport `--json` : schéma stable, versionné, ordre déterministe. */
export interface WhatsNewReport {
  readonly version: 1;
  readonly state: WhatsNewState;
  readonly message: string;
  readonly all: boolean;
  readonly project: string | null;
  readonly journal: { readonly file: string; readonly status: "ok" | "absent" };
  readonly commits: { readonly status: "ok" | "not-repo"; readonly root: string | null; readonly count: number };
  readonly cursor: { readonly status: CursorStatus; readonly projects: ReadonlyArray<WhatsNewCursorProject> };
  readonly entries: ReadonlyArray<WhatsNewEntry>;
  readonly toTest: ReadonlyArray<WhatsNewEntry>;
  readonly acknowledged: ReadonlyArray<string>;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

const normalizeInstant = (value: string): string => {
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? value : new Date(ms).toISOString();
};

const stringField = (value: unknown): string | undefined =>
  typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;

// ── Visibilité et « à tester » ───────────────────────────────────────────────

const CONVENTIONAL_HEADER = /^([A-Za-z]+)(?:\([^)]*\))?(!)?:\s*(.*)$/;
const TESTABLE_TYPES = new Set(["feat", "fix", "perf", "revert"]);

/** Type visible qui déclenche « à tester » : feat, fix, perf, revert (Revert "..." compris). */
export const isTestableVisibleChange = (title: string): boolean => {
  const raw = title.replace(/\r\n/g, "\n").trim();
  if (raw === "") return false;
  const firstLine = raw.split("\n")[0]?.trim() ?? "";
  const match = CONVENTIONAL_HEADER.exec(firstLine);
  if (match === null) return /^[Rr]evert\b/.test(firstLine);
  return TESTABLE_TYPES.has((match[1] ?? "").toLowerCase());
};

export const toTestReasons = (input: {
  readonly title: string;
  readonly visible: boolean;
  readonly ui: boolean;
  readonly unproven: boolean;
}): ReadonlyArray<string> => {
  const reasons: Array<string> = [];
  if (input.visible && isTestableVisibleChange(input.title)) reasons.push("changement visible feat/fix/perf/revert");
  if (input.ui) reasons.push("diff UI");
  if (input.unproven) reasons.push("Non prouvé non vide");
  return reasons;
};

const modeOf = (value: unknown): MergeMode => (value === "auto" ? "auto" : "human");
const riskOf = (value: unknown): BlastRisk =>
  value === "low" || value === "medium" || value === "high" ? value : "unknown";

const prRefOf = (record: Readonly<Record<string, unknown>>): string => {
  if (typeof record.pr === "string" || typeof record.pr === "number") {
    const raw = String(record.pr).trim().replace(/^#/, "");
    if (raw !== "") return raw;
  }
  const url = stringField(record.url);
  return url === undefined ? "" : (prNumberFromUrl(url) ?? "");
};

/** Normalise un titre pour comparer un commit squash (`… (#N)`) à une ligne de journal. */
const normalizeTitle = (title: string): string =>
  title
    .replace(/\s*\(#\d+\)\s*$/, "")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();

export const journalEntryFromRecord = (
  record: Readonly<Record<string, unknown>>,
  index = 0,
): WhatsNewEntry => {
  const title = stringField(record.title) ?? "unknown";
  const project = stringField(record.project) ?? "unknown";
  const url = stringField(record.url) ?? "";
  const visible = record.visible === true || isVisibleChange(title);
  const ui = record.ui === true;
  const unproven = record.unproven === true;
  const reasons = toTestReasons({ title, visible, ui, unproven });
  const pr = prRefOf(record);
  return {
    id: `journal:${project}:${pr !== "" ? pr : url !== "" ? url : String(index)}`,
    project,
    title,
    url,
    mode: modeOf(record.mode),
    risk: riskOf(record.risk),
    source: "journal",
    visible,
    ui,
    unproven,
    toTest: reasons.length > 0,
    toTestReasons: reasons,
    at: stringField(record.at) ?? "",
  };
};

/** Lien PR déduit du sujet de commit squash `… (#N)` et du remote du dépôt ; vide sinon. */
export const prUrlFromCommit = (subject: string, remote: string): string => {
  const number = /\(#(\d+)\)\s*$/.exec(subject.trim())?.[1];
  if (number === undefined) return "";
  const forge = forgeOf(remote);
  if (forge?.kind === "github") return `https://github.com/${forge.slug}/pull/${number}`;
  if (forge?.kind === "gitlab") return `https://${forge.host}/${forge.path}/-/merge_requests/${number}`;
  return "";
};

export const commitEntryFromCommit = (
  commit: RepoCommit,
  options: { readonly project: string; readonly remote?: string },
): WhatsNewEntry => {
  const title = commit.subject.trim();
  const visible = isVisibleChange(title, commit.body);
  const reasons = toTestReasons({ title, visible, ui: false, unproven: false });
  return {
    id: `commit:${commit.sha}`,
    project: options.project,
    title,
    url: prUrlFromCommit(title, options.remote ?? ""),
    mode: "human",
    risk: "unknown",
    source: "commit",
    visible,
    ui: false,
    unproven: false,
    toTest: reasons.length > 0,
    toTestReasons: reasons,
    at: commit.at,
  };
};

/**
 * Un commit est déjà couvert par le journal s'il partage la PR du Projet ou, à défaut de PR
 * contradictoire, le titre normalisé d'une ligne du même Projet (ou de Projet inconnu).
 */
export const isCommitJournaled = (
  subject: string,
  records: ReadonlyArray<Record<string, unknown>>,
  project: string,
): boolean => {
  const titleKey = normalizeTitle(subject);
  const pr = /\(#(\d+)\)\s*$/.exec(subject.trim())?.[1];
  for (const record of records) {
    const recordProject = stringField(record.project);
    if (recordProject !== undefined && recordProject !== "unknown" && recordProject !== project) continue;
    const recordPr = prRefOf(record);
    if (pr !== undefined && recordPr !== "" && recordPr === pr) return true;
    const recordTitle = stringField(record.title);
    if (recordTitle === undefined || normalizeTitle(recordTitle) !== titleKey) continue;
    if (pr !== undefined && recordPr !== "" && recordPr !== pr) continue;
    return true;
  }
  return false;
};

export interface BuildEntriesInput {
  readonly journalRecords: ReadonlyArray<Record<string, unknown>>;
  readonly commits: ReadonlyArray<RepoCommit>;
  readonly project?: string;
  readonly remote?: string;
}

/** Entrées visibles (journal + commits non journalisés), avant filtre de curseur. */
export const buildWhatsNewEntries = (input: BuildEntriesInput): ReadonlyArray<WhatsNewEntry> => {
  const journalEntries = input.journalRecords
    .map((record, index) => journalEntryFromRecord(record, index))
    .filter((entry) => entry.visible);
  const project = input.project ?? "unknown";
  const commitEntries = input.commits
    .filter((commit) => !isCommitJournaled(commit.subject, input.journalRecords, project))
    .map((commit) =>
      commitEntryFromCommit(commit, { project, ...(input.remote === undefined ? {} : { remote: input.remote }) }),
    )
    .filter((entry) => entry.visible);
  return [...journalEntries, ...commitEntries];
};

// ── Lecture du journal et des commits du dépôt ───────────────────────────────

export const parseJournal = (
  content: string,
): { readonly ok: true; readonly records: ReadonlyArray<Record<string, unknown>> } | { readonly ok: false; readonly error: string } => {
  const records: Array<Record<string, unknown>> = [];
  const lines = content.replace(/\r\n/g, "\n").split("\n");
  for (let index = 0; index < lines.length; index++) {
    const line = (lines[index] ?? "").trim();
    if (line === "") continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch (error) {
      return { ok: false, error: `ligne ${String(index + 1)} : JSON invalide (${messageOf(error)})` };
    }
    if (!isRecord(parsed)) return { ok: false, error: `ligne ${String(index + 1)} : objet JSON attendu` };
    records.push(parsed);
  }
  return { ok: true, records };
};

/** Lit le journal local append-only ; absent, ok ou illisible sont distincts. */
export const readJournal = (file = mergeJournalFile()): JournalRead => {
  if (!existsSync(file)) return { status: "absent", file };
  let content: string;
  try {
    content = readFileSync(file, "utf8");
  } catch (error) {
    return { status: "invalid", file, error: messageOf(error) };
  }
  const parsed = parseJournal(content);
  return parsed.ok
    ? { status: "ok", file, records: parsed.records }
    : { status: "invalid", file, error: parsed.error };
};

const gitEnv = (): NodeJS.ProcessEnv => ({ ...process.env, GIT_OPTIONAL_LOCKS: "0" });

/**
 * Lit les commits locaux du dépôt (aucun réseau, aucune écriture) : entre le dernier tag atteignable
 * et HEAD, comme `git-cliff --unreleased`, ou tout HEAD s'il n'y a aucun tag.
 */
export const readRepoCommits = (cwd: string): GitRead => {
  const git = (args: ReadonlyArray<string>, directory = cwd): string =>
    execFileSync("git", ["-C", directory, ...args], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      env: gitEnv(),
      timeout: 15_000,
    });
  let root: string;
  try {
    root = git(["rev-parse", "--show-toplevel"]).trim();
  } catch {
    return { status: "not-repo" };
  }
  if (root === "") return { status: "not-repo" };
  let remote = "";
  try {
    remote = git(["remote", "get-url", "origin"], root).trim();
  } catch {
    remote = "";
  }
  try {
    git(["rev-parse", "--verify", "HEAD"], root);
  } catch {
    return { status: "ok", root, remote, commits: [] };
  }
  let range = "HEAD";
  try {
    const tag = git(["describe", "--tags", "--abbrev=0", "HEAD"], root).trim();
    if (tag !== "") range = `${tag}..HEAD`;
  } catch {
    range = "HEAD";
  }
  let output: string;
  try {
    // Date de commit (`%cI`), jamais la date d'auteur : elle peut précéder un curseur déjà posé.
    output = git(["log", "--no-merges", "--format=%H%x1f%cI%x1f%s%x1f%b%x1e", range], root);
  } catch (error) {
    return { status: "invalid", error: messageOf(error) };
  }
  const commits: Array<RepoCommit> = [];
  for (const raw of output.split("\x1e")) {
    const record = raw.replace(/^\r?\n/, "");
    if (record.trim() === "") continue;
    const [sha = "", at = "", subject = "", ...rest] = record.split("\x1f");
    if (sha.trim() === "" || subject.trim() === "") continue;
    commits.push({
      sha: sha.trim(),
      at: normalizeInstant(at.trim()),
      subject: subject.trim(),
      body: rest.join("\x1f").trim(),
    });
  }
  return { status: "ok", root, remote, commits };
};

// ── Projet du dépôt courant ──────────────────────────────────────────────────

const samePath = (a: string, b: string): boolean => {
  try {
    return resolve(a) === resolve(b) || realpathSync(a) === realpathSync(b);
  } catch {
    return resolve(a) === resolve(b);
  }
};

/** Nom du Projet pour le dépôt courant (table `## Projets` par chemin ou remote, sinon basename). */
export const resolveRepoProject = (
  root: string,
  remote: string,
): { readonly name: string; readonly remote: string } => {
  try {
    const projects = readProjects();
    const byPath = projects.find((project) => samePath(project.path, root));
    if (byPath !== undefined) return { name: byPath.name, remote: byPath.remote || remote };
    const forge = forgeOf(remote);
    if (forge?.kind === "github") {
      const byRemote = projects.find((project) => {
        const candidate = forgeOf(project.remote);
        return candidate?.kind === "github" && candidate.slug.toLowerCase() === forge.slug.toLowerCase();
      });
      if (byRemote !== undefined) return { name: byRemote.name, remote: byRemote.remote || remote };
    }
  } catch {
    // Pas de Home lisible : le nom du dépôt reste le repli explicite.
  }
  return { name: basename(root), remote };
};

// ── Curseur « vu » par Projet (hors dépôt) ───────────────────────────────────

export const cursorFile = (project: string, base?: string): string =>
  join(base ?? defaultCursorDir(), `${project.replace(/[^A-Za-z0-9._-]/g, "_")}.json`);

export const readCursor = (project: string, base?: string): CursorRead => {
  const file = cursorFile(project, base);
  if (!existsSync(file)) return { status: "absent", file };
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8")) as unknown;
    if (
      !isRecord(parsed) ||
      (parsed.version !== undefined && parsed.version !== 1) ||
      typeof parsed.at !== "string" ||
      typeof parsed.id !== "string"
    ) {
      throw new Error("format de curseur invalide");
    }
    if (
      parsed.seen !== undefined &&
      (!Array.isArray(parsed.seen) || !parsed.seen.every((value) => typeof value === "string"))
    ) {
      throw new Error("format de curseur invalide (seen)");
    }
    return {
      status: "ok",
      file,
      cursor: {
        at: parsed.at,
        id: parsed.id,
        ...(parsed.seen === undefined ? {} : { seen: [...(parsed.seen as ReadonlyArray<string>)] }),
      },
    };
  } catch (error) {
    return { status: "invalid", file, error: messageOf(error) };
  }
};

export const writeCursor = (project: string, cursor: WhatsNewCursor, base?: string): string => {
  const file = cursorFile(project, base);
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${String(process.pid)}-${String(Date.now())}-${Math.random().toString(16).slice(2)}`;
  const payload = {
    version: WHATS_NEW_SCHEMA_VERSION,
    project,
    at: normalizeInstant(cursor.at),
    id: cursor.id,
    ...(cursor.seen === undefined ? {} : { seen: [...cursor.seen].sort() }),
  };
  try {
    writeFileSync(tmp, `${JSON.stringify(payload, null, 2)}\n`);
    renameSync(tmp, file);
  } catch (error) {
    rmSync(tmp, { force: true });
    throw error;
  }
  return file;
};

// ── Sélection, rapport et rendu ──────────────────────────────────────────────

export const compareCursorKey = (a: WhatsNewCursor, b: WhatsNewCursor): number => {
  const aMs = Date.parse(a.at);
  const bMs = Date.parse(b.at);
  if (!Number.isNaN(aMs) && !Number.isNaN(bMs)) {
    if (aMs < bMs) return -1;
    if (aMs > bMs) return 1;
  } else {
    if (a.at < b.at) return -1;
    if (a.at > b.at) return 1;
  }
  if (a.id < b.id) return -1;
  if (a.id > b.id) return 1;
  return 0;
};

const sameCursor = (a: WhatsNewCursor, b: WhatsNewCursor): boolean => {
  if (a.at !== b.at || a.id !== b.id) return false;
  if (a.seen === undefined || b.seen === undefined) return a.seen === b.seen;
  if (a.seen.length !== b.seen.length) return false;
  return a.seen.every((value, index) => value === b.seen?.[index]);
};

export interface RunWhatsNewInput {
  readonly journal: JournalRead;
  readonly commits: GitRead;
  readonly cursorBase?: string;
  readonly project?: string;
  readonly all?: boolean;
  readonly ack?: boolean;
}

export const runWhatsNew = (input: RunWhatsNewInput): WhatsNewReport => {
  if (input.journal.status === "invalid") {
    throw new Error(`source illisible : journal ${input.journal.file} (${input.journal.error})`);
  }
  if (input.commits.status === "invalid") {
    throw new Error(`source illisible : dépôt git (${input.commits.error})`);
  }
  const records = input.journal.status === "ok" ? input.journal.records : [];
  const all_ = input.all === true;
  const repoInfo =
    input.commits.status === "ok"
      ? resolveRepoProject(input.commits.root, input.commits.remote)
      : { name: "unknown", remote: "" };
  const allEntries = buildWhatsNewEntries({
    journalRecords: records,
    commits: input.commits.status === "ok" ? input.commits.commits : [],
    project: repoInfo.name,
    remote: repoInfo.remote,
  });
  const filtered = input.project === undefined ? allEntries : allEntries.filter((entry) => entry.project === input.project);
  const relevantProjects =
    input.project !== undefined ? [input.project] : [...new Set(filtered.map((entry) => entry.project))].sort();

  const cursorReads = new Map<string, CursorRead>();
  if (!all_) {
    for (const project of relevantProjects) {
      const read = readCursor(project, input.cursorBase);
      if (read.status === "invalid") {
        throw new Error(`source illisible : curseur ${read.file} (${read.error})`);
      }
      cursorReads.set(project, read);
    }
  }

  const isSeen = (entry: WhatsNewEntry, cursor: WhatsNewCursor): boolean =>
    cursor.seen !== undefined ? cursor.seen.includes(entry.id) : compareCursorKey(entry, cursor) <= 0;
  const selected = all_
    ? filtered
    : filtered.filter((entry) => {
        const read = cursorReads.get(entry.project);
        if (read === undefined || read.status === "absent") return true;
        return read.status === "ok" && !isSeen(entry, read.cursor);
      });
  const entries = [...selected].sort((a, b) => compareCursorKey(b, a));
  const toTest = entries.filter((entry) => entry.toTest);

  const cursorStatus: CursorStatus = all_
    ? "ignored"
    : relevantProjects.some((project) => cursorReads.get(project)?.status === "absent")
      ? "absent"
      : "ok";

  let state: WhatsNewState;
  if (input.journal.status === "absent") state = "journal-absent";
  else if (cursorStatus === "absent" && entries.length > 0) state = "cursor-absent";
  else if (entries.length > 0) state = "ok";
  else state = "empty";

  const acknowledged: Array<string> = [];
  if (input.ack === true && entries.length > 0) {
    const selectedProjects = [...new Set(entries.map((entry) => entry.project))].sort();
    for (const project of selectedProjects) {
      const projectEntries = filtered.filter((entry) => entry.project === project);
      const selectedForProject = entries.filter((entry) => entry.project === project);
      const latestSelected = selectedForProject.reduce((latest, entry) =>
        compareCursorKey(entry, latest) > 0 ? entry : latest,
      );
      const existingRead = cursorReads.get(project) ?? readCursor(project, input.cursorBase);
      const existingCursor = existingRead.status === "ok" ? existingRead.cursor : undefined;
      const baseKey: WhatsNewCursor = { at: normalizeInstant(latestSelected.at), id: latestSelected.id };
      const nextKey =
        existingCursor !== undefined && compareCursorKey(existingCursor, baseKey) > 0
          ? { at: normalizeInstant(existingCursor.at), id: existingCursor.id }
          : baseKey;
      const seen = [
        ...new Set([
          ...(existingCursor?.seen ?? []),
          ...projectEntries.map((entry) => entry.id),
        ]),
      ].sort();
      const next: WhatsNewCursor = { ...nextKey, seen };
      if (existingCursor !== undefined && sameCursor(existingCursor, next)) continue;
      writeCursor(project, next, input.cursorBase);
      acknowledged.push(project);
    }
  }

  const absentProjects = relevantProjects.filter((project) => cursorReads.get(project)?.status === "absent");
  let message: string;
  if (state === "journal-absent") {
    message = `journal absent : ${input.journal.file}`;
  } else if (state === "cursor-absent") {
    message = `curseur absent : ${absentProjects.map((project) => cursorFile(project, input.cursorBase)).join(", ")} — historique complet affiché`;
  } else if (state === "empty") {
    message =
      input.project !== undefined
        ? `rien de neuf pour ${input.project} depuis le curseur`
        : "rien de neuf depuis le curseur";
    if (cursorStatus === "absent") message += " (curseur absent)";
  } else {
    message = `nouveautés : ${String(entries.length)}`;
  }
  if (all_) message += " [--all : curseur ignoré]";
  if (input.ack === true) {
    message += acknowledged.length > 0 ? ` ; curseur avancé : ${acknowledged.join(", ")}` : " ; curseur inchangé";
  }

  const cursorProjects: ReadonlyArray<WhatsNewCursorProject> = relevantProjects.map((project) => {
    if (all_) {
      return { project, status: "ignored", file: cursorFile(project, input.cursorBase), cursor: null };
    }
    const read = cursorReads.get(project);
    if (read?.status === "ok") return { project, status: "ok", file: read.file, cursor: read.cursor };
    return { project, status: "absent", file: read?.file ?? cursorFile(project, input.cursorBase), cursor: null };
  });

  return {
    version: WHATS_NEW_SCHEMA_VERSION,
    state,
    message,
    all: all_,
    project: input.project ?? null,
    journal: {
      file: input.journal.file,
      status: input.journal.status === "ok" ? "ok" : "absent",
    },
    commits: {
      status: input.commits.status === "ok" ? "ok" : "not-repo",
      root: input.commits.status === "ok" ? input.commits.root : null,
      count: input.commits.status === "ok" ? input.commits.commits.length : 0,
    },
    cursor: { status: cursorStatus, projects: cursorProjects },
    entries,
    toTest,
    acknowledged,
  };
};

export const renderWhatsNewText = (report: WhatsNewReport): string => {
  const lines = [report.message];
  if (report.entries.length > 0) {
    lines.push("", `Nouveautés (${String(report.entries.length)}) :`);
    for (const entry of report.entries) {
      const mark = entry.toTest ? ` · à tester (${entry.toTestReasons.join(" ; ")})` : "";
      lines.push(
        `- [${entry.project}] ${entry.title} · PR: ${entry.url === "" ? "—" : entry.url} · mode: ${entry.mode} · risque: ${entry.risk} · source: ${entry.source}${mark}`,
      );
    }
    lines.push("", `À tester (${String(report.toTest.length)}) :`);
    if (report.toTest.length === 0) lines.push("- rien");
    else {
      for (const entry of report.toTest) {
        lines.push(
          `- [${entry.project}] ${entry.title} · ${entry.url === "" ? "—" : entry.url} · raisons: ${entry.toTestReasons.join(" ; ")}`,
        );
      }
    }
  }
  return `${lines.join("\n")}\n`;
};
