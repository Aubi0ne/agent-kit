# Lint opt-outs

Chaque changement de configuration lint, format ou types (règle coupée, assouplie, ajoutée) a sa
ligne ici, dans le même commit : `just guard` refuse sinon, même avec la levée humaine. Une règle
n'est coupée que si elle en contredit une autre ou bloque un cas légitime nommé.

| Date | Outil | Règle | Changement | Portée | Pourquoi | ADR |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| 2026-11-26 | oxlint | catégories `pedantic`, `style`, `restriction`, `nursery` | non activées | tout | Départ sur `correctness`, `suspicious`, `perf` ; à activer une par une, avec le ratchet pour l'existant | — |
| 2026-11-26 | Biome | linter | coupé | tout | oxlint est le linter ; Biome ne sert qu'au format | — |
| 2026-11-26 | knip | `ignoreDependencies` : Biome, oxlint, @swc/core | ajout | `package.json` | Outils appelés par `just` (et parser de dependency-cruiser), pas par des scripts npm | — |
| 2026-11-27 | oxlint | lint type-aware (`--type-aware`, oxlint-tsgolint) : `no-floating-promises`, `no-misused-promises`, `await-thenable`, `only-throw-error`, `no-unnecessary-condition`, `switch-exhaustiveness-check`, `restrict-template-expressions`, `no-unsafe-*` | ajout (error) | tout | Les bugs que seuls les types révèlent (promesse oubliée, `any` qui se propage, `switch` incomplet) | — |
| 2026-11-27 | oxlint | `no-explicit-any`, `no-non-null-assertion`, `consistent-type-imports`, `eqeqeq`, `no-console`, `no-param-reassign`, `unicorn/prefer-node-protocol` | ajout (error) | tout | Règles ciblées des catégories `pedantic` et `restriction`, une par une plutôt que les catégories entières | — |
| 2026-11-27 | knip | `ignoreDependencies` : oxlint-tsgolint | ajout | `package.json` | Chargé par oxlint (`--type-aware`), jamais importé | — |
| 2026-11-27 | oxlint | plugins `react`, `jsx-a11y` | ajout | tout | Profil web : règles React (hooks, clés, JSX) et accessibilité | — |
| 2026-11-27 | oxlint | plugin `react-perf` | non activé | tout | Ses règles (`jsx-no-new-function-as-prop`…) imposent `useCallback`/`useMemo` partout ; React 19 et le React Compiler rendent ces mémoïsations manuelles inutiles | — |
| 2026-11-27 | oxlint | `react/react-in-jsx-scope` | coupé | tout | Runtime JSX automatique (`"jsx": "react-jsx"`) : `import React` n'est plus nécessaire, la règle contredit la config TypeScript | — |
| 2026-11-27 | knip | `project` : `e2e/**` ; `entry` : `src/main.ts` (chargé par `index.html`) | ajout | tout | Tests Playwright et point d'entrée de la page | — |
| 2026-11-27 | Biome | `files.includes` : `e2e/**`, `index.html` | ajout | tout | Format des tests navigateur et de la page | — |
| 2026-11-27 | TypeScript | `lib` : `dom`, `dom.iterable` ; `jsx` : `react-jsx` ; `types` : `vite/client` ; `include` : `e2e` | ajout | tout | Composants React dans le navigateur, servis par Vite, et tests Playwright typés | — |
| 2026-11-28 | Vitest | `setupFiles` : `vitest.setup.ts` (`cleanup` après chaque test) | ajout | tout | Testing Library ne démonte seul le DOM qu'avec `globals: true` ; sans lui, deux tests d'un fichier voient deux rendus | — |
| 2026-12-02 | oxlint | `scripts/*.mjs` (outils génériques du socle) | exclus du lint type-aware | `scripts/` | Outils Node sans types, testés par `tests/guardrails.test.mjs` ; le lint applicatif produit des faux positifs (`no-unsafe-*` sur les API Node) | — |
| 2026-12-02 | Vitest | projet `live` (`src/**/*.live.test.*`), exclu de `unit` ; `*.contract.ts` hors couverture | ajout | `vitest.config.ts` | Contrats contre les vrais services (STD-037), choisis par le runner et lancés par `just integration-live` seulement : jamais de `skipIf` | — |
| 2026-12-03 | oxlint | `oxlint-plugin-kit.mjs` | exclu du lint | racine | Plugin chargé par `jsPlugins`, code d'outillage sans types : ses règles sont prouvées par les canaries `suppression-reason`, `real-time-wait` et `test-timeout` | — |
| 2026-12-03 | oxlint | plugin local `kit/require-suppression-reason`, `kit/no-real-time-wait-in-tests`, `kit/no-test-timeout-or-unreasoned-skip` | ajout (error) | tout | Mécanise STD-032 (tests déterministes) et STD-034 (toute suppression inline nomme sa raison) ; plugin chargé par `jsPlugins` | — |
| 2026-12-03 | oxlint | `no-restricted-imports` (override `src/**`, imports relatifs vers `lib/`) | gabarit actif | imports de modules | Le `message` nomme l'alternative : importer le point d'entrée `index.ts`, jamais les internes `lib/` (cf. `.dependency-cruiser.cjs`) | — |
| 2026-12-08 | oxlint | `oxc/no-barrel-file` (`threshold: 0`) | ajout (error) | tout | Mécanise STD-026 pour `export *` : tout `export *`, `export * as` ou `export type *` est refusé, y compris dans un fichier qui a aussi son propre code. `"error"` seul ne mord pas (seuil par défaut : 100 modules) ; les ré-exports nommés (`export { x } from`, points d'entrée `index.ts`) ne sont pas visés. Canary `barrel-file` | — |
| 2026-12-10 | oxlint | `react/rules-of-hooks` | ajout (error) | tout | La catégorie `pedantic` n'est pas activée en bloc, mais cette règle l'est seule : les Hooks doivent être inconditionnels et toujours dans le même ordre (un `useState` sous `if` ou dans une boucle est refusé). Canary `rules-of-hooks` | — |
| 2026-12-10 | oxlint | `react/only-export-components` | ajout (error) | tout | Décision humaine du 2026-12-09 : la catégorie `restriction` n'est pas activée en bloc, mais cette règle l'est seule. Le rafraîchissement à chaud de Vite (React Fast Refresh) ne fonctionne que sur un fichier qui n'exporte que des composants ; un fichier `.tsx` exportant aussi une constante non-composant le casse. Canary `only-export-components` | — |
