// Veille des nouveautés (#397) : fixtures de journal et de commits, sélection visible/exclue,
// liste « à tester », curseur par Projet et CLI `just whats-new`. Aucun réseau, aucun LLM.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, test } from "node:test";
import * as whatsNew from "../harness/whats-new.ts";

const root = resolve(import.meta.dirname, "..");
const fixtureDir = join(root, "tests/fixtures/whats-new");
const journalFixture = join(fixtureDir, "journal.jsonl");
const commitsFixture = JSON.parse(readFileSync(join(fixtureDir, "commits.json"), "utf8")) as ReadonlyArray<{
  readonly subject: string;
  readonly body: string;
  readonly file: string;
}>;
const scratch = mkdtempSync(join(tmpdir(), "whats-new-test-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

const git = (cwd: string, ...args: Array<string>) =>
  execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", ...args], {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();

/** Dépôt git jetable avec les commits de la fixture, remote GitHub factice et aucune écriture réseau. */
const fixtureRepo = (name: string): string => {
  const repo = join(scratch, name, "app");
  mkdirSync(repo, { recursive: true });
  git(repo, "init", "-q", "-b", "main");
  git(repo, "remote", "add", "origin", "https://github.com/o/app.git");
  writeFileSync(join(repo, "base.txt"), "base\n");
  git(repo, "add", "-A");
  git(repo, "commit", "-qm", "base");
  for (const commit of commitsFixture) {
    writeFileSync(join(repo, commit.file), `${commit.subject}\n`);
    git(repo, "add", "-A");
    if (commit.body === "") git(repo, "commit", "-qm", commit.subject);
    else git(repo, "commit", "-qm", commit.subject, "-m", commit.body);
  }
  return repo;
};

const fixtureRead = () => whatsNew.readJournal(journalFixture);

test("whats-new : sélection visible/exclue par cliff.toml et liste à tester avec raisons (AC-1, AC-2)", () => {
  const report = whatsNew.runWhatsNew({
    journal: fixtureRead(),
    commits: { status: "not-repo" },
    cursorBase: join(scratch, "pure-cursors"),
    all: true,
  });
  const titles = report.entries.map((entry) => entry.title);
  for (const visible of [
    "feat(ui): bouton de validation",
    "fix: corrige le démarrage",
    "perf(api): moins d'appels",
    "revert: annuler le correctif",
    "docs!: retirer l'ancienne API",
    "feat(search): filtre",
  ]) {
    assert.ok(titles.includes(visible), `${visible} est visible`);
  }
  for (const excluded of ["docs: guide", "chore: ménage", "test: couvrir le cas", "refactor: renommer"]) {
    assert.ok(!titles.includes(excluded), `${excluded} est exclu par la règle cliff.toml`);
  }

  const ui = report.entries.find((entry) => entry.title === "feat(ui): bouton de validation");
  assert.ok(ui !== undefined);
  assert.equal(ui.project, "app");
  assert.equal(ui.url, "https://github.com/o/app/pull/101");
  assert.equal(ui.mode, "auto");
  assert.equal(ui.risk, "low");
  assert.equal(ui.toTest, true);
  assert.deepEqual(ui.toTestReasons, [
    "changement visible feat/fix/perf/revert",
    "diff UI",
    "Non prouvé non vide",
  ]);

  const fix = report.entries.find((entry) => entry.title === "fix: corrige le démarrage");
  assert.deepEqual(fix?.toTestReasons, ["changement visible feat/fix/perf/revert"]);
  const perf = report.entries.find((entry) => entry.title === "perf(api): moins d'appels");
  assert.deepEqual(perf?.toTestReasons, ["changement visible feat/fix/perf/revert"]);
  const revert = report.entries.find((entry) => entry.title === "revert: annuler le correctif");
  assert.deepEqual(revert?.toTestReasons, ["changement visible feat/fix/perf/revert"]);

  const breakingDocs = report.entries.find((entry) => entry.title === "docs!: retirer l'ancienne API");
  assert.ok(breakingDocs !== undefined, "un commit breaking reste visible même sur un type exclu");
  assert.equal(breakingDocs.toTest, true);
  assert.deepEqual(breakingDocs.toTestReasons, ["Non prouvé non vide"], "docs breaking sans UI : seule la preuve manquante déclenche à tester");
  assert.equal(report.toTest.length, report.entries.filter((entry) => entry.toTest).length);

  const text = whatsNew.renderWhatsNewText(report);
  assert.match(text, /feat\(ui\): bouton de validation/);
  assert.match(text, /https:\/\/github\.com\/o\/app\/pull\/101/);
  assert.match(text, /mode: auto/);
  assert.match(text, /risque: low/);
  assert.match(text, /à tester \(changement visible feat\/fix\/perf\/revert ; diff UI ; Non prouvé non vide\)/);
  assert.match(text, /À tester \(/);
  assert.doesNotMatch(text, /docs: guide/);
});

test("whats-new : complète avec les commits visibles non journalisés sans écrire dans le dépôt (AC-1, AC-5)", () => {
  const repo = fixtureRepo("commits");
  const beforeStatus = git(repo, "status", "--porcelain");
  const beforeFiles = readdirSync(repo, { recursive: true }).map(String).sort();
  const commits = whatsNew.readRepoCommits(repo);
  assert.equal(commits.status, "ok");
  const report = whatsNew.runWhatsNew({
    journal: fixtureRead(),
    commits,
    cursorBase: join(scratch, "commits-cursors"),
    all: true,
  });
  const commitEntries = report.entries.filter((entry) => entry.source === "commit");
  const titles = commitEntries.map((entry) => entry.title);
  assert.ok(titles.includes("feat(ui): nouvel écran (#202)"));
  assert.ok(titles.includes("fix: démarrage fiable"));
  assert.ok(titles.includes("perf: cache local"));
  assert.ok(titles.includes("revert: revenir en arrière"));
  assert.ok(titles.includes("docs!: casser l'API"));
  assert.ok(titles.includes("fix: correctif avec note"), "un BREAKING CHANGE dans le corps rend le commit visible");
  for (const excluded of ["docs: guide interne", "chore: ménage", "test: couverture", "refactor: renommer"]) {
    assert.ok(!titles.includes(excluded), `${excluded} est exclu des commits`);
  }
  assert.ok(
    !titles.some((title) => title.includes("bouton de validation")),
    "un commit déjà journalisé (même PR ou même titre) n'est pas répété",
  );

  const commit = commitEntries.find((entry) => entry.title === "feat(ui): nouvel écran (#202)");
  assert.ok(commit !== undefined);
  assert.equal(commit.project, "app");
  assert.equal(commit.url, "https://github.com/o/app/pull/202");
  assert.equal(commit.mode, "human");
  assert.equal(commit.risk, "unknown");
  assert.equal(commit.toTest, true);
  assert.deepEqual(commit.toTestReasons, ["changement visible feat/fix/perf/revert"]);

  assert.equal(git(repo, "status", "--porcelain"), beforeStatus, "aucun fichier ni état écrit dans le dépôt");
  assert.deepEqual(readdirSync(repo, { recursive: true }).map(String).sort(), beforeFiles);
});

test("whats-new : les commits du dépôt sont lus depuis le dernier tag, comme --unreleased (AC-1)", () => {
  const repo = join(scratch, "tagged", "app");
  mkdirSync(repo, { recursive: true });
  git(repo, "init", "-q", "-b", "main");
  writeFileSync(join(repo, "old.txt"), "old\n");
  git(repo, "add", "-A");
  git(repo, "commit", "-qm", "feat: avant la release");
  git(repo, "tag", "v1.0.0");
  writeFileSync(join(repo, "new.txt"), "new\n");
  git(repo, "add", "-A");
  git(repo, "commit", "-qm", "fix: après la release");
  const read = whatsNew.readRepoCommits(repo);
  assert.equal(read.status, "ok");
  assert.deepEqual(
    read.commits.map((commit) => commit.subject),
    ["fix: après la release"],
    "seuls les commits non publiés depuis le dernier tag sont complétés",
  );
});

test("whats-new : champs absents du journal dégradent sans valeur inventée (AC-2)", () => {
  const entry = whatsNew.journalEntryFromRecord({
    at: "2026-12-19T09:00:00Z",
    pr: "100",
    url: "https://github.com/o/app/pull/100",
  });
  assert.equal(entry.project, "unknown");
  assert.equal(entry.title, "unknown");
  assert.equal(entry.mode, "human");
  assert.equal(entry.risk, "unknown");
  assert.equal(entry.visible, false);
  assert.equal(entry.ui, false);
  assert.equal(entry.unproven, false);
  assert.equal(entry.toTest, false);
});

test("whats-new : le curseur compare les dates en instants UTC, offset local compris (AC-3)", () => {
  const cursorBase = join(scratch, "cursor-utc");
  const repoRoot = join(scratch, "utc", "app");
  mkdirSync(repoRoot, { recursive: true });
  const ack = whatsNew.runWhatsNew({
    journal: { status: "ok", file: join(scratch, "utc-journal.jsonl"), records: [] },
    commits: {
      status: "ok",
      root: repoRoot,
      remote: "",
      commits: [
        { sha: "a".repeat(40), at: "2026-12-27T15:00:00+02:00", subject: "feat: commit avec offset", body: "" },
      ],
    },
    cursorBase,
    ack: true,
  });
  assert.equal(ack.state, "cursor-absent");
  assert.deepEqual(ack.acknowledged, ["app"]);

  const report = whatsNew.runWhatsNew({
    journal: {
      status: "ok",
      file: join(scratch, "utc-journal.jsonl"),
      records: [
        {
          at: "2026-12-27T14:00:00.000Z",
          project: "app",
          pr: "9",
          url: "https://github.com/o/app/pull/9",
          title: "fix: une heure après le commit",
          mode: "human",
          risk: "low",
          visible: true,
        },
      ],
    },
    commits: { status: "not-repo" },
    cursorBase,
  });
  assert.equal(report.state, "ok", "l'entrée du journal postérieure d'une heure reste visible");
  assert.ok(report.entries.some((entry) => entry.title === "fix: une heure après le commit"));
});

test("whats-new : un nouveau commit ne disparaît pas derrière un curseur de date plus récent (AC-3)", () => {
  const cursorBase = join(scratch, "cursor-author-date");
  const repoRoot = join(scratch, "author-date", "app");
  mkdirSync(repoRoot, { recursive: true });
  const journal = {
    status: "ok" as const,
    file: join(scratch, "author-date-journal.jsonl"),
    records: [
      {
        at: "2026-12-27T10:00:00.000Z",
        project: "app",
        pr: "10",
        url: "https://github.com/o/app/pull/10",
        title: "feat: déjà vu",
        mode: "human",
        risk: "low",
        visible: true,
      },
    ],
  };
  const ack = whatsNew.runWhatsNew({
    journal,
    commits: { status: "not-repo" },
    cursorBase,
    ack: true,
  });
  assert.deepEqual(ack.acknowledged, ["app"]);

  const report = whatsNew.runWhatsNew({
    journal,
    commits: {
      status: "ok",
      root: repoRoot,
      remote: "",
      commits: [
        { sha: "b".repeat(40), at: "2026-12-26T10:00:00.000Z", subject: "fix: commit daté avant le curseur", body: "" },
      ],
    },
    cursorBase,
  });
  assert.equal(report.state, "ok", "un commit jamais vu n'est pas masqué par une date antérieure au curseur");
  assert.ok(report.entries.some((entry) => entry.title === "fix: commit daté avant le curseur"));
});

test("whats-new : un commit est lu avec sa date de commit, pas sa date d'auteur (AC-1)", () => {
  const repo = join(scratch, "committer-date", "app");
  mkdirSync(repo, { recursive: true });
  git(repo, "init", "-q", "-b", "main");
  writeFileSync(join(repo, "file.txt"), "x\n");
  git(repo, "add", "-A");
  execFileSync(
    "git",
    ["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "fix: date de commit"],
    {
      cwd: repo,
      encoding: "utf8",
      env: { ...process.env, GIT_AUTHOR_DATE: "2020-01-01T00:00:00Z", GIT_COMMITTER_DATE: "2026-12-27T12:00:00Z" },
    },
  );
  const read = whatsNew.readRepoCommits(repo);
  assert.equal(read.status, "ok");
  assert.equal(read.commits[0]?.at, "2026-12-27T12:00:00+00:00");
});

test("whats-new : un homonyme d'un autre Projet ne masque pas un commit visible (AC-1)", () => {
  const repoRoot = join(scratch, "homonyme", "app");
  mkdirSync(repoRoot, { recursive: true });
  const report = whatsNew.runWhatsNew({
    journal: {
      status: "ok",
      file: join(scratch, "homonyme-journal.jsonl"),
      records: [
        {
          at: "2026-12-27T10:00:00Z",
          project: "other",
          pr: "5",
          url: "https://github.com/o/other/pull/5",
          title: "fix: corrige la CI",
          mode: "human",
          risk: "low",
          visible: true,
        },
      ],
    },
    commits: {
      status: "ok",
      root: repoRoot,
      remote: "https://github.com/o/app.git",
      commits: [
        { sha: "c".repeat(40), at: "2026-12-27T11:00:00Z", subject: "fix: corrige la CI (#77)", body: "" },
      ],
    },
    cursorBase: join(scratch, "cursor-homonyme"),
    all: true,
    project: "app",
  });
  assert.equal(report.state, "ok");
  assert.ok(
    report.entries.some((entry) => entry.source === "commit" && entry.title === "fix: corrige la CI (#77)"),
    "le commit du Projet app n'est pas journalisé par un merge homonyme d'un autre Projet",
  );
});

test("whats-new : un même titre avec une PR différente du même Projet n'est pas masqué (AC-1)", () => {
  const repoRoot = join(scratch, "pr-differente", "app");
  mkdirSync(repoRoot, { recursive: true });
  const report = whatsNew.runWhatsNew({
    journal: {
      status: "ok",
      file: join(scratch, "pr-differente-journal.jsonl"),
      records: [
        {
          at: "2026-12-27T10:00:00Z",
          project: "app",
          pr: "5",
          url: "https://github.com/o/app/pull/5",
          title: "fix: corrige la CI",
          mode: "human",
          risk: "low",
          visible: true,
        },
        {
          at: "2026-12-27T10:30:00Z",
          project: "unknown",
          pr: "6",
          url: "https://github.com/o/app/pull/6",
          title: "feat: même titre projet inconnu",
          mode: "human",
          risk: "low",
          visible: true,
        },
      ],
    },
    commits: {
      status: "ok",
      root: repoRoot,
      remote: "https://github.com/o/app.git",
      commits: [
        { sha: "d".repeat(40), at: "2026-12-27T11:00:00Z", subject: "fix: corrige la CI (#77)", body: "" },
        { sha: "e".repeat(40), at: "2026-12-27T11:05:00Z", subject: "feat: même titre projet inconnu (#6)", body: "" },
      ],
    },
    cursorBase: join(scratch, "cursor-pr-differente"),
    all: true,
    project: "app",
  });
  assert.ok(
    report.entries.some((entry) => entry.source === "commit" && entry.title === "fix: corrige la CI (#77)"),
    "PR 5 au journal et PR 77 au commit se contredisent : le commit reste visible",
  );
  assert.ok(
    !report.entries.some((entry) => entry.source === "commit" && entry.title === "feat: même titre projet inconnu (#6)"),
    "un Projet inconnu au journal avec la même PR déduplique toujours le commit",
  );
});

test("whats-new : source illisible (journal ou curseur) est une erreur explicite distincte (AC-4)", () => {
  const badJournal = join(scratch, "bad-journal.jsonl");
  writeFileSync(badJournal, "ceci n'est pas du json\n");
  const journal = whatsNew.readJournal(badJournal);
  assert.equal(journal.status, "invalid");
  assert.throws(
    () => whatsNew.runWhatsNew({ journal, commits: { status: "not-repo" }, cursorBase: join(scratch, "bad-journal-cursors"), all: true }),
    /source illisible : journal/,
  );
  const cursorDir = join(scratch, "bad-cursor");
  mkdirSync(cursorDir, { recursive: true });
  writeFileSync(join(cursorDir, "app.json"), "{oops");
  assert.throws(
    () =>
      whatsNew.runWhatsNew({
        journal: fixtureRead(),
        commits: { status: "not-repo" },
        cursorBase: cursorDir,
        project: "app",
      }),
    /source illisible : curseur/,
  );
  assert.equal(whatsNew.readJournal(join(scratch, "absent-journal.jsonl")).status, "absent");
  assert.equal(whatsNew.readCursor("app", join(scratch, "empty-cursors")).status, "absent");
  assert.ok(!existsSync(join(cursorDir, "other.json")));
});

test("whats-new : curseur par Projet, lecture seule, --ack idempotent et --all l'ignore (AC-3, AC-5)", () => {
  const cursorBase = join(scratch, "cursor-pure");
  const readOnly = whatsNew.runWhatsNew({
    journal: fixtureRead(),
    commits: { status: "not-repo" },
    cursorBase,
  });
  assert.equal(readOnly.state, "cursor-absent");
  assert.match(readOnly.message, /curseur absent/);
  assert.equal(readOnly.cursor.status, "absent");
  assert.ok(readOnly.entries.length > 0);
  assert.ok(!existsSync(cursorBase), "sans --ack, aucun curseur n'est écrit");

  const acked = whatsNew.runWhatsNew({
    journal: fixtureRead(),
    commits: { status: "not-repo" },
    cursorBase,
    project: "app",
    ack: true,
  });
  assert.deepEqual(acked.acknowledged, ["app"]);
  assert.equal(acked.entries.every((entry) => entry.project === "app"), true);
  const appFile = whatsNew.cursorFile("app", cursorBase);
  assert.ok(existsSync(appFile));
  assert.ok(!existsSync(whatsNew.cursorFile("other", cursorBase)), "seul le Projet filtré avance");
  const appCursor = JSON.parse(readFileSync(appFile, "utf8")) as Record<string, unknown>;
  assert.equal(appCursor.version, 1);
  assert.equal(appCursor.project, "app");
  assert.equal(typeof appCursor.at, "string");
  assert.equal(typeof appCursor.id, "string");

  const afterAck = whatsNew.runWhatsNew({
    journal: fixtureRead(),
    commits: { status: "not-repo" },
    cursorBase,
    project: "app",
  });
  assert.equal(afterAck.state, "empty");
  assert.deepEqual(afterAck.entries, []);
  assert.match(afterAck.message, /rien de neuf pour app depuis le curseur/);

  const beforeSecondAck = readFileSync(appFile, "utf8");
  const secondAck = whatsNew.runWhatsNew({
    journal: fixtureRead(),
    commits: { status: "not-repo" },
    cursorBase,
    project: "app",
    ack: true,
  });
  assert.deepEqual(secondAck.acknowledged, []);
  assert.equal(readFileSync(appFile, "utf8"), beforeSecondAck, "--ack est idempotent");

  const all = whatsNew.runWhatsNew({
    journal: fixtureRead(),
    commits: { status: "not-repo" },
    cursorBase,
    project: "app",
    all: true,
  });
  assert.equal(all.state, "ok");
  assert.equal(all.cursor.status, "ignored");
  assert.ok(all.entries.some((entry) => entry.title === "feat(ui): bouton de validation"));

  const untouchedOther = whatsNew.runWhatsNew({
    journal: fixtureRead(),
    commits: { status: "not-repo" },
    cursorBase,
  });
  assert.equal(untouchedOther.state, "cursor-absent", "le Projet other garde son curseur absent");
  assert.ok(untouchedOther.entries.every((entry) => entry.project === "other"));

  const bothAcked = whatsNew.runWhatsNew({
    journal: fixtureRead(),
    commits: { status: "not-repo" },
    cursorBase,
    ack: true,
  });
  assert.deepEqual(bothAcked.acknowledged, ["other"]);
  const finalEmpty = whatsNew.runWhatsNew({
    journal: fixtureRead(),
    commits: { status: "not-repo" },
    cursorBase,
  });
  assert.equal(finalEmpty.state, "empty");
  assert.match(finalEmpty.message, /rien de neuf depuis le curseur/);

  // --all --ack avance tous les Projets sans lire le curseur pour filtrer.
  const allAckBase = join(scratch, "cursor-all-ack");
  const allAck = whatsNew.runWhatsNew({
    journal: fixtureRead(),
    commits: { status: "not-repo" },
    cursorBase: allAckBase,
    all: true,
    ack: true,
  });
  assert.deepEqual(allAck.acknowledged, ["app", "other"]);
  assert.ok(existsSync(whatsNew.cursorFile("app", allAckBase)));
  assert.ok(existsSync(whatsNew.cursorFile("other", allAckBase)));
  assert.equal(
    whatsNew.runWhatsNew({
      journal: fixtureRead(),
      commits: { status: "not-repo" },
      cursorBase: allAckBase,
    }).state,
    "empty",
  );
});

const writeJournalFixture = (state: string): string => {
  const file = join(state, "home-repo/followups/merges.jsonl");
  mkdirSync(join(state, "home-repo/followups"), { recursive: true });
  writeFileSync(file, readFileSync(journalFixture, "utf8"));
  return file;
};

const cliScript = join(root, "scripts/whats-new.mjs");
const runCli = (args: ReadonlyArray<string>, options: { readonly cwd: string; readonly state: string; readonly home?: string }) => {
  const env: Record<string, string | undefined> = { ...process.env, XDG_STATE_HOME: options.state };
  delete env.AGENT_HOME;
  if (options.home !== undefined) env.AGENT_HOME = options.home;
  const result = spawnSync(process.execPath, [cliScript, ...args], {
    cwd: options.cwd,
    encoding: "utf8",
    env,
  });
  return { code: result.status, stdout: result.stdout, stderr: result.stderr, out: `${result.stdout}${result.stderr}` };
};

test("whats-new : CLI --project/--all/--ack/--json, schéma stable et états distincts (AC-3, AC-4, AC-5)", () => {
  const nonRepo = join(scratch, "cli-not-repo");
  mkdirSync(nonRepo, { recursive: true });
  const state = join(scratch, "cli-state-empty");
  mkdirSync(state, { recursive: true });

  // Journal absent : sortie et code distincts de « rien de neuf » et de la source illisible.
  const absent = runCli([], { cwd: nonRepo, state });
  assert.equal(absent.code, 3, absent.out);
  assert.match(absent.stdout, /journal absent/);
  assert.doesNotMatch(absent.stdout, /rien de neuf/);
  const absentJson = runCli(["--json"], { cwd: nonRepo, state });
  assert.equal(absentJson.code, 3, absentJson.out);
  const absentReport = JSON.parse(absentJson.stdout) as Record<string, any>;
  assert.equal(absentReport.version, 1);
  assert.equal(absentReport.state, "journal-absent");
  assert.deepEqual(absentReport.entries, []);

  const populatedState = join(scratch, "cli-state-populated");
  writeJournalFixture(populatedState);

  const first = runCli([], { cwd: nonRepo, state: populatedState });
  assert.equal(first.code, 0, first.out);
  assert.match(first.stdout, /curseur absent/);
  assert.match(first.stdout, /feat\(ui\): bouton de validation/);
  assert.match(first.stdout, /PR: https:\/\/github\.com\/o\/app\/pull\/101/);
  assert.match(first.stdout, /mode: auto/);
  assert.match(first.stdout, /risque: low/);
  assert.match(first.stdout, /à tester \(/);
  assert.doesNotMatch(first.stdout, /docs: guide/);
  assert.ok(!existsSync(join(populatedState, "home-repo/whats-new")), "lecture seule par défaut");

  const firstJson = runCli(["--project", "app", "--json"], { cwd: nonRepo, state: populatedState });
  assert.equal(firstJson.code, 0, firstJson.out);
  const report = JSON.parse(firstJson.stdout) as Record<string, any>;
  assert.deepEqual(Object.keys(report).sort(), [
    "acknowledged",
    "all",
    "commits",
    "cursor",
    "entries",
    "journal",
    "message",
    "project",
    "state",
    "toTest",
    "version",
  ]);
  assert.equal(report.state, "cursor-absent");
  assert.equal(report.project, "app");
  assert.equal(report.cursor.status, "absent");
  assert.ok(report.entries.every((entry: Record<string, unknown>) => entry.project === "app"));
  assert.ok(report.entries.every((entry: Record<string, unknown>) => !String(entry.title).includes("filtre")));
  const entry = report.entries.find((candidate: Record<string, unknown>) => candidate.title === "feat(ui): bouton de validation");
  assert.deepEqual(Object.keys(entry).sort(), [
    "at",
    "id",
    "mode",
    "project",
    "risk",
    "source",
    "title",
    "toTest",
    "toTestReasons",
    "ui",
    "unproven",
    "url",
    "visible",
  ]);
  assert.equal(entry.mode, "auto");
  assert.equal(entry.toTest, true);
  assert.deepEqual(entry.toTestReasons, [
    "changement visible feat/fix/perf/revert",
    "diff UI",
    "Non prouvé non vide",
  ]);

  const ack = runCli(["--project", "app", "--ack", "--json"], { cwd: nonRepo, state: populatedState });
  assert.equal(ack.code, 0, ack.out);
  const ackReport = JSON.parse(ack.stdout) as Record<string, any>;
  assert.deepEqual(ackReport.acknowledged, ["app"]);
  assert.ok(existsSync(join(populatedState, "home-repo/whats-new/app.json")));
  assert.ok(!existsSync(join(populatedState, "home-repo/whats-new/other.json")));

  const empty = runCli([], { cwd: nonRepo, state: populatedState });
  assert.equal(empty.code, 0, empty.out);
  assert.match(empty.stdout, /curseur absent/, "other n'a pas de curseur : son historique reste affiché");
  assert.doesNotMatch(empty.stdout, /bouton de validation/);
  const appEmpty = runCli(["--project", "app"], { cwd: nonRepo, state: populatedState });
  assert.equal(appEmpty.code, 0, appEmpty.out);
  assert.match(appEmpty.stdout, /rien de neuf pour app depuis le curseur/);
  assert.doesNotMatch(appEmpty.stdout, /À tester/);

  const all = runCli(["--project", "app", "--all", "--json"], { cwd: nonRepo, state: populatedState });
  assert.equal(all.code, 0, all.out);
  const allReport = JSON.parse(all.stdout) as Record<string, any>;
  assert.equal(allReport.state, "ok");
  assert.equal(allReport.all, true);
  assert.equal(allReport.cursor.status, "ignored");
  assert.ok(allReport.entries.some((candidate: Record<string, unknown>) => candidate.title === "feat(ui): bouton de validation"));

  // --ack sans --project avance les Projets restants, puis « rien de neuf » partout.
  const ackAll = runCli(["--ack", "--json"], { cwd: nonRepo, state: populatedState });
  assert.equal(ackAll.code, 0, ackAll.out);
  assert.deepEqual((JSON.parse(ackAll.stdout) as Record<string, any>).acknowledged, ["other"]);
  assert.ok(existsSync(join(populatedState, "home-repo/whats-new/app.json")), "le curseur déjà avancé reste en place");
  const nothingNew = runCli(["--json"], { cwd: nonRepo, state: populatedState });
  assert.equal(nothingNew.code, 0, nothingNew.out);
  const nothingReport = JSON.parse(nothingNew.stdout) as Record<string, any>;
  assert.equal(nothingReport.state, "empty");
  assert.deepEqual(nothingReport.entries, []);
  assert.equal(nothingReport.cursor.status, "ok");
  assert.match(nothingReport.message, /rien de neuf/);

  // Source illisible : journal corrompu (code 2) distinct de journal absent (code 3).
  const badState = join(scratch, "cli-state-bad");
  const badJournal = join(badState, "home-repo/followups/merges.jsonl");
  mkdirSync(join(badState, "home-repo/followups"), { recursive: true });
  writeFileSync(badJournal, "{pas du json\n");
  const corrupt = runCli([], { cwd: nonRepo, state: badState });
  assert.equal(corrupt.code, 2, corrupt.out);
  assert.equal(corrupt.stdout, "");
  assert.match(corrupt.stderr, /FAIL whats-new : source illisible : journal/);
  assert.notEqual(corrupt.code, absent.code);
  assert.notEqual(corrupt.stderr, absent.stdout);

  // Curseur corrompu : source illisible par défaut, ignoré par --all.
  const badCursorState = join(scratch, "cli-state-bad-cursor");
  writeJournalFixture(badCursorState);
  mkdirSync(join(badCursorState, "home-repo/whats-new"), { recursive: true });
  writeFileSync(join(badCursorState, "home-repo/whats-new/app.json"), "{oops");
  const badCursor = runCli(["--project", "app"], { cwd: nonRepo, state: badCursorState });
  assert.equal(badCursor.code, 2, badCursor.out);
  assert.match(badCursor.stderr, /source illisible : curseur/);
  const ignoreCursor = runCli(["--project", "app", "--all", "--json"], { cwd: nonRepo, state: badCursorState });
  assert.equal(ignoreCursor.code, 0, ignoreCursor.out);
  assert.equal((JSON.parse(ignoreCursor.stdout) as Record<string, any>).cursor.status, "ignored");

  // Usage invalide : code 2 explicite.
  const badUsage = runCli(["--project"], { cwd: nonRepo, state: populatedState });
  assert.equal(badUsage.code, 2);
  assert.match(badUsage.stderr, /--project exige un nom de Projet/);
});

test("whats-new : CLI lancé dans un dépôt complète avec les commits sans écrire et recette just (AC-1, AC-5)", () => {
  const repo = fixtureRepo("cli-repo");
  const state = join(scratch, "cli-state-repo");
  writeJournalFixture(state);
  const beforeStatus = git(repo, "status", "--porcelain");
  const beforeFiles = readdirSync(repo, { recursive: true }).map(String).sort();

  const result = runCli(["--all", "--json"], { cwd: repo, state });
  assert.equal(result.code, 0, result.out);
  const report = JSON.parse(result.stdout) as Record<string, any>;
  assert.equal(report.commits.status, "ok");
  assert.equal(report.commits.root, repo);
  assert.ok(report.entries.some((entry: Record<string, unknown>) => entry.source === "journal"));
  assert.ok(
    report.entries.some(
      (entry: Record<string, unknown>) =>
        entry.source === "commit" &&
        entry.title === "feat(ui): nouvel écran (#202)" &&
        entry.url === "https://github.com/o/app/pull/202",
    ),
  );
  assert.ok(
    !report.entries.some(
      (entry: Record<string, unknown>) => entry.source === "commit" && String(entry.title).includes("bouton de validation"),
    ),
  );
  assert.equal(git(repo, "status", "--porcelain"), beforeStatus);
  assert.deepEqual(readdirSync(repo, { recursive: true }).map(String).sort(), beforeFiles);

  const summary = spawnSync("just", ["--summary"], { cwd: root, encoding: "utf8" });
  assert.equal(summary.status, 0, summary.stderr);
  assert.match(summary.stdout, /\bwhats-new\b/);

  const env: Record<string, string | undefined> = { ...process.env, XDG_STATE_HOME: state };
  delete env.AGENT_HOME;
  const viaJust = spawnSync(
    "just",
    ["--justfile", join(root, "justfile"), "--working-directory", repo, "whats-new", "--all", "--json"],
    { cwd: repo, encoding: "utf8", env },
  );
  assert.equal(viaJust.status, 0, `${viaJust.stdout}${viaJust.stderr}`);
  const justReport = JSON.parse(viaJust.stdout) as Record<string, any>;
  assert.equal(justReport.commits.status, "ok");
  assert.ok(justReport.entries.some((entry: Record<string, unknown>) => entry.source === "commit"));
});
