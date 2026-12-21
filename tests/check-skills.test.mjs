import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, test } from "node:test";

const SCRIPT = resolve(import.meta.dirname, "../scripts/check-skills.mjs");
const sandbox = mkdtempSync(join(tmpdir(), "check-skills-test-"));
after(() => rmSync(sandbox, { recursive: true, force: true }));

let count = 0;

/** Crée un dépôt jetable avec un skill par entrée de `skills` (dossier -> SKILL.md). */
function skillRoot(skills) {
  const root = join(sandbox, `repo-${count++}`);
  for (const [folder, content] of Object.entries(skills)) {
    mkdirSync(join(root, ".agents/skills", folder), { recursive: true });
    writeFileSync(join(root, ".agents/skills", folder, "SKILL.md"), content);
  }
  return root;
}

const skill = (name, description, extra = "") =>
  `---\nname: ${name}\ndescription: ${description}\n${extra}---\n\n# Skill\n`;

const run = (cwd) => spawnSync(process.execPath, [SCRIPT], { cwd, encoding: "utf8" });

test("check-skills accepte un skill conforme et les skills du kit", () => {
  const root = skillRoot({
    "demo-skill": skill("demo-skill", '"Description avec : deux-points et \\"guillemets\\"."', "metadata:\n  credits:\n    author: Test\n"),
  });
  const local = run(root);
  assert.equal(local.status, 0, local.stderr);
  const kit = run(resolve(import.meta.dirname, ".."));
  assert.equal(kit.status, 0, kit.stderr);
});

test("check-skills refuse un nom avec underscore (témoin)", () => {
  const root = skillRoot({ "bad_name": skill("bad_name", "Description valide.") });
  const res = run(root);
  assert.equal(res.status, 1);
  assert.match(res.stderr, /name/);
  assert.match(res.stderr, /bad_name/);
});

test("check-skills refuse une description de plus de 1024 caractères (témoin)", () => {
  const root = skillRoot({ "long-desc": skill("long-desc", "a".repeat(1025)) });
  const res = run(root);
  assert.equal(res.status, 1);
  assert.match(res.stderr, /description/);
  assert.match(res.stderr, /1024/);
});

test("check-skills accepte les bornes exactes 64 et 1024", () => {
  const name = "a".repeat(64);
  const root = skillRoot({ [name]: skill(name, "a".repeat(1024)) });
  const res = run(root);
  assert.equal(res.status, 0, res.stderr);
});

test("check-skills refuse les noms hors format ou de plus de 64 caractères", () => {
  const invalid = [
    ["Upper", "majuscule"],
    ["double--dash", "double tiret"],
    ["trailing-", "tiret final"],
    ["a".repeat(65), "plus de 64 caractères"],
  ];
  for (const [name, label] of invalid) {
    const root = skillRoot({ [name]: skill(name, "Description valide.") });
    const res = run(root);
    assert.equal(res.status, 1, `${label} : doit échouer`);
    assert.match(res.stderr, /name/, label);
  }
});

test("check-skills refuse un name différent du dossier", () => {
  const root = skillRoot({ dossier: skill("autre-nom", "Description valide.") });
  const res = run(root);
  assert.equal(res.status, 1);
  assert.match(res.stderr, /dossier/);
});

test("check-skills refuse une description absente ou vide", () => {
  for (const markdown of [
    "---\nname: demo\n---\n",
    '---\nname: demo\ndescription: "   "\n---\n',
  ]) {
    const root = skillRoot({ demo: markdown });
    const res = run(root);
    assert.equal(res.status, 1);
    assert.match(res.stderr, /description/);
  }
});

test("check-skills refuse un frontmatter YAML invalide", () => {
  const cases = [
    ["délimiteur fermant absent", "---\nname: demo\ndescription: ok\n"],
    ["ligne sans deux-points", "---\nname: demo\nceci nest pas yaml\n---\n"],
    ["guillemet non fermé", '---\nname: demo\ndescription: "oublie\n---\n'],
    ["deux-points non échappé en scalaire simple", "---\nname: demo\ndescription: avant : après\n---\n"],
  ];
  for (const [label, markdown] of cases) {
    const root = skillRoot({ demo: markdown });
    const res = run(root);
    assert.equal(res.status, 1, `${label} : doit échouer`);
    assert.match(res.stderr, /frontmatter|YAML/, label);
  }
});

test("check-skills refuse un dossier de skill sans SKILL.md", () => {
  const root = skillRoot({});
  mkdirSync(join(root, ".agents/skills/sans-fichier"), { recursive: true });
  const res = run(root);
  assert.equal(res.status, 1);
  assert.match(res.stderr, /SKILL\.md/);
});
