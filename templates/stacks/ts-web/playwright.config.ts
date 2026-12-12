import { defineConfig, devices } from "@playwright/test";

// Parcours réels dans un navigateur, sur le build de production servi par `vite preview`.
// Lancés par `just integration` (donc `just test` et la CI) et `just verify`, jamais par `just check`.
// Port libre choisi par la recette (PLAYWRIGHT_PORT) ; le serveur n'est jamais réutilisé : un
// `vite preview` déjà lancé servirait un autre build (autre worktree, ancien commit).
const port = Number(process.env["PLAYWRIGHT_PORT"] ?? "4173");

export default defineConfig({
  testDir: "e2e",
  forbidOnly: process.env["CI"] !== undefined,
  reporter: "line",
  use: { baseURL: `http://127.0.0.1:${port}`, trace: "retain-on-failure" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    // L'endpoint de télémétrie est injecté au build (opt-in par build) : e2e/observability.spec.ts
    // intercepte ce beacon sur le build de production servi ci-dessous.
    command: `VITE_TELEMETRY_ENDPOINT=http://127.0.0.1:${port}/telemetry node_modules/.bin/vite build --logLevel warn && node_modules/.bin/vite preview --host 127.0.0.1 --port ${port} --strictPort`,
    url: `http://127.0.0.1:${port}`,
    reuseExistingServer: false,
  },
});
