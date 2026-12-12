#!/usr/bin/env node
// Budget de bundle du socle ts-web (AC-7), lancé par la recette `contract` de stack.just —
// donc par `just check` du projet composé. Mesure le JS de production (dist/assets/*.js)
// en gzip et refuse au-delà du plafond ; le message donne la mesure et le seuil.
// Plafond mesuré le 2026-12-12 sur l'exemple du template (versions épinglées de package.json) :
// 90 583 o gzip sans l'observabilité, 96 767 o avec (couture du port injectable incluse) —
// plafond = base + 8 ko (98 775 o), ajusté par une mesure, jamais au jugé.
// Adapter Sentry opt-in (#289) : seuil mesuré séparément, seulement quand l'adapter est
// installé (src/observability/sentry-reporter.ts présent) : 127 981 o gzip mesurés le
// 2026-12-12 avec @sentry/browser 11.27.0 en mode erreurs seulement — plafond = mesuré
// + 8 ko (136 173 o). Sans l'adapter, le plafond du socle reste celui ci-dessus.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";

const SENTRY_ADAPTER = join("src", "observability", "sentry-reporter.ts");
const hasSentryAdapter = existsSync(SENTRY_ADAPTER);
const BUDGET_GZIP_BYTES = hasSentryAdapter ? 136_173 : 98_775;
const BUDGET_LABEL = hasSentryAdapter ? "socle ts-web + observabilité + adapter Sentry" : "socle ts-web + observabilité";
const assetsDir = join("dist", "assets");

if (!existsSync(assetsDir)) {
  process.stderr.write("bundle-budget : dist/assets absent — lance d'abord `vite build`\n");
  process.exit(1);
}

let total = 0;
for (const name of readdirSync(assetsDir)) {
  if (!name.endsWith(".js")) continue;
  total += gzipSync(readFileSync(join(assetsDir, name))).length;
}

if (total > BUDGET_GZIP_BYTES) {
  process.stderr.write(
    `bundle-budget : ${total} o gzip de JS, au-dessus du plafond de ${BUDGET_GZIP_BYTES} o ` +
      `(${BUDGET_LABEL}) — réduisez le bundle ou relevez le plafond avec une mesure\n`,
  );
  process.exit(1);
}

process.stdout.write(`bundle-budget : ${total} o gzip de JS (plafond ${BUDGET_GZIP_BYTES} o, ${BUDGET_LABEL})\n`);
