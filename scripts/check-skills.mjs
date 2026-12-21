#!/usr/bin/env node
// Validation des SKILL.md du kit selon le standard Agent Skills : frontmatter YAML valide,
// `name` 1..64 caractères `^[a-z0-9]+(-[a-z0-9]+)*$` (sans `--`) identique au dossier,
// `description` non vide de 1..1024 caractères. Sans dépendance : parseur YAML minimal.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

export const SKILL_ROOTS = [".agents/skills", "templates/project-base/.agents/skills"];
export const NAME_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;
export const MAX_NAME = 64;
export const MAX_DESCRIPTION = 1024;

class YamlError extends Error {
  constructor(line, message) {
    super(`frontmatter YAML invalide (ligne ${line}) : ${message}`);
  }
}

const isIgnorable = (text) => text.trim() === "" || /^\s*#/.test(text);
const indentOf = (line) => {
  const match = /^( *)(.*)$/.exec(line.text);
  if (match === null) throw new YamlError(line.number, "indentation invalide");
  return match[1].length;
};
const skipIgnorable = (lines, index) => {
  while (index < lines.length && isIgnorable(lines[index].text)) index++;
  return index;
};

/** Retire un commentaire YAML en fin de scalaire simple (` #...`). */
const stripPlainComment = (value) => value.replace(/\s+#.*$/, "").trimEnd();

function parseDoubleQuoted(raw, line) {
  let escaped = false;
  let closing = -1;
  for (let index = 1; index < raw.length; index++) {
    const char = raw[index];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (char === "\\") {
      escaped = true;
      continue;
    }
    if (char === '"') {
      closing = index;
      break;
    }
  }
  if (closing === -1) throw new YamlError(line, "guillemet double non fermé");
  const trailing = raw.slice(closing + 1);
  if (!/^\s*(#.*)?$/.test(trailing)) throw new YamlError(line, "texte après la chaîne entre guillemets");
  try {
    return JSON.parse(raw.slice(0, closing + 1));
  } catch {
    throw new YamlError(line, "échappement invalide dans la chaîne entre guillemets");
  }
}

function parseSingleQuoted(raw, line) {
  let value = "";
  for (let index = 1; index < raw.length; index++) {
    const char = raw[index];
    if (char !== "'") {
      value += char;
      continue;
    }
    if (raw[index + 1] === "'") {
      value += "'";
      index++;
      continue;
    }
    const trailing = raw.slice(index + 1);
    if (!/^\s*(#.*)?$/.test(trailing)) throw new YamlError(line, "texte après la chaîne entre guillemets");
    return value;
  }
  throw new YamlError(line, "guillemet simple non fermé");
}

function parseFlowCollection(raw, line) {
  const stack = [];
  let quote = "";
  for (let index = 0; index < raw.length; index++) {
    const char = raw[index];
    if (quote !== "") {
      if (quote === '"' && char === "\\") {
        index++;
        continue;
      }
      if (char === quote) quote = "";
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      continue;
    }
    if (char === "#" && /\s/.test(raw[index - 1] ?? "")) break;
    if (char === "[" || char === "{") stack.push(char);
    else if (char === "]" || char === "}") {
      const expected = char === "]" ? "[" : "{";
      if (stack.pop() !== expected) throw new YamlError(line, "collection YAML mal fermée");
    }
  }
  if (quote !== "") throw new YamlError(line, "guillemet non fermé dans une collection YAML");
  if (stack.length > 0) throw new YamlError(line, "collection YAML non fermée");
  return { flow: raw };
}

/** Valeur scalaire simple (ou collection, refusée pour name/description). */
function parseInlineValue(raw, line) {
  const value = raw.trim();
  if (value === "" || value.startsWith("#")) return null;
  if (value.startsWith('"')) return parseDoubleQuoted(value, line);
  if (value.startsWith("'")) return parseSingleQuoted(value, line);
  if (value.startsWith("[") || value.startsWith("{")) return parseFlowCollection(value, line);
  if (/^[!&*|>%@`]/.test(value)) throw new YamlError(line, "scalaire simple invalide (commencer par un indicateur YAML)");
  if (/^[-?:](?:\s|$)/.test(value)) throw new YamlError(line, "scalaire simple invalide (indicateur en tête)");
  const plain = stripPlainComment(value);
  if (plain === "") return null;
  if (/:(\s|$)/.test(plain)) {
    throw new YamlError(line, "deux-points non échappé dans un scalaire simple (mettre la valeur entre guillemets)");
  }
  return plain;
}

function parseBlockScalar(lines, start, parentIndent, header) {
  const style = header[0];
  const chomp = header.includes("+") ? "keep" : header.includes("-") ? "strip" : "clip";
  const content = [];
  let index = start;
  let blockIndent = null;
  while (index < lines.length) {
    const line = lines[index];
    if (line.text.trim() === "") {
      content.push("");
      index++;
      continue;
    }
    const indent = indentOf(line);
    if (indent <= parentIndent) break;
    if (blockIndent === null) blockIndent = indent;
    if (indent < blockIndent) break;
    content.push(line.text.slice(blockIndent));
    index++;
  }
  let trailing = 0;
  while (content.length > 0 && content[content.length - 1] === "") {
    content.pop();
    trailing++;
  }
  let value;
  if (style === ">") {
    value = "";
    for (const part of content) {
      if (part === "") value += "\n";
      else value += `${value === "" || value.endsWith("\n") ? "" : " "}${part}`;
    }
  } else {
    value = content.join("\n");
  }
  if (chomp === "clip" && content.length > 0) value += "\n";
  if (chomp === "keep") value += "\n".repeat(trailing + (content.length > 0 ? 1 : 0));
  return { value, next: index };
}

function parseMapping(lines, start, indent) {
  const map = Object.create(null);
  let index = start;
  while (index < lines.length) {
    if (isIgnorable(lines[index].text)) {
      index++;
      continue;
    }
    const line = lines[index];
    const lineIndent = indentOf(line);
    if (lineIndent < indent) break;
    if (lineIndent > indent) throw new YamlError(line.number, "indentation inattendue");
    const content = line.text.slice(lineIndent).replace(/\s+$/, "");
    if (content.startsWith("- ") || content === "-") {
      throw new YamlError(line.number, "élément de liste inattendu dans un mapping");
    }
    const match = /^([A-Za-z0-9_.-]+):(?:\s+(.*))?$/.exec(content);
    if (match === null) throw new YamlError(line.number, "ligne invalide (clé: valeur attendue)");
    const key = match[1];
    const raw = (match[2] ?? "").trim();
    if (Object.hasOwn(map, key)) throw new YamlError(line.number, `clé YAML dupliquée « ${key} »`);
    index++;
    if (raw === "" || raw.startsWith("#")) {
      const nextIndex = skipIgnorable(lines, index);
      if (nextIndex < lines.length && indentOf(lines[nextIndex]) > indent) {
        const nested = parseBlock(lines, nextIndex);
        map[key] = nested.value;
        index = nested.next;
      } else {
        map[key] = null;
      }
      continue;
    }
    if (/^[|>](?:[+-]?[1-9]?|[1-9]?[+-]?)$/.test(raw)) {
      const block = parseBlockScalar(lines, index, indent, raw);
      map[key] = block.value;
      index = block.next;
      continue;
    }
    map[key] = parseInlineValue(raw, line.number);
  }
  return { value: map, next: index };
}

function parseSequence(lines, start, indent) {
  const items = [];
  let index = start;
  while (index < lines.length) {
    if (isIgnorable(lines[index].text)) {
      index++;
      continue;
    }
    const line = lines[index];
    const lineIndent = indentOf(line);
    if (lineIndent < indent) break;
    if (lineIndent > indent) throw new YamlError(line.number, "indentation inattendue");
    const content = line.text.slice(lineIndent).replace(/\s+$/, "");
    if (!content.startsWith("- ") && content !== "-") break;
    const raw = content === "-" ? "" : content.slice(2).trim();
    index++;
    if (raw === "" || raw.startsWith("#")) {
      const nextIndex = skipIgnorable(lines, index);
      if (nextIndex < lines.length && indentOf(lines[nextIndex]) > indent) {
        const nested = parseBlock(lines, nextIndex);
        items.push(nested.value);
        index = nested.next;
      } else {
        items.push(null);
      }
      continue;
    }
    if (/^[|>](?:[+-]?[1-9]?|[1-9]?[+-]?)$/.test(raw)) {
      const block = parseBlockScalar(lines, index, indent, raw);
      items.push(block.value);
      index = block.next;
      continue;
    }
    const inlineMap = /^([A-Za-z0-9_.-]+):(?:\s+(.*))?$/.exec(raw);
    if (inlineMap !== null) {
      const entry = Object.create(null);
      entry[inlineMap[1]] = parseInlineValue((inlineMap[2] ?? "").trim(), line.number);
      items.push(entry);
    } else {
      items.push(parseInlineValue(raw, line.number));
    }
  }
  return { value: items, next: index };
}

function parseBlock(lines, start) {
  const index = skipIgnorable(lines, start);
  if (index >= lines.length) return { value: null, next: index };
  const indent = indentOf(lines[index]);
  const content = lines[index].text.slice(indent).replace(/\s+$/, "");
  if (content.startsWith("- ") || content === "-") return parseSequence(lines, index, indent);
  return parseMapping(lines, index, indent);
}

/** Parse le frontmatter YAML minimal d'un SKILL.md ; erreurs en clair, sans exception. */
export function parseFrontmatter(markdown) {
  const lines = markdown.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").split("\n");
  if (lines[0] !== "---") return { data: null, errors: ["frontmatter : ligne d'ouverture « --- » absente"] };
  let end = -1;
  for (let index = 1; index < lines.length; index++) {
    if (lines[index] === "---") {
      end = index;
      break;
    }
  }
  if (end === -1) return { data: null, errors: ["frontmatter : délimiteur fermant « --- » absent"] };
  const body = lines.slice(1, end).map((text, index) => ({ text, number: index + 2 }));
  try {
    const parsed = parseBlock(body, 0);
    const remaining = skipIgnorable(body, parsed.next);
    if (remaining < body.length) throw new YamlError(body[remaining].number, "contenu inattendu");
    if (parsed.value === null || typeof parsed.value !== "object" || Array.isArray(parsed.value)) {
      throw new YamlError(1, "un mapping clé: valeur est attendu");
    }
    return { data: parsed.value, errors: [] };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { data: null, errors: [message] };
  }
}

/** Valide un dossier de skill ; retourne la liste des erreurs (vide si conforme au standard). */
export function validateSkillDirectory(directory, folder = basename(directory)) {
  const file = join(directory, "SKILL.md");
  if (!existsSync(file)) return [`${file} : SKILL.md absent`];
  const { data, errors: frontmatterErrors } = parseFrontmatter(readFileSync(file, "utf8"));
  if (frontmatterErrors.length > 0) return frontmatterErrors.map((error) => `${file} : ${error}`);
  const errors = [];
  const { name, description } = data;
  if (typeof name !== "string" || name.length === 0) {
    errors.push(`${file} : name absent, vide ou non scalaire`);
  } else {
    const nameLength = [...name].length;
    if (nameLength > MAX_NAME) errors.push(`${file} : name dépasse ${MAX_NAME} caractères (${nameLength})`);
    if (!NAME_PATTERN.test(name) || name.includes("--")) {
      errors.push(`${file} : name « ${name} » invalide (attendu ^[a-z0-9]+(-[a-z0-9]+)*$, sans « -- »)`);
    }
    if (name !== folder) errors.push(`${file} : name « ${name} » différent du dossier « ${folder} »`);
  }
  if (typeof description !== "string") {
    errors.push(`${file} : description absente, vide ou non scalaire`);
  } else {
    const descriptionLength = [...description].length;
    if (description.trim().length === 0) errors.push(`${file} : description vide`);
    else if (descriptionLength > MAX_DESCRIPTION) {
      errors.push(`${file} : description dépasse ${MAX_DESCRIPTION} caractères (${descriptionLength})`);
    }
  }
  return errors;
}

/** Valide tous les skills du kit sous `root`. */
export function checkSkills(root = process.cwd()) {
  const base = resolve(root);
  const errors = [];
  let checked = 0;
  for (const relative of SKILL_ROOTS) {
    const skillsDir = join(base, relative);
    if (!existsSync(skillsDir)) continue;
    const folders = readdirSync(skillsDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();
    for (const folder of folders) {
      checked++;
      errors.push(...validateSkillDirectory(join(skillsDir, folder), folder));
    }
  }
  if (checked === 0) errors.push(`aucun skill trouvé dans ${SKILL_ROOTS.join(" ni ")}`);
  return { checked, errors };
}

export function main(root = process.argv[2] ?? process.cwd()) {
  const { checked, errors } = checkSkills(root);
  for (const error of errors) console.error(`FAIL check-skills : ${error}`);
  if (errors.length > 0) {
    console.error(`FAIL — ${errors.length} écart(s) au standard Agent Skills`);
    return 1;
  }
  console.log(`ok   check-skills : ${checked} skill(s) conformes (frontmatter YAML, name, description)`);
  return 0;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exit(main());
}
