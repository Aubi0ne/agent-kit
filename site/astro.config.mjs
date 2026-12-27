import { defineConfig } from "astro/config";
import starlight from "@astrojs/starlight";
import starlightLinksValidator from "starlight-links-validator";
import { readFileSync } from "node:fs";

// Sidebar générée par `scripts/docs-site.mjs` depuis `docs/nav.json` (ADR 0034) ;
// les pages déplacées/retirées viennent de `site/redirects.json` (les ancres
// disparues sont traitées côté client sur la page d'accueil, voir `Head.astro`).
const sidebar = JSON.parse(readFileSync(new URL("./sidebar.generated.json", import.meta.url), "utf8"));
const redirectsRaw = JSON.parse(readFileSync(new URL("./redirects.json", import.meta.url), "utf8"));
const { anchors: _anchorRedirects, ...redirectPages } = redirectsRaw;

const toStarlightUrl = (repoPath) => {
  const clean = repoPath.replace(/\.mdx?$/, "");
  if (clean === "README") return "/";
  if (clean.endsWith("/README")) return `/${clean.slice(0, -"/README".length)}/`;
  if (clean === "GLOSSARY") return "/glossary/";
  return `/${clean.toLowerCase()}/`;
};
const redirects = Object.fromEntries(
  Object.entries(redirectPages).map(([from, to]) => [toStarlightUrl(from), toStarlightUrl(to.split("#")[0])]),
);

export default defineConfig({
  site: "https://docs.fabertools.app",
  redirects,
  integrations: [
    starlight({
      title: "Agent Kit",
      description: "Documentation du kit d'agents",
      defaultLocale: "root",
      locales: {
        root: { label: "Français", lang: "fr" },
      },
      sidebar,
      customCss: ["./src/styles/archify.css"],
      components: {
        PageTitle: "./src/components/PageTitle.astro",
        MarkdownContent: "./src/components/MarkdownContent.astro",
        Head: "./src/components/Head.astro",
      },
      // Ni `editLink` ni `lastUpdated` : le staging produit des chemins non suivis (ADR 0034).
      plugins: [
        starlightLinksValidator({
          errorOnRelativeLinks: true,
        }),
      ],
    }),
  ],
});
