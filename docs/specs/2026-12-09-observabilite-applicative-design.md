# Observabilité applicative du navigateur

**Statut :** brouillon — les arbitrages de la section « Questions ouvertes » restent à trancher
**Portée :** contrat navigateur et implémentation dans le profil `ts-web` ; aucun backend, aucun
changement des profils `ts`, `ts-effect` ou `python`
**Décisions liées :** ADR 0001 (harness indépendant du moteur), 0009 (contrats d'adapter), 0011
(profils par héritage), 0015 (preuves et guardrails)
**Recherche :** [observabilité SOTA](../research/observabilite-sota.md)

---

## Problème

Le profil `ts-web` livre une SPA Vite + React sans backend. Une erreur JavaScript en production est
invisible : rien ne la remonte, rien ne la corrèle à une action utilisateur, et rien ne mesure la
performance réelle (LCP, CLS, INP).

Le réflexe « ajouter OpenTelemetry » ne tient pas : l'instrumentation navigateur du SDK JS est
officiellement **expérimentale et non spécifiée** (OTel, consulté le 2026-12-09). Un socle de template
ne peut pas dépendre d'une API mouvante pour une fonction aussi banale que « signaler une erreur ».

Trois contraintes du profil aggravent le sujet :

1. **Pas de serveur** : il n'y a ni request-id entrant, ni log JSON côté serveur. Le contrat doit être
   purement navigateur.
2. **`knip` et `no-console: error`** : un adapter non importé casse le check, et un `console.log`
   échoue au lint. Tout code ajouté doit être utilisé ou installé à la demande.
3. **Données personnelles** : une erreur peut contenir un email, un token, un IBAN ou une URL
   authentifiée. Le masquage doit être prouvé, pas supposé.

## Solution

Un contrat navigateur mince, sans dépendance lourde :

- un port `report(event)` qui ne fait rien tant qu'aucun endpoint n'est configuré ;
- des événements structurés (erreur, `web-vitals`, navigation) avec `sessionId`, `pageLoadId`,
  `release` et `route` ;
- un `redact()` pur, appliqué avant tout envoi ;
- un en-tête W3C `traceparent` sur les requêtes sortantes, avec le même trace-id dans l'événement ;
- un échantillonnage déterministe, configurable ;
- un budget de bundle vérifié dans `just check`.

Sentry est un **adapter opt-in** derrière le port, installé par une recette dédiée. Il n'est jamais du
code dormant dans le template : `knip` resterait rouge et STD-003 (YAGNI) serait violé.

Le contrat serveur (request-id, logs JSON) est explicitement hors périmètre tant qu'aucun profil
serveur n'existe dans le kit.

## Récits utilisateur

1. En tant qu'utilisateur, je veux qu'une erreur JavaScript soit signalée, afin que l'équipe puisse la
   corriger sans attendre un rapport manuel.
2. En tant qu'utilisateur, je veux que l'application reste utilisable si l'endpoint de télémétrie est
   absent ou en panne, afin qu'un outil d'observation ne casse jamais le produit.
3. En tant que développeur, je veux voir les erreurs et les vitals en développement, afin de détecter
   une régression avant la production.
4. En tant que développeur, je veux un port `report()` unique, afin de changer de backend sans toucher
   aux appelants.
5. En tant que développeur, je veux un événement d'erreur avec le message, la pile, la route et la
   release, afin de reproduire un incident.
6. En tant que développeur, je veux LCP, CLS, INP et TTFB remontés, afin de mesurer la performance
   réelle et pas seulement le build.
7. En tant que développeur, je veux un `sessionId` et un `pageLoadId`, afin de regrouper les
   événements d'une même visite sans identifier la personne.
8. En tant que développeur, je veux propager un `traceparent` W3C vers le backend, afin de corréler
   une action navigateur à une requête serveur le jour où un backend existe.
9. En tant que développeur, je veux que le même trace-id figure dans l'événement, afin de relier le
   front et le back sans outil propriétaire.
10. En tant que responsable sécurité, je veux que les emails, tokens, IBAN, cookies, JWT et
    `user:token@` soient masqués avant envoi, afin de ne pas exfiltrer de données.
11. En tant que responsable sécurité, je veux un test de propriété sur `redact()`, afin que le
    masquage ne dépende pas d'un exemple isolé.
12. En tant que responsable sécurité, je veux que l'endpoint soit opt-in par build, afin qu'aucune
    donnée ne parte par défaut.
13. En tant que mainteneur, je veux un budget de bundle mesuré en CI, afin que l'observabilité ne
    fasse pas exploser le temps de chargement.
14. En tant que mainteneur, je veux que le socle reste sous un seuil de kilo-octets compressés, afin
    de garder le template léger.
15. En tant que mainteneur, je veux que l'adapter Sentry soit installé à la demande, afin que `knip`,
    le lint et STD-003 restent verts.
16. En tant que mainteneur, je veux un test e2e qui intercepte l'envoi, afin de prouver que le
    payload est masqué et corrélé.
17. En tant que mainteneur, je veux un échantillonnage déterministe à graine fixe en test, afin de
    vérifier le taux sans hasard.
18. En tant qu'opérateur, je veux une documentation d'une page qui dit où branches l'endpoint, quel
    seuil et quelle rétention, afin de ne pas improviser.

## Décisions d'implémentation

### Périmètre navigateur uniquement

- Le contrat s'applique à `ts-web`. Aucun request-id entrant, aucun log JSON serveur.
- `ts`, `ts-effect` et `python` restent hors périmètre : ce sont des bibliothèques/paquets, et
  `ts-effect` a déjà ses primitives de logging et de tracing sous Effect.
- Un futur profil serveur reprendra le contrat avec une section dédiée ; il n'est pas anticipé ici.

### Pas d'OpenTelemetry navigateur

- OTel JS navigateur reste expérimental. On n'en dépend pas.
- Le vocabulaire des événements s'inspire des attributs OTel (`trace_id`, `span_id`, `service.name`,
  `deployment.environment.name`) sans importer le SDK, afin qu'un export OTLP reste possible plus tard.
- Sentry peut ingérer traces et logs OTLP, mais pas les métriques : il reste un adapter d'erreurs.

### Port et événements

- **Port** : `report(event: TelemetryEvent): void`, injecté à la racine de l'application.
- **No-op par défaut** : sans endpoint configuré, `report()` ne fait rien. Aucune exception, aucun
  `console.log`.
- **Schéma** : `name`, `level`, `occurredAt`, `sessionId`, `pageLoadId`, `release`, `route`,
  `traceId`, `attrs`. `attrs` est un dictionnaire plat de valeurs simples, jamais un objet libre.
- **Erreurs** : `window.error` et `window.unhandledrejection` produisent un événement `error` avec
  message, nom, pile tronquée et route.
- **Vitals** : `web-vitals` remonte LCP, CLS, INP et TTFB en événements `vital`.
- **Navigation** : un événement `navigation` par changement de route, sans URL complète.

### Corrélation

- `traceparent` W3C (`00-<traceId>-<spanId>-<flags>`) ajouté aux `fetch` sortants quand l'endpoint
  backend le permet.
- Le trace-id de la requête et celui de l'événement sont identiques.
- Aucune dépendance à un collector : l'en-tête est inoffensif si le backend l'ignore.

### Masquage

- `redact(value)` est une fonction pure, sans I/O, appliquée à chaque valeur d'`attrs` avant `report`.
- Motifs couverts : email, token `gh*`/`sk-`/`Bearer`, JWT, IBAN, `Cookie`, `X-Api-Key`, `user:token@`
  dans une URL, paramètres de requête sensibles.
- Les clés d'`attrs` sont allowlistées par événement ; une clé inconnue est supprimée, pas devinée.

### Envoi

- `sendBeacon` quand disponible, `fetch(..., { keepalive: true })` sinon.
- Endpoint lu à la compilation (`import.meta.env` ou équivalent), jamais codé en dur.
- Échec d'envoi silencieux : l'observabilité ne remonte jamais d'erreur à l'utilisateur.
- Taille maximale d'un payload : tronquer les piles et les messages, jamais rejeter l'événement
  entier.

### Échantillonnage

- Taux configurable, défaut 1 en développement et à trancher en production.
- Tirage déterministe à graine fixe en test ; en production, tirage stable par `sessionId` pour ne
  pas échantillonner au milieu d'une visite.

### Budget de bundle

- Le socle (hors adapter) doit rester sous un seuil mesuré, vérifié dans `just check`.
- L'adapter Sentry a son propre seuil, mesuré seulement quand il est installé.
- Le seuil est un garde-fou, pas une promesse marketing : il est ajusté avec une mesure, pas au
  jugé.

### Adapter Sentry opt-in

- Une recette dédiée installe l'adapter et le branche sur le port.
- L'adapter est testé par un test de conformité du port (mêmes événements, même masquage).
- Sans la recette, aucun import Sentry, aucune dépendance, `knip` vert.
- Le mode « erreurs seulement » est le défaut ; tracing et replay sont hors périmètre.

## Décisions de test

- **Bon test** : il vérifie le payload réellement envoyé et le comportement observable, pas
  l'implémentation interne du port.
- **Masquage** : test de propriété `fast-check` — aucun email, token, IBAN, JWT, cookie ni
  `user:token@` ne survit à `redact()` ; le test échoue avec un contre-exemple minimal.
- **Corrélation** : test e2e Playwright qui intercepte le beacon, vérifie que le payload est masqué et
  que le `traceparent` de la requête porte le même trace-id que l'événement.
- **Échantillonnage** : test unitaire sur une graine fixe, taux 0 et 1 inclus.
- **No-op** : test unitaire — sans endpoint, `report()` ne lève pas, n'écrit pas et ne fait aucun
  appel réseau.
- **Budget** : contrôle de taille du build dans `just check`, avec un message qui donne la mesure et
  le seuil.
- **Adapter** : test de conformité partagé entre le port de base et l'adapter Sentry.
- **Carte de feature** : `docs/features/observabilite-navigateur.md` déclare la commande qui prouve le
  comportement.

## Hors périmètre

- Logs JSON et request-id côté serveur : aucun profil serveur n'existe dans le kit.
- OTel navigateur, Grafana Faro, dashboard, APM.
- Sentry tracing, replay, profiling.
- Observabilité des applications natives ou mobiles.
- Remontée de données par défaut : l'endpoint est toujours opt-in.

## Questions ouvertes

1. **Endpoint** : `sendBeacon` vers un collecteur maison, Sentry direct, ou un endpoint par projet ?
2. **Taux d'échantillonnage en production** : 100 % des erreurs, et quel taux pour les vitals ?
3. **Budget de bundle** : quel seuil pour le socle (par exemple +8 ko gzip) et pour l'adapter ?
4. **Rétention** : qui la porte, le collecteur ou le projet ? Le contrat doit-il imposer une durée ?
5. **Trace propagé** : faut-il un `traceparent` même sans backend, pour un futur usage, ou attendre
   qu'un backend existe ?
