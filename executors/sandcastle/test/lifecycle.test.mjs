import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import {
  LifecycleError,
  cloneArgs,
  createRunClone,
  finalizeRun,
  orphanFilters,
  parseAge,
  readMarker,
  sessionDir,
  sweepOrphans,
  sweepRuns,
} from "../lib/lifecycle.mjs";
import { PINNED_SHA } from "./fixtures.mjs";

const scratch = mkdtempSync(join(tmpdir(), "executor-lifecycle-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

const git = (cwd, ...args) =>
  execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "t",
      GIT_AUTHOR_EMAIL: "t@t",
      GIT_COMMITTER_NAME: "t",
      GIT_COMMITTER_EMAIL: "t@t",
    },
  }).trim();

const sourceRepo = (name) => {
  const dir = join(scratch, name);
  mkdirSync(dir, { recursive: true });
  git(dir, "init", "-q", "-b", "main");
  writeFileSync(join(dir, "README.md"), "base\n");
  git(dir, "add", ".");
  git(dir, "commit", "-q", "-m", "base");
  return { dir, base: git(dir, "rev-parse", "HEAD") };
};

test("clone : git clone --no-hardlinks, jamais un worktree", () => {
  const args = cloneArgs("/src/project", "/runs/run-42/clone");
  assert.deepEqual(args, ["clone", "--no-hardlinks", "--quiet", "/src/project", "/runs/run-42/clone"]);
});

test("clone : un vrai .git, une branche au SHA de base, la source intacte", () => {
  const { dir: source, base } = sourceRepo("source-clone-run");
  const runDir = join(scratch, "run-1");
  const run = createRunClone({
    source,
    runDir,
    branch: "agent/issue-42",
    base,
    runId: "run-1",
    now: new Date("2026-12-06T10:00:00Z"),
  });
  assert.equal(run.created, true);
  assert.equal(lstatSync(join(run.clone, ".git")).isDirectory(), true);
  assert.equal(git(run.clone, "rev-parse", "HEAD"), base);
  assert.throws(() => git(run.clone, "symbolic-ref", "-q", "--short", "HEAD"), /Command failed/);
  assert.equal(git(source, "branch", "--show-current"), "main");
  const marker = readMarker(runDir);
  assert.equal(marker.runId, "run-1");
  assert.equal(marker.status, "running");
  assert.equal(marker.createdAt, "2026-12-06T10:00:00.000Z");
  assert.equal(sessionDir(runDir), join(runDir, "sessions"));
  assert.equal(existsSync(join(source, ".git/worktrees/run-1")), false);

  const again = createRunClone({ source, runDir, branch: "agent/issue-42", base, runId: "run-1" });
  assert.equal(again.created, false);
  assert.equal(again.clone, run.clone);
});

test("clone : `start` fait partir le clone d'une tête de PR, la base reste celle du run", () => {
  const { dir: source, base } = sourceRepo("source-start");
  git(source, "checkout", "-q", "-b", "pr");
  git(source, "commit", "-q", "--allow-empty", "-m", "tête de PR");
  const start = git(source, "rev-parse", "HEAD");
  git(source, "checkout", "-q", "main");
  const run = createRunClone({ source, runDir: join(scratch, "run-start"), branch: "agent/rework", base, start, runId: "run-start" });
  assert.equal(git(run.clone, "rev-parse", "HEAD"), start);
  assert.equal(run.marker.base, base);
  assert.equal(run.marker.start, start);
  assert.throws(
    () => createRunClone({ source, runDir: join(scratch, "run-start-named"), branch: "agent/x", base, start: "pr", runId: "r" }),
    (error) => error instanceof LifecycleError && error.code === "EBASE",
  );
});

test("clone : une base nommée est refusée", () => {
  const { dir: source } = sourceRepo("source-named");
  assert.throws(
    () => createRunClone({ source, runDir: join(scratch, "named-run"), branch: "agent/x", base: "main", runId: "r" }),
    (error) => error instanceof LifecycleError && error.code === "EBASE",
  );
});

test("cycle : succès supprime le clone et les sessions ; échec ou ask les garde", () => {
  const base = PINNED_SHA;
  const success = join(scratch, "success-run");
  mkdirSync(join(success, "clone"), { recursive: true });
  mkdirSync(join(success, "sessions"), { recursive: true });
  writeFileSync(join(success, ".agent-kit-run.json"), JSON.stringify({ runId: "s", status: "running" }));
  assert.deepEqual(finalizeRun({ runDir: success, status: "success" }), { removed: true });
  assert.equal(existsSync(success), false);

  for (const status of ["failed", "ask"]) {
    const runDir = join(scratch, `${status}-run`);
    mkdirSync(join(runDir, "clone"), { recursive: true });
    writeFileSync(join(runDir, ".agent-kit-run.json"), JSON.stringify({ runId: status, status: "running" }));
    const report = finalizeRun({ runDir, status, now: new Date("2026-12-06T11:00:00Z") });
    assert.deepEqual(report, { removed: false });
    assert.equal(existsSync(join(runDir, "clone")), true);
    assert.equal(readMarker(runDir).status, status);
    assert.equal(readMarker(runDir).finishedAt, "2026-12-06T11:00:00.000Z");
  }
  assert.equal(base.length, 40);
});

test("sweep : 7d se lit en millisecondes", () => {
  assert.equal(parseAge("7d"), 7 * 24 * 60 * 60 * 1000);
  assert.equal(parseAge("12h"), 12 * 60 * 60 * 1000);
  for (const bad of ["0d", "-1d", "7", "sept jours", ""]) {
    assert.throws(() => parseAge(bad), (error) => error instanceof LifecycleError && error.code === "EAGE");
  }
});

test("sweep : seuls les runs marqués, anciens, sont supprimés", () => {
  const root = join(scratch, "sweep-root");
  mkdirSync(root, { recursive: true });
  const day = 24 * 60 * 60 * 1000;
  const now = Date.parse("2026-12-06T00:00:00Z");
  const make = (name, createdAt, marker = true) => {
    const dir = join(root, name);
    mkdirSync(join(dir, "clone"), { recursive: true });
    if (marker) writeFileSync(join(dir, ".agent-kit-run.json"), JSON.stringify({ runId: name, status: "failed", createdAt }));
    return dir;
  };
  const old = make("old-run", new Date(now - 8 * day).toISOString());
  const recent = make("recent-run", new Date(now - 1 * day).toISOString());
  const unmarked = make("unmarked", new Date(now - 9 * day).toISOString(), false);
  symlinkSync(old, join(root, "lien"));
  const removed = sweepRuns({ root, olderThan: "7d", now });
  assert.deepEqual(removed, ["old-run"]);
  assert.equal(existsSync(old), false);
  assert.equal(existsSync(recent), true);
  assert.equal(existsSync(unmarked), true);
  assert.equal(lstatSync(join(root, "lien")).isSymbolicLink(), true);
});

test("orphelins : les filtres portent le run et l'étape", () => {
  assert.deepEqual(orphanFilters("run-42", "implement"), [
    "ps",
    "-aq",
    "--filter",
    "label=agent-kit.run=run-42",
    "--filter",
    "label=agent-kit.step=implement",
  ]);
});

test("orphelins : docker rm -f avant une relance, rien quand aucune Cage", () => {
  const calls = [];
  const ids = sweepOrphans({
    runId: "run-42",
    step: "implement",
    run: (command, args) => {
      calls.push([command, ...args]);
      return "abc123\ndef456\n";
    },
    remove: (command, args) => {
      calls.push([command, ...args]);
      return "";
    },
  });
  assert.deepEqual(ids, ["abc123", "def456"]);
  assert.deepEqual(calls[0], ["docker", ...orphanFilters("run-42", "implement")]);
  assert.deepEqual(calls[1], ["docker", "rm", "-f", "abc123", "def456"]);

  const quiet = [];
  const none = sweepOrphans({
    runId: "run-42",
    step: "gate",
    run: (command, args) => {
      quiet.push([command, ...args]);
      return "";
    },
    remove: () => assert.fail("aucune Cage ne doit être supprimée"),
  });
  assert.deepEqual(none, []);
  assert.equal(quiet.length, 1);
});

test("orphelins : un nom de run est validé avant docker", () => {
  assert.throws(
    () => sweepOrphans({ runId: "run; rm -rf /", step: "gate", run: () => "", remove: () => "" }),
    (error) => error instanceof LifecycleError && error.code === "ERUNID",
  );
});

test("marqueur : absent ou illisible est refusé", () => {
  assert.throws(() => readMarker(join(scratch, "absent")), (error) => error instanceof LifecycleError && error.code === "EMARKER");
  const dir = join(scratch, "bad-marker");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, ".agent-kit-run.json"), "pas du json");
  assert.throws(() => readMarker(dir), (error) => error instanceof LifecycleError && error.code === "EMARKER");
});

test("marqueur : le contenu est relu", () => {
  const dir = join(scratch, "marker");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, ".agent-kit-run.json"), JSON.stringify({ runId: "run-42", status: "running" }));
  assert.deepEqual(readMarker(dir), { runId: "run-42", status: "running" });
  assert.match(readFileSync(join(dir, ".agent-kit-run.json"), "utf8"), /run-42/);
});
