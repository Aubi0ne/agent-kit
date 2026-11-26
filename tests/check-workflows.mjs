// Contrôle statique du TypeScript du harness et des adapters (lancé par `just check-workflows`).
// Node (et le loader T3) exécutent les fichiers avec le type stripping de Node : seul le TypeScript effaçable
// passe (pas d'enum, de namespace ni de parameter property). On reproduit exactement cette
// transformation, puis on fait analyser le JS obtenu par `node --check`.
// (`node --check fichier.ts` seul ne détecte rien sur un module ESM.)
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

process.removeAllListeners("warning"); // stripTypeScriptTypes est encore « experimental »
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dirs = ["harness", ".t3/workflows", ".t3/workflows/lib", "tests"].map((d) => join(root, d));
const files = dirs.flatMap((d) => readdirSync(d).filter((f) => f.endsWith(".ts")).map((f) => join(d, f)));
const scratch = mkdtempSync(join(tmpdir(), "check-workflows-"));
let failed = 0;
for (const file of files) {
  const name = relative(root, file);
  const source = readFileSync(file, "utf8");
  const problems = [];
  if (/from\s+["']effect(\/[^"']*)?["']/.test(source)) problems.push("import d'effect interdit : utiliser les globals T3");
  try {
    const js = join(scratch, `${name.replace(/[/.]/g, "_")}.mjs`);
    writeFileSync(js, stripTypeScriptTypes(source, { mode: "strip" }));
    const check = spawnSync(process.execPath, ["--check", js], { encoding: "utf8" });
    if (check.status !== 0) problems.push(check.stderr.trim().split("\n").slice(0, 5).join("\n"));
  } catch (error) {
    problems.push(`${error.code ?? "erreur"} : ${error.message.split("\n")[0]}`);
  }
  if (problems.length === 0) console.log(`ok   ${name}`);
  else {
    failed++;
    console.error(`FAIL ${name}\n     ${problems.join("\n     ")}`);
  }
}
rmSync(scratch, { recursive: true, force: true });
if (failed > 0) process.exit(1);
