# Recherche — API HTTP serveur : contrat, erreurs, exploitation, sécurité (SOTA et duel #344)

**Statut :** sources primaires consultées ; duel `ts` Node-first (Fastify 5 / Hono) contre `ts-effect`
(Effect 4.1.7) prototypé hors dépôt (répertoires jetables, aucun template modifié). Les propositions
`STD-xxx`, exemples et tickets de suite attendent l'arbitrage humain (section 8).
**Date de consultation :** 2026-12-21.
**Périmètre :** API HTTP serveur du kit : contrat unique et OpenAPI 3.1, erreurs RFC 9457, exploitation
(santé, délais, limites, idempotence, pagination, traçage), sécurité de frontière, traduction en règles
et garde-fous du kit, duel des branches serveur. Hors périmètre : gRPC, GraphQL, WebSocket temps réel,
observabilité navigateur (#288), spike OLTP (#304), toute modification de `templates/`,
`standards/CODING_STANDARDS.md` ou `.agents/skills/` avant décision humaine.
**Suite :** arbitrage humain du verdict et des candidats `STD-xxx` (sections 6 et 8) ; tickets de suite
proposés en 6.6 (non créés).

## Résumé

| Question | Réponse |
| :--- | :--- |
| Quel contrat HTTP pour le kit ? | **Contrat-first, source unique** : le contrat typé du module (Effect `HttpApi`, schémas de route Fastify ou FastAPI) génère l'OpenAPI 3.1 exporté et versionné. `drift.sh` prouve que l'artefact commité est à jour ; `oasdiff breaking` prouve qu'une rupture pour un client hors dépôt ne passe pas inaperçue. |
| Comment versionner ? | **Sans version d'URL** pour un front et un back déployés ensemble (changements additifs, `oasdiff` en garde) ; **`/v1` dans l'URL** dès qu'un client est déployé séparément (mobile, tiers, autre service). Le versioning par média-type reste l'exception, pas le défaut. |
| Quel format d'erreur ? | **`application/problem+json` (RFC 9457)** à la frontière serveur : erreur de domaine typée (`STD-012`) → `type`/`title`/`status` fixes + `detail`/`instance`/extensions par occurrence ; code stable (`STD-013`) porté par `type` ; 500 générique sans détail (`STD-040`). |
| Quel gagnant du duel AC-2/AC-3/AC-6 ? | **Effect 4.1.7 (`ts-effect`)** : OpenAPI 3.1.0, `problem+json` (422, 400, 500, 401/403), validation et `/healthz` avec ~8 lignes de colle hors contrat/handler/bootstrap, contre ~36–45 pour Fastify 5 et ~55–60 pour Hono ; `erasableSyntaxOnly` vert ; le serveur n'importe pas `@effect/ui` (prototype sans cette dépendance). |
| Quels risques du gagnant ? | Les modules `ProblemDetails`, `Problem`, `OpenApi`, `HttpApiMiddleware` et `HttpTraceContext` d'Effect 4.1.7 sont marqués **`@stability unstable`** ; il faut épingler 4.1.7, prouver par tests de contrat et découpler `@effect/ui` (preview `pkg.pr.new`) du profil serveur. Repli documenté : Fastify 5 + Zod 4. |
| Que reste-t-il à câbler côté exploitation ? | `/healthz` (liveness) distinct de `/readyz` (readiness) ; timeouts et budget de retry ; rate limiting + `Retry-After` ; `Idempotency-Key` (portée, empreinte, stockage) ; pagination curseur/keyset + `Link` ; `traceparent` entrant/sortant + semconv OTel ; redaction des logs. |
| Quelle sécurité de frontière ? | Authn/authz serveur à chaque ressource (`STD-042`), CORS en allowlist, limite de taille de corps avec 413 `problem+json`, secrets jamais en clair (`STD-040`), services internes non exposés (`STD-044`). |
| Que devient tout ça dans `agent-kit` ? | Candidats `STD-050` à `STD-054` (numérotation à arbitrer avec #304 qui propose déjà `STD-045`–`STD-049`), garde-fous mécaniques dans `just check`/CI (`contract`, `drift.sh`, `oasdiff`, canaries), questions de projet dans `/init-project` et `/grill-me`, skill maison `http-api` (aucun skill tiers à vendoriser). |

## 1. État local et architecture cible

### 1.1 Ce que le kit sert aujourd'hui

- Un seul profil sert réellement du HTTP : `ts-effect`, encore expérimental (ADR 0003 du template). Son
  contrat `api.ts` porte une erreur typée `NameTooLong` avec `httpApiStatus: 422`, mais elle sort en JSON
  `{"_tag":"NameTooLong","max":40}` et non en `application/problem+json` ; le serveur n'expose ni `/healthz`
  ni export OpenAPI. La sonde `verify` de `stack.just` interroge la route métier
  `/api/greeting?name=x` faute de route de santé.
- `ts` et `python` ne contiennent que des **clients** HTTP (`src/modules/directory/http.ts`,
  `src/app/directory/_http.py`) : aucune route serveur, aucun OpenAPI.
- Le socle fournit déjà les briques utiles : `drift.sh` (dérive des artefacts générés commités),
  `STD-011` (validation de frontière par schéma), `STD-012`/`STD-013` (erreurs typées, code stable +
  message humain), `STD-024` (contrat rétro-compatible ou migration dans la même PR), `STD-040`
  (secrets), `STD-042` (autorisation à chaque accès), `STD-044` (services internes non exposés),
  l'exemple de contrat `contract` dans `/init-project` et les tests de contrat fake/live `STD-037`.
- Le cadrage du spike (commentaire #344) fixe l'architecture cible : **cœur** = erreurs de domaine
  typées exhaustives (`STD-012`/`STD-013`) ; **frontière serveur** = traduction exhaustive en
  `application/problem+json` sans fuite en 500 (`STD-040`) ; **frontière client** = décodage par schéma
  en union discriminée des problèmes du contrat **plus** une branche « imprévu » obligatoire (pannes
  réseau/proxy hors contrat) ; **une seule source de vérité** génère l'OpenAPI 3.1.
- Les spikes voisins bornent le périmètre : #288 (observabilité navigateur, sans serveur), #304 (bases
  OLTP, même format de note), #350 (profils privés et `contexts[]`, gelé derrière ce verdict), ADR 0033
  (`erasableSyntaxOnly`), ADR 0003 (skills tiers vendorisés à un commit précis).

### 1.2 Pourquoi deux filets, pas un

Le compilateur attrape l'oubli **dans le dépôt** (une erreur du contrat non traduite, un handler qui ne
respecte pas le schéma) en moins d'une seconde. La comparaison de contrat (`oasdiff`) attrape la
**rupture pour les clients absents du dépôt** (mobile, partenaire, autre service, ancienne version
déployée), que le compilateur ne voit pas. Les deux sont complémentaires ; aucun ne remplace l'autre.

## 2. AC-2 — Contrat-first, OpenAPI 3.1, rupture et versioning

### 2.1 Source unique → OpenAPI exporté, versionné, vérifié

La source de vérité est le contrat typé du module, pas un fichier OpenAPI écrit à la main :

- `ts-effect` : `HttpApi` + `HttpApiEndpoint` + `Schema` → `OpenApi.fromApi(api)` (Effect 4.1.7 émet
  `openapi: "3.1.0"`).
- `ts` (repli Node-first) : schémas Zod 4 sur les routes Fastify 5 → `@fastify/swagger` avec
  `openapi: "3.1.0"` et `transform: jsonSchemaTransform`.
- `python` (si un serveur Python devient nécessaire) : modèles Pydantic v2 + FastAPI → export OpenAPI
  3.1.1/3.1.x par le générateur du framework.

Règles proposées :

1. **Artefact généré commité** : `openapi.json` (ou `openapi.yaml`) vit dans le dépôt, généré par un
   script unique (`scripts/export-openapi.ts` ou équivalent) ; personne ne l'édite à la main.
2. **Dérive** : la recette `contract` du projet (déjà mentionnée par `/init-project`) exécute
   `./scripts/drift.sh <commande d'export>` (et, le cas échéant, la génération du client typé). En CI et
   dans `just check`, `drift.sh` échoue si l'artefact suivi change ou si un fichier non suivi apparaît.
3. **Rupture** : en CI, comparer le spec courant à la base (`origin/main:openapi.json` ou le dernier tag
   de release) avec **`oasdiff breaking <base> <courant> --fail-on ERR`** (ou
   `--fail-on MISSING-VERSION-BUMP` si `info.version` est en semver et que la politique exige un bump
   majeur). `oasdiff` sait lire une ref git (`main:openapi.json`) et un fichier ; l'épingler par version
   et empreinte (release binaire + checksums) comme les autres canaries.
4. **Version de l'OpenAPI** : cible **3.1.2** (publiée le 2025-09-19), compatible 3.1.0 généré par
   Effect. La 3.2.1 est publiée le 2026-09-10 ; elle n'est pas retenue comme cible tant que les
   générateurs et consommateurs du kit ne la servent pas de bout en bout.

Vérifié sur le prototype Effect (2026-12-21) :

- `node src/export-openapi.ts openapi.json` produit `openapi: "3.1.0"`, `info.version: "1.0.0"`, les
  chemins `/api/greeting` et `/healthz`, et les réponses `400`, `422`, `500` en
  `application/problem+json` avec des `$ref` vers les schémas `BadRequestProblemEncoded`,
  `NameTooLongEncoded` et `InternalServerErrorProblemEncoded`.
- `./scripts/drift.sh node src/export-openapi.ts openapi.json` : vert quand l'artefact est à jour ; rouge
  avec `M openapi.json` dès que le contrat change sans régénération ; vert après régénération.
- `oasdiff breaking v1.json v2-breaking.json --fail-on ERR` : sortie 1 sur changement de type d'une
  réponse ; `--fail-on MISSING-VERSION-BUMP` refuse la rupture tant que `info.version` reste `1.0.0` et
  l'accepte quand elle passe à `2.0.0`. Un nouvel endpoint ou un paramètre de requête optionnel passe
  sans rupture.
- **Piège mesuré** : `oasdiff` classe l'ajout d'une propriété optionnelle à une réponse
  `additionalProperties: false` comme une rupture (`response-optional-property-added`), car un client
  strict rejette le champ inconnu. Effect émet `additionalProperties: false` par défaut : un ajout de
  champ de réponse n'est donc pas « gratuit » pour un client strict ; soit on le traite comme un
  changement versionné, soit on conçoit le schéma de réponse en connaissance de cause. C'est une force
  du contrat, pas un bug de l'outil.
- **Piège de dépréciation** : `oasdiff` signale `api-path-removed-without-deprecation` si un chemin est
  retiré sans dépréciation préalable ; marquer `OpenApi.Deprecated` (Effect) ou `deprecated: true`
  (OpenAPI) et documenter la fenêtre avec `Deprecation` (RFC 9745, mars 2025) et `Sunset` (RFC 8594,
  mai 2019) avant retrait.

Outils : `oasdiff` v1.46.0 (publié le 2026-12-16, Apache-2.0, dépôt `oasdiff/oasdiff`), binaire Go sans
runtime, commandes `breaking`, `diff`, `changelog`, `--fail-on ERR|WARN|MISSING-VERSION-BUMP`, options
`--deprecation-days-stable`/`--deprecation-days-beta`.

### 2.2 Politique de versioning : URL ou média-type

| Option | Avantages | Coûts / limites | Recommandation |
| :--- | :--- | :--- | :--- |
| **Sans version** (`/api/...`) + changements additifs | Zéro cérémonie pour un front et un back déployés ensemble ; un seul spec ; `oasdiff` en garde ; `STD-024` (expand/contract) suffit | Ne permet pas de faire coexister deux contrats incompatibles pour des clients déployés séparément | **Défaut full-stack** (front `ts-web` + serveur du même dépôt, même release) |
| **URL majeure** (`/v1/...`, `/v2/...`) | Lisible dans les logs, caches, proxys, métriques et OpenAPI (deux specs ou préfixes) ; simple pour les clients et générateurs ; permet la coexistence `/v1` + `/v2` | Duplication temporaire des routes/handlers pendant la migration ; un segment de plus dans les URLs | **Défaut API externe / client déployé séparément** ; `/v1` dès la première release publique |
| **Média-type** (`application/vnd.foo.v1+json`, `Accept`/`Content-Type`) | N'altère pas l'URI ; plusieurs représentations de la même ressource (RFC 9110 §3.2 et §12.5.1) ; utile pour une négociation de représentation fine | Complexifie `Accept`/`Vary` (RFC 9111 §4.1), les caches, les clients `fetch`, la génération OpenAPI et les tests ; les navigateurs/outils manipulent mal les types custom | **Exception** réservée à un besoin réel de négociation de représentation, pas le défaut du kit |

Règles de la politique proposée :

- **Un contrat public n'a qu'une politique de version** : pas de mélange `/v1` et média-type dans le même
  service. La version majeure vit dans l'URL (`/v1`) ; `info.version` de l'OpenAPI suit le semver du
  contrat et `oasdiff --fail-on MISSING-VERSION-BUMP` vérifie qu'une rupture est accompagnée d'un bump
  majeur (ou d'un nouveau chemin `/v2`).
- **Interdit** : modifier la sémantique d'un contrat déjà publié sans changer la version ou fournir une
  migration dans la même PR (`STD-024`). Une dépréciation s'annonce (`Deprecation`, `Sunset`, lien
  `rel="deprecation"`/`rel="sunset"`), reste au moins la fenêtre décidée par le projet, puis se retire.
- **Clients générés** : quand un client est généré depuis l'OpenAPI, le générateur et sa version sont
  épinglés et l'artefact généré est commité (même mécanique `drift.sh`). Le contrat source reste la seule
  main humaine.

### 2.3 Arbre de décision transitoire (`ts-effect`, `ts`, `python`)

```text
L'API a-t-elle un client déployé séparément (mobile, tiers, autre service, ancienne version) ?
├─ Non (front + back du même dépôt, même release)
│   └─ /api/... sans version ; changements additifs ; oasdiff breaking en CI ;
│      rupture ⇒ expand/contract (STD-024) ou décision explicite de versionner.
└─ Oui
    └─ /v1/... dans l'URL dès la première release publique ; /v2/... pour toute rupture ;
       Deprecation + Sunset sur /v1 pendant la migration ; oasdiff --fail-on MISSING-VERSION-BUMP.

Quel profil sert l'API ?
├─ ts-effect (profil retenu par le duel, voir 2.4)
│   └─ Contrat HttpApi (api.ts) → OpenApi.fromApi → openapi.json commité ;
│      contract = drift.sh export (+ client dérivé) ; oasdiff en CI ;
│      ProblemDetails + layerProblemDetails + /healthz dans le contrat ; effect épinglé 4.1.7 ;
│      découpler @effect/ui du chemin serveur (ticket de suite).
├─ ts (Node-first, sans serveur dans le kit aujourd'hui)
│   └─ Si un serveur est requis avant promotion/validation d'un profil serveur stable :
│      Fastify 5 + Zod 4 + @fastify/swagger + @fastify/error, même pipeline contrat/OpenAPI/
│      drift/oasdiff ; ne jamais écrire un second contrat à la main.
└─ python (gel fonctionnel, clients seulement aujourd'hui)
    └─ Si un serveur Python devient nécessaire : FastAPI + Pydantic v2, export OpenAPI 3.1,
       même pipeline contract/drift/oasdiff ; pas de nouveau profil sans projet réel.
```

Le verdict du duel (2.4) ne supprime pas `ts` : il reste le socle Node-first stable pour les projets
sans Effect ; `python` reste gelé comme prévu par la synthèse du 2026-12-12.

### 2.4 Duel AC-2 / AC-3 / AC-6 : prototype et verdict

Méthode : trois prototypes jetables dans des répertoires temporaires, même contrat minimal
(`GET /api/greeting?name=…` → 200 `{message}` ou 422 `NameTooLong`, `GET /healthz` → 200 `{status:"ok"}`),
mêmes vérifications : `tsc --noEmit` avec `erasableSyntaxOnly`, export OpenAPI, serveur réel interrogé
par `curl` (200, 422, 400 validation), `oasdiff` et `drift.sh`. Versions vérifiées sur le registre npm le
2026-12-21.

| Branche | Versions | OpenAPI | `problem+json` | Validation | `/healthz` | Colle maison (lignes) | Total source | `erasableSyntaxOnly` |
| :--- | :--- | :--- | :--- | :--- | :--- | :---: | :---: | :---: |
| **`ts-effect`** | `effect@4.1.7` (2026-11-27), `@effect/platform-node@4.1.7` | **3.1.0** native (`OpenApi.fromApi`) | Native : `HttpApiError.Problem` pour le domaine, `HttpApiMiddleware.ProblemDetails` pour 400/500 | `Schema` Effect sur query/payload | Endpoint du contrat | **~8** (export 5, annotations 2, middleware 1) | 78 (5 fichiers, ex. inclus) | vert |
| **Fastify 5** | `fastify@5.12.10` (2026-12-15), `@fastify/swagger@9.10.0` (2026-12-10), `@fastify/error@5.0.0` (2026-12-05), `fastify-type-provider-zod@7.0.0` (2026-06-24), `zod@4.6.7` (2026-10-12) | **3.1.0** (`openapi.openapi` + `jsonSchemaTransform`) | Custom : `setErrorHandler` + `createRFC9457Error(...).toProblemDetails(...)` ; schéma `Problem` et types `application/problem+json` à déclarer à la main | Zod 4 + `hasZodFastifySchemaValidationErrors` | Route | **~36–45** (handler d'erreur ~21, schéma Problem ~9, config swagger/transform/compilateurs ~6, types de réponse 3, export 6) | 96 (4 fichiers) | vert |
| **Hono 5** | `hono@5.0.4` (2026-12-21), `@hono/zod-openapi@1.6.5` (2026-12-21), `@hono/node-server@2.1.13` (2026-12-15), `zod@4.6.7` | **3.1.0** (`getOpenAPI31Document`) | Custom : helper `problem`, `defaultHook` pour 400, `onError` pour domaine/500 ; `DomainError` et schéma `Problem` écrits à la main | Zod 4 via `@hono/zod-openapi` | Route | **~55–60** (helper 4, defaultHook 8, onError 13, `Problem` 11, `DomainError` 10, config OpenAPI 4, types de réponse 3, export 7) | 105 (4 fichiers) | vert |

Comptage : « colle maison » = lignes hors schéma métier, handler métier et bootstrap du serveur
nécessaires pour obtenir OpenAPI 3.1 + `problem+json` + validation + `/healthz`. Le détail des fichiers
est reproductible : le contrat Effect déclare `NameTooLong extends HttpApiError.Problem` (type, status,
title fixes + extension `max`) et `.middleware(HttpApiMiddleware.ProblemDetails)` ; côté Fastify/Hono,
`Problem` (type/title/status/detail/instance/extensions) et le mappage des erreurs sont du code
applicatif. Les sorties observées :

- Effect : `422` → `content-type: application/problem+json`,
  `{"detail":"…","max":40,"type":"https://example.com/problems/name-too-long","status":422,"title":"Name too long"}` ;
  `400` validation → `{"detail":"Request validation failed","type":"about:blank","status":400,"title":"Bad Request"}` ;
  `401`/`403` d'un middleware `HttpApiSecurity.bearer` → `application/problem+json` ;
  `/healthz` → `200 {"status":"ok"}`.
- Fastify : `422` → `application/problem+json` avec
  `{"type":"https://example.com/problems/name-too-long","title":"Name too long","status":422,"detail":"Le nom dépasse 40 caractères.","instance":"/api/greeting?name=…","code":"NAME_TOO_LONG","details":{"max":40}}`.
  Deux pièges relevés : `@fastify/error` met le `code` en majuscules (`NAME_TOO_LONG`), et
  `toProblemDetails(request.url, …)` recopie la query string dans `instance` (à remplacer par le chemin
  seul pour ne pas exposer de données personnelles).
- Hono : `422` et `400` en `application/problem+json` après helper/`defaultHook`/`onError` ; pas de
  format natif RFC 9457 dans le cœur.

**Verdict du duel : Effect 4.1.7 gagne le critère « le moins de code maison »**, avec OpenAPI 3.1.0,
RFC 9457 natif (domaine + validation + 500), validation `Schema`, `/healthz`, `HttpApiSecurity`,
`HttpMiddleware.tracer` (traceparent entrant) et `HttpMiddleware.cors` intégrés. Le prototype serveur n'a
jamais importé ni installé `@effect/ui` (dépendance preview `pkg.pr.new` du template, commit `9d672ab`,
utilisée seulement par la page navigateur `Greeting.ts`/`client.ts`) : le serveur est découplable, le
travail restant est d'organisation du profil (retirer/rendre optionnelle la page UI du profil serveur ou
séparer le paquet). Verdict rendu le 2026-12-21, avant le couperet `v1.15.0`/2027-03-31 ; le profil
`ts-effect` reste vert comme banc jusqu'à l'arbitrage humain.

Conditions et risques attachés au verdict :

1. **API `unstable`** : dans le tarball `effect@4.1.7`, `ProblemDetails`, `Problem`,
   `HttpApiMiddleware`, `OpenApi`, `HttpTraceContext` et `HttpApiSecurity` sont annotés
   `@stability unstable` ; le template épingle 4.1.7, mais la dernière npm est 4.2.1 (2026-12-06). Épingler
   exactement, relire les changements à chaque bump et couvrir le contrat par des tests de contrat
   (`HttpApiTest`) + `drift.sh` + `oasdiff`.
2. **Trous à combler dans l'exemple** : le 413 par défaut d'Effect est un corps vide (`RequestParseError`
   → `Response.empty({ status: 413 })`), pas un `problem+json` ; le middleware d'auth doit ajouter
   `WWW-Authenticate: Bearer` sur 401 (RFC 6750) ; le middleware `HttpMiddleware.tracer` a produit deux
   spans serveur par requête dans le prototype (un span global `GET` + un span de groupe avec
   `http.route`), à aligner avec la semconv OTel lors du câblage.
3. **Repli si l'arbitrage refuse une API unstable** : la branche Fastify 5 est stable, verte
   `erasableSyntaxOnly`, et couvre OpenAPI 3.1 + RFC 9457 avec ~4–5× plus de colle ; Hono 5 est possible
   mais demande encore plus de code maison. Le choix humain peut préférer la stabilité à la concision :
   le duel mesure le critère, il ne supprime pas l'arbitrage.
4. **`ts-effect` reste expérimental** jusqu'à décision humaine ; le verdict propose de le conserver et de
   le découpler d'`@effect/ui` (voir 6.6), pas de le promouvoir par défaut sans pilote.

## 3. AC-3 — Erreurs et validation : `STD-012`/`STD-013` → RFC 9457

### 3.1 Table de correspondance

RFC 9457 (juillet 2023, remplace RFC 7807) définit `application/problem+json` et les membres `type`,
`title`, `status`, `detail`, `instance`, plus des extensions libres. Correspondance proposée :

| Source kit | Champ RFC 9457 | Convention proposée |
| :--- | :--- | :--- |
| Erreur de domaine typée (`STD-012`), une variante par cas | Classe/schéma `Problem` typé (déclaré au contrat) | Chaque erreur attendue est une valeur typée exhaustive ; le handler ne renvoie jamais une chaîne ou un `throw` non typé pour un cas métier |
| Code stable lisible par machine (`STD-013`, ex. `name_too_long`) | **`type`** (URI de référence) | URI stable et documentée : `https://<domaine>/problems/<code-kebab>` ; ne change jamais de sens ; `about:blank` réservé aux problèmes génériques de statut (400/500). Optionnellement extension `code` (snake_case) si un consommateur non HTTP en a besoin, sans dupliquer la sémantique |
| Message humain (`STD-013`) | **`title`** (fixe par type) + **`detail`** (par occurrence) | `title` = résumé court et stable du type (ex. « Name too long ») ; `detail` = explication de l'occurrence (ex. « Le nom dépasse 40 caractères. »), sans secret ni donnée sensible |
| Statut HTTP de l'erreur | **`status`** | Miroir exact du code HTTP (RFC 9457 §3.1.2) ; en cas de désaccord, le statut HTTP fait foi |
| Contexte de l'occurrence (chemin, request id) | **`instance`** | URI de l'occurrence : chemin seul (`/api/greeting`), jamais la query string ni un jeton ; ne pas exposer de stack |
| Données structurées du problème (`max`, `errors[]`, `retryAfter`) | **Extensions typées** | Champs additionnels validés par le schéma du problème (ex. `max: 40`, `errors: [{path, message}]`) ; jamais de valeurs brutes d'entrée non validées ni de secrets |
| Erreur inattendue / exception | `500` générique `about:blank` | `title: "Internal Server Error"`, pas de `detail`, pas de stack, pas de message d'exception ; journaliser côté serveur avec corrélation (`STD-040`) |
| Requête invalide (schéma) | `400` (ou `422` selon convention) | `400 Bad Request` avec `detail` générique et extension `errors[]` optionnelle (chemins + messages, sans valeurs sensibles) ; `422` réservé aux erreurs métier de validation (ex. nom trop long) |
| Non authentifié / non autorisé | `401` / `403` | `401` avec `WWW-Authenticate: Bearer …` (RFC 6750) et `problem+json` ; `403` sans fuite d'existence de ressource ; jamais de 404 qui masque un 403 sans décision explicite |
| Limite de débit / idempotence | `429` / `409` / `422` / `400` | `429` avec `Retry-After` + type `quota-exceeded` (brouillon IETF rate limit) ; `Idempotency-Key` : 400 si absente sur opération requise, 422 si clé réutilisée avec un autre payload, 409 si requête concurrente en cours (brouillon IETF `-09`) |

Règles de forme :

- **Toujours** `Content-Type: application/problem+json` pour une erreur d'API (sauf 204/redirections) ;
  RFC 9457 §3 autorise le serveur à répondre `problem+json` même si le client ne l'a pas listé dans
  `Accept`.
- **Membres fixes** : `type`, `title`, `status` sont fixés par le type de problème ; `detail` et
  `instance` sont les seules parties variables standard. Un client doit ignorer un membre dont le type
  JSON ne correspond pas (RFC 9457 §3.1) ; côté serveur, le schéma déclaré doit rester strict pour ne
  pas casser les clients qui valident.
- **Extensions** : déclarées dans le contrat/OpenAPI, noms stables, valeurs validées par un schéma ;
  ne jamais mettre un objet libre non typé dans une extension.
- **Côté client** : décoder par schéma en union discriminée des problèmes du contrat **plus** une branche
  « imprévu » obligatoire (panne réseau, proxy 502 HTML, réponse hors contrat). Dans `ts-effect`, le
  client dérivé `HttpApiClient` décode les erreurs déclarées ; `HttpClientError` et `SchemaError` ne
  doivent pas finir en `Effect.die` (état actuel du template `client.ts`) mais dans la branche imprévue
  affichable. Le type d'erreur client ne doit pas prétendre que seuls les problèmes du contrat existent.

### 3.2 Validation de frontière (`STD-011`) avec un vrai schéma

- **`ts-effect`** : `effect/Schema` sur query, params, headers et payload (`HttpApiEndpoint`), et
  `Schema` au décodage des réponses côté client ; `HttpApiMiddleware.ProblemDetails` +
  `HttpApiMiddleware.layerProblemDetails({ includeDetails: false })` transforment les échecs de décodage
  en 400 `problem+json` générique. `includeDetails: true` ajoute `errors[]` (chemins + messages) : à
  réserver à un environnement/contrat où ces détails ne fuient rien (pas de valeurs sensibles).
- **`ts`** : Zod 4 (`z.object`, `.strict()`/excess policy explicite) sur les schémas de route ;
  `fastify-type-provider-zod` valide et sérialise ; `hasZodFastifySchemaValidationErrors` alimente le
  handler 400 `problem+json`.
- **`python`** : Pydantic v2 sur les modèles de requête/réponse (déjà ADR 0031) ; les erreurs de
  validation deviennent un 400/422 `problem+json` via un handler unique.
- **Interdit** : prédicat maison, `typeof`/`in` propriété par propriété, `z.custom`, `as` sur une entrée
  externe, ou revalidation dispersée dans le cœur. On parse une fois à la frontière, on infère le type,
  et le cœur fait confiance aux types (`STD-011`, `STD-022`).
- **Limites explicites** : tailles de chaînes/tableaux, profondeur JSON, taille de corps (section 5.3),
  énumérations fermées ; les erreurs de schéma ne doivent pas renvoyer la valeur refusée (risque de
  fuite de secret ou de donnée personnelle dans `detail`/`errors`).
- **Preuve** : tests de contrat sur le schéma (cas valide, cas invalide, cas limite, propriété
  `fast-check`/Hypothesis si la logique est pure) et test de la réponse 400/422 : statut,
  `content-type: application/problem+json`, schéma du corps, absence du secret fixture.

### 3.3 Non-fuite (`STD-040`)

- Aucun secret (jeton, mot de passe, cookie, clé, `Authorization`, query signée, corps sensible) dans
  `type`, `title`, `detail`, `instance`, extensions, logs ou traces ; RFC 9457 §5 recommande de ne pas
  exposer de stack/détail d'implémentation.
- Les erreurs 5xx sont génériques (`about:blank`, `Internal Server Error`) ; le détail réel reste dans
  les logs serveur, avec un identifiant de corrélation (`trace_id`/`request_id`) que le client peut
  citer au support.
- `instance` = chemin seul ou identifiant opaque ; jamais `request.url` avec query (piège mesuré sur
  Fastify : `toProblemDetails(request.url)` recopie la query).
- Les messages de validation ne recopient pas les valeurs ; les extensions sont allowlistées.
- Preuve : test de non-fuite avec des fixtures de secrets (motif `Bearer`, JWT, email, query
  `?token=…`) vérifiant qu'aucun ne sort dans la réponse ou le journal ; `secrets.sh` continue de
  scanner l'arbre ; le `redact()` de `ts-web` (#288) sert de précédent pour les motifs connus.

## 4. AC-4 — Exploitation (fiche de référence)

### 4.1 Santé : `health` et `readiness` distincts

- **`GET /healthz` (liveness)** : répond 200 tant que le processus peut servir du HTTP ; aucune
  dépendance externe, aucun accès base, réponse minuscule `{"status":"ok"}` ; sert au redémarrage par
  l'orchestrateur et à la sonde `verify` du profil (remplace la sonde métier actuelle). Ne jamais
  déclencher de redémarrage pour une base momentanément indisponible.
- **`GET /readyz` (readiness)** : vérifie les dépendances critiques (base, file, cache, migrations)
  avec un délai court et borné ; 200 si prêt, `503 Service Unavailable` sinon (éventuellement
  `problem+json` ou JSON de statut sans détail sensible) ; sert à retirer/remettre l'instance du
  trafic. Le format détaillé de santé n'est pas normalisé par l'IETF aujourd'hui : le brouillon
  `draft-inadarei-api-health-check-06` a expiré le 2022-04-19 ; les sémantiques liveness/readiness/
  startup viennent des probes Kubernetes (documentation consultée le 2026-12-21). Ne pas inventer un
  standard IETF inexistant.
- **Exposition** : sur le même port loopback/privé ou un port d'exploitation séparé ; pas de détail
  interne, pas de secrets, pas d'authentification qui empêcherait la sonde ; l'accès public passe par
  la couche authentifiée/reverse proxy (`STD-044`).
- **Preuve** : `curl -fsS /healthz` → 200 ; test de readiness avec dépendance en panne simulée → 503 ;
  `verify` du profil n'interroge plus la route métier.

### 4.2 Timeouts et budget de retry

- **Côté serveur** : borner la lecture des en-têtes/corps et le traitement par requête (deadline).
  Fastify : `requestTimeout` et `handlerTimeout` valent `0` (aucune limite) par défaut, à configurer
  explicitement ; Node/Effect : `MaxBodySize` et timeout de handler/route à câbler ; un dépassement de
  délai de traitement renvoie 503/504 `problem+json` sans laisser la requête consommer indéfiniment.
- **Côté client sortant** : timeout de connexion + timeout global par appel ; ne jamais attendre sans
  borne un service aval.
- **Retry** : RFC 9110 §9.2.2 — seules les méthodes idempotentes (`GET`, `HEAD`, `PUT`, `DELETE`,
  `OPTIONS`) se retentent automatiquement ; un `POST`/`PATCH` ne se retente que s'il porte une
  `Idempotency-Key` (section 4.4) ou une sémantique documentée. Backoff exponentiel avec jitter, respect
  de `Retry-After` (RFC 9110 §10.2.3) ; plafond par requête (ex. 3 tentatives) et **budget de retry par
  client** (ratio retries/requêtes < 10 %, motif du chapitre « Handling Overload » du Google SRE Book)
  pour ne pas amplifier une surcharge. Instrumenter `http.request.resend_count` (semconv OTel, quand
  une requête est renvoyée).
- **Preuve** : tests avec horloge/fake et serveur aval qui échoue puis réussit : nombre de tentatives
  borné, `POST` sans clé non retenté, `Retry-After` respecté, deadline serveur déclenchée.

### 4.3 Rate limiting + `Retry-After`

- **Statut** : `429 Too Many Requests` (RFC 6585 §4) avec `Retry-After` (RFC 9110 §10.2.3 : HTTP-date ou
  `delay-seconds`) ; les réponses 429 ne doivent pas être stockées par un cache (RFC 6585).
- **En-têtes normalisés en cours** : le brouillon IETF
  `draft-ietf-httpapi-ratelimit-headers-12` (2026-11-20, expire le 2027-05-24) définit
  `RateLimit-Policy` (ex. `RateLimit-Policy: burst;q=100;w=60,"daily";q=1000;w=86400`), `RateLimit`
  (ex. `RateLimit: default;a=50;w=30`) et `RateLimit-Partition`, ainsi que le type de problème
  `https://iana.org/assignments/http-problem-types#quota-exceeded` (statut recommandé 429, RFC 9457).
  Ce n'est pas encore une RFC : l'implémenter derrière un helper unique, documenter le support et
  garder `Retry-After` comme signal prioritaire (le brouillon impose la préséance de `Retry-After` sur
  la fenêtre `RateLimit`).
- **Partitionnement** : par principal authentifié + route/tenant (pas seulement par IP, qui est
  partagée et falsifiable) ; protéger aussi les routes d'authentification et les endpoints coûteux ;
  stocker les compteurs dans un magasin partagé si multi-instances, ou en mémoire par instance avec
  limite documentée ; ne jamais exposer de secret dans les en-têtes.
- **Preuve** : test de contrat qui dépasse la limite → 429, `Retry-After` numérique ou date, corps
  `problem+json` de type quota-exceeded, en-têtes `RateLimit*` cohérents ; test de fenêtre (horloge
  contrôlée) ; test que la limite s'applique par principal et non par IP globale.

### 4.4 Idempotency-Key

Le brouillon IETF `draft-ietf-httpapi-idempotency-key-header-09` (2026-11-21, expire le 2027-05-25)
définit l'en-tête de requête `Idempotency-Key` comme un *Item Structured Header* de type String
(RFC 9651) :

- **Portée** : clé opaque générée par le client (UUID RFC 9562 recommandé), unique par opération ;
  côté serveur, la portée réelle est le triplet **principal/tenant + méthode + route** (une même clé
  envoyée par deux utilisateurs ou sur deux routes différentes ne doit pas se télescoper).
- **Stockage** : réserver la clé atomiquement (contrainte `UNIQUE` sur
  `(principal, method, route, key_hash)`) avant le traitement ; conserver le statut et le corps/la
  référence de la réponse (ou l'identifiant de ressource créé) pour rejouer la réponse ; TTL documenté
  (ex. 24 h) et purge ; ne jamais stocker la clé ni un corps sensible en clair : stocker une empreinte
  (`HMAC`/SHA-256 avec sel serveur) de la clé et une empreinte canonique de la requête
  (méthode + chemin + hash du corps), conformément à `STD-040` (un jeton à usage unique n'est stocké
  qu'en empreinte). Le brouillon laisse le fingerprint optionnel mais recommande de le documenter ;
  sans fingerprint, une clé réutilisée avec un autre payload est traitée comme un doublon, ce qui est
  dangereux.
- **Comportement** :
  - première requête : traitement normal et réponse normale ;
  - doublon après complétion, même empreinte : rejouer une réponse cohérente avec l'originale (si la
    réponse contient des données sensibles, stocker une référence/identifiant ou un chiffré plutôt que
    le corps en clair) ;
  - même clé, empreinte différente : **422** `problem+json` (clé déjà utilisée avec un autre payload) ;
  - doublon pendant que l'original est en cours : **409** `problem+json` (conflit, réessayer plus tard) ;
  - opération marquée idempotente sans `Idempotency-Key` : **400** `problem+json` avec lien vers la
    documentation (ou en-tête `Link` `rel="describedby"`, RFC 8288).
- **Preuve** : tests de contrat : même clé + même corps → une seule création et même réponse ; même
  clé + corps différent → 422 ; requêtes concurrentes → une seule exécution, l'autre 409 ; clé absente
  → 400 ; après TTL → nouvelle exécution ; vérifier que la clé en clair n'apparaît ni en base ni dans
  les logs.

### 4.5 Pagination (curseur/keyset, liens)

- **Curseur/keyset plutôt qu'`OFFSET`** : ordre déterministe (`ORDER BY (created_at, id)` ou clé
  unique), `WHERE (created_at, id) < (curseur) LIMIT n+1` pour savoir s'il reste une page ; pas de
  saut arbitraire à la page k, pas de `OFFSET` non borné sur une liste croissante (voir le spike OLTP
  #304, §4).
- **Curseur opaque** : encodage base64url d'un tuple keyset (éventuellement signé/chiffré si l'ordre
  interne ne doit pas fuiter) ; le serveur le valide par un schéma (`STD-011`) et refuse un curseur
  malformé en 400 `problem+json`.
- **Liens** : en-tête `Link` (RFC 8288, octobre 2017) avec `rel="next"` et `rel="prev"` (et
  éventuellement `rel="first"`), par exemple
  `Link: <https://api.example.com/v1/items?cursor=…&limit=20>; rel="next"` ; le corps peut exposer
  `next_cursor`/`items` ; `limit` a un défaut et un maximum documentés ; `total` seulement s'il est
  réellement peu coûteux (sinon `has_more`).
- **Preuve** : test d'intégration/propriété sur plusieurs pages : aucun doublon, aucun manquant,
  ordre stable, curseur invalide → 400, `Link` présent et correct ; test de charge/plan si besoin sur
  une table croissante.

### 4.6 `traceparent` entrant/sortant, semconv OTel et redaction des logs

- **W3C Trace Context Level 1** (Recommandation 2021-11-23) : en-tête `traceparent` de forme
  `version-traceid-parentid-traceflags` ; version `00`, `trace-id` 32 hexadécimaux non nuls,
  `parent-id` 16 hexadécimaux non nuls, flags 2 hexadécimaux ; un en-tête invalide ne doit pas être
  utilisé : redémarrer une trace (le niveau 2 est un brouillon de recommandation daté du 2024-03-28,
  pas une recommandation finale). `tracestate` transporte les fournisseurs ; ne jamais utiliser
  `traceparent` comme preuve d'authentification ni comme secret.
- **Entrant** : le middleware de traçage lit `traceparent`, crée un span serveur dont le parent est le
  span externe, et propage le `trace-id` aux logs/erreurs de corrélation. **Sortant** : le client HTTP
  réinjecte un `traceparent` avec le `trace-id` courant et son propre `parent-id` (span client) vers
  les services aval.
- **Semconv OTel HTTP** (v1.46.0, 2026-12-14, statut *Stable unless otherwise specified*) : attributs
  `http.request.method`, `http.response.status_code`, `http.route`, `url.path`, `url.scheme`,
  `server.address`, `server.port`, `error.type`, `http.request.resend_count` (retries) ; nom de span
  serveur `{method} {route}` si une cible basse cardinalité est disponible, sinon `{method}` ; ne pas
  mettre l'URL complète ou la query dans le nom du span. Les attributs `http.request.header.*` et
  `url.full` peuvent contenir des données sensibles : capture d'en-têtes **opt-in** explicite, query
  sensibles (`token`, `sig`, `key`, …) remplacées par `REDACTED`, userinfo d'URL masqué.
- **Effect 4.1.7** : `HttpMiddleware.tracer` extrait déjà `TraceContext.fromHeaders(request.headers)`
  (W3C puis B3), crée un span serveur et annote `http.request.method`, `http.response.status_code`,
  `url.path`, `url.scheme`, `server.address`, `server.port` ; `HttpClient` réinjecte
  `TraceContext.toHeaders(span)` (`traceparent` + `b3`) quand la propagation est active. Prototype
  vérifié le 2026-12-21 : requête `/healthz` avec
  `traceparent: 00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01` → spans serveur dont le
  parent a `traceId=4bf92f3577b34da6a3ce929d0e0e4736` et attributs `http.request.method=GET`,
  `http.response.status_code=200`, `http.route=/healthz`, `url.path=/healthz` ; appel sortant vers un
  serveur local → en-tête reçu
  `00-5c9bf06ee8ee988daa43a63c7e2af479-dff5c217f27f62a7-01`, correspondant au span client
  (`traceId=5c9bf06ee8ee988daa43a63c7e2af479`, `spanId=dff5c217f27f62a7`). Deux spans serveur ont été
  observés (middleware global + span de groupe) : à dédupliquer ou assumer explicitement lors du
  câblage.
- **Redaction des logs** : allowlist de champs structurés ; ne jamais journaliser `Authorization`,
  `Cookie`, `Set-Cookie`, `Idempotency-Key`, mot de passe, jeton, query signée, corps sensible ni
  stack brute ; réutiliser `redact()` de `ts-web` (#288) pour les motifs connus et un identifiant de
  corrélation (`trace_id`/`request_id`) à la place des données ; appliquer la même discipline aux
  traces et aux erreurs `problem+json` (`STD-040`). Preuve : test qui envoie un secret fixture dans
  un en-tête/une query/un corps et vérifie l'absence du secret dans les logs, les spans et la réponse
  d'erreur.

## 5. AC-5 — Sécurité de frontière (fiche de référence)

### 5.1 Authentification et autorisation serveur (`STD-042`)

- **Authn** : vérifier le jeton/session côté serveur (signature, émetteur, audience, expiration pour
  un JWT/OIDC ; session côté serveur pour un cookie), extraire un principal typé ; ne jamais faire
  confiance à un en-tête client (`X-User`, `X-Role`) sans signature/proxy de confiance.
- **Authz** : vérifier l'accès **à chaque ressource**, pas seulement à la route (`STD-042`) ; refuser
  par défaut ; ne pas fuiter l'existence d'une ressource (choisir 403 ou 404 de façon cohérente et
  documentée) ; tester l'appartenance/le tenant dans le handler ou une couche d'autorisation unique.
- **Réponses** : 401 `problem+json` avec `WWW-Authenticate: Bearer realm="…"` (et
  `error="invalid_token"` si pertinent, RFC 6750 §3) ; 403 `problem+json` sans détail sensible ;
  journaliser l'échec sans le jeton.
- **Effect 4.1.7** : `HttpApiSecurity.bearer`/`apiKey`/`basic` + `HttpApiMiddleware.Service` avec
  `security` ; prototype vérifié : middleware bearer renvoie 401 `problem+json` sans jeton, handler
  renvoie 403 `problem+json` sur une ressource d'un autre utilisateur, 200 pour le propriétaire. Le
  header `WWW-Authenticate` reste à ajouter au middleware (RFC 6750) et le schéma de sécurité apparaît
  dans l'OpenAPI (`security: [{ bearer: [] }]`). Exemple vérifié :

```ts
// auth.ts — 401/403 en problem+json, sans jamais journaliser le jeton
import { Effect, Layer, Redacted } from "effect";
import { HttpApiError, HttpApiMiddleware, HttpApiSecurity } from "effect/http-api";

export class Unauthorized extends HttpApiError.Problem<Unauthorized>()("Unauthorized", {
  type: "https://example.com/problems/unauthorized",
  status: 401,
  title: "Unauthorized",
}) {}
export class Forbidden extends HttpApiError.Problem<Forbidden>()("Forbidden", {
  type: "https://example.com/problems/forbidden",
  status: 403,
  title: "Forbidden",
}) {}

export class Auth extends HttpApiMiddleware.Service<Auth>()("auth/Auth", {
  security: { bearer: HttpApiSecurity.bearer },
  error: Unauthorized,
}) {}

const authMiddleware: HttpApiMiddleware.HttpApiMiddlewareSecurity<
  { readonly bearer: HttpApiSecurity.Http },
  never,
  typeof Unauthorized,
  never
> = {
  bearer: (httpEffect, { credential }) =>
    Redacted.value(credential) === "demo-token"
      ? httpEffect
      : Effect.fail(new Unauthorized({ detail: "Jeton absent ou invalide." })),
};
export const AuthLive: Layer.Layer<Auth> = Layer.succeed(Auth, authMiddleware);
```

Le groupe protégé ajoute `.middleware(Auth)` et déclare `error: [Unauthorized, Forbidden]` ; le handler
vérifie l'appartenance de la ressource (`params.id === principal.id`) et échoue avec `Forbidden` sinon.
`AuthLive` est fourni au Layer des routes. Preuve observée : sans jeton → `401 Unauthorized`
`content-type: application/problem+json` ; jeton valide sur ressource étrangère → `403 Forbidden`
`application/problem+json` ; propriétaire → `200 {"id":"demo"}`. Ajouter dans le middleware un
en-tête `WWW-Authenticate: Bearer realm="api"` sur le 401 avant livraison.

- **Preuve** : tests de contrat 401 (sans/avec mauvais jeton, présence de `WWW-Authenticate`), 403
  (ressource étrangère), 200 (propriétaire), 404/403 cohérent, jeton absent des logs/réponses ; test
  OpenAPI déclare le schéma de sécurité.

### 5.2 CORS

- **Principe** : le CORS est une politique du navigateur (WHATWG Fetch, §3.3, standard vivant consulté
  le 2026-12-21), **pas** un mécanisme d'authentification. Une API sans navigateur cross-origin n'a pas
  besoin de CORS ; sinon, allowlist explicite d'origines (`allowedOrigins`), de méthodes et d'en-têtes
  (dont `Authorization`, qui est un en-tête non-wildcard du CORS) ; `Vary: Origin` sur les réponses
  variables (RFC 9111 §4.1) ; `Access-Control-Allow-Credentials: true` seulement avec une origine
  exacte, jamais `*` avec credentials ; preflight `OPTIONS` → 204 avec `Access-Control-Max-Age` borné ;
  ne pas exposer d'en-têtes sensibles dans `Access-Control-Expose-Headers`.
- **Effect** : `HttpRouter.cors({ allowedOrigins, allowedMethods, allowedHeaders, maxAge, credentials })` ;
  prototype vérifié : preflight `OPTIONS` avec origine autorisée → 204 + `Access-Control-Allow-Origin:
  https://app.example.com`, `Vary: Origin`, `Access-Control-Max-Age: 600`,
  `Access-Control-Allow-Headers: authorization,content-type` ; origine non autorisée → pas d'accord
  navigateur (noter que l'implémentation Effect avec une seule origine fixe renvoie tout de même
  l'en-tête de cette origine avec `Vary: Origin` ; utiliser une liste/prédicat pour plusieurs origines).
  Exemple câblé dans le prototype :
  `HttpRouter.cors({ allowedOrigins: ["https://app.example.com"], allowedHeaders: ["authorization", "content-type"], maxAge: 600 })`.
- **Preuve** : tests preflight autorisé/interdit, absence de `*` avec credentials, `Vary: Origin`,
  requête simple avec origine inconnue refusée par le navigateur ; vérifier qu'une route sans CORS
  n'émet pas d'en-tête permissif.

### 5.3 Limite de taille de corps

- **Règle** : taille maximale explicite par route/type de contenu (défaut global + surcharge), rejet
  **avant** de parser/bufferiser l'énorme corps ; réponse **413 Content Too Large** (RFC 9110 §15.5.14)
  en `application/problem+json` ; fermer la connexion si nécessaire ; ne pas laisser un middleware de
  parsing charger un corps non borné en mémoire.
- **Fastify 5** : `bodyLimit` par défaut 1 MiB (1048576 octets), configurable par route ; le dépassement
  produit `FST_ERR_CTP_BODY_TOO_LARGE` (à mapper en 413 `problem+json` dans le handler global).
- **Effect 4.1.7** : `HttpServerRequest.MaxBodySize` (référence de contexte) et `HttpApiSchema`
  `maxBytes` pour les corps/streams ; prototype vérifié : limite `1 KiB` →
  `HttpRouter.middleware((app) => Effect.provideService(app, HttpServerRequest.MaxBodySize, ByteSize.fromInputUnsafe("1 KiB")), { global: true })`
  → `POST` de 2 Ko → **413**. **Écart observé** : le corps 413 d'Effect est vide (`Response.empty`),
  pas `problem+json` ; le contrat doit soit l'exposer comme réponse 413 générique, soit le mapper dans
  un middleware/erreur pour respecter la promesse RFC 9457.
- **Preuve** : test corps juste sous la limite → 200/400 de validation normal ; corps au-dessus → 413
  `problem+json`, aucune écriture métier, connexion close si applicable ; test multipart/stream avec
  limites de parties.

### 5.4 De `STD-040` à `STD-044` : application HTTP et preuves

| Règle | Application à l'API HTTP | Preuve |
| :--- | :--- | :--- |
| **STD-040** secrets | Jamais en clair dans les logs, traces, erreurs `problem+json`, clés d'idempotence (empreinte seulement), query/URL ; configuration par env ; redaction allowlist | Test de non-fuite avec fixtures secrets (réponse + logs + traces) ; `secrets.sh` ; revue des extensions de problème |
| **STD-041** injection | Requêtes SQL paramétrées/ORM, échappement à la sortie, aucun shell concaténé, chemins canonisés/confinés ; ne jamais interpoler l'entrée dans `type`/`detail`/`instance` sans validation | Tests d'injection sur query/path/body ; lint/review ; schémas stricts |
| **STD-042** autorisation | Vérification à chaque ressource (pas seulement la route), refus par défaut, 401/403 `problem+json`, pas de fuite d'existence | Tests 401/403/200 par propriétaire/tenant ; revue des handlers ; schéma OpenAPI de sécurité |
| **STD-043** dépendances | Toute dépendance HTTP (framework, validation, OpenAPI, oasdiff) justifiée (besoin, maintenance, licence) dans la PR ; pas de dépendance pour < 20 lignes | Revue PR ; versions/licences épinglées ; SBOM/audit si disponible |
| **STD-044** services internes | Écoute loopback ou réseau privé ; accès public uniquement via reverse proxy authentifié/TLS ; pas de bind `0.0.0.0` public ; en-têtes de proxy (`X-Forwarded-*`) lus seulement depuis un proxy de confiance ; `trustProxy` restreint | Test/contrôle de configuration (bind `127.0.0.1`/réseau privé) ; revue du déploiement ; test proxy non fiable ignoré |

Compléments recommandés (à arbitrer) : `X-Content-Type-Options: nosniff` sur les réponses JSON/HTML,
HSTS/TLS terminés au proxy, CSRF si authentification par cookie (SameSite + jeton), rate limiting
renforcé sur les routes d'authentification, taille maximale des en-têtes/URL, désactivation des traces
de stack en production, journalisation d'audit des refus 401/403 sans secret.

## 6. AC-6 — Traduction concrète pour `agent-kit` (arbitrage humain requis)

### 6.1 Candidats `STD-xxx` transverses

La numérotation est libre à partir de `STD-045`, mais le spike OLTP #304 propose déjà `STD-045` à
`STD-049` ; pour éviter la collision, proposer **`STD-050` à `STD-054`** (à confirmer à l'arbitrage,
avec une rubrique « API HTTP » dans `CODING_STANDARDS.md`) :

- **STD-050 — Contrat-first et OpenAPI 3.1** : une seule source de contrat génère l'OpenAPI 3.1 exporté,
  versionné et commité ; `drift.sh` vérifie la dérive ; `oasdiff breaking` en CI détecte les ruptures
  pour les clients hors dépôt ; jamais deux contrats écrits à la main ; politique de versioning
  explicite (sans version pour full-stack, `/v1` URL pour client externe, média-type en exception) ;
  `info.version` semver et `--fail-on MISSING-VERSION-BUMP` si la politique l'exige.
- **STD-051 — Erreurs RFC 9457 et validation** : erreurs de domaine typées (`STD-012`) traduites
  exhaustivement en `application/problem+json` (table §3.1) ; `type`/`title`/`status` fixes,
  `detail`/`instance`/extensions par occurrence ; 5xx génériques sans fuite (`STD-040`) ; entrées
  validées par un vrai schéma (`STD-011`) ; côté client, union discriminée des problèmes du contrat
  plus branche « imprévu » obligatoire.
- **STD-052 — Exploitation HTTP** : `/healthz` (liveness) et `/readyz` (readiness) distincts ;
  timeouts serveur/sortants et budget de retry (méthodes idempotentes ou `Idempotency-Key`, respect de
  `Retry-After`) ; rate limiting avec 429 + `Retry-After` et en-têtes `RateLimit*` si adoptés ;
  `Idempotency-Key` (portée, empreinte, TTL, 400/409/422) ; pagination curseur/keyset avec `Link` ;
  `traceparent` entrant/sortant (W3C Trace Context) + semconv OTel ; redaction des logs.
- **STD-053 — Frontière HTTP sécurisée** : authentification et autorisation serveur à chaque ressource
  (`STD-042`) ; CORS en allowlist explicite (jamais authentification) ; limite de taille de corps avec
  413 `problem+json` ; application de `STD-040` à `STD-044` (secrets/empreintes, injection,
  dépendances, services internes non exposés).
- **STD-054 — Versioning et dépréciation** (ou fusion dans STD-050 si l'arbitrage préfère 4 règles) :
  URL `/v1` pour les API externes, pas de version pour full-stack ; coexistence `/v1`/`/v2` pendant la
  migration ; `Deprecation` (RFC 9745), `Sunset` (RFC 8594) et `deprecated: true` dans l'OpenAPI avant
  retrait ; aucune modification sémantique d'un contrat publié sans bump/migration (`STD-024`).

### 6.2 Garde-fous mécaniques (`just guard`, `just check`, CI, canaries)

1. **Recette `contract` dans les stacks serveur** : `./scripts/drift.sh <export-openapi>` (+ génération
   du client typé si utilisé) ; l'ajouter à `check`/`just check` du projet (et au job CI). Canary :
   modifier un schéma sans régénérer `openapi.json` fait échouer `drift.sh`.
2. **Gate `oasdiff` en CI** : épingler la version et l'empreinte (v1.46.0 au 2026-12-21) ; récupérer le
   spec de base (`origin/main:openapi.json` ou dernier tag) ; `oasdiff breaking base current --fail-on
   ERR` (et `--fail-on MISSING-VERSION-BUMP` si semver) ; canary : retirer un endpoint ou changer un
   type sans bump fait échouer la CI ; un ajout compatible passe.
3. **Tests de contrat et canaries HTTP** : `problem+json` sur 422/400/500/401/403/413/429 ; `/healthz`
   dans `verify` ; `traceparent` entrant (parent du span serveur) et sortant (en-tête reçu par un
   serveur aval local) ; redaction d'un secret fixture ; CORS preflight ; limite de corps ; idempotence
   (rejeu/409/422). Utiliser le fake unique `STD-037` pour les services externes.
4. **`just guard`** : ne pas modifier `agent-guard.sh` pour ce sujet ; les artefacts générés sont
   protégés par `drift.sh` et les tests par le guard existant. `risk.mjs` pourra classer les fichiers de
   contrat/`openapi.json` en `medium`/`high` si l'arbitrage le juge utile (proposition). Côté lint, une
   règle/canary peut refuser `z.custom` et les prédicats manuels dans les modules HTTP (`STD-011`),
   tandis que `just guard` continue de refuser toute suppression inline de lint/types et tout retrait
   d'assertion.
5. **Canaries de template** : un canary de dérive (schéma modifié sans export), un canary de rupture
   (oasdiff), un canary de format d'erreur (mauvaise réponse JSON au lieu de `problem+json`), un canary
   de santé (`/healthz` absent) — même mécanique que les canaries existants.

### 6.3 Ce qui reste dans `/init-project` et `/grill-me`

- L'API existe-t-elle, et qui la consomme (front du même dépôt, mobile, tiers, autre service) ?
- Versioning : sans version (full-stack) ou `/v1` URL (client séparé) ; média-type seulement sur besoin
  explicite ; fenêtre de dépréciation.
- Authentification (session, bearer/OIDC, fournisseur), autorisation par ressource/tenant, CORS
  (origines autorisées), exposition réseau (loopback, tailnet, reverse proxy/TLS).
- Limites : taille de corps par route, quotas/rate limits et partitionnement, timeouts et budget de
  retry, TTL et stockage des idempotency keys, taille/ordre de pagination, rétention/redaction des
  logs et traces.
- Choix du profil serveur : `ts-effect` (retenu par le duel sous conditions) ou repli `ts` Fastify 5
  pour un projet qui ne veut pas d'Effect ; `python` si projet Python actif.

### 6.4 Exemple minimal sur le profil retenu (`ts-effect`)

Code vérifié dans le prototype Effect 4.1.7 (`erasableSyntaxOnly` vert) ; à porter dans le template
après arbitrage (hors périmètre de ce spike). Les fichiers sont réduits au contrat, au serveur, à
l'export et à l'entrée.

`src/modules/greeting/api.ts` :

```ts
import { Schema } from "effect";
import { HttpApi, HttpApiEndpoint, HttpApiError, HttpApiGroup, HttpApiMiddleware, OpenApi } from "effect/http-api";

export const NAME_MAX_LENGTH = 40;

export class NameTooLong extends HttpApiError.Problem<NameTooLong>()(
  "NameTooLong",
  {
    type: "https://example.com/problems/name-too-long",
    status: 422,
    title: "Name too long",
  },
  { max: Schema.Number },
) {}

export const Salutation = Schema.Struct({ message: Schema.String });
export const Health = Schema.Struct({ status: Schema.Literal("ok") });

export class GreetingApi extends HttpApi.make("greeting")
  .add(
    HttpApiGroup.make("greeting").add(
      HttpApiEndpoint.get("greet", "/api/greeting", {
        query: { name: Schema.String },
        success: Salutation,
        error: NameTooLong,
      }),
    ),
  )
  .add(HttpApiGroup.make("ops").add(HttpApiEndpoint.get("healthz", "/healthz", { success: Health })))
  .middleware(HttpApiMiddleware.ProblemDetails)
  .annotate(OpenApi.Title, "Greeting API")
  .annotate(OpenApi.Version, "1.0.0") {}
```

`src/modules/greeting/server.ts` :

```ts
import { Effect, Layer } from "effect";
import { HttpMiddleware, HttpRouter } from "effect/http";
import { HttpApiBuilder, HttpApiMiddleware } from "effect/http-api";
import { GreetingApi, NAME_MAX_LENGTH, NameTooLong } from "./api.ts";

export const GreetingHandlers = HttpApiBuilder.group(GreetingApi, "greeting", (handlers) =>
  Effect.succeed(
    handlers.handleAll({
      greet: ({ query }) =>
        query.name.length > NAME_MAX_LENGTH
          ? Effect.fail(
              new NameTooLong({
                max: NAME_MAX_LENGTH,
                detail: `Le nom dépasse ${NAME_MAX_LENGTH} caractères.`,
              }),
            )
          : Effect.succeed({ message: `Bonjour, ${query.name} !` }),
    }),
  ),
);

export const OpsHandlers = HttpApiBuilder.group(GreetingApi, "ops", (handlers) =>
  Effect.succeed(handlers.handleAll({ healthz: () => Effect.succeed({ status: "ok" as const }) })),
);

export const GreetingRoutes = HttpApiBuilder.layer(GreetingApi).pipe(
  Layer.provide(Layer.mergeAll(GreetingHandlers, OpsHandlers)),
  Layer.provide(HttpApiMiddleware.layerProblemDetails()),
);

export const TracingMiddleware = HttpRouter.middleware(HttpMiddleware.tracer, { global: true });
```

`src/server/main.ts` (le serveur reste sur `127.0.0.1` par défaut ; `PORT` est validé par `Config`) :

```ts
import { NodeHttpServer, NodeRuntime } from "@effect/platform-node";
import { Config, Layer } from "effect";
import { HttpRouter } from "effect/http";
import { createServer } from "node:http";
import { GreetingRoutes, TracingMiddleware } from "../modules/greeting/server.ts";

const Server = HttpRouter.serve(Layer.mergeAll(GreetingRoutes, TracingMiddleware)).pipe(
  Layer.provide(
    NodeHttpServer.layerConfig(createServer, {
      port: Config.Port("PORT").pipe(Config.withDefault(3001)),
      host: Config.succeed("127.0.0.1"),
    }),
  ),
);

Layer.launch(Server).pipe(NodeRuntime.runMain);
```

`scripts/export-openapi.ts` :

```ts
import { writeFileSync } from "node:fs";
import { OpenApi } from "effect/http-api";
import { GreetingApi } from "../src/modules/greeting/api.ts";

writeFileSync(process.argv[2] ?? "openapi.json", `${JSON.stringify(OpenApi.fromApi(GreetingApi), null, 2)}\n`);
```

Commandes de preuve (exécutées sur le prototype le 2026-12-21 ; à adapter aux chemins du template) :

```sh
# 1. Types effaçables + contrat
npx tsc --noEmit
node scripts/export-openapi.ts openapi.json
./scripts/drift.sh node scripts/export-openapi.ts openapi.json
oasdiff breaking origin/main:openapi.json openapi.json --fail-on ERR

# 2. Santé et erreurs RFC 9457 sur le vrai serveur
PORT=3001 node src/server/main.ts &
curl -fsS http://127.0.0.1:3001/healthz
# → 200 {"status":"ok"}
curl -sS -D- "http://127.0.0.1:3001/api/greeting?name=Ada"
# → 200 {"message":"Bonjour, Ada !"}
curl -sS -D- "http://127.0.0.1:3001/api/greeting?name=$(printf 'x%.0s' $(seq 41))"
# → 422, content-type: application/problem+json,
#   {"detail":"Le nom dépasse 40 caractères.","max":40,
#    "type":"https://example.com/problems/name-too-long","status":422,"title":"Name too long"}
curl -sS -D- "http://127.0.0.1:3001/api/greeting"
# → 400, content-type: application/problem+json,
#   {"detail":"Request validation failed","type":"about:blank","status":400,"title":"Bad Request"}

# 3. traceparent entrant : le span serveur a pour parent le trace-id fourni
#    (test avec un Tracer.make qui collecte les NativeSpan ; voir prototype)
#    traceparent: 00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01
#    → parentTraceIds: ["4bf92f3577b34da6a3ce929d0e0e4736", ...],
#      attributs http.request.method=GET, http.response.status_code=200,
#      http.route=/healthz, url.path=/healthz
```

Le `drift.sh` et `oasdiff` sont les deux preuves de contrat ; les `curl` sont la preuve de fil du format
d'erreur et de la santé ; le test `Tracer.make` est la preuve d'ingestion `traceparent` (aucun span
exporté en production sans backend OTel, mais la parenté est vérifiable en test de contrat). Preuve
`traceparent` exécutable (vérifiée dans le prototype) :

```ts
// scripts/trace-proof.ts
import { Effect, Layer, Option, Tracer } from "effect";
import { HttpRouter, HttpServer } from "effect/http";
import { GreetingRoutes, TracingMiddleware } from "../src/modules/greeting/server.ts";

const spans: Array<Tracer.NativeSpan> = [];
const tracer = Tracer.make({
  span: (options) => {
    const span = new Tracer.NativeSpan(options);
    spans.push(span);
    return span;
  },
});
const App = Layer.mergeAll(GreetingRoutes, TracingMiddleware).pipe(
  Layer.provide(HttpServer.layerServices),
  Layer.provideMerge(Layer.succeed(Tracer.Tracer, tracer)),
);
const { handler } = HttpRouter.toWebHandler(App, { disableLogger: true });
await handler(
  new Request("http://localhost/healthz", {
    headers: { traceparent: "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01" },
  }),
);
console.log(spans.map((span) => Option.getOrUndefined(span.parent)?.traceId));
// → [ '4bf92f3577b34da6a3ce929d0e0e4736', '4bf92f3577b34da6a3ce929d0e0e4736' ]
```

### 6.5 Évaluation des outils et skills tiers (licence, maintenance, vendorisation ADR 0003)

Méthode : listings GitHub API (`contents/`, `git/trees?recursive=1`) et recherches de code
`filename:SKILL.md` le 2026-12-21 ; un résultat négatif est vérifié, pas supposé. ADR 0003 impose une
copie à commit/SHA figé avec licence et relecture du diff ; pas d'installation à la volée (`npx skills
add`).

| Source / outil | Licence | Maintenance au 2026-12-21 | Contenu utile pour l'API HTTP serveur | Verdict |
| :--- | :--- | :--- | :--- | :--- |
| [mattpocock/skills](https://github.com/mattpocock/skills) | MIT (déjà vendorisé, ref `6634aff…`, 2026-12-19) | HEAD 2026-12-21 | Aucun skill HTTP/API ; `code-review`, `tdd`, `codebase-design`, `research` déjà présents | **Rien à vendoriser** ; le skill maison peut s'appuyer sur ces skills existants |
| [trailofbits/skills](https://github.com/trailofbits/skills) | CC-BY-SA-4.0 | poussé 2026-12-17 ; 50 plugins | Audit/sécurité uniquement ; aucun skill API HTTP serveur | **Non** — hors sujet, copyleft incompatible avec un vendoring simple |
| [getsentry/skills](https://github.com/getsentry/skills) | Apache-2.0 | poussé 2026-12-17 | `document-api-endpoint` est spécifique à Sentry/drf-spectacular (OpenAPI Django), pas générique | **Non** — trop couplé à un dépôt |
| [anthropics/skills](https://github.com/anthropics/skills) | Licence non déclarée au niveau dépôt (API `license: null`) | poussé 2026-12-17 | `claude-api` = API Anthropic côté client, `webapp-testing` ; pas de serveur HTTP générique | **Non** — hors sujet + licence indéterminée |
| [cursor/plugins](https://github.com/cursor/plugins) (`pstack`) | Dépôt sans licence racine ; `pstack/LICENSE` et `third_party/redocly/LICENSE` MIT | poussé 2026-12-21 | Principes utiles (`principle-boundary-discipline`, `principle-make-operations-idempotent`, `typescript-best-practices`) ; `redocly-api-docs` = rendu de docs Redocly, pas contrat serveur | **Inspiration seulement** — pas de skill HTTP à vendoriser |
| [openapi/openapi-skills](https://github.com/openapi/openapi-skills) | MIT | poussé 2026-09-15 ; 17 étoiles | Piège de nom : skills pour la marketplace Openapi.com (auth, données société, etc.), pas pour OpenAPI 3.1 | **Non** — hors sujet |
| [mikezupper/effect-fp-skill](https://github.com/mikezupper/effect-fp-skill) | `NOASSERTION` | poussé 2026-10-05 ; 1 étoile | Guide Effect 4.x générique, pas HTTP/RFC 9457 | **Non** — licence non claire, adoption nulle |
| Skills communautaires Fastify/Hono (recherche GitHub du 2026-12-21) | Variables, souvent absentes | Dépôts de faible adoption, pas de mainteneur officiel | Guides génériques, pas de contrat/OpenAPI/RFC 9457 vérifié | **Non** — pas de source de confiance |

Outils (pas des skills) : `oasdiff` (Apache-2.0, v1.46.0, binaire épinglable, sans runtime) est retenu
comme gate CI ; les générateurs OpenAPI sont ceux des frameworks retenus (Effect `OpenApi.fromApi`,
`@fastify/swagger`, FastAPI) ; pas de nouvel outil de validation OpenAPI tant que `oasdiff` + le
typecheck du contrat suffisent (Spectral ou Redocly CLI restent des options si un lint de spec devient
nécessaire, à évaluer dans un ticket séparé).

**Conclusion skills** : aucun skill tiers ne couvre les normes HTTP serveur du kit ; créer un skill
maison **`http-api`** (après arbitrage) qui porte l'arbre de décision contrat/versioning, la table
`STD-012/013` → RFC 9457, la checklist exploitation/sécurité et les commandes de preuve. Les docs
officielles Effect embarquées dans le paquet npm (`AGENTS.md`, `ai-docs/`, `HTTPAPI.md`) restent la
référence de lecture pour `ts-effect`, sans être un skill vendorisé.

### 6.6 Tickets de suite proposés (non créés)

1. **`feat(stacks): ts-effect — OpenAPI 3.1, RFC 9457, /healthz, traceparent et découplage @effect/ui`**
   — porter l'exemple 6.4 dans le template, câbler `ProblemDetails`, `/healthz`, `HttpMiddleware.tracer`,
   la recette `contract` (`drift.sh` + `oasdiff`), les tests de contrat (422/400/401/403/413/429,
   traceparent, redaction), retirer ou rendre optionnelle la dépendance preview `@effect/ui` du
   chemin serveur, mettre à jour l'ADR 0003 du template et `stack.just` (`verify` sur `/healthz`).
2. **`feat(standards): STD-050 à STD-054 API HTTP`** — ajouter les règles après arbitrage (et arbitrer
   la numérotation avec #304) ; renvois depuis `STD-011`/`012`/`013`/`024`/`040`/`042`/`044`.
3. **`feat(project-base): recette contract + gate oasdiff + canaries`** — épingler `oasdiff` (version +
   empreinte), ajouter le canary de dérive et le canary de rupture, documenter la comparaison à
   `origin/main:openapi.json` ; option `risk.mjs` sur les contrats.
4. **`feat(skills): skill maison http-api`** — contenu 6.5/6.1, avec pointeurs vers les sources
   primaires datées et les commandes de preuve ; pas de vendorisation.
5. **`feat(init-project): questions API HTTP`** — ajouter au questionnaire `/init-project`/`/grill-me`
   les décisions 6.3 (versioning, authn/authz, CORS, limites, idempotence, pagination, exposition).
6. **`feat(stacks): repli ts Fastify 5 documenté`** (optionnel, selon arbitrage) — si le mainteneur
   veut un chemin Node-first sans Effect avant promotion du profil serveur, poser l'exemple Fastify 5
   + Zod 4 avec le même pipeline contrat/OpenAPI/oasdiff.
7. **`docs(harness): débloquer #350`** — après verdict, remplir `contexts[]` du Home avec le profil
   serveur retenu et `maisonnee` (Node) ; ne pas dupliquer ici.

### 6.7 Arbitrage humain requis

1. Valider le **verdict du duel** : `ts-effect` (Effect 4.1.7) retenu sur le critère « moins de code
   maison », avec découplage `@effect/ui` et épinglage 4.1.7 ; ou préférer la stabilité de Fastify 5
   comme défaut serveur.
2. Valider la **numérotation `STD-050`–`STD-054`** (ou fusion/renommage avec les propositions #304).
3. Valider la **politique de versioning** (sans version full-stack, `/v1` URL externe, média-type en
   exception) et le gate `oasdiff` (`ERR` vs `MISSING-VERSION-BUMP`).
4. Valider la création du **skill maison `http-api`** et le périmètre des tickets de suite 6.6.
5. Valider les **seuils par projet** (tailles de corps, rate limits, TTL idempotence, pagination,
   fenêtre de dépréciation) : ils restent dans `/init-project`/`/grill-me`, pas dans une STD globale.

## 7. Sources datées

| Source | Date | Ce qu'elle établit |
| :--- | :--- | :--- |
| [RFC 9110 — HTTP Semantics](https://www.rfc-editor.org/rfc/rfc9110.html) | juin 2022 | Sémantique HTTP : ressources/représentations (§3.1–3.2), méthodes idempotentes (§9.2.2), `Retry-After` (§10.2.3), négociation (`Accept` §12.5.1), 413 Content Too Large (§15.5.14), 503 (§15.6.4), authentification (§11). |
| [RFC 9111 — HTTP Caching](https://www.rfc-editor.org/rfc/rfc9111.html) | juin 2022 | Caches HTTP et `Vary` (§4.1) : `Vary: Origin` pour CORS, pas de stockage des 429 (RFC 6585). |
| [RFC 9457 — Problem Details for HTTP APIs](https://www.rfc-editor.org/rfc/rfc9457.html) | juillet 2023 | `application/problem+json`, membres `type`/`title`/`status`/`detail`/`instance` (§3.1), extensions (§3.2), `about:blank` (§4.2.1), considérations de sécurité (§5) ; remplace RFC 7807. |
| [RFC 8288 — Web Linking](https://www.rfc-editor.org/rfc/rfc8288.html) | octobre 2017 | En-tête `Link` et relations `next`/`prev`/`describedby` pour la pagination et la documentation d'erreur. |
| [RFC 6585 — Additional HTTP Status Codes](https://www.rfc-editor.org/rfc/rfc6585.html) | avril 2012 | 429 Too Many Requests, `Retry-After` possible, réponse non stockable par un cache (§4). |
| [RFC 6750 — OAuth 2.0 Bearer Token Usage](https://www.rfc-editor.org/rfc/rfc6750.html) | octobre 2012 | `Authorization: Bearer`, `WWW-Authenticate: Bearer` obligatoire sur 401, codes `invalid_token`/`insufficient_scope` (§3). |
| [RFC 9745 — Deprecation HTTP Header Field](https://www.rfc-editor.org/rfc/rfc9745.html) ; [RFC 8594 — Sunset HTTP Header Field](https://www.rfc-editor.org/rfc/rfc8594.html) | mars 2025 ; mai 2019 | Signaler une dépréciation et une date de retrait d'URI avant suppression. |
| [RFC 9651 — Structured Field Values for HTTP](https://www.rfc-editor.org/rfc/rfc9651.html) | septembre 2024 | Syntaxe des en-têtes structurés utilisée par `Idempotency-Key` et `RateLimit*`. |
| [OpenAPI Specification 3.1.2](https://spec.openapis.org/oas/v3.1.2.html) ; [3.2.1](https://spec.openapis.org/oas/v3.2.1.html) | 2025-09-19 ; 2026-09-10 | Cible OpenAPI 3.1.2 du kit ; 3.2.1 publiée mais pas encore cible des générateurs/consommateurs. |
| [W3C Trace Context Level 1](https://www.w3.org/TR/trace-context/) | Recommandation 2021-11-23 | Format `traceparent`/`tracestate`, validation des identifiants, redémarrage sur en-tête invalide, sécurité/privacy. |
| [OpenTelemetry — Semantic conventions for HTTP spans](https://opentelemetry.io/docs/specs/semconv/http/http-spans/) (release [v1.46.0](https://github.com/open-telemetry/semantic-conventions/releases/tag/v1.46.0)) | release 2026-12-14 ; consulté 2026-12-21 | Statut Stable sauf mention ; attributs `http.request.method`, `http.response.status_code`, `http.route`, `url.path`, `error.type`, `http.request.resend_count` ; nommage des spans ; capture d'en-têtes opt-in et redaction des query sensibles. |
| [draft-ietf-httpapi-idempotency-key-header-09](https://datatracker.ietf.org/doc/draft-ietf-httpapi-idempotency-key-header/) ([texte](https://www.ietf.org/archive/id/draft-ietf-httpapi-idempotency-key-header-09.txt)) | 2026-11-21 (expire 2027-05-25) | `Idempotency-Key` en en-tête structuré, unicité, clé opaque/UUID, empreinte optionnelle, 400/409/422 en `problem+json`, TTL documenté ; brouillon, pas RFC. |
| [draft-ietf-httpapi-ratelimit-headers-12](https://datatracker.ietf.org/doc/draft-ietf-httpapi-ratelimit-headers/) ([texte](https://www.ietf.org/archive/id/draft-ietf-httpapi-ratelimit-headers-12.txt)) | 2026-11-20 (expire 2027-05-24) | `RateLimit-Policy`/`RateLimit`/`RateLimit-Partition`, problème `quota-exceeded` (429), préséance de `Retry-After` ; brouillon, pas RFC. |
| [draft-inadarei-api-health-check-06](https://datatracker.ietf.org/doc/draft-inadarei-api-health-check/) | expiré le 2022-04-19 | Aucun standard IETF actif du format de santé ; ne pas le citer comme norme. |
| [Kubernetes — Liveness, Readiness, and Startup Probes](https://kubernetes.io/docs/concepts/configuration/liveness-readiness-startup-probes/) | consulté 2026-12-21 | Sémantique liveness (redémarrage) / readiness (trafic) / startup (démarrage lent) ; source des conventions `/healthz` et `/readyz`. |
| [WHATWG Fetch — CORS protocol](https://fetch.spec.whatwg.org/#cors-protocol) | standard vivant, consulté 2026-12-21 | `Access-Control-Allow-Origin` (origine exacte ou `*`), credentials, en-tête non-wildcard `Authorization`, preflight et cache. |
| [Google SRE Book — Handling Overload](https://sre.google/sre-book/handling-overload/) | consulté 2026-12-21 | Budget de retry par requête (jusqu'à 3 tentatives) et par client (ratio < 10 %) ; ouvrage de référence, pas norme. |
| [Effect 4.1.7 — source `http/ProblemDetails.ts`](https://github.com/Effect-TS/effect/blob/effect@4.1.7/packages/effect/src/http/ProblemDetails.ts) ; [`http-api/HttpApiError.ts`](https://github.com/Effect-TS/effect/blob/effect@4.1.7/packages/effect/src/http-api/HttpApiError.ts) ; [`HttpApiMiddleware.ts`](https://github.com/Effect-TS/effect/blob/effect@4.1.7/packages/effect/src/http-api/HttpApiMiddleware.ts) ; [`OpenApi.ts`](https://github.com/Effect-TS/effect/blob/effect@4.1.7/packages/effect/src/http-api/OpenApi.ts) ; [`HTTPAPI.md`](https://github.com/Effect-TS/effect/blob/effect@4.1.7/packages/effect/HTTPAPI.md) | npm 4.1.7 publié 2026-11-27 (MIT) ; dernière 4.2.1 publiée 2026-12-06 ; source lue le 2026-12-21 | `Problem`/`ProblemDetails` (`@since 4.0.6`, `@stability unstable`), `layerProblemDetails`, OpenAPI 3.1.0 généré, sécurité `HttpApiSecurity`, `HttpApiTest` ; docs officielles HttpApi/OpenAPI. |
| [Effect 4.1.7 — `http/HttpMiddleware.ts`](https://github.com/Effect-TS/effect/blob/effect@4.1.7/packages/effect/src/http/HttpMiddleware.ts) ; [`HttpTraceContext.ts`](https://github.com/Effect-TS/effect/blob/effect@4.1.7/packages/effect/src/http/HttpTraceContext.ts) ; [`HttpClient.ts`](https://github.com/Effect-TS/effect/blob/effect@4.1.7/packages/effect/src/http/HttpClient.ts) ; [`HttpServerRequest.ts`](https://github.com/Effect-TS/effect/blob/effect@4.1.7/packages/effect/src/http/HttpServerRequest.ts) | source lue le 2026-12-21 | `HttpMiddleware.tracer` (extraction `traceparent`, attributs OTel), `HttpMiddleware.cors`, propagation `HttpClient` (`toHeaders`), `MaxBodySize` ; `RequestParseError` 413 vide. |
| [Fastify 5.12.10](https://github.com/fastify/fastify) ; [@fastify/swagger 9.10.0](https://github.com/fastify/fastify-swagger) ; [@fastify/error 5.0.0](https://github.com/fastify/fastify-error) ; [fastify-type-provider-zod 7.0.0](https://github.com/turkerdev/fastify-type-provider-zod) ; [zod 4.6.7](https://github.com/colinhacks/zod) | npm : 2026-12-15, 2026-12-10, 2026-12-05, 2026-06-24, 2026-10-12 (MIT) ; docs lues le 2026-12-21 | OpenAPI 3.1 (`openapi.openapi` + `jsonSchemaTransform`), `createRFC9457Error`/`toProblemDetails`, `hasZodFastifySchemaValidationErrors`, `bodyLimit` 1 MiB par défaut, `requestTimeout`/`handlerTimeout` 0 par défaut. |
| [Hono 5.0.4](https://github.com/honojs/hono) ; [@hono/zod-openapi 1.6.5](https://github.com/honojs/middleware/tree/main/packages/zod-openapi) ; [@hono/node-server 2.1.13](https://github.com/honojs/node-server) | npm : 2026-12-21, 2026-12-21, 2026-12-15 (MIT) ; lus le 2026-12-21 | `getOpenAPI31Document`, `defaultHook`, `onError` ; pas de format RFC 9457 natif. |
| [oasdiff](https://github.com/oasdiff/oasdiff) (release [v1.46.0](https://github.com/oasdiff/oasdiff/releases/tag/v1.46.0)) | 2026-12-16 (Apache-2.0) ; testé le 2026-12-21 | `breaking --fail-on ERR|MISSING-VERSION-BUMP`, lecture d'une ref git, détection des ruptures (y compris propriété optionnelle sur objet `additionalProperties: false`). |
| Listings GitHub API : [mattpocock/skills](https://github.com/mattpocock/skills), [trailofbits/skills](https://github.com/trailofbits/skills), [getsentry/skills](https://github.com/getsentry/skills), [anthropics/skills](https://github.com/anthropics/skills), [cursor/plugins](https://github.com/cursor/plugins), [openapi/openapi-skills](https://github.com/openapi/openapi-skills), [mikezupper/effect-fp-skill](https://github.com/mikezupper/effect-fp-skill) | consultés 2026-12-21 (licences et `pushed_at` via API) | Évaluation 6.5 : aucun skill tiers générique API HTTP serveur à vendoriser ; un skill maison `http-api` est nécessaire. |
| Synthèses internes : [observabilite-sota.md](observabilite-sota.md) ; [stacks-comparaisons-2026-12-12.md](stacks-comparaisons-2026-12-12.md) ; [databases-oltp-sota.md](databases-oltp-sota.md) | 2026-12-09 ; 2026-12-12 ; 2026-12-10 | Cadrage du duel, architecture hybride à deux coutures, redaction navigateur, pagination keyset et propositions `STD-045`–`STD-049` (#304). |

## 8. Limites de ce spike

- **Aucun template, standard ou skill modifié** : les exemples, candidats `STD-xxx` et tickets de suite
  sont des propositions soumises à arbitrage humain ; le prototype a tourné dans des répertoires
  temporaires, pas dans une Cage ni sur un projet réel.
- **Aucune mesure de performance** : pas de benchmark Fastify/Hono/Effect, pas de mesure de latence ni
  de volume ; les comptages de lignes sont une mesure de code maison sur un contrat minimal, pas une
  preuve de supériorité opérationnelle.
- **API Effect `unstable`** : `ProblemDetails`, `Problem`, `HttpApiMiddleware`, `OpenApi`,
  `HttpTraceContext`, `HttpApiSecurity` sont marqués `@stability unstable` dans 4.1.7 ; le verdict est
  conditionné à l'épinglage 4.1.7, aux tests de contrat et à la relecture des bumps (4.2.1 déjà
  publiée). Les écarts mesurés (413 vide, `WWW-Authenticate` absent du middleware d'auth, deux spans
  serveur) sont à corriger dans le ticket de template.
- **Brouillons IETF** : `Idempotency-Key` (`-09`) et `RateLimit` (`-12`) ne sont pas des RFC ; le
  format de santé IETF est expiré. Les implémentations doivent rester derrière des helpers et être
  réévaluées quand ces documents avancent.
- **Périmètre exclu** : gRPC, GraphQL, WebSocket temps réel, observabilité navigateur (#288), OLTP
  (#304), APM marchands et dashboards, migration de `maisonnee` (hors kit), tests de charge.
- **Versions et dates** : versions npm et commits vérifiés le 2026-12-21 ; les dates de publication et
  les APIs peuvent évoluer. Les liens externes sont datés dans la table §7 ; les affirmations sur
  `oasdiff` et les frameworks viennent des prototypes et des sources citées, pas d'une revue
  exhaustive de tous les frameworks HTTP.
- **Skills** : l'évaluation couvre les dépôts listés et les recherches GitHub du 2026-12-21, pas
  l'exhaustivité des marketplaces ; un skill tiers publié après cette date ou dans un dépôt non
  exploré n'est pas évalué.
