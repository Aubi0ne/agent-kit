import type { APIRoute } from "astro";
import { getCollection } from "astro:content";

export const prerender = true;

export const GET: APIRoute = async ({ site }) => {
  const base = site ?? new URL("https://docs.fabertools.app");
  const docs = await getCollection("docs", (entry) => !entry.data.archive && !entry.data.draft);
  docs.sort((a, b) => a.id.localeCompare(b.id));

  const chunks = docs.map((entry) => {
    const path = entry.id === "" ? "/" : `/${entry.id}/`;
    const url = new URL(path, base).href;
    const body = (entry.body ?? "").trim();
    return `# ${entry.data.title}\nSource: ${url}\n\n${body}`;
  });

  return new Response(`${chunks.join("\n\n---\n\n")}\n`, {
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
};
