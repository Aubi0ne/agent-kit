import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // STD-032 : un test instable se corrige, il ne se réessaie pas.
    retry: 0,
    projects: [
      { test: { name: "unit", include: ["src/**/*.test.ts"], exclude: ["src/**/*.integration.test.ts", "src/**/*.live.test.ts"] } },
      { test: { name: "integration", include: ["src/**/*.integration.test.ts"] } },
      // Contrats contre les vrais services (STD-037) : `just integration-live` seulement.
      { test: { name: "live", include: ["src/**/*.live.test.ts"] } },
    ],
    coverage: {
      provider: "v8",
      include: ["src/**/*.ts"],
      exclude: ["src/**/*.test.ts", "src/**/*.contract.ts", "src/main.ts", "src/server/main.ts"],
      reporter: ["text-summary", "json-summary"],
    },
  },
});
