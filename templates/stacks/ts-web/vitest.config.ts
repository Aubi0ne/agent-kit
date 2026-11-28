import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // jsdom : les composants se testent sans navigateur ; les parcours réels vont dans e2e/ (Playwright).
    environment: "jsdom",
    // Démonte le DOM après chaque test (Testing Library ne le fait seul qu'avec `globals: true`).
    setupFiles: ["./vitest.setup.ts"],
    projects: [
      {
        extends: true,
        test: { name: "unit", include: ["src/**/*.test.{ts,tsx}"], exclude: ["src/**/*.integration.test.{ts,tsx}"] },
      },
      { extends: true, test: { name: "integration", include: ["src/**/*.integration.test.{ts,tsx}"] } },
    ],
    coverage: {
      provider: "v8",
      include: ["src/**/*.{ts,tsx}"],
      exclude: ["src/**/*.test.{ts,tsx}", "src/main.ts"],
      reporter: ["text-summary", "json-summary"],
    },
  },
});
