import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  chooseDate,
  findDateErrors,
  findDuplicateErrors,
  parseAdr,
  readAdrs,
  renderIndex,
} from "../scripts/adr-index.mjs";

const script = join(dirname(fileURLToPath(import.meta.url)), "..", "scripts", "adr-index.mjs");

const git = (root, args, env = {}) =>
  execFileSync("git", args, { cwd: root, env: { ...process.env, ...env }, encoding: "utf8", stdio: "pipe" });

const initRepo = (root) => {
  git(root, ["init", "-q"]);
  git(root, ["config", "user.email", "fixture@example.com"]);
  git(root, ["config", "user.name", "Fixture"]);
};

const commitAll = (root, message, date) => {
  git(root, ["add", "-A"]);
  git(root, ["commit", "-q", "-m", message], { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date });
};

test("parseAdr lit numéro, titre, statut et date d'en-tête", () => {
  const adr = parseAdr("0001-a.md", "# Une décision\n\n**Date :** 2026-01-02\n\nStatus: accepted\n");
  assert.deepEqual(adr, {
    file: "0001-a.md",
    number: "0001",
    title: "Une décision",
    status: "accepted",
    date: "2026-01-02",
  });
});

test("parseAdr lit les variantes de date d'en-tête et ignore une date de prose", () => {
  assert.equal(parseAdr("0002-b.md", "# B\n\nDate: 2026-03-04\n")?.date, "2026-03-04");
  assert.equal(parseAdr("0003-c.md", "# C\n\n**Date:** 2026-05-06\n")?.date, "2026-05-06");
  assert.equal(parseAdr("0004-d.md", "# D\n\n**Statut :** accepté le 2026-07-08\n")?.date, "2026-07-08");
  assert.equal(parseAdr("0005-e.md", "# E\n\nLe 2026-09-10, décision.\n")?.date, undefined);
  assert.equal(parseAdr("0006-f.md", "# F\n\n**Date :** 2026-02-30\n")?.date, undefined);
});

test("parseAdr accepte un statut en gras", () => {
  const adr = parseAdr("0002-b.md", "# B\n\n**Statut :** validé\n");
  assert.equal(adr?.status, "validé");
});

test("renderIndex trie et échappe les cellules", () => {
  const text = renderIndex([
    { file: "0002-b.md", number: "0002", title: "B | C", status: "—", date: "2026-01-02" },
    { file: "0001-a.md", number: "0001", title: "A", status: "accepted", date: "2026-01-01" },
  ]);
  assert.match(text, /\| 0001 \| \[A\]\(0001-a\.md\) \| accepted \| 2026-01-01 \|/);
  assert.match(text, /\| 0002 \| \[B \\\| C\]\(0002-b\.md\) \| — \| 2026-01-02 \|/);
  assert.ok(text.indexOf("0001") < text.indexOf("0002"));
});

test("chooseDate préfère la date d'en-tête à celle de l'index", () => {
  assert.equal(chooseDate("2026-01-02", "2026-01-01"), "2026-01-02");
  assert.equal(chooseDate(undefined, "2026-01-01"), "2026-01-01");
  assert.equal(chooseDate(undefined, undefined), undefined);
});

test("readAdrs reprend la date de l'index quand l'ADR n'a pas de date d'en-tête", () => {
  const root = mkdtempSync(join(tmpdir(), "adr-index-"));
  try {
    mkdirSync(join(root, "docs/adr"), { recursive: true });
    writeFileSync(join(root, "docs/adr/0001-a.md"), "# A\n\nStatus: accepted\n");
    writeFileSync(join(root, "docs/adr/README.md"), "| 0001 | [A](0001-a.md) | accepted | 2026-01-01 |\n");
    const [adr] = readAdrs(root);
    assert.equal(adr?.date, "2026-01-01");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("un ADR sans date d'en-tête garde la date de l'index, pas celle du commit git", () => {
  const root = mkdtempSync(join(tmpdir(), "adr-index-legacy-"));
  try {
    mkdirSync(join(root, "docs/adr"), { recursive: true });
    initRepo(root);
    writeFileSync(join(root, "docs/adr/0001-a.md"), "# A\n\nStatus: accepted\n");
    writeFileSync(join(root, "docs/adr/README.md"), "| 0001 | [A](0001-a.md) | accepted | 2026-01-01 |\n");
    commitAll(root, "docs: adr", "2026-12-10T23:30:00+0000");
    const [adr] = readAdrs(root);
    assert.equal(adr?.date, "2026-01-01");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("un ADR sans date d'en-tête ni date d'index échoue explicitement", () => {
  const root = mkdtempSync(join(tmpdir(), "adr-index-sans-date-"));
  try {
    mkdirSync(join(root, "docs/adr"), { recursive: true });
    writeFileSync(join(root, "docs/adr/0001-a.md"), "# Sans date\n\nStatus: accepted\n");
    const adrs = readAdrs(root);
    assert.equal(adrs[0]?.date, undefined);
    assert.equal(findDateErrors(adrs).length, 1);
    const check = spawnSync(process.execPath, [script, "--check", root], { encoding: "utf8" });
    assert.equal(check.status, 1);
    assert.match(check.stderr, /0001-a\.md n'a pas de date lisible/);
    const generate = spawnSync(process.execPath, [script, root], { encoding: "utf8" });
    assert.equal(generate.status, 1);
    assert.equal(existsSync(join(root, "docs/adr/README.md")), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("les ADR du dépôt ont tous une date et l'index est à jour", () => {
  const root = join(dirname(fileURLToPath(import.meta.url)), "..");
  const adrs = readAdrs(root);
  assert.ok(adrs.length > 0);
  assert.deepEqual(findDateErrors(adrs), []);
  execFileSync(process.execPath, [script, "--check", root], { encoding: "utf8" });
});

test("un doublon d'ADR échoue", () => {
  assert.equal(
    findDuplicateErrors([
      { file: "0003-a.md", number: "0003" },
      { file: "0003-b.md", number: "0003" },
    ]).length,
    1,
  );
});

test("la date d'en-tête prime sur la date de commit, et un commit ultérieur ne dérive pas", () => {
  const root = mkdtempSync(join(tmpdir(), "adr-index-git-"));
  try {
    mkdirSync(join(root, "docs/adr"), { recursive: true });
    initRepo(root);
    const adr = join(root, "docs/adr/0001-a.md");
    writeFileSync(adr, "# Une décision\n\n**Date :** 2026-01-02\n\n**Statut :** accepted\n");
    commitAll(root, "docs: adr", "2026-12-10T23:30:00+0000");
    const [first] = readAdrs(root);
    assert.equal(first?.date, "2026-01-02");
    execFileSync(process.execPath, [script, root], { encoding: "utf8" });
    const index = readFileSync(join(root, "docs/adr/README.md"), "utf8");
    assert.match(index, /\| 0001 \| .* \| accepted \| 2026-01-02 \|/);
    assert.match(index, /\*\*Date :\*\* AAAA-MM-JJ/);
    writeFileSync(adr, "# Une décision\n\n**Date :** 2026-01-02\n\n**Statut :** accepted\n\nPrécision.\n");
    commitAll(root, "docs: précision", "2026-12-11T10:00:00+0000");
    execFileSync(process.execPath, [script, "--check", root], { encoding: "utf8" });
    assert.equal(readFileSync(join(root, "docs/adr/README.md"), "utf8"), index);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
