// Contrôle statique du TypeScript du harness et des adapters (lancé par `just check-workflows`).
// Node (et le loader T3) exécutent les fichiers avec le type stripping de Node : seul le TypeScript effaçable
// passe (pas d'enum, de namespace ni de parameter property). On reproduit exactement cette
// transformation, puis on fait analyser le JS obtenu par `node --check`.
// (`node --check fichier.ts` seul ne détecte rien sur un module ESM.)
// Ensuite, les définitions sont chargées avec les globals T3 pour vérifier les options de `workflow(...)`.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

process.removeAllListeners("warning"); // stripTypeScriptTypes est encore « experimental »
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dirs = ["harness", ".t3/workflows", ".t3/workflows/lib", "tests"].map((d) => join(root, d));
const files = dirs.flatMap((d) => readdirSync(d).filter((f) => f.endsWith(".ts")).map((f) => join(d, f)));
// Effect v4 (global T3) ne garde que la première valeur de `Schema.Literal(a, b, …)` : utiliser
// `Schema.Literals([...])` pour une liste fermée. Piège silencieux : le run échoue seulement au step.
const multipleLiterals = (source) =>
  [...source.matchAll(/Schema\.Literal\s*\(([^)]*)\)/g)].some((match) => match[1].includes(","));
const scratch = mkdtempSync(join(tmpdir(), "check-workflows-"));
let failed = 0;
for (const file of files) {
  const name = relative(root, file);
  const source = readFileSync(file, "utf8");
  const problems = [];
  if (/from\s+["']effect(\/[^"']*)?["']/.test(source)) problems.push("import d'effect interdit : utiliser les globals T3");
  if (multipleLiterals(source)) problems.push("Schema.Literal multi-valeurs : Effect v4 n'en garde qu'une ; utiliser Schema.Literals([...])");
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

// ── Définitions : le moteur refuse une option inconnue au chargement (T3 Code v0.1.13).
// On charge les vrais fichiers avec les globals que T3 injecte, puis on contrôle les options de
// `workflow(...)` contre le contrat de l'adapter (`.t3/workflows/lib/t3-workflow-options.json`,
// recopié du message d'erreur de `checkOptions` ; à mettre à jour avec la version de T3).
// C'est un contrôle rapide pour `just check` : la preuve autoritaire reste le chargement dans le
// moteur réel (skill `verify`, étape 3). Le contrat vit dans l'adapter, pas dans le socle générique.
const WORKFLOW_OPTIONS = JSON.parse(readFileSync(join(root, ".t3/workflows/lib/t3-workflow-options.json"), "utf8"));
const definitionProblems = (definition) => {
  const unknown = Object.keys(definition.options).filter((key) => !WORKFLOW_OPTIONS.includes(key));
  return unknown.length === 0 ? [] : [`workflow("${definition.name}") : option(s) refusée(s) par T3 v0.1.13 : ${unknown.join(", ")}`];
};
const stub = () => ({});
globalThis.Schema = { Struct: stub, String: stub, Number: stub, Boolean: stub, Array: stub, Literals: stub, optional: stub, Void: stub };
globalThis.Effect = { fn: (f) => f, gen: (f) => f, sync: (f) => f, suspend: (f) => f, tryPromise: (o) => o };
globalThis.Option = { isNone: () => false };
globalThis.Schedule = { exponential: stub };
const loaded = [];
globalThis.T3 = {
  workflow: (name, options, body) => {
    loaded.push({ name, options });
    return { name, options, body };
  },
  step: stub,
  agent: stub,
  ask: stub,
  stop: stub,
  skip: stub,
  title: stub,
  tags: stub,
  subject: stub,
  store: {},
  daily: stub,
  every: stub,
  Tick: stub(),
};

// ── Définitions : le moteur refuse une option inconnue au chargement (T3 Code v0.1.13).
// Canary : sans lui, une liste d'options cassée ferait passer le contrôle pour de bon.
// 1. Une option inconnue doit être détectée.
const canaryFile = join(scratch, "canary-workflow.ts");
writeFileSync(canaryFile, 'export default T3.workflow("canary", { version: 1, payload: Schema.String, optionInconnue: 1 }, Effect.fn(function* () {}));\n');
const canaryBefore = loaded.length;
let canaryError;
try {
  await import(pathToFileURL(canaryFile).href);
} catch (error) {
  canaryError = error;
}
const canary = loaded.slice(canaryBefore);
if (canaryError !== undefined || canary.length !== 1 || definitionProblems(canary[0]).length === 0) {
  failed++;
  console.error(`FAIL canary : une option inconnue (optionInconnue) n'est pas détectée${canaryError === undefined ? "" : ` (${canaryError.message.split("\n")[0]})`}`);
} else console.log("ok   canary : une option inconnue est détectée");

// 2. `concurrency` (T3 v0.1.13) doit être acceptée : une régression du contrat se voit ici.
const acceptedFile = join(scratch, "canary-accepted.ts");
writeFileSync(acceptedFile, 'export default T3.workflow("canary-accepted", { version: 1, payload: Schema.String, concurrency: 1 }, Effect.fn(function* () {}));\n');
const acceptedBefore = loaded.length;
let acceptedError;
try {
  await import(pathToFileURL(acceptedFile).href);
} catch (error) {
  acceptedError = error;
}
const accepted = loaded.slice(acceptedBefore);
if (acceptedError !== undefined || accepted.length !== 1 || definitionProblems(accepted[0]).length > 0) {
  failed++;
  console.error(`FAIL canary : concurrency est refusée${acceptedError === undefined ? "" : ` (${acceptedError.message.split("\n")[0]})`}`);
} else console.log("ok   canary : concurrency est acceptée");

// 3. `Schema.Literal` multi-valeurs est un piège Effect v4 : le contrôle statique doit le voir.
if (!multipleLiterals('const x = Schema.Literal("a", "b");') || multipleLiterals('const x = Schema.Literals(["a", "b"]);')) {
  failed++;
  console.error("FAIL canary : Schema.Literal multi-valeurs n'est pas détecté");
} else console.log("ok   canary : Schema.Literal multi-valeurs est détecté");

const workflowDir = join(root, ".t3/workflows");
for (const file of readdirSync(workflowDir).filter((f) => f.endsWith(".ts"))) {
  const name = relative(root, join(workflowDir, file));
  const before = loaded.length;
  try {
    await import(pathToFileURL(join(workflowDir, file)).href);
  } catch (error) {
    failed++;
    console.error(`FAIL ${name}\n     chargement impossible : ${error.message.split("\n")[0]}`);
    continue;
  }
  const definitions = loaded.slice(before);
  const problems = [];
  if (definitions.length !== 1) problems.push(`${definitions.length} workflow(s) exporté(s), attendu 1`);
  for (const definition of definitions) problems.push(...definitionProblems(definition));
  if (problems.length === 0) console.log(`ok   ${name} (${definitions.map((d) => d.name).join(", ")})`);
  else {
    failed++;
    console.error(`FAIL ${name}\n     ${problems.join("\n     ")}`);
  }
}
rmSync(scratch, { recursive: true, force: true });
if (failed > 0) process.exit(1);
