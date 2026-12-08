# Diagnostics Effect du profil `ts-effect`

## Ce que ça fait

Le profil `ts-effect` active `@effect/language-service` et configure ses diagnostics officiels en
`error` dans `tsconfig.json` : `floatingEffect`, `globalDate`, `globalRandom`, `globalConsole`,
`nodeBuiltinImport`, `missingEffectServiceDependency`, `leakingRequirements`,
`runEffectInsideEffect`, `tryCatchInEffectGen`. Son `.oxlintrc.json` propre coupe
`typescript/no-floating-promises` et `typescript/await-thenable`, pensées pour les Promise :
`floatingEffect` prend le relais et l'opt-out est consigné dans `docs/lint-opt-outs.md`.

Le CLI de `@effect/language-service` exige TypeScript 5/6 (TypeScript 7, tsgo, n'expose pas l'API du
language service) : le profil installe la copie `typescript6` en side-by-side, `just typecheck`
l'exécute dessus et injecte ses erreurs dans `typecheck-baseline.tsv`, donc dans le ratchet de types.

## Preuves

| Critère | Commande | Preuve attendue |
| --- | --- | --- |
| Dépendances, diagnostics en `error`, opt-outs documentés, canary posé | `./tests/profiles.test.sh` | `ok   profils : ts-effect : language-service configuré…` |
| Le diagnostic mord sur `new Date()` | `./tests/stacks.test.sh ts-effect` | `ok   canary « effect-diagnostics » rejeté par « just typecheck »` |
| Profil complet de bout en bout (réseau) | `./tests/stacks.test.sh ts-effect` | `stack ts-effect : tous les cas passent` |
| Retrofit de bout en bout (réseau) | `./tests/retrofit.test.sh ts-effect` | `retrofit ts-effect : tous les cas passent` |
| Le kit reste vert | `just check` | `RESULT: PASS` |

## Hors périmètre

La migration vers `@effect/tsgo` (différée) et les règles lint Effect non officielles.

## Risques connus

`typescript6` est un contournement assumé tant que `tsgo` n'expose pas l'API du language service.
Les deux suites de bout en bout installent les dépendances et prennent plusieurs minutes.
