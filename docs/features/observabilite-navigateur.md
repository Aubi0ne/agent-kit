---
globs:
  - templates/stacks/ts-web/src/observability/**
  - templates/stacks/ts-web/src/config/env.ts
  - templates/stacks/ts-web/e2e/observability.spec.ts
  - templates/stacks/ts-web/scripts/bundle-budget.mjs
---

# Observabilité navigateur du profil `ts-web`

## Ce que ça fait

Le profil `ts-web` livre un contrat d'observabilité mince pour SPA sans backend
(`templates/stacks/ts-web/src/observability/`, ADR 0007 du template) : un port
`report(event)` branché à la racine (`src/main.ts`) qui ne fait rien sans endpoint configuré
(`VITE_TELEMETRY_ENDPOINT`, opt-in par build, parsé dans `src/config/env.ts` comme toute
variable d'environnement) ; des événements structurés — `error` depuis `window.error` et
`window.unhandledrejection` (message, nom, pile tronquée, route sans URL complète,
`release`), `vital` pour LCP/CLS/INP/TTFB via `web-vitals` 6.2.3 (avec `sessionId` et
`pageLoadId`), `navigation` par changement de route ; un `redact()` pur, allowlisté par
événement, appliqué avant tout envoi ; un envoi par `sendBeacon` (repli `fetch` keepalive
portant l'en-tête W3C `traceparent` du même `traceId`) silencieux en cas d'échec ; un
échantillonnage déterministe par `sessionId` (`VITE_TELEMETRY_SAMPLE_RATE`, défaut 1) ; et
aucun code Sentry dans le socle. La page d'exploitation (endpoint, échantillonnage,
rétention) est livrée avec le template : `templates/stacks/ts-web/docs/observabilite-navigateur.md`.

## Preuves

| Critère | Commande | Preuve attendue |
| --- | --- | --- |
| Port no-op sans endpoint, erreurs et vitals structurés, échantillonnage déterministe (taux 0, 1 et intermédiaire stable par session) sur le profil composé | `./tests/stacks.test.sh ts-web` | `stack ts-web : tous les cas passent` |
| Masquage prouvé par propriété `fast-check` à graine fixe (email, `gh*`/`sk-`/`Bearer`, JWT, IBAN, cookie, `X-Api-Key`, `user:token@`) et clés d'`attrs` allowlistées, dans le check du projet composé | `./tests/stacks.test.sh ts-web` | `stack ts-web : tous les cas passent` |
| E2E Playwright : le beacon du build de production est intercepté masqué, et le `traceparent` de la requête porte le trace-id de l'événement | `./tests/stacks.test.sh ts-web` | `stack ts-web : tous les cas passent` |
| Budget de bundle plafonné dans `just check` du projet composé (recette `contract`, 96 725 o gzip mesurés pour un plafond de 98 775 o) | `./tests/stacks.test.sh ts-web` | `stack ts-web : tous les cas passent` |
| Retrofit `ts-web` vert sans toucher au legacy (code d'exemple, ADR 0007 et script de budget non posés ; la recette `contract` se saute sans SPA à builder) | `./tests/retrofit.test.sh ts-web` | `retrofit ts-web : tous les cas passent` |
| Le kit reste vert | `just check` | `RESULT: PASS` |

## Hors périmètre

Logs JSON et request-id côté serveur (aucun profil serveur dans le kit), OpenTelemetry
navigateur, Grafana Faro, dashboard et APM, Sentry (tranche suivante, opt-in derrière le
port), seuils de performance labo TBT/LCP/CLS (#145).

## Risques connus

Le plafond de bundle est absolu (98 775 o gzip de JS sur l'exemple du template, versions
épinglées) : un bump de React ou de `web-vitals` peut le franchir sans faute de code — il se
relève alors avec une mesure consignée dans `scripts/bundle-budget.mjs`, jamais au jugé.
`redact()` masque les motifs couverts par la propriété ; un secret d'un format nouveau peut
passer (la propriété borne les formes connues : email, jetons de fournisseurs, JWT, IBAN,
cookie, en-têtes d'auth, URL authentifiée, paramètres sensibles). La corrélation
`traceparent` est portée par le repli `fetch` : `sendBeacon` ne sait pas poser d'en-tête, le
beacon nominal ne transporte donc le trace-id que dans le corps de l'événement.
