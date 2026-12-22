import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // STD-032 : un test instable se corrige, il ne se réessaie pas.
    retry: 0,
    // jsdom : les composants se testent sans navigateur ; les parcours réels vont dans e2e/ (Playwright).
    environment: "jsdom",
    // Démonte le DOM après chaque test (Testing Library ne le fait seul qu'avec `globals: true`).
    setupFiles: ["./vitest.setup.ts"],
    projects: [
      {
        extends: true,
        test: { name: "unit", include: ["src/**/*.test.{ts,tsx}"], exclude: ["src/**/*.integration.test.{ts,tsx}", "src/**/*.live.test.{ts,tsx}"] },
      },
      { extends: true, test: { name: "integration", include: ["src/**/*.integration.test.{ts,tsx}"] } },
      // Contrats contre les vrais services (STD-037) : `just integration-live` seulement.
      { extends: true, test: { name: "live", include: ["src/**/*.live.test.{ts,tsx}"] } },
    ],
    coverage: {
      provider: "v8",
      include: ["src/**/*.{ts,tsx}"],
      exclude: ["src/**/*.test.{ts,tsx}", "src/**/*.contract.ts", "src/main.ts"],
      reporter: ["text-summary", "json-summary"],
    },
  },
});
