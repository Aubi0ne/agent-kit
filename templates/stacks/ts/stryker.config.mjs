// Mutation testing (just mutate) : StrykerJS + runner Vitest.
export default {
  testRunner: "vitest",
  // pnpm n'expose pas les plugins à la découverte automatique de Stryker : on les nomme.
  plugins: ["@stryker-mutator/vitest-runner"],
  // TypeScript 7 (tsc natif) n'expose plus l'API JS que Stryker utilise pour réécrire tsconfig.json :
  // on désactive cette réécriture (Vitest transpile seul, sans tsconfig).
  tsconfigFile: "",
  // Liens symboliques vers des dossiers (skills) et sorties hors code source : Stryker ne les copie pas.
  ignorePatterns: [
    ".claude",
    ".agents",
    "canaries",
    "docs",
    "e2e",
    "coverage",
    "dist",
    "reports",
    "playwright-report",
    "test-results",
  ],
  vitest: { configFile: "vitest.config.mutation.ts" },
  allowEmpty: true,
  reporters: ["clear-text", "json"],
  jsonReporter: { fileName: "reports/mutation/mutation.json" },
};
