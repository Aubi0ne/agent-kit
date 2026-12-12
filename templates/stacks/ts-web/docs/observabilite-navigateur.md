# Observabilité navigateur — exploitation

Le socle `ts-web` remonte les erreurs JavaScript et les métriques `web-vitals` (LCP, CLS,
INP, TTFB) vers un collecteur branché par l'application, derrière le port `report(event)` de
`src/observability/telemetry.ts`. Sans endpoint configuré, le port ne fait rien : aucune
donnée ne part par défaut. La décision d'origine est consignée dans l'ADR 0007 du profil.

## Brancher l'endpoint

L'endpoint est lu à la compilation, parsé une fois dans `src/config/env.ts`
(`VITE_TELEMETRY_ENDPOINT`, URL absolue) ; il n'est jamais codé en dur dans le code
métier. Le brancher, c'est déclarer la variable au build du projet :

```sh
VITE_TELEMETRY_ENDPOINT=https://collecteur.example.invalid/telemetry just test
```

Le collecteur reçoit un POST JSON par événement (`sendBeacon`, repli `fetch` keepalive avec
l'en-tête W3C `traceparent`) : `name` (`error` | `vital` | `navigation`), `level`,
`occurredAt`, `sessionId`, `pageLoadId`, `release`, `route` (chemin seul, sans requête ni
fragment), `traceId` et `attrs` (plats, allowlistés par événement, masqués par `redact()` :
emails, jetons, JWT, IBAN, cookies, `X-Api-Key`, `user:token@`). Un échec du collecteur est
silencieux : l'observabilité ne casse jamais l'application.

## Échantillonnage

`VITE_TELEMETRY_SAMPLE_RATE` (nombre entre 0 et 1, défaut 1) décide par visite, de façon
déterministe à partir du `sessionId` : la décision est stable pendant toute la visite, une
session n'est jamais échantillonnée au milieu. En production, arbitrer par type d'événement
souhaité (erreurs souvent à 1, vitals réduits selon le volume) — le taux reste un seul
réglage du socle ; un réglage par type se fait côté collecteur ou dans une tranche dédiée.

## Rétention

La rétention est portée par le collecteur du projet, pas par le socle : le contrat n'impose
aucune durée. Repère : conserver les erreurs et les vitals échantillonnés assez longtemps
pour lire une tendance (30 à 90 jours), puis purger — les événements ne contiennent ni
identité ni secret (masquage prouvé par test de propriété), mais restent des données
d'usage. Documenter la durée retenue ici, dans le projet qui branche l'endpoint.

## Budget de bundle

La recette `contract` (dans `just check`) construit le bundle de production et refuse au-delà
du plafond gzip de `scripts/bundle-budget.mjs` (98 775 o mesurés le 2026-12-12 : 90 583 o
sans l'observabilité, 96 725 o avec). Relever le plafond exige une mesure, pas un avis.
Un projet legacy en retrofit sans `index.html` n'a pas de build SPA à plafonner : la recette
se saute avec message au lieu de rougir un existant que le socle ne restructure pas.

## Hors périmètre

OpenTelemetry navigateur, Grafana Faro, Sentry (adapter opt-in d'une tranche suivante),
logs serveur et request-id (aucun profil serveur dans le kit), seuils de performance labo.
