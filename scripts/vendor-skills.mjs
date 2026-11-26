// Vendorise des skills tiers à un commit précis, avec leur licence, d'après .agents/vendored-skills.json.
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
const manifestPath = join(root, ".agents/vendored-skills.json");
const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
const advance = process.argv[2] === "latest";
const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] }).trim();

const owners = new Map();
for (const source of manifest.sources) for (const name of Object.keys(source.skills)) owners.set(name, source.repo);

for (const source of manifest.sources) {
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
writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
console.log("Relire le diff avant de commiter : git diff --stat .agents/");
