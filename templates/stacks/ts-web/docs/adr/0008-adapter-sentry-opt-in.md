# Adapter Sentry opt-in par recette, erreurs seulement

Sentry reste hors du socle (ADR 0007) mais devient installable à la demande :
`just observe-sentry` (`scripts/observe-sentry.mjs`) copie un adapter et son test de
conformité inertes (`sentry-adapter/*.ts.txt`, hors `src/` donc hors `knip`, lint et types
tant qu'ils n'y sont pas copiés), déclare `VITE_SENTRY_DSN` dans `src/config/env.ts`,
branche le port `report(event)` sur l'adapter à la racine (`src/main.ts`, via le reporter
injecté de `installTelemetry`) et installe `@sentry/browser` épinglé. Sans la recette :
aucun import Sentry dans `src/`, aucune dépendance, `knip` vert — le coût bundle ne frappe
que les projets qui choisissent Sentry.

L'adapter est en mode erreurs seulement : l'initialisation pose
`defaultIntegrations: false` (les integrations par défaut du SDK capturent les erreurs
globales hors de `sanitizeEvent`, donc hors masquage) et `tracesSampleRate: 0` ; aucun
tracing, replay ni profiling n'est activé. Seuls les événements `error` sont forwardés,
après le même `sanitizeEvent` et le même échantillonnage par `sessionId` que le port de
base, avec le même `traceId` (contexte `trace` et tag `traceparent`). Les vitals et
navigations restent sur le port de base. Un test de conformité partagé
(`sentry-reporter.test.ts`, livré par la recette) prouve les mêmes événements masqués, la
même allowlist et la même corrélation des deux côtés, et l'échec silencieux.

Le bundle de l'adapter a son plafond séparé dans `scripts/bundle-budget.mjs`
(127 981 o gzip mesurés le 2026-12-12 avec `@sentry/browser` 11.27.0, plafond 136 173 o),
appliqué seulement quand l'adapter est installé ; le plafond du socle est inchangé.
`just observe-sentry remove` défait l'installation (copies retirées, patches restaurés,
dépendance retirée) ; la suppression du test livré par la recette peut exiger la levée du
guard au commit, décision humaine ordinaire.
