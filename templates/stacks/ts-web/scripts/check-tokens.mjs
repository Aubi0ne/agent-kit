#!/usr/bin/env node
// Contrôle hors-tokens (#296 AC-2), lancé par le rapport lint de stack.just : dans le code
// livré (répertoire source donné en argument, `src` par défaut ; les tests sont exclus),
// toute couleur, tout rayon et tout espacement littéral est refusé — les valeurs passent
// par les tokens de docs/design/tokens.css (`var(--…)`). Sortie « fichier<TAB>règle » pour
// le ratchet, comme les autres rapports : jamais de faux vert sur une erreur du script.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const root = process.argv[2] ?? "src";
const CODE = /\.[cm]?[jt]sx?$|\.css$/;
const TEST = /(^|\/)(tests?|__tests__)\//;
const IS_TEST = /\.(test|spec)\.[cm]?[jt]sx?$|-(test|spec)\.[cm]?[jt]sx?$/;
const NAMED_COLORS = new Set([
  "black", "blue", "brown", "cyan", "gray", "green", "grey", "magenta",
  "orange", "pink", "purple", "red", "white", "yellow",
]);
const COLOR_FUNCTION = /\b(?:rgb|rgba|hsl|hsla|oklch|oklab|lab|lch|hwb|color|color-mix)\s*\(/g;
const HEX = /#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{4}|[0-9a-fA-F]{3})\b/;
const PROPERTY = /\b(border-(?:top-left|top-right|bottom-left|bottom-right)-radius|border-radius|border(?:TopLeft|TopRight|BottomLeft|BottomRight)?Radius|margin(?:-(?:top|right|bottom|left|block|inline)(?:-(?:start|end))?)?|padding(?:-(?:top|right|bottom|left|block|inline)(?:-(?:start|end))?)?|margin(?:Block|Inline)?(?:Start|End)?|margin(?:Top|Right|Bottom|Left)|padding(?:Block|Inline)?(?:Start|End)?|padding(?:Top|Right|Bottom|Left)|row-gap|column-gap|gap|rowGap|columnGap|inset(?:-(?:block|inline)(?:-(?:start|end))?)?|inset(?:Block|Inline)?(?:Start|End)?|insetBlock|insetInline|top|right|bottom|left)\s*:\s*([^;,\n}\]]+)/g;
const COLOR_PROPERTY = /\b(?:[A-Za-z]+Color|color|background-color|border(?:-(?:top|right|bottom|left))?-color|fill|stroke|background)\s*:\s*["']?\s*([A-Za-z]+)/g;
const LENGTH_TOKEN = /^-?\d*\.?\d+(?:[a-z%]+)?$/i;

const isCode = (path) => CODE.test(path) && !TEST.test(path) && !IS_TEST.test(path);

const walk = (dir, out = []) => {
  if (!existsSync(dir) || !statSync(dir).isDirectory()) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const full = join(dir, entry.name);
    const rel = relative(root, full).split("\\").join("/");
    if (entry.isDirectory()) {
      if (entry.name !== "node_modules") walk(full, out);
    } else if (entry.isFile() && isCode(rel)) {
      out.push([full, rel]);
    }
  }
  return out;
};

const stripComments = (text) =>
  text.replace(/\/\*[\s\S]*?\*\//g, " ").split("\n").map((line) => {
    const idx = line.indexOf("//");
    return idx === -1 ? line : line.slice(0, idx);
  }).join("\n");

const findings = new Set();
for (const [full, rel] of walk(root)) {
  const shown = join(root, rel).split("\\").join("/");
  const text = stripComments(readFileSync(full, "utf8"));
  const add = (rule) => findings.add(`${shown}\t${rule}`);

  if (HEX.test(text)) add("no-hardcoded-color");
  for (const match of text.matchAll(COLOR_FUNCTION)) {
    const call = text.slice(match.index, text.indexOf(")", match.index) + 1);
    if (!call.includes("var(")) add("no-hardcoded-color");
  }
  for (const match of text.matchAll(COLOR_PROPERTY)) {
    const value = (match[1] ?? "").toLowerCase();
    if (NAMED_COLORS.has(value)) add("no-hardcoded-color");
  }
  for (const match of text.matchAll(PROPERTY)) {
    const property = match[1] ?? "";
    const raw = (match[2] ?? "").trim().replace(/^["'`]|["'`]$/g, "");
    if (raw.includes("var(")) continue;
    const isRadius = /radius/i.test(property);
    for (const token of raw.split(/\s+/)) {
      const cleaned = token.replace(/^["'`]|["'`,)]$/g, "");
      if (!LENGTH_TOKEN.test(cleaned)) continue;
      if (Number.parseFloat(cleaned) === 0) continue;
      add(isRadius ? "no-hardcoded-radius" : "no-hardcoded-spacing");
      break;
    }
  }
}

for (const line of [...findings].sort()) process.stdout.write(`${line}\n`);
