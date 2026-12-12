#!/usr/bin/env node
// Budget de bundle du socle ts-web (AC-7), lancé par la recette `contract` de stack.just —
// donc par `just check` du projet composé. Mesure le JS de production (dist/assets/*.js)
// en gzip et refuse au-delà du plafond ; le message donne la mesure et le seuil.
// Plafond mesuré le 2026-12-12 sur l'exemple du template (versions épinglées de package.json) :
// 90 583 o gzip sans l'observabilité, 96 725 o avec — plafond = base + 8 ko (98 775 o),
// ajusté par une mesure, jamais au jugé.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";

const BUDGET_GZIP_BYTES = 98_775;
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
      "(socle ts-web + observabilité) — réduisez le bundle ou relevez le plafond avec une mesure\n",
  );
  process.exit(1);
}

process.stdout.write(`bundle-budget : ${total} o gzip de JS (plafond ${BUDGET_GZIP_BYTES} o)\n`);
