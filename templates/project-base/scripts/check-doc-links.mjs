#!/usr/bin/env node
// Liens Markdown et pointeurs locaux de la documentation du socle : la doc ne pourrit pas en
// silence. Étape de `just check`, sans réseau ni dépendance externe (git sert seulement à lister
// les fichiers suivis et les fichiers non ignorés, avec repli sur les motifs du socle).
//
// Vérifie, dans `AGENTS.md`, `README.md`, `docs/**/*.md` et `.agents/skills/**/SKILL.md` :
//   - chaque lien Markdown relatif `[...](chemin#ancre)` : le fichier existe, et l'ancre existe dans
//     la cible Markdown (slugs GitHub et docsify acceptés, comme le site de docs) ;
//   - chaque pointeur local explicite entre backticks : `` `docs/...` `` ou `` `See docs/...` ``.
// Sont ignorés : URLs externes (tout schéma, `//`), blocs de code clôturés, placeholders `<...>` et
// `[TODO: ...]`, motifs à glob, blocs conditionnels de composition (`<!-- >>> nom -->`), et les
// pointeurs de la doc du kit qui désignent le socle (`templates/project-base/` ou un profil de
// `templates/stacks/`), puisque ces pages décrivent les projets générés.
import { spawnSync } from "node:child_process";
import { existsSync, globSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const FALLBACK_PATTERNS = [
  "AGENTS.md",
  "README.md",
  "docs/**/*.md",
  ".agents/skills/**/SKILL.md",
];
const INCLUDED = (path) =>
  path === "AGENTS.md" ||
  path === "README.md" ||
  (path.startsWith("docs/") && path.endsWith(".md")) ||
  /^\.agents\/skills\/(?:.+\/)?SKILL\.md$/.test(path);
const FENCE = /^\s*(`{3,}|~{3,})/;
const CONDITIONAL_START = /^\s*<!--\s*>>>/;
const CONDITIONAL_END = /^\s*<!--\s*<<</;
// `![alt](cible "titre")`, cible éventuellement entre chevrons pour contenir des espaces.
const MARKDOWN_LINK = /!?\[[^\]]*\]\(\s*(<[^>]*>|[^)\s]+)(?:\s+["'][^"']*["'])?\s*\)/g;
const INLINE_CODE = /`([^`\n]+)`/g;
const HEADING = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
const HTML_ANCHOR = /<a\s+(?:id|name)\s*=\s*["']([^"']+)["']/gi;

const stripHeading = (text) =>
  text
    .replace(/`([^`]*)`/g, "$1")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/<[^>]+>/g, "")
    .replace(/[*~]/g, "")
    .trim();

/** Ancre GitHub : minuscules, ponctuation retirée, espaces en tirets, `_` conservé. */
export const githubSlug = (text) =>
  stripHeading(text)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}\s_-]/gu, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");

/** Ancre docsify 5.1.0 : même nettoyage, plus un `_` devant un titre qui commence par un chiffre. */
export const docsifySlug = (text) =>
  stripHeading(text)
    .toLowerCase()
    .replace(/<[^>]+>/g, "")
    .replace(/[\u2000-\u206F\u2E00-\u2E7F\\'!"#$%&()*+,./:;<=>?@[\]^`{|}~]/g, "")
    .replace(/\s/g, "-")
    .replace(/-+/g, "-")
    .replace(/^(\d)/, "_$1");

/** Ancres réelles d'un Markdown : titres (doublons suffixés) et ancres HTML explicites. */
export function anchorsOf(markdown) {
  const anchors = new Set();
  const githubCounts = new Map();
  const docsifyCounts = new Map();
  let fence = null;
  for (const line of markdown.split(/\r?\n/)) {
    const marker = FENCE.exec(line);
    if (marker !== null) {
      const char = marker[1][0];
      if (fence === null) fence = char;
      else if (fence === char) fence = null;
      continue;
    }
    if (fence !== null) continue;
    const heading = HEADING.exec(line);
    if (heading !== null) {
      const base = githubSlug(heading[2]);
      const count = githubCounts.get(base) ?? 0;
      githubCounts.set(base, count + 1);
      anchors.add(count === 0 ? base : `${base}-${count}`);
      const docsifyBase = docsifySlug(heading[2]);
      const docsifyCount = docsifyCounts.get(docsifyBase) ?? 0;
      docsifyCounts.set(docsifyBase, docsifyCount + 1);
      anchors.add(docsifyCount === 0 ? docsifyBase : `${docsifyBase}-${docsifyCount}`);
    }
    for (const match of line.matchAll(HTML_ANCHOR)) anchors.add(match[1]);
  }
  return anchors;
}

/** Fichiers Markdown suivis ou non ignorés, limités au périmètre documentaire du socle. */
export function markdownFiles(root) {
  const listed = spawnSync(
    "git",
    ["-C", root, "ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", "*.md"],
    { encoding: "utf8" },
  );
  if (listed.status === 0) {
    return listed.stdout
      .split("\0")
      .filter(Boolean)
      .filter(INCLUDED)
      .filter((path) => existsSync(join(root, path)))
      .toSorted();
  }
  return FALLBACK_PATTERNS.flatMap((pattern) => globSync(pattern, { cwd: root }))
    .filter((path) => statSync(join(root, path)).isFile())
    .filter(INCLUDED)
    .toSorted();
}

const decode = (value) => {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
};

const isExternal = (target) => /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(target);
const isPlaceholder = (value) => value.includes("<") || value.includes(">") || value.includes("[TODO:");
const looksLikeGlob = (value) => /[*?{}[\]…]/.test(value);

/**
 * Un pointeur `docs/...` ou `See docs/...` est local au socle : dans la doc du kit, il peut désigner
 * le template ou un profil de stack (les pages décrivent les projets générés).
 */
function pointerExists(root, path) {
  const bases = [root, join(root, "templates/project-base")];
  const stacks = join(root, "templates/stacks");
  if (existsSync(stacks)) {
    for (const entry of readdirSync(stacks)) {
      const directory = join(stacks, entry);
      if (statSync(directory).isDirectory()) bases.push(directory);
    }
  }
  return bases.some((base) => existsSync(resolve(base, path)));
}

/** Pointeur local contenu dans un span de code inline, ou `null` s'il n'en est pas un. */
export function pointerIn(span) {
  let text = span.trim();
  const see = /^See\s+(.+)$/.exec(text);
  if (see !== null) text = see[1].trim();
  text = text.replace(/^\.\//, "");
  if (!text.startsWith("docs/")) return null;
  text = text.replace(/[.,;:]+$/, "");
  if (isPlaceholder(text) || looksLikeGlob(text) || /\s/.test(text)) return null;
  return text;
}

/**
 * Problèmes d'un dépôt : `{ file, line, reason }` pour chaque cible ou ancre absente.
 * `root` est la racine où résolvent les pointeurs `docs/...` et les liens relatifs.
 */
export function checkDocLinks(root = process.cwd()) {
  const files = markdownFiles(root);
  const problems = [];
  const anchorCache = new Map();
  const anchorsFor = (path) => {
    if (!anchorCache.has(path)) anchorCache.set(path, anchorsOf(readFileSync(path, "utf8")));
    return anchorCache.get(path);
  };
  const report = (file, line, reason) => problems.push({ file, line, reason });

  for (const file of files) {
    const absolute = join(root, file);
    const content = readFileSync(absolute, "utf8");
    let fence = null;
    let conditional = false;
    content.split(/\r?\n/).forEach((line, index) => {
      const marker = FENCE.exec(line);
      if (marker !== null) {
        const char = marker[1][0];
        if (fence === null) fence = char;
        else if (fence === char) fence = null;
        return;
      }
      if (fence !== null) return;
      if (CONDITIONAL_START.test(line)) {
        conditional = true;
        return;
      }
      if (CONDITIONAL_END.test(line)) {
        conditional = false;
        return;
      }
      if (conditional) return;
      const number = index + 1;

      // Liens Markdown : le code inline et les commentaires HTML ne portent pas de lien.
      const masked = line
        .replace(INLINE_CODE, (span) => " ".repeat(span.length))
        .replace(/<!--.*?-->/g, (comment) => " ".repeat(comment.length));
      for (const match of masked.matchAll(MARKDOWN_LINK)) {
        let target = match[1];
        if (target.startsWith("<") && target.endsWith(">")) target = target.slice(1, -1);
        if (isExternal(target) || isPlaceholder(target)) continue;
        const hash = target.indexOf("#");
        const pathPart = hash === -1 ? target : target.slice(0, hash);
        const anchor = hash === -1 ? "" : decode(target.slice(hash + 1));
        if (pathPart === "") {
          if (anchor !== "" && !anchorsFor(absolute).has(anchor)) {
            report(file, number, `ancre introuvable : ${target}`);
          }
          continue;
        }
        const query = pathPart.indexOf("?");
        const resolved = resolve(dirname(absolute), decode(query === -1 ? pathPart : pathPart.slice(0, query)));
        if (!existsSync(resolved)) {
          report(file, number, `cible introuvable : ${target}`);
          continue;
        }
        if (anchor !== "" && /\.md$/i.test(resolved) && statSync(resolved).isFile()) {
          if (!anchorsFor(resolved).has(anchor)) report(file, number, `ancre introuvable : ${target}`);
        }
      }

      // Pointeurs locaux explicites entre backticks, hors placeholders et motifs à glob.
      for (const match of line.matchAll(INLINE_CODE)) {
        const pointer = pointerIn(match[1]);
        if (pointer === null) continue;
        const pathPart = pointer.split("#")[0];
        if (pathPart === "" || pathPart === "docs") continue;
        if (!pointerExists(root, pathPart)) report(file, number, `cible introuvable : ${pointer}`);
      }
    });
  }
  return { files, problems };
}

export function main(root = process.cwd()) {
  const { files, problems } = checkDocLinks(root);
  for (const problem of problems) console.error(`✘ ${problem.file}:${problem.line} : ${problem.reason}`);
  const state = problems.length === 0 ? "PASS" : "FAIL";
  console.error(`${state} — ${files.length} fichier(s), ${problems.length} problème(s)`);
  return problems.length === 0 ? 0 : 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) process.exit(main());
