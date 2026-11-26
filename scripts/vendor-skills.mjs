// Vendorise des skills tiers à un commit précis, avec leur licence, d'après .agents/vendored-skills.json
// (kit) et .agents/vendored-skills.local.json (optionnel, propre à l'instance : skills internes).
// Une mise à jour est un diff relu et commité, jamais un changement silencieux de prompts exécutés par des agents.
//   node scripts/vendor-skills.mjs           réinstalle chaque source à son `ref`
//   node scripts/vendor-skills.mjs latest    avance chaque source au HEAD distant, puis réinstalle
// Ne touche que les dossiers listés dans le manifeste ; refuse d'écraser un skill local du même nom.
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const manifests = [".agents/vendored-skills.json", ".agents/vendored-skills.local.json"]
  .map((rel) => join(root, rel))
  .filter((path) => existsSync(path))
  .map((path) => ({ path, data: JSON.parse(readFileSync(path, "utf8")) }));
const advance = process.argv[2] === "latest";
const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] }).trim();

for (const { data } of manifests) for (const source of data.sources) {
  const tmp = mkdtempSync(join(tmpdir(), "vendor-skills-"));
  try {
    git(tmp, "clone", "--quiet", "--filter=blob:none", "--no-checkout", source.repo, "src");
    const repo = join(tmp, "src");
    const ref = advance ? git(repo, "rev-parse", "origin/HEAD") : source.ref;
    git(repo, "checkout", "--quiet", ref);
    for (const [name, path] of Object.entries(source.skills)) {
      const from = join(repo, path);
      if (!existsSync(join(from, "SKILL.md"))) throw new Error(`${source.repo}@${ref} : ${path}/SKILL.md introuvable`);
      const to = join(root, ".agents/skills", name);
      if (existsSync(to) && !existsSync(join(to, ".vendored"))) throw new Error(`.agents/skills/${name} est un skill local : renommer l'un des deux`);
      rmSync(to, { recursive: true, force: true });
      cpSync(from, to, { recursive: true });
      writeFileSync(join(to, ".vendored"), `${source.repo} ${ref} ${path}\n`);
    }
    mkdirSync(dirname(join(root, source.licenseFile)), { recursive: true });
    cpSync(join(repo, "LICENSE"), join(root, source.licenseFile));
    source.ref = ref;
    source.date = git(repo, "show", "-s", "--format=%cs", ref);
    console.log(`${source.repo} @ ${ref.slice(0, 12)} (${source.date}) : ${Object.keys(source.skills).length} skills`);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}
for (const { path, data } of manifests) writeFileSync(path, `${JSON.stringify(data, null, 2)}\n`);
console.log("Relire le diff avant de commiter : git diff --stat .agents/");
