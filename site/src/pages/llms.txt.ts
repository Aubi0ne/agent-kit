import type { APIRoute } from "astro";
import { getCollection } from "astro:content";
import nav from "../../nav.json";

export const prerender = true;

interface NavEntry {
  label: string;
  path?: string;
  url?: string;
  entries?: NavEntry[];
}

const toUrl = (repoPath: string, site: URL): string => {
  const clean = repoPath.replace(/\.mdx?$/, "");
  if (clean === "README") return new URL("/", site).href;
  if (clean.endsWith("/README")) return new URL(`/${clean.slice(0, -"/README".length)}/`, site).href;
  if (clean === "GLOSSARY") return new URL("/glossary/", site).href;
  return new URL(`/${clean.toLowerCase()}/`, site).href;
};

export const GET: APIRoute = async ({ site }) => {
  const base = site ?? new URL("https://docs.fabertools.app");
  const docs = await getCollection("docs");
  const titleByPath = new Map(docs.map((d) => [d.id, d.data.title]));

  const lines = [
    "# Agent Kit",
    "",
    "> Documentation du kit d'agents (doc vivante uniquement ; archives exclues).",
    "",
    `- [Corpus complet (doc vivante)](${new URL("/llms-full.txt", base).href})`,
  ];

  const renderEntry = (entry: NavEntry) => {
    if (Array.isArray(entry.entries)) {
      lines.push("", `### ${entry.label}`);
      for (const child of entry.entries) renderEntry(child);
      return;
    }
    if (entry.url) {
      lines.push(`- [${entry.label}](${entry.url})`);
      return;
    }
    if (!entry.path) return;
    const id = entry.path === "README.md" ? "" : entry.path.replace(/\/README\.md$/, "").replace(/\.md$/, "").toLowerCase();
    const title = titleByPath.get(id) ?? entry.label;
    lines.push(`- [${title}](${toUrl(entry.path, base)})`);
  };

  for (const section of nav.sections) {
    if (!section.entries.length) continue;
    lines.push("", `## ${section.title}`);
    for (const entry of section.entries as NavEntry[]) renderEntry(entry);
  }

  return new Response(`${lines.join("\n")}\n`, {
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
};
