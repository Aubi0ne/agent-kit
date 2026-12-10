#!/usr/bin/env node
// Construit le site docsify : archive de l'arbre de travail filtré par .gitignore + sidebar
// générée depuis docs/README.md.
// Usage : docs-site.mjs [--root <dir>] [--out <dir>] [--check]
//   --check : construit dans un dossier temporaire, vérifie liens et ancres, puis nettoie.
import { execFileSync, spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, posix, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const FORBIDDEN = [".git", ".scratch", "node_modules"];
const REQUIRED = ["index.html", "_sidebar.md", "README.md", "docs/README.md", "docs/ARCHITECTURE.md"];
const GITHUB = "https://github.com/Aubi0ne/agent-kit";

// Pages dont les liens visent le projet cible d'un skill vendorisé, jamais le kit.
const LINK_CHECK_EXCLUDED = [".agents/skills/setup-ts-deep-modules/SKILL.md"];
// Les canaries contiennent des défauts volontaires (liens morts compris) : leurs fixtures ne sont
// pas des pages publiées, le garde-fou qu'elles prouvent les rejette exprès.
const linkCheckExcluded = (page) =>
  LINK_CHECK_EXCLUDED.includes(page) || page.split("/").includes("canaries");

/** Liens Markdown hors code : `![image]` exclu, destination capturée sans titre. */
const LINK = /(!?)\[([^\]]*)\]\(([^)\s]+)((?:\s+"[^"]*")?)\)/g;
const FENCE = /^\s*(`{3,}|~{3,})/;
const HEADING = /^(#{1,6})\s+(.+?)\s*#*\s*$/;

export const resolveDocHref = (href) => {
  if (!href.endsWith(".md")) return undefined;
  const target = posix.normalize(posix.join("docs", href));
  return target.startsWith("../") ? undefined : target;
};

const isExternal = (href) => /^([a-z][a-z0-9+.-]*:|\/\/)/i.test(href);

export const renderSidebar = (markdown) => {
  // Routes absolues : avec `relativePath: true`, un lien relatif de la sidebar serait résolu
  // depuis la page courante (`/docs/agents/` + `docs/README.md` → 404).
  // Les sections sans entrée sont omises (elles restent prêtes dans le manifeste), les
  // sous-groupes (`###`) deviennent des entrées imbriquées, les liens externes passent tels quels.
  const lines = ["- [Documentation](/docs/README.md)"];
  let section;
  let group;
  let entries = [];
  const flush = () => {
    if (section === undefined || entries.length === 0) {
      entries = [];
      return;
    }
    lines.push(`- **${section}**`);
    let current;
    for (const entry of entries) {
      if (entry.group !== current) {
        current = entry.group;
        if (current !== undefined) lines.push(`  - **${current}**`);
      }
      lines.push(`${entry.group === undefined ? "  " : "    "}- [${entry.label}](${entry.target})`);
    }
    entries = [];
  };
  for (const line of markdown.split("\n")) {
    const heading = /^##\s+(.+)$/.exec(line);
    if (heading !== null) {
      flush();
      section = heading[1].trim();
      group = undefined;
      continue;
    }
    const subheading = /^###\s+(.+)$/.exec(line);
    if (subheading !== null) {
      group = subheading[1].trim();
      continue;
    }
    const link = /^\s*-\s+\[([^\]]+)\]\(([^)]+)\)/.exec(line);
    if (link === null) continue;
    let target;
    if (isExternal(link[2])) {
      target = link[2];
    } else {
      const resolved = resolveDocHref(link[2]);
      target = resolved === undefined ? undefined : `/${resolved}`;
    }
    if (target !== undefined) entries.push({ label: link[1], target, group });
  }
  flush();
  return `${lines.join("\n")}\n`;
};

/** Remplace les plages de code inline par des espaces (même longueur, index préservés). */
const blankInlineCode = (line) => {
  let out = "";
  let i = 0;
  while (i < line.length) {
    if (line[i] !== "`") {
      out += line[i];
      i++;
      continue;
    }
    let size = 1;
    while (line[i + size] === "`") size++;
    const fence = "`".repeat(size);
    const end = line.indexOf(fence, i + size);
    if (end === -1) {
      out += line.slice(i);
      break;
    }
    out += " ".repeat(end + size - i);
    i = end + size;
  }
  return out;
};

/** Parcourt les lignes hors blocs de code ; `visit(line, blank)` voit une ligne nettoyée,
 *  `copy(line, closing)` recopie chaque ligne d'un bloc (marqueurs compris, `closing` pour la clôture). */
const scanLines = (markdown, visit, copy = () => {}) => {
  let fence;
  for (const line of markdown.split("\n")) {
    const marker = FENCE.exec(line);
    if (fence !== undefined) {
      const closing = marker !== null && marker[1][0] === fence[0] && marker[1].length >= fence.length;
      if (closing) fence = undefined;
      copy(line, closing);
      continue;
    }
    if (marker !== null) {
      fence = marker[1];
      copy(line, false);
      continue;
    }
    visit(line, blankInlineCode(line));
  }
};

/** Nombre de lignes de clôture reconnues, avec la même règle que `scanLines`. */
const closingFences = (markdown) => {
  let count = 0;
  scanLines(markdown, () => {}, (_, closing) => {
    if (closing) count += 1;
  });
  return count;
};

/** Applique `fn(href)` aux liens Markdown hors code (images et liens externes laissés tels quels),
 *  en recopiant les blocs de code à l'identique. */
const mapLinks = (markdown, fn) => {
  const lines = [];
  scanLines(
    markdown,
    (line, blank) => {
      let result = "";
      let last = 0;
      for (const match of blank.matchAll(LINK)) {
        if (match[1] === "!") continue;
        const offset = match.index ?? 0;
        const href = match[3];
        const next = fn(href);
        if (next === undefined || next === href) continue;
        result += line.slice(last, offset) + `${match[1]}[${match[2]}](${next}${match[4]})`;
        last = offset + match[0].length;
      }
      lines.push(result + line.slice(last));
    },
    (line) => lines.push(line),
  );
  return lines.join("\n");
};

const splitHref = (href) => {
  const hash = href.indexOf("#");
  const fragment = hash === -1 ? "" : href.slice(hash + 1);
  const beforeHash = hash === -1 ? href : href.slice(0, hash);
  const query = beforeHash.indexOf("?");
  return { path: query === -1 ? beforeHash : beforeHash.slice(0, query), fragment };
};

/** Chemin relatif à la racine du site, ou `undefined` s'il sort de `dist/`. */
const resolveSitePath = (page, raw) => {
  let decoded;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    decoded = raw;
  }
  if (decoded === "" || decoded.startsWith("/")) {
    if (decoded === "") return undefined;
    const rooted = posix.normalize(decoded.slice(1));
    return rooted === ".." || rooted.startsWith("../") ? undefined : rooted;
  }
  const target = posix.normalize(posix.join(posix.dirname(page), decoded));
  return target.startsWith("../") || target === ".." ? undefined : target;
};

const isDirectory = (root, path) => {
  const abs = join(root, path);
  return existsSync(abs) && statSync(abs).isDirectory();
};

const hasReadme = (root, path) => existsSync(join(root, path, "README.md"));

/** Pages dont l'URL est un engagement : la doc du kit, pas les skills vendorisés ni les templates,
 *  qui changent avec leur source (`just update-skills`) et ne sont pas des pages du site. */
const PUBLISHED = /^(README\.md|AGENTS\.md|GLOSSARY\.md|docs\/.+|standards\/.+)$/;

/** URLs publiées : chaque page `.md` de la doc, puis chaque ancre de titre au format docsify. */
export const collectUrls = (out) => {
  const pages = readdirSync(out, { recursive: true })
    .filter((path) => typeof path === "string" && path.endsWith(".md"))
    .map((path) => path.split("\\").join("/"))
    .filter((path) => PUBLISHED.test(path))
    .sort();
  const urls = [];
  for (const page of pages) {
    urls.push(page);
    const counts = new Map();
    scanLines(readFileSync(join(out, page), "utf8"), (line) => {
      const heading = HEADING.exec(line);
      if (heading === null) return;
      const slug = docsifySlug(heading[2]);
      const count = counts.get(slug) ?? 0;
      counts.set(slug, count + 1);
      urls.push(`${page}#${count === 0 ? slug : `${slug}-${count}`}`);
    });
  }
  return urls;
};

/** `site/redirects.json` : pages déplacées à la racine, ancres disparues sous `anchors`. */
const readRedirects = (root) => {
  const file = join(root, "site/redirects.json");
  if (!existsSync(file)) return { pages: {}, anchors: {} };
  const raw = JSON.parse(readFileSync(file, "utf8"));
  const { anchors = {}, ...pages } = raw;
  return {
    pages: Object.fromEntries(Object.entries(pages).filter(([, value]) => typeof value === "string")),
    anchors: Object.fromEntries(Object.entries(anchors).filter(([, value]) => typeof value === "string")),
  };
};

const writeUrls = (root, out) => {
  const file = join(root, "site/urls.txt");
  writeFileSync(file, `${collectUrls(out).join("\n")}\n`);
  return file;
};

/** Liste commitée = liste régénérée ; toute page ou ancre disparue garde une redirection. */
export const checkUrls = (root, out) => {
  const errors = [];
  const file = join(root, "site/urls.txt");
  const committed = existsSync(file) ? readFileSync(file, "utf8").split("\n").filter((line) => line !== "") : [];
  const generated = collectUrls(out);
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
  const pages = new Set(generated.filter((url) => !url.includes("#")));
  const published = new Set(generated);
  for (const [from, to] of Object.entries(redirects.pages)) {
    const target = to.split("#")[0];
    if (!pages.has(target)) errors.push(`redirection de page vers une cible absente : ${from} → ${to}`);
  }
  for (const [from, to] of Object.entries(redirects.anchors)) {
    const target = to.split("#")[0];
    if (!pages.has(target)) errors.push(`redirection d'ancre vers une cible absente : ${from} → ${to}`);
  }
  for (const url of committed) {
    if (published.has(url)) continue;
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


/** Réécrit dans `dist/` les liens relatifs non-Markdown vers GitHub (blob/tree), et les ancres
 *  numérotées vers leur forme docsify (`#2-…` → `#_2-…`) ; les sources restent GitHub. */
export const rewriteGitHubLinks = (out) => {
  const pages = readdirSync(out, { recursive: true })
    .filter((path) => typeof path === "string" && path.endsWith(".md"))
    .map((path) => path.split("\\").join("/"));
  const aliases = new Map();
  const anchorsOf = (target) => {
    if (!aliases.has(target)) aliases.set(target, anchorAliases(readFileSync(join(out, target), "utf8")));
    return aliases.get(target);
  };
  for (const page of pages) {
    if (linkCheckExcluded(page)) continue;
    const file = join(out, page);
    const before = readFileSync(file, "utf8");
    const after = mapLinks(before, (href) => {
      if (isExternal(href)) return href;
      const { path, fragment } = splitHref(href);
      if (fragment !== "") {
        let target = path === "" ? page : resolveSitePath(page, path);
        if (target !== undefined && isDirectory(out, target) && hasReadme(out, target)) {
          target = posix.join(target, "README.md");
        }
        if (target !== undefined && target.endsWith(".md") && existsSync(join(out, target))) {
          const alias = anchorsOf(target).get(fragment);
          if (alias !== undefined) return `${href.slice(0, href.indexOf("#") + 1)}${alias}`;
        }
      }
      if (path === "" || path.endsWith(".md")) return href;
      const target = resolveSitePath(page, path);
      if (target === undefined) return href;
      if (isDirectory(out, target)) {
        if (hasReadme(out, target)) return href;
        const tree = `${GITHUB}/tree/main/${target.replace(/\/+$/, "")}`;
        return `${tree}${fragment === "" ? "" : `#${fragment}`}`;
      }
      if (!existsSync(join(out, target))) return href;
      return `${GITHUB}/blob/main/${target}${fragment === "" ? "" : `#${fragment}`}`;
    });
    if (after !== before) writeFileSync(file, after);
  }
};

const stripHeading = (text) =>
  text
    .replace(/`([^`]*)`/g, "$1")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/<[^>]+>/g, "")
    .replace(/[*~]/g, "")
    .trim();

export const githubSlug = (text) =>
  stripHeading(text)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}\s_-]/gu, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");

/** Ancre réelle de docsify 5.1.0 : même nettoyage, plus un `_` devant un titre qui commence par un chiffre. */
export const docsifySlug = (text) =>
  stripHeading(text)
    .toLowerCase()
    .replace(/<[^>]+>/g, "")
    .replace(/[\u2000-\u206F\u2E00-\u2E7F\\'!"#$%&()*+,./:;<=>?@[\]^`{|}~]/g, "")
    .replace(/\s/g, "-")
    .replace(/-+/g, "-")
    .replace(/^(\d)/, "_$1");

const headingSlugs = (markdown) => {
  const slugs = new Set();
  scanLines(markdown, (line) => {
    const heading = HEADING.exec(line);
    if (heading === null) return;
    slugs.add(githubSlug(heading[2]));
    slugs.add(docsifySlug(heading[2]));
  });
  return slugs;
};

/** Ancre GitHub → ancre docsify, pour les titres où les deux diffèrent (ex. « 2. » → `_2-`). */
const anchorAliases = (markdown) => {
  const aliases = new Map();
  scanLines(markdown, (line) => {
    const heading = HEADING.exec(line);
    if (heading === null) return;
    const github = githubSlug(heading[2]);
    const docsify = docsifySlug(heading[2]);
    if (github !== docsify) aliases.set(github, docsify);
  });
  return aliases;
};

/** Vérifie liens et ancres de tous les `.md` du site, résolus comme docsify (`relativePath: true`). */
export const checkLinks = (out) => {
  const errors = [];
  const markdown = new Map();
  const pages = readdirSync(out, { recursive: true })
    .filter((path) => typeof path === "string" && path.endsWith(".md"))
    .map((path) => path.split("\\").join("/"))
    .sort();
  const read = (page) => {
    if (!markdown.has(page)) markdown.set(page, readFileSync(join(out, page), "utf8"));
    return markdown.get(page);
  };
  for (const page of pages) {
    if (linkCheckExcluded(page)) continue;
    const links = [];
    scanLines(read(page), (line, blank) => {
      for (const match of blank.matchAll(LINK)) {
        if (match[1] === "!") continue;
        links.push(match[3]);
      }
    });
    for (const href of links) {
      if (isExternal(href)) continue;
      const { path, fragment } = splitHref(href);
      let target = page;
      if (path !== "") {
        const resolved = resolveSitePath(page, path);
        if (resolved === undefined) {
          errors.push(`lien hors du site : ${page} → ${href}`);
          continue;
        }
        target = resolved;
        if (isDirectory(out, target)) {
          if (!hasReadme(out, target)) {
            errors.push(`dossier sans README (à réécrire vers GitHub) : ${page} → ${href}`);
            continue;
          }
          target = posix.join(target, "README.md");
        }
        if (!existsSync(join(out, target))) {
          errors.push(`lien cassé : ${page} → ${href}`);
          continue;
        }
        if (!target.endsWith(".md")) {
          errors.push(`lien non-Markdown non réécrit : ${page} → ${href}`);
          continue;
        }
      }
      if (fragment !== "") {
        let anchor;
        try {
          anchor = decodeURIComponent(fragment);
        } catch {
          anchor = fragment;
        }
        if (!headingSlugs(read(target)).has(anchor)) {
          errors.push(`ancre cassée : ${page} → ${href} (aucun titre « ${anchor} » dans ${target})`);
        }
      }
    }
  }
  return errors;
};

/** Une page publiée garde les lignes de clôture de sa source (arbre de travail). */
export const checkCodeBlocks = (root, out) => {
  const errors = [];
  const pages = readdirSync(out, { recursive: true })
    .filter((path) => typeof path === "string" && path.endsWith(".md"))
    .map((path) => path.split("\\").join("/"));
  for (const page of pages) {
    let source;
    try {
      source = readFileSync(join(root, page), "utf8");
    } catch {
      continue; // page générée (`_sidebar.md`) ou lien symbolique cassé
    }
    const expected = closingFences(source);
    const published = closingFences(readFileSync(join(out, page), "utf8"));
    if (published !== expected) {
      errors.push(`blocs de code tronqués : ${page} (${published}/${expected} lignes de clôture)`);
    }
  }
  return errors;
};

/** Arbre git de l'arbre de travail : index temporaire pour voir les ajouts et modifications non
 *  commités sans toucher `.git/index`, et laisser `.gitignore` exclure `dist/`, `node_modules/`… */
const workingTree = (root) => {
  const dir = mkdtempSync(join(tmpdir(), "docs-site-index-"));
  const env = { ...process.env, GIT_INDEX_FILE: join(dir, "index") };
  const git = (...args) =>
    execFileSync("git", args, {
      cwd: root,
      env,
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  try {
    git("add", "-A");
    return git("write-tree");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

export const build = (root, out) => {
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  const archive = execFileSync("git", ["archive", "--format=tar", workingTree(root)], {
    cwd: root,
    maxBuffer: 64 * 1024 * 1024,
  });
  const tar = spawnSync("tar", ["-xf", "-", "-C", out], { input: archive });
  if (tar.status !== 0) throw new Error(`tar a échoué (${tar.status})`);
  const index = join(root, "site/index.html");
  if (!existsSync(index)) throw new Error("site/index.html absent");
  cpSync(index, join(out, "index.html"));
  const redirects = readRedirects(root);
  const alias = Object.fromEntries(
    Object.entries(redirects.pages).map(([from, to]) => [
      `/${from.replace(/\.md$/, "").replace(/^\/+/, "")}`,
      `/${to.split("#")[0].replace(/\.md$/, "").replace(/^\/+/, "")}`,
    ]),
  );
  if (Object.keys(alias).length > 0) {
    const html = readFileSync(join(out, "index.html"), "utf8");
    const snippet = `    <script>window.$docsify = Object.assign(window.$docsify || {}, { alias: ${JSON.stringify(alias)} });</script>\n`;
    writeFileSync(
      join(out, "index.html"),
      html.includes("</body>") ? html.replace("</body>", `${snippet}  </body>`) : `${html}${snippet}`,
    );
  }
  writeFileSync(join(out, "_sidebar.md"), renderSidebar(readFileSync(join(out, "docs/README.md"), "utf8")));
  rewriteGitHubLinks(out);
  return out;
};

export const verify = (out) => {
  const errors = [];
  for (const path of REQUIRED) if (!existsSync(join(out, path))) errors.push(`absent : ${path}`);
  for (const path of FORBIDDEN) if (existsSync(join(out, path))) errors.push(`interdit : ${path}`);
  if (existsSync(join(out, "_sidebar.md"))) {
    const sidebar = readFileSync(join(out, "_sidebar.md"), "utf8");
    if (!sidebar.includes("docs/ARCHITECTURE.md")) errors.push("sidebar sans docs/ARCHITECTURE.md");
    if (!sidebar.includes("docs/agents/workflows.md")) errors.push("sidebar sans docs/agents/workflows.md");
  }
  errors.push(...checkLinks(out));
  return errors;
};

const main = () => {
  const args = process.argv.slice(2);
  const value = (flag) => {
    const index = args.indexOf(flag);
    return index === -1 ? undefined : args[index + 1];
  };
  const check = args.includes("--check");
  const root = resolve(value("--root") ?? process.cwd());
  const out = check ? mkdtempSync(join(tmpdir(), "docs-site-")) : resolve(value("--out") ?? join(root, "dist"));
  try {
    build(root, out);
    if (!check) writeUrls(root, out);
    const errors = verify(out);
    errors.push(...checkCodeBlocks(root, out));
    errors.push(...checkUrls(root, out));
    if (errors.length > 0) {
      for (const error of errors) console.error(`docs-site : ${error}`);
      process.exit(1);
    }
    console.log(check ? "docs-site : OK" : `docs-site : écrit dans ${out}`);
  } finally {
    if (check) rmSync(out, { recursive: true, force: true });
  }
};

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) main();
