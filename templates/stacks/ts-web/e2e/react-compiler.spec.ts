import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "@playwright/test";

// Le webServer de playwright.config.ts construit dist/ avant `vite preview` : ce contrôle lit le
// bundle de production servi, pas la configuration. Le sentinel n'y suffit pas — les internes de
// React le définissent déjà une fois ; le code compilé d'App le teste sur son cache (2e occurrence)
// et alloue les caches d'App et Greeting par `.c)(N)`, absents sans React Compiler.
test("le build de production compile les composants de l'exemple", async () => {
  const assetsDir = join(process.cwd(), "dist", "assets");
  const names = (await readdir(assetsDir)).filter((name) => name.endsWith(".js"));
  expect(names.length).toBeGreaterThan(0);
  const bundles = await Promise.all(names.map(async (name) => readFile(join(assetsDir, name), "utf8")));
  const bundle = bundles.join("\n");
  expect(bundle).toContain("Votre nom");
  expect(bundle.match(/memo_cache_sentinel/g)?.length ?? 0).toBeGreaterThanOrEqual(2);
  expect(bundle.match(/\.c\)\(\d+\)/g)?.length ?? 0).toBeGreaterThanOrEqual(2);
});
