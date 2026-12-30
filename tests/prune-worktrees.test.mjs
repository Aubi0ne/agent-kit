import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  realpathSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const KIT_ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const SCRIPT = join(KIT_ROOT, "scripts/prune-worktrees.mjs");
const DAY_MS = 24 * 60 * 60 * 1000;

const git = (cwd, args, options = {}) =>
  execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", ...args], {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    ...options,
  }).trim();

const setAge = (path, days) => {
  const date = new Date(Date.now() - days * DAY_MS);
  utimesSync(path, date, date);
};

const writeGh = (binDir) => {
  const gh = join(binDir, "gh");
  writeFileSync(
    gh,
    `#!/usr/bin/env node
const fs = require("node:fs");
const args = process.argv.slice(2);
if (process.env.FAKE_GH_CALLS) fs.appendFileSync(process.env.FAKE_GH_CALLS, args.join(" ") + "\\n");
if (process.env.FAKE_GH_FAIL === "1") {
  process.stderr.write("gh authentification requise\\n");
  process.exit(1);
}
if (args[0] !== "pr" || args[1] !== "list") {
  process.stderr.write("faux gh : commande inattendue : " + args.join(" ") + "\\n");
  process.exit(1);
}
const at = args.indexOf("--head");
const head = at >= 0 ? args[at + 1] : undefined;
const prs = JSON.parse(fs.readFileSync(process.env.FAKE_GH_PRS, "utf8"));
process.stdout.write(JSON.stringify(prs.filter((pr) => head === undefined || pr.headRefName === head)));
`,
  );
  chmodSync(gh, 0o755);
};

const createWorld = () => {
  const work = mkdtempSync(join(tmpdir(), "prune-worktrees-"));
  const userHome = join(work, "user");
  const home = join(userHome, "workspace", "home-perso");
  const repo = join(userHome, "workspace", "app");
  const bin = join(work, "bin");
  mkdirSync(home, { recursive: true });
  mkdirSync(repo, { recursive: true });
  mkdirSync(bin, { recursive: true });
  copyFileSync(join(KIT_ROOT, "templates/home/justfile"), join(home, "justfile"));
  writeFileSync(
    join(home, "AGENTS.md"),
    "# Home test\n\n## Projets\n\n| Nom | Chemin | Remote | Base | Statut |\n| :--- | :--- | :--- | :--- | :--- |\n| app | `~/workspace/app` | `git@github.com:owner/app.git` | main | actif |\n",
  );
  git(repo, ["init", "-q", "-b", "main"]);
  writeFileSync(join(repo, ".gitignore"), "ignored.log\n");
  writeFileSync(join(repo, "README.md"), "# App\n");
  git(repo, ["add", "-A"]);
  git(repo, ["commit", "-qm", "base"]);
  writeGh(bin);
  const prsFile = join(work, "prs.json");
  writeFileSync(prsFile, "[]\n");
  const world = {
    work,
    userHome,
    home,
    repo,
    bin,
    prsFile,
    prs: [],
    worktreesRoot: join(userHome, "workspace", ".worktrees", "app"),
  };
  return world;
};

const addWorktree = (world, {
  name,
  path = join(world.worktreesRoot, name),
  branch = `agent/${name}`,
  ageDays = 8,
  prepare,
  pr = { state: "MERGED", atHead: true },
}) => {
  mkdirSync(dirname(path), { recursive: true });
  git(world.repo, ["worktree", "add", "-q", "-b", branch, path, "main"]);
  if (prepare !== undefined) prepare(path);
  if (ageDays !== null) setAge(path, ageDays);
  const head = git(path, ["rev-parse", "HEAD"]);
  if (pr !== null) {
    const number = world.prs.length + 1;
    const merged = pr.state === "MERGED";
    world.prs.push({
      number,
      url: `https://github.com/owner/app/pull/${String(number)}`,
      state: pr.state,
      headRefName: branch,
      headRefOid: pr.headRefOid ?? (pr.atHead === false ? "0000000000000000000000000000000000000000" : head),
      mergedAt: merged ? "2026-12-01T10:00:00Z" : null,
    });
    writeFileSync(world.prsFile, JSON.stringify(world.prs));
  }
  return { path, branch, head };
};

const envFor = (world, extra = {}) => ({
  ...process.env,
  HOME: world.userHome,
  AGENT_KIT_DIR: KIT_ROOT,
  PATH: `${world.bin}:${process.env.PATH ?? ""}`,
  FAKE_GH_PRS: world.prsFile,
  ...extra,
});

const runPrune = (world, args, { viaJust = false, env = {} } = {}) => {
  const command = viaJust ? "just" : process.execPath;
  const baseArgs = viaJust
    ? ["--justfile", join(world.home, "justfile"), "--working-directory", world.home, "prune-worktrees"]
    : [SCRIPT, "--home", world.home];
  const result = spawnSync(command, [...baseArgs, ...args], {
    cwd: KIT_ROOT,
    encoding: "utf8",
    env: envFor(world, env),
  });
  return { status: result.status, out: `${result.stdout}${result.stderr}`, stdout: result.stdout, stderr: result.stderr };
};

const worktreeList = (repo) => git(repo, ["worktree", "list", "--porcelain"]);

const waitFor = (predicate) => {
  const sab = new Int32Array(new SharedArrayBuffer(4));
  for (let index = 0; index < 300; index += 1) {
    if (predicate()) return true;
    Atomics.wait(sab, 0, 0, 10);
  }
  return false;
};

test("worktree retention : dry-run exhaustif, --apply supprime seul le candidat valide et garde les branches (#429)", async () => {
  const world = createWorld();
  const children = [];
  try {
    const valid = addWorktree(world, { name: "done-old" });
    const dirty = addWorktree(world, {
      name: "dirty",
      prepare: (path) => writeFileSync(join(path, "README.md"), "# sale\n"),
    });
    const ignored = addWorktree(world, {
      name: "ignored",
      prepare: (path) => writeFileSync(join(path, "ignored.log"), "log\n"),
    });
    const open = addWorktree(world, { name: "open-pr", pr: { state: "OPEN" } });
    const recent = addWorktree(world, { name: "recent", ageDays: 1 });
    const almostOld = addWorktree(world, { name: "almost-old", ageDays: 6.9 });
    const mergedOther = addWorktree(world, { name: "merged-other", pr: { state: "MERGED", atHead: false } });
    const noPr = addWorktree(world, { name: "no-pr", pr: null });
    const activeCwd = addWorktree(world, { name: "active-cwd" });
    const activeCmd = addWorktree(world, { name: "active-cmd" });
    const t3 = addWorktree(world, {
      name: "t3-run",
      path: join(world.userHome, ".t3", "worktrees", "app", "t3-run"),
    });
    const outside = addWorktree(world, { name: "outside", path: join(world.work, "outside", "wt") });
    const stale = addWorktree(world, { name: "stale" });
    rmSync(stale.path, { recursive: true, force: true });
    const ghost = join(world.userHome, "workspace", ".worktrees", "ghost", "old-run");
    mkdirSync(ghost, { recursive: true });
    writeFileSync(join(ghost, ".git"), "gitdir: /absent\n");

    const cwdChild = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], {
      cwd: activeCwd.path,
      stdio: "ignore",
    });
    children.push(cwdChild);
    const cmdChild = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)", activeCmd.path], {
      cwd: world.work,
      stdio: "ignore",
    });
    children.push(cmdChild);
    assert.equal(
      waitFor(() => {
        try {
          return readlinkSync(`/proc/${String(cwdChild.pid)}/cwd`) === realpathSync(activeCwd.path);
        } catch {
          return false;
        }
      }),
      true,
      "processus cwd prêt",
    );
    assert.equal(
      waitFor(() => {
        try {
          return readFileSync(`/proc/${String(cmdChild.pid)}/cmdline`, "utf8").includes(activeCmd.path);
        } catch {
          return false;
        }
      }),
      true,
      "processus cmdline prêt",
    );

    const listBefore = worktreeList(world.repo);
    const calls = join(world.work, "gh-calls.log");
    const dry = runPrune(world, [], { viaJust: true, env: { FAKE_GH_CALLS: calls } });
    assert.equal(dry.status, 0, dry.out);
    assert.match(dry.stdout, /mode : dry-run/);
    const lineFor = (path) => dry.stdout.split("\n").find((line) => line.includes(path));
    assert.match(lineFor(valid.path), /^candidat /);
    assert.match(lineFor(valid.path), /PR #\d+ mergée au HEAD [0-9a-f]{7}, âge 8\.0 j/);
    assert.match(lineFor(valid.path), /\(\d+(?:\.\d+)? (?:o|KiB|MiB|GiB)\)/);
    assert.match(lineFor(dirty.path), /^refus .*arbre sale/);
    assert.match(lineFor(ignored.path), /^refus .*fichiers ignorés présents : ignored\.log/);
    assert.match(lineFor(open.path), /^refus .*PR #\d+ ouverte, non mergée/);
    assert.match(lineFor(recent.path), /^refus .*trop récent \(1\.0 j ≤ 7 j\)/);
    assert.match(lineFor(almostOld.path), /^refus .*trop récent/);
    assert.match(lineFor(mergedOther.path), /^refus .*mergée sur 0000000 ≠ HEAD/);
    assert.match(lineFor(noPr.path), /^refus .*aucune PR mergée au HEAD/);
    assert.match(lineFor(activeCwd.path), /^refus .*processus actif \(pid \d+\) référence le worktree/);
    assert.match(lineFor(activeCmd.path), /^refus .*processus actif \(pid \d+\) référence le worktree/);
    assert.match(lineFor(t3.path), /^refus .*hors périmètre T3 \(~\/\.t3\/worktrees\/\)/);
    assert.match(lineFor(outside.path), /^refus .*chemin hors ~\/workspace\/\.worktrees\/app\//);
    assert.match(lineFor(stale.path), /^refus .*dossier absent \(worktree prunable\)/);
    assert.match(lineFor(ghost), /^refus .*projet « ghost » absent de ## Projets/);
    assert.match(dry.stdout, /dry-run : 1 candidat\(s\), 13 refusé\(s\), aucune suppression/);
    assert.equal(worktreeList(world.repo), listBefore, "dry-run : liste git worktree inchangée");
    assert.equal(existsSync(valid.path), true, "dry-run : aucun worktree supprimé");
    assert.equal(readFileSync(calls, "utf8").includes("pr list"), true, "dry-run : PR relues sans écriture");

    const apply = runPrune(world, ["--apply"], { viaJust: true });
    assert.equal(apply.status, 0, apply.out);
    assert.match(apply.stdout, /mode : apply/);
    assert.match(apply.stdout, new RegExp(`^supprimé ${valid.path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} `, "m"));
    assert.match(apply.stdout, /refus .*arbre sale/);
    assert.match(apply.stdout, /refus .*fichiers ignorés présents/);
    assert.match(apply.stdout, /refus .*processus actif/);
    assert.match(apply.stdout, /refus .*hors périmètre T3/);
    assert.match(apply.stdout, /prune app : git worktree prune/);
    assert.match(apply.stdout, /apply : 1 candidat\(s\), 13 refusé\(s\)/);
    assert.equal(existsSync(valid.path), false, "candidat valide retiré");
    for (const kept of [dirty, ignored, open, recent, almostOld, mergedOther, noPr, activeCwd, activeCmd, t3, outside, ghost]) {
      assert.equal(existsSync(kept.path ?? kept), true, `conservé : ${kept.path ?? kept}`);
    }
    assert.equal(git(world.repo, ["rev-parse", "--verify", `refs/heads/${valid.branch}`]), valid.head, "branche conservée");
    const listAfter = worktreeList(world.repo);
    assert.equal(listAfter.includes(valid.path), false, "candidat retiré de git worktree list");
    assert.equal(listAfter.includes(stale.path), false, "git worktree prune exécuté (entrée prunable disparue)");
    for (const kept of [dirty, ignored, open, recent, activeCwd, activeCmd, t3, outside]) {
      assert.equal(listAfter.includes(kept.path), true, `worktree conservé : ${kept.path}`);
    }

    const second = runPrune(world, ["--apply"], { viaJust: true });
    assert.equal(second.status, 0, second.out);
    assert.match(second.stdout, /apply : 0 candidat\(s\), \d+ refusé\(s\)/);
  } finally {
    for (const child of children) {
      if (child.exitCode === null) {
        child.kill("SIGKILL");
        await once(child, "exit");
      }
    }
    rmSync(world.work, { recursive: true, force: true });
  }
});

test("worktree retention : la recette reste opt-in, hors workflows et runs (#429 AC-5)", () => {
  const kitJust = readFileSync(join(KIT_ROOT, "justfile"), "utf8");
  const homeJust = readFileSync(join(KIT_ROOT, "templates/home/justfile"), "utf8");
  assert.match(kitJust, /^prune-worktrees \*args:/m);
  assert.match(homeJust, /^prune-worktrees \*args:/m);
  assert.match(homeJust, /--home "\{\{ justfile_directory\(\) \}\}"/);
  const workflows = [
    ...readdirSync(join(KIT_ROOT, ".t3/workflows"))
      .filter((name) => name.endsWith(".ts"))
      .map((name) => join(KIT_ROOT, ".t3/workflows", name)),
    ...readdirSync(join(KIT_ROOT, ".github/workflows")).map((name) => join(KIT_ROOT, ".github/workflows", name)),
  ];
  for (const file of workflows) {
    assert.doesNotMatch(readFileSync(file, "utf8"), /prune-worktrees/, `référence inattendue dans ${file}`);
  }
});

test("worktree retention : options invalides et PR illisible échouent fermé", () => {
  const world = createWorld();
  try {
    const candidate = addWorktree(world, { name: "gh-fail" });
    const bad = runPrune(world, ["--inconnu"]);
    assert.equal(bad.status, 2, bad.out);
    assert.match(bad.stderr, /option inconnue : --inconnu/);
    const failed = runPrune(world, [], { env: { FAKE_GH_FAIL: "1" } });
    assert.equal(failed.status, 0, failed.out);
    assert.match(failed.stdout, new RegExp(`${candidate.path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}.*PR illisible : gh authentification requise`));
    assert.equal(existsSync(candidate.path), true);
  } finally {
    rmSync(world.work, { recursive: true, force: true });
  }
});
