import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import {
  HarvestError,
  bundleCommand,
  bundleInCage,
  copyRegularFile,
  importBundle,
  safeHarvest,
} from "../lib/harvest.mjs";
import { PINNED_SHA } from "./fixtures.mjs";

const scratch = mkdtempSync(join(tmpdir(), "executor-harvest-"));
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

const repo = (name) => {
  const dir = join(scratch, name);
  mkdirSync(dir, { recursive: true });
  git(dir, "init", "-q", "-b", "main");
  writeFileSync(join(dir, "README.md"), `${name}\n`);
  git(dir, "add", ".");
  git(dir, "commit", "-q", "-m", "base");
  return { dir, base: git(dir, "rev-parse", "HEAD") };
};

test("récolte : un dossier régulier est copié", () => {
  const source = join(scratch, "regular");
  mkdirSync(join(source, "sub"), { recursive: true });
  writeFileSync(join(source, "a.txt"), "a\n");
  writeFileSync(join(source, "sub/b.txt"), "b\n");
  const dest = join(scratch, "regular-out");
  const report = safeHarvest({ source, dest });
  assert.deepEqual(report, { files: 2, bytes: 4 });
  assert.equal(execFileSync("cat", [join(dest, "sub/b.txt")], { encoding: "utf8" }), "b\n");
});

test("récolte : une destination non vide exige merge, qui remplace un fichier régulier", () => {
  const source = join(scratch, "merge-src");
  mkdirSync(source);
  writeFileSync(join(source, "verify.log"), "neuf\n");
  const dest = join(scratch, "merge-out");
  mkdirSync(dest);
  writeFileSync(join(dest, "verify.log"), "ancien\n");
  writeFileSync(join(dest, "plan.md"), "plan existant\n");
  assert.throws(
    () => safeHarvest({ source, dest }),
    (error) => error instanceof HarvestError && error.code === "EDEST",
  );
  assert.deepEqual(safeHarvest({ source, dest, merge: true }), { files: 1, bytes: 5 });
  assert.equal(execFileSync("cat", [join(dest, "verify.log")], { encoding: "utf8" }), "neuf\n");
  assert.equal(execFileSync("cat", [join(dest, "plan.md")], { encoding: "utf8" }), "plan existant\n", "un fichier étranger est conservé");
});

test("récolte : merge refuse un lien symbolique déjà présent dans la destination", () => {
  const source = join(scratch, "merge-symlink-src");
  mkdirSync(source);
  writeFileSync(join(source, "verify.log"), "neuf\n");
  const dest = join(scratch, "merge-symlink-out");
  mkdirSync(dest);
  writeFileSync(join(dest, "keep.txt"), "garde\n");
  const outside = join(scratch, "outside.txt");
  writeFileSync(outside, "intact\n");
  symlinkSync(outside, join(dest, "verify.log"));
  assert.throws(
    () => safeHarvest({ source, dest, merge: true }),
    (error) => error instanceof HarvestError && error.code === "ESYMLINK",
  );
  assert.equal(execFileSync("cat", [outside], { encoding: "utf8" }), "intact\n", "la cible du lien n'est jamais écrite");
  assert.equal(existsSync(join(dest, "keep.txt")), true, "une fusion en échec ne détruit pas les preuves déjà là");
});

test("récolte : un lien symbolique est refusé et la destination est retirée", () => {
  const source = join(scratch, "symlink");
  mkdirSync(source);
  writeFileSync(join(source, "a.txt"), "a\n");
  symlinkSync("a.txt", join(source, "lien"));
  const dest = join(scratch, "symlink-out");
  assert.throws(
    () => safeHarvest({ source, dest }),
    (error) => error instanceof HarvestError && error.code === "ESYMLINK" && /lien/.test(error.message),
  );
  assert.equal(existsSync(dest), false);
});

test("récolte : un fichier spécial (FIFO) est refusé", () => {
  const source = join(scratch, "fifo");
  mkdirSync(source);
  execFileSync("mkfifo", [join(source, "tube")]);
  assert.throws(
    () => safeHarvest({ source, dest: join(scratch, "fifo-out") }),
    (error) => error instanceof HarvestError && error.code === "ESPECIAL",
  );
});

test("récolte : une demande avec .. ou absolue est refusée", () => {
  const source = join(scratch, "traversal");
  mkdirSync(source);
  writeFileSync(join(source, "a.txt"), "a\n");
  assert.throws(
    () => safeHarvest({ source, dest: join(scratch, "travel-out"), paths: ["../secret"] }),
    (error) => error instanceof HarvestError && error.code === "ETRAVERSAL",
  );
  assert.throws(
    () => safeHarvest({ source, dest: join(scratch, "abs-out"), paths: ["/etc/passwd"] }),
    (error) => error instanceof HarvestError && error.code === "ETRAVERSAL",
  );
});

test("récolte : le quota de fichiers est refusé", () => {
  const source = join(scratch, "count");
  mkdirSync(source);
  for (let index = 0; index < 3; index += 1) writeFileSync(join(source, `f${index}.txt`), "x");
  assert.throws(
    () => safeHarvest({ source, dest: join(scratch, "count-out"), maxFiles: 2 }),
    (error) => error instanceof HarvestError && error.code === "ECOUNT",
  );
});

test("récolte : le quota d'octets est refusé", () => {
  const source = join(scratch, "size");
  mkdirSync(source);
  writeFileSync(join(source, "gros.txt"), "x".repeat(20));
  assert.throws(
    () => safeHarvest({ source, dest: join(scratch, "size-out"), maxBytes: 10 }),
    (error) => error instanceof HarvestError && error.code === "ESIZE",
  );
});

test("récolte : copier un fichier régulier refuse le lien symbolique", () => {
  const source = join(scratch, "regular-file-source");
  mkdirSync(source);
  writeFileSync(join(source, "a.txt"), "a\n");
  symlinkSync("a.txt", join(source, "lien"));
  assert.throws(
    () => copyRegularFile(join(source, "lien"), join(scratch, "lien-copie")),
    (error) => error instanceof HarvestError && error.code === "ESYMLINK",
  );
});

test("bundle : la commande fige base..HEAD, jamais une branche", () => {
  assert.equal(bundleCommand(PINNED_SHA, "/run/evidence/run.bundle"), `git bundle create '/run/evidence/run.bundle' '${PINNED_SHA}..HEAD'`);
  assert.throws(() => bundleCommand("main", "/tmp/x.bundle"), (error) => error instanceof HarvestError && error.code === "EBASE");
});

test("bundle : la Cage exécute la commande, un code non nul est refusé", async () => {
  const calls = [];
  const sandbox = {
    async exec(command) {
      calls.push(command);
      return { exitCode: 0, stdout: "", stderr: "" };
    },
  };
  await bundleInCage({ sandbox, base: PINNED_SHA, out: "/run/evidence/run.bundle" });
  assert.deepEqual(calls, [bundleCommand(PINNED_SHA, "/run/evidence/run.bundle")]);
  const failing = {
    async exec() {
      return { exitCode: 128, stdout: "", stderr: "fatal: bad revision" };
    },
  };
  await assert.rejects(
    bundleInCage({ sandbox: failing, base: PINNED_SHA, out: "/run/evidence/x.bundle" }),
    (error) => error instanceof HarvestError && error.code === "EBUNDLE" && /bad revision/.test(error.message),
  );
});

test("bundle : verify puis fetch côté hôte, sans toucher main", () => {
  const { dir: source, base } = repo("source");
  const clone = join(scratch, "source-clone");
  git(scratch, "clone", "-q", "--no-hardlinks", source, clone);
  git(clone, "checkout", "-q", "-b", "agent/issue-42", base);
  writeFileSync(join(clone, "fix.txt"), "fix\n");
  git(clone, "add", ".");
  git(clone, "commit", "-q", "-m", "fix");
  const head = git(clone, "rev-parse", "HEAD");
  const bundle = join(scratch, "run.bundle");
  git(clone, "bundle", "create", bundle, `${base}..HEAD`);

  const imported = importBundle({ bundle, hostRepo: source, branch: "agent/issue-42", runId: "run-42" });
  assert.equal(imported.head, head);
  assert.equal(imported.ref, "refs/agent-kit/run-42/agent/issue-42");
  assert.equal(git(source, "rev-parse", imported.ref), head);
  assert.equal(git(source, "rev-parse", "main"), base);
});

test("bundle : l'import sur l'hôte n'exécute aucun hook du dépôt (AC-6)", () => {
  const { dir: source, base } = repo("source-hooks");
  const clone = join(scratch, "source-hooks-clone");
  git(scratch, "clone", "-q", "--no-hardlinks", source, clone);
  git(clone, "checkout", "-q", "-b", "agent/hooks", base);
  writeFileSync(join(clone, "fix.txt"), "fix\n");
  git(clone, "add", ".");
  git(clone, "commit", "-q", "-m", "fix");
  const bundle = join(scratch, "source-hooks.bundle");
  git(clone, "bundle", "create", bundle, `${base}..HEAD`);

  const trap = join(scratch, "source-hooks-trap");
  mkdirSync(join(source, ".githooks"), { recursive: true });
  writeFileSync(
    join(source, ".githooks/reference-transaction"),
    `#!/usr/bin/env bash\nprintf 'hook' >> ${JSON.stringify(trap)}\n`,
  );
  chmodSync(join(source, ".githooks/reference-transaction"), 0o755);
  git(source, "config", "core.hooksPath", ".githooks");

  importBundle({ bundle, hostRepo: source, branch: "agent/hooks", runId: "run-hooks" });
  assert.equal(existsSync(trap), false, "le fetch du bundle ne déclenche pas reference-transaction");

  // Canary du canary : un fetch sans neutralisation exécute bien le hook du dépôt hôte.
  git(source, "fetch", "--no-tags", bundle, "HEAD:refs/agent-kit/raw/agent/hooks");
  assert.equal(existsSync(trap), true, "le hook piégé mord quand l'hôte oublie core.hooksPath=/dev/null");
});

test("bundle : un fichier qui n'est pas un bundle est refusé avant fetch", () => {
  const { dir: source } = repo("source-invalid");
  const bogus = join(scratch, "bogus.bundle");
  writeFileSync(bogus, "pas un bundle\n");
  assert.throws(
    () => importBundle({ bundle: bogus, hostRepo: source, branch: "agent/x", runId: "run-1" }),
    (error) => error instanceof HarvestError && error.code === "EBUNDLE",
  );
});
