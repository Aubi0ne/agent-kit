#!/usr/bin/env node
// Recette opt-in Sentry (#289) : `just observe-sentry` installe l'adapter Sentry derrière le
// port `report(event)` ; `just observe-sentry remove` défait l'installation (AC-5).
// Sans cette recette, le socle ne contient ni import Sentry (src/) ni dépendance épinglée :
// l'adapter et son test de conformité vivent inertes dans sentry-adapter/ en .ts.txt (hors
// src/, donc hors knip, lint et types tant qu'ils n'y sont pas copiés en .ts). Mode erreurs :
// l'init pose defaultIntegrations: false et tracesSampleRate: 0, aucun tracing/replay/
// profiling n'est activé (AC-2).
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const SENTRY_PACKAGE = "@sentry/browser";
const SENTRY_VERSION = "11.27.0";
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const assetsDir = join(root, "sentry-adapter");
const ADAPTER_SRC = join(assetsDir, "sentry-reporter.ts.txt");
const ADAPTER_TEST_SRC = join(assetsDir, "sentry-reporter.test.ts.txt");
const ADAPTER_DST = join(root, "src", "observability", "sentry-reporter.ts");
const ADAPTER_TEST_DST = join(root, "src", "observability", "tests", "sentry-reporter.test.ts");
const MAIN_TS = join(root, "src", "main.ts");
const ENV_TS = join(root, "src", "config", "env.ts");
const PACKAGE_JSON = join(root, "package.json");

const MAIN_IMPORT = `import { installTelemetry } from "./observability/telemetry.ts";`;
const MAIN_IMPORT_PATCHED = `import { createSentryReporter } from "./observability/sentry-reporter.ts";\n${MAIN_IMPORT}`;
const MAIN_BLOCK = `// Port de télémétrie branché à la racine : sans endpoint configuré, il ne fait rien (AC-1).
installTelemetry({
  endpoint: env.VITE_TELEMETRY_ENDPOINT,
  sampleRate: env.VITE_TELEMETRY_SAMPLE_RATE ?? 1,
  release: env.VITE_APP_RELEASE ?? "dev",
});`;
const MAIN_BLOCK_PATCHED = `// Port de télémétrie branché à la racine : sans endpoint configuré, il ne fait rien (AC-1).
// Avec un DSN Sentry (recette \`just observe-sentry\`), les erreurs partent chez Sentry
// derrière le même port ; sans DSN, le reporter de base (endpoint ou no-op) est utilisé.
installTelemetry(
  {
    endpoint: env.VITE_TELEMETRY_ENDPOINT,
    sampleRate: env.VITE_TELEMETRY_SAMPLE_RATE ?? 1,
    release: env.VITE_APP_RELEASE ?? "dev",
  },
  {
    reporter:
      env.VITE_SENTRY_DSN === undefined
        ? undefined
        : createSentryReporter({
            dsn: env.VITE_SENTRY_DSN,
            sampleRate: env.VITE_TELEMETRY_SAMPLE_RATE ?? 1,
            release: env.VITE_APP_RELEASE ?? "dev",
          }),
  },
);`;
const ENV_ANCHOR = `  VITE_TELEMETRY_ENDPOINT: z.url().exactOptional(),\n`;
const ENV_PATCHED = `${ENV_ANCHOR}  // Adapter Sentry opt-in (recette \`just observe-sentry\`) : sans DSN, aucun envoi Sentry.\n  VITE_SENTRY_DSN: z.url().exactOptional(),\n`;

const fail = (message) => {
  process.stderr.write(`observe-sentry : ${message}\n`);
  process.exit(1);
};

const read = (file, label) => {
  if (!existsSync(file)) fail(`${label} absent (${file}) — recette inapplicable à ce projet`);
  return readFileSync(file, "utf8");
};

const replaceOnce = (file, from, to, label) => {
  const text = read(file, label);
  const first = text.indexOf(from);
  if (first === -1) fail(`ancre introuvable dans ${label} — le fichier a divergé du socle, recette refusée`);
  if (text.indexOf(from, first + 1) !== -1) fail(`ancre ambiguë dans ${label} — recette refusée`);
  writeFileSync(file, text.replace(from, to));
};

const pnpm = (args) => {
  try {
    execFileSync("pnpm", args, { cwd: root, stdio: "inherit" });
  } catch {
    fail(`pnpm ${args.join(" ")} a échoué — installation incomplète, relance la recette`);
  }
};

const install = () => {
  if (!existsSync(ADAPTER_SRC) || !existsSync(ADAPTER_TEST_SRC)) {
    fail(`actifs inertes absents (${assetsDir}) — recette inapplicable à ce projet`);
  }
  copyFileSync(ADAPTER_SRC, ADAPTER_DST);
  copyFileSync(ADAPTER_TEST_SRC, ADAPTER_TEST_DST);

  const envText = read(ENV_TS, "src/config/env.ts");
  if (!envText.includes("VITE_SENTRY_DSN")) {
    replaceOnce(ENV_TS, ENV_ANCHOR, ENV_PATCHED, "src/config/env.ts");
  }
  const mainText = read(MAIN_TS, "src/main.ts");
  if (!mainText.includes("createSentryReporter")) {
    replaceOnce(MAIN_TS, MAIN_IMPORT, MAIN_IMPORT_PATCHED, "src/main.ts");
    replaceOnce(MAIN_TS, MAIN_BLOCK, MAIN_BLOCK_PATCHED, "src/main.ts");
  }

  pnpm(["add", "--save-exact", `${SENTRY_PACKAGE}@${SENTRY_VERSION}`]);
  process.stdout.write(
    "observe-sentry : adapter Sentry installé derrière le port report() (erreurs seulement)\n" +
      "  - déclarer VITE_SENTRY_DSN=<dsn du projet Sentry> au build pour activer l'envoi\n" +
      "  - VITE_TELEMETRY_SAMPLE_RATE (défaut 1) reste l'échantillonnage du port, par session\n" +
      "  - rétention : portée par le projet Sentry (voir docs/observabilite-navigateur.md)\n" +
      "  - budget de l'adapter : plafond séparé dans scripts/bundle-budget.mjs, vérifié par `just check`\n" +
      "  - réversion : just observe-sentry remove\n",
  );
};

const remove = () => {
  const envText = read(ENV_TS, "src/config/env.ts");
  if (envText.includes("VITE_SENTRY_DSN")) {
    replaceOnce(ENV_TS, ENV_PATCHED, ENV_ANCHOR, "src/config/env.ts");
  }
  const mainText = read(MAIN_TS, "src/main.ts");
  if (mainText.includes("createSentryReporter")) {
    replaceOnce(MAIN_TS, MAIN_BLOCK_PATCHED, MAIN_BLOCK, "src/main.ts");
    replaceOnce(MAIN_TS, MAIN_IMPORT_PATCHED, MAIN_IMPORT, "src/main.ts");
  }
  rmSync(ADAPTER_DST, { force: true });
  rmSync(ADAPTER_TEST_DST, { force: true });
  const pkg = read(PACKAGE_JSON, "package.json");
  if (pkg.includes(`"${SENTRY_PACKAGE}"`)) {
    pnpm(["remove", SENTRY_PACKAGE]);
  }
  if (existsSync(ADAPTER_DST) || existsSync(ADAPTER_TEST_DST)) {
    fail("adapter encore présent dans src/ après réversion");
  }
  process.stdout.write(
    "observe-sentry : installation défaite — aucun import ni dépendance Sentry dans src/ ni package.json\n",
  );
};

const mode = process.argv[2] ?? "install";
if (mode === "install") {
  install();
} else if (mode === "remove") {
  remove();
} else {
  fail(`mode inconnu : ${mode} (install | remove)`);
}
