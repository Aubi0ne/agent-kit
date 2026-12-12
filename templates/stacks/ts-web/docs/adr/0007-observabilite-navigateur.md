# Observabilité navigateur : port mince, masquage prouvé, aucun SDK

Le profil livre un contrat d'observabilité dimensionné pour une SPA sans backend
(`src/observability/`) : un port `report(event)` branché à la racine (`src/main.ts`), des
événements structurés (`error`, `vital`, `navigation`) portant `sessionId`, `pageLoadId`,
`release`, `route` (sans URL complète) et `traceId`, un `redact()` pur appliqué avant tout
envoi, un échantillonnage déterministe par `sessionId`, l'envoi par `sendBeacon` (repli
`fetch` keepalive avec l'en-tête W3C `traceparent` du même trace-id) et un budget de bundle
plafonné dans `just check` (recette `contract`, `scripts/bundle-budget.mjs`).

Pourquoi pas OpenTelemetry navigateur : l'instrumentation navigateur du SDK JS est
expérimentale et non spécifiée (consulté le 2026-12-09, cf. la recherche SOTA du kit) ; un
socle ne dépend pas d'une API mouvante pour « signaler une erreur ». Le vocabulaire des
événements reste compatible avec un export OTLP ultérieur (`traceId`, attributs plats).

Pourquoi pas Sentry dans le socle : un adapter non importé casserait `knip` (STD-003) et
ajouterait ~30 ko gzip au bundle de chaque projet. Sentry reste un adapter opt-in derrière
le même port, installé à la demande par le projet — aucun code Sentry ne vit dans le template.

Le masquage est une propriété, pas un exemple : `redact()` est prouvé par un test de
propriété `fast-check` à graine fixe (aucun email, jeton `gh*`/`sk-`/`Bearer`, JWT, IBAN,
cookie, `X-Api-Key` ni `user:token@` ne survit) et les clés d'`attrs` sont allowlistées par
événement. La corrélation front/back est prouvée par `e2e/observability.spec.ts`, qui
intercepte le beacon du build de production et vérifie que le `traceparent` de la requête
porte le trace-id de l'événement masqué.

L'endpoint est opt-in par build (`VITE_TELEMETRY_ENDPOINT`, parsé dans `src/config/env.ts`) :
sans lui, `report()` ne fait rien — aucune exception, aucun appel réseau. Exploitation
(endpoint, échantillonnage, rétention) : `docs/observabilite-navigateur.md`.
