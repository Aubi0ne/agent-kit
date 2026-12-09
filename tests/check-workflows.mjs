// Contrôle statique du TypeScript du harness et des adapters (lancé par `just check-workflows`).
// Node (et le loader T3) exécutent les fichiers avec le type stripping de Node : seul le TypeScript effaçable
// passe (pas d'enum, de namespace ni de parameter property). On reproduit exactement cette
// transformation, puis on fait analyser le JS obtenu par `node --check`.
// (`node --check fichier.ts` seul ne détecte rien sur un module ESM.)
// Ensuite, les définitions sont chargées avec les globals T3 pour vérifier les options de `workflow(...)`.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

process.removeAllListeners("warning"); // stripTypeScriptTypes est encore « experimental »
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const { POOL_CONCURRENCY } = await import(pathToFileURL(join(root, "harness/pool.ts")).href);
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
// Une seule source de capacité : le workflow et le dispatch lisent `POOL_CONCURRENCY`
// (`harness/pool.ts`). Un littéral divergent ici laisserait le dispatch dépasser le pool.
const poolProblems = (definition, pool) =>
  definition.name === "ticket-to-pr" && definition.options.concurrency !== pool
    ? [`ticket-to-pr : concurrency ${String(definition.options.concurrency)} ≠ POOL_CONCURRENCY ${pool} (une seule source)`]
    : [];
const stub = () => ({});
globalThis.Schema = { Struct: stub, String: stub, Number: stub, Boolean: stub, Array: stub, Literals: stub, Union: stub, optional: stub, Record: stub, Any: stub, Void: stub };
globalThis.Effect = { fn: (f) => f, gen: (f) => f, sync: (f) => f, suspend: (f) => f, tryPromise: (o) => o };
globalThis.Option = { isNone: () => false };
globalThis.Schedule = { exponential: stub };

// ── Canary `io` : le moteur réel appelle `try()` puis `.then` dessus (`Effect.tryPromise` exige
// une promesse). Une fonction synchrone passée à `io` doit donc rester valide, sinon l'étape meurt
// sur `undefined.then` (panne des runs #153/#182/#187, issue #192). Le mock reproduit ce contrat.
const strictThenable = (tryFn) => ({
  then: (onOk, onErr) => {
    try {
      return tryFn().then(onOk, onErr);
    } catch (error) {
      return onErr === undefined ? Promise.reject(error) : onErr(error);
    }
  },
});
globalThis.Effect = { ...globalThis.Effect, tryPromise: (o) => strictThenable(o.try) };
let ioCanaryError;
let ioCanaryValue;
try {
  const schemas = await import(`${pathToFileURL(join(root, ".t3/workflows/lib/schemas.ts")).href}?io-canary`);
  ioCanaryValue = await schemas.io(() => 42);
  try {
    await schemas.io(() => {
      throw new Error("boom");
    });
    ioCanaryError = "un throw synchrone n'a pas fait échouer io";
  } catch (error) {
    if (!(error instanceof Error) || error.message !== "boom") ioCanaryError = `throw mal propagé : ${String(error)}`;
  }
} catch (error) {
  ioCanaryError = error instanceof Error ? error.message : String(error);
} finally {
  globalThis.Effect = { ...globalThis.Effect, tryPromise: (o) => o };
}
if (ioCanaryError === undefined && ioCanaryValue === 42) console.log("ok   canary io : une fonction synchrone passe (promesse forcée)");
else {
  failed++;
  console.error(`FAIL canary io : io() doit envelopper une fonction synchrone dans une promesse (${ioCanaryError ?? `valeur ${String(ioCanaryValue)}`})`);
}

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

// 4. Une seule source de capacité : un `concurrency` divergent de POOL_CONCURRENCY est refusé.
const poolCanaryOk = poolProblems({ name: "ticket-to-pr", options: { concurrency: POOL_CONCURRENCY } }, POOL_CONCURRENCY).length === 0;
const poolCanaryRefused = poolProblems({ name: "ticket-to-pr", options: { concurrency: POOL_CONCURRENCY + 1 } }, POOL_CONCURRENCY).length === 1;
if (poolCanaryOk && poolCanaryRefused) console.log("ok   canary pool : concurrency alignée sur POOL_CONCURRENCY");
else {
  failed++;
  console.error(`FAIL canary pool : divergence de concurrency non détectée (alignée=${poolCanaryOk}, divergente=${poolCanaryRefused})`);
}

// 3. `Schema.Literal` multi-valeurs est un piège Effect v4 : le contrôle statique doit le voir.
if (!multipleLiterals('const x = Schema.Literal("a", "b");') || multipleLiterals('const x = Schema.Literals(["a", "b"]);')) {
  failed++;
  console.error("FAIL canary : Schema.Literal multi-valeurs n'est pas détecté");
} else console.log("ok   canary : Schema.Literal multi-valeurs est détecté");

const workflowDir = join(root, ".t3/workflows");
const VERSIONS_FILE = join(workflowDir, "versions.json");
let versions = {};
try {
  versions = JSON.parse(readFileSync(VERSIONS_FILE, "utf8"));
} catch (error) {
  failed++;
  console.error(`FAIL .t3/workflows/versions.json\n     illisible : ${error.message.split("\n")[0]}`);
}

// ── Versionnage : T3 identifie la définition par `name@version`. Un contrat modifié sans bump
// rend deux schémas indistinguables dans les runs et les journaux (issue #77) ; l'empreinte rend
// l'écart visible avant le merge. Elle ignore les lignes de commentaire : un commentaire seul ne
// force pas de bump, un changement de contrat si.
const contractHash = (source) =>
  createHash("sha256")
    .update(
      source
        .replace(/\r\n/g, "\n")
        .split("\n")
        .filter((line) => !/^\s*(\/\/|\/\*|\*|\*\/)/.test(line))
        .join("\n"),
    )
    .digest("hex")
    .slice(0, 16);
const versionProblems = (name, version, hash, entry) => {
  if (entry === undefined) {
    return [`absent de versions.json : ajouter "${name}": { "version": ${version}, "sha256": "${hash}" }`];
  }
  const problems = [];
  if (entry.version !== version) {
    problems.push(`versions.json déclare la version ${entry.version}, le fichier ${version} : aligner les deux`);
  }
  if (entry.sha256 !== hash) {
    problems.push(`contrat modifié sans bump : empreinte ${hash}, attendue ${entry.sha256} ; bumper \`version\` puis reporter l'empreinte dans versions.json`);
  }
  return problems;
};

// Canary : sans lui, une comparaison cassée laisserait passer un contrat modifié sans bump.
for (const [label, version, hash, entry, expected] of [
  ["sans bump", 2, "aaa", { version: 2, sha256: "bbb" }, 1],
  ["bump non reporté", 3, "bbb", { version: 2, sha256: "aaa" }, 2],
  ["aligné", 2, "aaa", { version: 2, sha256: "aaa" }, 0],
  ["absent du manifeste", 1, "aaa", undefined, 1],
]) {
  const count = versionProblems("canary", version, hash, entry).length;
  if (count === expected) console.log(`ok   canary version : ${label}`);
  else {
    failed++;
    console.error(`FAIL canary version : ${label} (attendu ${expected} problème(s), obtenu ${count})`);
  }
}

for (const file of readdirSync(workflowDir).filter((f) => f.endsWith(".ts"))) {
  const name = relative(root, join(workflowDir, file));
  const source = readFileSync(join(workflowDir, file), "utf8");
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
  for (const definition of definitions) {
    problems.push(...definitionProblems(definition));
    problems.push(...poolProblems(definition, POOL_CONCURRENCY));
    problems.push(...versionProblems(definition.name, definition.options.version, contractHash(source), versions[definition.name]));
  }
  if (problems.length === 0) console.log(`ok   ${name} (${definitions.map((d) => d.name).join(", ")})`);
  else {
    failed++;
    console.error(`FAIL ${name}\n     ${problems.join("\n     ")}`);
  }
}
rmSync(scratch, { recursive: true, force: true });
if (failed > 0) process.exit(1);
