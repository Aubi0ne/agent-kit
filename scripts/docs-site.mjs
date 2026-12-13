#!/usr/bin/env node
// Prépare le site Starlight (`site/`) sans dépendance npm, et vérifie hors réseau le contrat
// d'URL, les liens et les ancres des sources publiées. Le build npm (`astro build` +
// `starlight-links-validator`) vit dans le `Dockerfile` et sur l'hôte ; `just check-docs`
// reste exécutable en Cage sans réseau (AC-8 de #254, ADR 0034).
// Usage :
//   docs-site.mjs --check [--root <dir>]
//     Stage dans un temporaire (contenu, sidebar, nav, redirections nginx), vérifie liens,
//     ancres, blocs de code et `site/urls.txt`, puis nettoie. N'écrit rien dans le dépôt.
//   docs-site.mjs [--root <dir>] --out <dir> [--sidebar <fichier>] [--nav-out <fichier>]
//     [--nginx-out <fichier>] [--write-urls]
//     Stage les sources publiées (filtrées par `.gitignore` via `git ls-files`) dans <dir>
//     sans jamais modifier les sources ; `--write-urls` régénère `site/urls.txt`.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, posix, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const GITHUB = "https://github.com/Aubi0ne/agent-kit";
const DEFAULT_ARCHIVES = ["docs/specs", "docs/spikes", "docs/research"];

/** Pages publiées sur le site : la doc du Kit en Markdown, pas `AGENTS.md` (liens GitHub dans la
 *  sidebar), ni les skills et templates, qui ne sont pas des pages du site. */
const PUBLISHED = /^(README\.md|GLOSSARY\.md|docs\/.+|standards\/.+)$/;
const LINK_CHECK_EXCLUDED = [".agents/skills/setup-ts-deep-modules/SKILL.md"];

/** Liens vers des fichiers que la migration a supprimés, réécrits vers leur historique GitHub
 *  au staging (les archives datées ne sont pas réécrites dans le dépôt) : l'ancien index docsify. */
const LEGACY_GITHUB = new Map([["site/index.html", `${GITHUB}/commits/main/site/index.html`]]);

// Les canaries contiennent des défauts volontaires (liens morts compris) : leurs fixtures ne sont
// pas des pages publiées, le garde-fou qu'elles prouvent les rejette exprès.
const linkCheckExcluded = (page) =>
  LINK_CHECK_EXCLUDED.includes(page) || page.split("/").includes("canaries");

const FENCE = /^\s*(`{3,}|~{3,})/;
/** Titres Markdown : jusqu'à 3 espaces d'indentation et préfixe blockquote tolérés (rendus tels quels par Astro). */
const HEADING = /^\s{0,3}(?:>\s*)?(#{1,6})\s+(.+?)\s*#*\s*$/;
/** Liens Markdown hors code, multi-lignes compris : `![image]` exclu, destination sans titre. */
const LINK = /(!?)\[([^\]]*)\]\(([^)\s]+)((?:\s+"[^"]*")?)\)/gs;
const isExternal = (href) => /^([a-z][a-z0-9+.-]*:|\/\/)/i.test(href);

/** Texte d'un titre comme le nœud rendu : le contenu des code-spans est littéral (`<id>` n'est pas une balise). */
const stripHeading = (text) => {
  const codes = [];
  const protectedText = text.replace(/`([^`]*)`/g, (_match, code) => {
    codes.push(code);
    return `\u0000${codes.length - 1}\u0000`;
  });
  const stripped = protectedText
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/<[^>]+>/g, "")
    .replace(/[*~]/g, "");
  return stripped.replace(/\u0000(\d+)\u0000/g, (_match, index) => codes[Number(index)]).trim();
};

/** Slug `github-slugger` (celui qu'Astro/Starlight attribue aux titres) : minuscules, ponctuation
 *  retirée, chaque espace devient un tiret — sans compaction (` : ` donne `--`), ni trim. Sans
 *  dépendance npm : Cage hors réseau. */
export const githubSlug = (text) =>
  stripHeading(text)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}\p{Pc} -]/gu, "")
    .replace(/ /g, "-");

/** Forme historique des liens d'ancres dans les sources (GitHub « compacté ») : sert à reconnaître
 *  et normaliser les fragments écrits avant la migration, au staging comme au contrôle. */
const repoSlug = (text) =>
  stripHeading(text)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}\s_-]/gu, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");

/** Ancre docsify 5.1.0 (préfixe `_` devant un chiffre) : reconnue comme alias entrant, jamais émise. */
const docsifySlug = (text) =>
  stripHeading(text)
    .toLowerCase()
    .replace(/<[^>]+>/g, "")
    .replace(/[\u2000-\u206F\u2E00-\u2E7F\\'!"#$%&()*+,./:;<=>?@[\]^`{|}~]/g, "")
    .replace(/\s/g, "-")
    .replace(/-+/g, "-")
    .replace(/^(\d)/, "_$1");

/** `github-slugger` avec suivi des doublons (`-1`, `-2`, …), comme la classe `BananaSlug`. */
const createSlugger = () => {
  const occurrences = new Map();
  return (text) => {
    let result = githubSlug(text);
    const original = result;
    while (occurrences.has(result)) {
      const next = (occurrences.get(original) ?? 0) + 1;
      occurrences.set(original, next);
      result = `${original}-${next}`;
    }
    occurrences.set(result, 0);
    return result;
  };
};

/** Masque blocs de code et code-spans (y compris multi-lignes) par des espaces, index préservés. */
const maskCode = (text) => {
  const outLines = [];
  let fence;
  for (const line of text.split("\n")) {
    const marker = FENCE.exec(line);
    if (fence !== undefined) {
      const closing = marker !== null && marker[1][0] === fence[0] && marker[1].length >= fence.length;
      if (closing) fence = undefined;
      outLines.push(" ".repeat(line.length));
      continue;
    }
    if (marker !== null) {
      fence = marker[1];
      outLines.push(" ".repeat(line.length));
      continue;
    }
    outLines.push(line);
  }
  const maskedBlocks = outLines.join("\n");
  let out = "";
  let i = 0;
  while (i < maskedBlocks.length) {
    if (maskedBlocks[i] !== "`") {
      out += maskedBlocks[i++];
      continue;
    }
    let size = 1;
    while (maskedBlocks[i + size] === "`") size++;
    const delim = "`".repeat(size);
    let pos = i + size;
    let end = -1;
    while (pos < maskedBlocks.length) {
      const candidate = maskedBlocks.indexOf(delim, pos);
      if (candidate === -1) break;
      const beforeOk = maskedBlocks[candidate - 1] !== "`";
      const afterOk = maskedBlocks[candidate + size] !== "`";
      if (beforeOk && afterOk) {
        end = candidate;
        break;
      }
      pos = candidate + 1;
    }
    if (end === -1) {
      out += maskedBlocks.slice(i, i + size);
      i += size;
    } else {
      out += maskedBlocks.slice(i, end + size).replace(/[^\n]/g, " ");
      i = end + size;
    }
  }
  return out;
};

/** Applique `fn(href)` aux liens Markdown hors code (images et externes laissés à `fn`). */
const mapLinks = (markdown, fn) => {
  const masked = maskCode(markdown);
  let result = "";
  let last = 0;
  for (const match of masked.matchAll(LINK)) {
    if (match[1] === "!") continue;
    const offset = match.index ?? 0;
    const parsed = /^(!?)\[([^\]]*)\]\(([^)\s]+)((?:\s+"[^"]*")?)\)$/s.exec(markdown.slice(offset, offset + match[0].length));
    if (parsed === null) continue;
    const href = parsed[3];
    const next = fn(href);
    if (next === undefined || next === href) continue;
    result += markdown.slice(last, offset) + `${parsed[1]}[${parsed[2]}](${next}${parsed[4]})`;
    last = offset + match[0].length;
  }
  return result + markdown.slice(last);
};

const splitHref = (href) => {
  const hash = href.indexOf("#");
  const fragment = hash === -1 ? "" : href.slice(hash + 1);
  const beforeHash = hash === -1 ? href : href.slice(0, hash);
  const query = beforeHash.indexOf("?");
  return { path: query === -1 ? beforeHash : beforeHash.slice(0, query), fragment };
};

const decodeFragment = (fragment) => {
  try {
    return decodeURIComponent(fragment);
  } catch {
    return fragment;
  }
};

/** Chemin du dépôt résolu depuis une page source, ou `undefined` s'il sort du dépôt. */
const resolveRepoPath = (page, raw) => {
  const decoded = (() => {
    try {
      return decodeURIComponent(raw);
    } catch {
      return raw;
    }
  })();
  if (decoded === "") return undefined;
  if (decoded.startsWith("/")) {
    const rooted = posix.normalize(decoded.slice(1));
    return rooted === ".." || rooted.startsWith("../") ? undefined : rooted;
  }
  const dir = posix.dirname(page) === "." ? "" : posix.dirname(page);
  const target = posix.normalize(posix.join(dir, decoded));
  return target === ".." || target.startsWith("../") ? undefined : target;
};

/** Pages publiées de l'arbre de travail, filtrées par `.gitignore` (`git ls-files` lit l'index et
 *  les fichiers non trackés, sans jamais écrire l'index réel). */
export const listPublishedPages = (root) => {
  const tracked = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  return tracked
    .split("\n")
    .map((path) => path.trim())
    .filter((path) => path !== "" && path.endsWith(".md") && PUBLISHED.test(path) && !linkCheckExcluded(path))
    .filter((path) => existsSync(join(root, path)))
    .sort();
};

export const readNav = (root) => {
  const file = join(root, "docs/nav.json");
  if (!existsSync(file)) return { sections: [], archives: [...DEFAULT_ARCHIVES] };
  const nav = JSON.parse(readFileSync(file, "utf8"));
  return { ...nav, archives: nav.archives ?? [...DEFAULT_ARCHIVES] };
};

/** `README.md` → `index.md` (racine Starlight), `GLOSSARY.md` → `glossary.md`, casse uniformisée. */
export const stagedRelFor = (repoPath) => {
  if (repoPath === "README.md") return "index.md";
  if (repoPath === "GLOSSARY.md") return "glossary.md";
  if (repoPath.endsWith("/README.md")) return `${repoPath.slice(0, -"README.md".length)}index.md`;
  return repoPath.toLowerCase();
};

/** URL Starlight d'une page source (`/docs/agents/runs/`, `/` pour le README racine). */
export const urlFor = (repoPath) => {
  const slug = stagedRelFor(repoPath).replace(/\.mdx?$/, "");
  if (slug === "index") return "/";
  if (slug.endsWith("/index")) return `/${slug.slice(0, -"/index".length)}/`;
  return `/${slug}/`;
};

/** Titre H1 extrait en frontmatter : le corps stagé ne le répète pas (Starlight le rend).
 *  Le frontmatter source (métadonnées du dépôt, ex. `globs` des cartes feature) est retiré du
 *  corps stagé : le frontmatter du site est reconstruit par `build()` (title/archive). */
const stripMdTitle = (text) => {
  const lines = text.split("\n");
  let i = 0;
  while (i < lines.length && lines[i].trim() === "") i++;
  if (i < lines.length && lines[i].trim() === "---") {
    const end = lines.findIndex((line, index) => index > i && line.trim() === "---");
    if (end !== -1) {
      lines.splice(i, end - i + 1);
      while (i < lines.length && lines[i].trim() === "") i++;
    }
  }
  if (i < lines.length && /^#\s+(.+)$/.test(lines[i])) {
    const title = /^#\s+(.+)$/.exec(lines[i])[1].trim();
    lines.splice(i, 1);
    if (i < lines.length && lines[i].trim() === "") lines.splice(i, 1);
    return { title, body: lines.join("\n") };
  }
  return { title: undefined, body: text };
};

const headingTexts = (body) => {
  const texts = [];
  let fence;
  for (const line of body.split("\n")) {
    const marker = FENCE.exec(line);
    if (fence !== undefined) {
      if (marker !== null && marker[1][0] === fence[0] && marker[1].length >= fence.length) fence = undefined;
      continue;
    }
    if (marker !== null) {
      fence = marker[1];
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading !== null) texts.push(heading[2]);
  }
  return texts;
};

/** Par page : ancres `github-slugger` du corps, alias des formes historiques, ensemble valide. */
const anchorInfoFor = (root, pages) => {
  const info = new Map();
  for (const page of pages) {
    const { body } = stripMdTitle(readFileSync(join(root, page), "utf8"));
    const slugger = createSlugger();
    const repoCounts = new Map();
    const docsCounts = new Map();
    const counted = (counts, base) => {
      const count = counts.get(base) ?? 0;
      counts.set(base, count + 1);
      return count === 0 ? base : `${base}-${count}`;
    };
    const anchors = [];
    const aliases = new Map();
    const valid = new Set();
    for (const text of headingTexts(body)) {
      const slug = slugger(text);
      anchors.push(slug);
      valid.add(slug);
      const repo = counted(repoCounts, repoSlug(text));
      const docs = counted(docsCounts, docsifySlug(text));
      valid.add(repo);
      valid.add(docs);
      if (repo !== slug) aliases.set(repo, slug);
      if (docs !== slug) aliases.set(docs, slug);
    }
    info.set(page, { anchors, aliases, valid });
  }
  return info;
};

/** URLs publiées : chaque page, puis chaque ancre `github-slugger` de son corps. */
export const collectUrls = (root) => {
  const pages = listPublishedPages(root);
  const info = anchorInfoFor(root, pages);
  const urls = [];
  for (const page of pages) {
    urls.push(page);
    for (const anchor of info.get(page).anchors) urls.push(`${page}#${anchor}`);
  }
  return urls;
};

/** `site/redirects.json` : pages déplacées à la racine, ancres disparues sous `anchors`. */
export const readRedirects = (root) => {
  const file = join(root, "site/redirects.json");
  if (!existsSync(file)) return { pages: {}, anchors: {} };
  const raw = JSON.parse(readFileSync(file, "utf8"));
  const { anchors = {}, ...pages } = raw;
  return {
    pages: Object.fromEntries(Object.entries(pages).filter(([, value]) => typeof value === "string")),
    anchors: Object.fromEntries(Object.entries(anchors).filter(([, value]) => typeof value === "string")),
  };
};

const writeUrls = (root) => {
  const file = join(root, "site/urls.txt");
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${collectUrls(root).join("\n")}\n`);
  return file;
};

/** Liste commitée = liste régénérée ; toute page ou ancre disparue garde une redirection. */
export const checkUrls = (root) => {
  const errors = [];
  const file = join(root, "site/urls.txt");
  const committed = existsSync(file) ? readFileSync(file, "utf8").split("\n").filter((line) => line !== "") : [];
  const generated = collectUrls(root);
  const pages = listPublishedPages(root);
  const info = anchorInfoFor(root, pages);
  const pageSet = new Set(pages);
  const known = new Set(generated);
  if (committed.join("\n") !== generated.join("\n")) {
    const missing = generated.filter((url) => !committed.includes(url));
    const extra = committed.filter((url) => !known.has(url));
    errors.push(
      `site/urls.txt désynchronisé : régénérer avec \`just docs-build\` (${missing.length} ajout(s), ${extra.length} retrait(s))`,
    );
    for (const url of missing) errors.push(`  + ${url}`);
    for (const url of extra) errors.push(`  - ${url}`);
  }
  const redirects = readRedirects(root);
  const checkTarget = (from, to, kind) => {
    const [targetPage, fragment] = to.split("#");
    if (!pageSet.has(targetPage)) {
      errors.push(`redirection ${kind} vers une cible absente : ${from} → ${to}`);
      return;
    }
    if (fragment !== "" && fragment !== undefined && !info.get(targetPage).anchors.includes(fragment)) {
      errors.push(`redirection ${kind} vers une ancre absente : ${from} → ${to}`);
    }
  };
  for (const [from, to] of Object.entries(redirects.pages)) checkTarget(from, to, "de page");
  for (const [from, to] of Object.entries(redirects.anchors)) checkTarget(from, to, "d'ancre");
  for (const url of committed) {
    if (known.has(url)) continue;
    if (url.includes("#")) {
      const page = url.split("#")[0];
      if (redirects.pages[page] !== undefined) continue;
      if (redirects.anchors[url] === undefined) {
        errors.push(`ancre retirée sans entrée : ${url} (ajouter à site/redirects.json sous "anchors")`);
      }
      continue;
    }
    if (redirects.pages[url] === undefined) {
      errors.push(`page retirée sans redirection : ${url} (ajouter à site/redirects.json)`);
    }
  }
  return errors;
};

/** Vérifie liens et ancres des sources publiées, résolus comme le staging les réécrit. */
export const checkLinks = (root) => {
  const errors = [];
  const pages = listPublishedPages(root);
  const pageSet = new Set(pages);
  const info = anchorInfoFor(root, pages);
  for (const page of pages) {
    const masked = maskCode(readFileSync(join(root, page), "utf8"));
    for (const match of masked.matchAll(LINK)) {
      if (match[1] === "!") continue;
      const href = match[3];
      if (isExternal(href)) continue;
      const { path, fragment } = splitHref(href);
      let target = page;
      if (path !== "") {
        const resolved = resolveRepoPath(page, path);
        if (resolved === undefined) {
          errors.push(`lien hors du site : ${page} → ${href}`);
          continue;
        }
        if (LEGACY_GITHUB.has(resolved)) {
          continue;
        } else if (pageSet.has(resolved)) {
          target = resolved;
        } else if (pageSet.has(posix.join(resolved, "README.md"))) {
          target = posix.join(resolved, "README.md");
        } else if (existsSync(join(root, resolved))) {
          continue; // hors périmètre publié : le staging le réécrit vers GitHub
        } else {
          errors.push(`lien cassé : ${page} → ${href}`);
          continue;
        }
      }
      if (fragment !== "") {
        const anchor = decodeFragment(fragment);
        if (!info.get(target).valid.has(anchor)) {
          errors.push(`ancre cassée : ${page} → ${href} (aucun titre « ${anchor} » dans ${target})`);
        }
      }
    }
  }
  return errors;
};

/** Nombre de lignes de clôture de bloc de code (même règle que `maskCode`). */
const closingFences = (markdown) => {
  let count = 0;
  let fence;
  for (const line of markdown.split("\n")) {
    const marker = FENCE.exec(line);
    if (fence !== undefined) {
      if (marker !== null && marker[1][0] === fence[0] && marker[1].length >= fence.length) {
        count++;
        fence = undefined;
      }
      continue;
    }
    if (marker !== null) fence = marker[1];
  }
  return count;
};

/** Une page stagée garde les lignes de clôture de sa source. */
export const checkCodeBlocks = (root, out) => {
  const errors = [];
  for (const page of listPublishedPages(root)) {
    const staged = join(out, stagedRelFor(page));
    if (!existsSync(staged)) {
      errors.push(`page stagée absente : ${page}`);
      continue;
    }
    const expected = closingFences(readFileSync(join(root, page), "utf8"));
    const published = closingFences(readFileSync(staged, "utf8"));
    if (published !== expected) {
      errors.push(`blocs de code tronqués : ${page} (${published}/${expected} lignes de clôture)`);
    }
  }
  return errors;
};

/** Barre latérale Starlight explicite, générée depuis `docs/nav.json` (sections vides omises,
 *  sous-groupes repliés, liens externes en nouvel onglet, archives jamais listées). */
export const starlightSidebar = (nav) => {
  const toEntry = (entry) => {
    if (Array.isArray(entry.entries)) {
      return { label: entry.label, collapsed: true, items: entry.entries.map(toEntry) };
    }
    if (entry.url) {
      return { label: entry.label, link: entry.url, attrs: { target: "_blank", rel: "noopener noreferrer" } };
    }
    return { label: entry.label, link: urlFor(entry.path) };
  };
  return (nav.sections ?? [])
    .filter((section) => Array.isArray(section.entries) && section.entries.length > 0)
    .map((section) => ({
      label: section.title,
      collapsed: section.title === "Référence",
      items: section.entries.map(toEntry),
    }));
};

const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Redirections nginx des anciennes routes docsify : formes `.md` et slug des pages déplacées
 *  (depuis `site/redirects.json`), README et fichiers à casse mixte, puis générique `.md`
 *  minuscule. Les `redirects` Astro du dist restent le filet pour un hébergement sans nginx. */
export const renderNginxRedirects = (redirects) => {
  const lines = [
    "# Généré par scripts/docs-site.mjs depuis site/redirects.json — ne pas éditer à la main.",
    `rewrite ^/AGENTS\\.md$ ${GITHUB}/blob/main/AGENTS.md permanent;`,
    "rewrite ^/README\\.md$ / permanent;",
    "rewrite ^/GLOSSARY\\.md$ /glossary/ permanent;",
    "rewrite ^/docs/ARCHITECTURE\\.md$ /docs/architecture/ permanent;",
    "rewrite ^/standards/CODING_STANDARDS\\.md$ /standards/coding_standards/ permanent;",
  ];
  for (const from of Object.keys(redirects.pages).sort()) {
    const to = urlFor(redirects.pages[from].split("#")[0]);
    lines.push(`rewrite ^${escapeRegex(`/${from.replace(/\.md$/, "")}`)}\\.md$ ${to} permanent;`);
    lines.push(`rewrite ^${escapeRegex(urlFor(from).replace(/\/$/, ""))}/?$ ${to} permanent;`);
  }
  lines.push(
    "rewrite ^/(.+)/README\\.md$ /$1/ permanent;",
    "rewrite ^/([a-z0-9._/-]+)\\.mdx?$ /$1/ permanent;",
  );
  return `${lines.join("\n")}\n`;
};

/** Stage les sources publiées dans `out` (contenu Starlight) : titre en frontmatter, archives
 *  marquées `archive: true`, liens hors périmètre vers GitHub, ancres normalisées
 *  `github-slugger`. Ne modifie jamais une source. */
export const build = (root, out, options = {}) => {
  const pages = listPublishedPages(root);
  const pageSet = new Set(pages);
  const info = anchorInfoFor(root, pages);
  const nav = readNav(root);
  const isArchive = (page) => (nav.archives ?? []).some((prefix) => page === prefix || page.startsWith(`${prefix}/`));

  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });

  let archiveCount = 0;
  let aliasedAnchors = 0;
  for (const page of pages) {
    const raw = readFileSync(join(root, page), "utf8");
    const { title: extracted, body: rawBody } = stripMdTitle(raw);
    const title = extracted ?? posix.basename(page, ".md");
    const archive = isArchive(page);
    if (archive) archiveCount++;
    const body = mapLinks(rawBody, (href) => {
      if (isExternal(href)) return href;
      const { path, fragment } = splitHref(href);
      let targetPage = page;
      let url = path === "" ? "" : undefined;
      if (path !== "") {
        const resolved = resolveRepoPath(page, path);
        if (resolved === undefined) return href;
        if (LEGACY_GITHUB.has(resolved)) return LEGACY_GITHUB.get(resolved);
        if (pageSet.has(resolved)) {
          targetPage = resolved;
          url = urlFor(resolved);
        } else if (pageSet.has(posix.join(resolved, "README.md"))) {
          targetPage = posix.join(resolved, "README.md");
          url = urlFor(targetPage);
        } else {
          const abs = join(root, resolved);
          if (!existsSync(abs)) return href;
          const kind = statSync(abs).isDirectory() ? "tree" : "blob";
          return `${GITHUB}/${kind}/main/${resolved.replace(/\/+$/, "")}${fragment ? `#${fragment}` : ""}`;
        }
      }
      let nextFragment = fragment;
      if (fragment !== "") {
        const alias = info.get(targetPage)?.aliases.get(decodeFragment(fragment));
        if (alias !== undefined) {
          nextFragment = alias;
          aliasedAnchors++;
        }
      }
      return nextFragment ? `${url}#${nextFragment}` : url;
    });
    const frontmatter = ["---", `title: ${JSON.stringify(title)}`];
    if (archive) frontmatter.push("archive: true");
    frontmatter.push("---", "");
    const dest = join(out, stagedRelFor(page));
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, `${frontmatter.join("\n")}${body}`);
  }

  const writeGenerated = (file, content) => {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, content);
  };
  if (options.sidebarOut !== undefined) {
    writeGenerated(options.sidebarOut, `${JSON.stringify(starlightSidebar(nav), null, 2)}\n`);
  }
  if (options.navOut !== undefined && existsSync(join(root, "docs/nav.json"))) {
    writeGenerated(options.navOut, readFileSync(join(root, "docs/nav.json"), "utf8"));
  }
  if (options.nginxOut !== undefined) {
    writeGenerated(options.nginxOut, renderNginxRedirects(readRedirects(root)));
  }
  return { pages: pages.length, archives: archiveCount, aliasedAnchors };
};

export const verify = (root, out) => {
  const errors = [];
  for (const page of listPublishedPages(root)) {
    if (!existsSync(join(out, stagedRelFor(page)))) errors.push(`absent : ${stagedRelFor(page)} (stagé depuis ${page})`);
  }
  errors.push(...checkLinks(root));
  errors.push(...checkCodeBlocks(root, out));
  errors.push(...checkUrls(root));
  return errors;
};

const main = () => {
  const args = process.argv.slice(2);
  const value = (flag) => {
    const index = args.indexOf(flag);
    return index === -1 ? undefined : args[index + 1];
  };
  const root = resolve(value("--root") ?? process.cwd());
  const check = args.includes("--check");
  if (check) {
    const tmp = mkdtempSync(join(tmpdir(), "docs-site-"));
    try {
      const out = join(tmp, "content");
      build(root, out, {
        sidebarOut: join(tmp, "sidebar.generated.json"),
        navOut: join(tmp, "nav.json"),
        nginxOut: join(tmp, "nginx-redirects.generated.conf"),
      });
      const errors = verify(root, out);
      if (errors.length > 0) {
        for (const error of errors) console.error(`docs-site : ${error}`);
        process.exit(1);
      }
      console.log("docs-site : OK");
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
    return;
  }
  const out = resolve(value("--out") ?? join(root, "site/src/content/docs"));
  const options = {};
  if (value("--sidebar") !== undefined) options.sidebarOut = resolve(value("--sidebar"));
  if (value("--nav-out") !== undefined) options.navOut = resolve(value("--nav-out"));
  if (value("--nginx-out") !== undefined) options.nginxOut = resolve(value("--nginx-out"));
  const stats = build(root, out, options);
  if (args.includes("--write-urls")) writeUrls(root);
  const errors = verify(root, out);
  if (errors.length > 0) {
    for (const error of errors) console.error(`docs-site : ${error}`);
    process.exit(1);
  }
  console.log(
    `docs-site : ${stats.pages} pages stagées (${stats.archives} archives, ${stats.aliasedAnchors} ancres normalisées) dans ${out}`,
  );
};

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) main();
