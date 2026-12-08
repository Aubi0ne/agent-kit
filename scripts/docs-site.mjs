#!/usr/bin/env node
// Construit le site docsify : git archive HEAD + sidebar générée depuis docs/README.md.
// Usage : docs-site.mjs [--root <dir>] [--out <dir>] [--check]
//   --check : construit dans un dossier temporaire, vérifie, puis nettoie.
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, posix, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const FORBIDDEN = [".git", ".scratch", "node_modules"];
const REQUIRED = ["index.html", "_sidebar.md", "README.md", "docs/README.md", "docs/ARCHITECTURE.md"];

export const resolveDocHref = (href) => {
  if (!href.endsWith(".md")) return undefined;
  const target = posix.normalize(posix.join("docs", href));
  return target.startsWith("../") ? undefined : target;
};

export const renderSidebar = (markdown) => {
  const lines = ["- [Documentation](docs/README.md)"];
  let section;
  let links = [];
  const flush = () => {
    if (section !== undefined && links.length > 0) {
      lines.push(`- **${section}**`);
      lines.push(...links);
    }
    links = [];
  };
  for (const line of markdown.split("\n")) {
    const heading = /^##\s+(.+)$/.exec(line);
    if (heading !== null) {
      flush();
      section = heading[1].trim();
      continue;
    }
    const link = /^-\s+\[([^\]]+)\]\(([^)]+)\)/.exec(line);
    if (link === null) continue;
    const target = resolveDocHref(link[2]);
    if (target !== undefined) links.push(`  - [${link[1]}](${target})`);
  }
  flush();
  return `${lines.join("\n")}\n`;
};

export const build = (root, out) => {
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  const archive = execFileSync("git", ["archive", "--format=tar", "HEAD"], {
    cwd: root,
    maxBuffer: 64 * 1024 * 1024,
  });
  const tar = spawnSync("tar", ["-xf", "-", "-C", out], { input: archive });
  if (tar.status !== 0) throw new Error(`tar a échoué (${tar.status})`);
  const index = join(root, "site/index.html");
  if (!existsSync(index)) throw new Error("site/index.html absent");
  cpSync(index, join(out, "index.html"));
  writeFileSync(join(out, "_sidebar.md"), renderSidebar(readFileSync(join(out, "docs/README.md"), "utf8")));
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
    const errors = verify(out);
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
