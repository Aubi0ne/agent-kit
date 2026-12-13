# Recherche — comparaisons de stacks : Next.js, NestJS, Node/Bun, Go, Rust, Hono/Effect/Fastify, syntaxe effaçable

**Statut :** synthèse des radars des 2026-12-11 et 2026-12-12 (revues croisées Neon + Opus, sources
primaires lues en session : docs Next.js/NestJS/Hono/Node/Bun via Context7, source Effect via le
registre radar, skills Pocock/pstack à HEAD via `gh api`). Aucune mesure de banc dans ce document.
**Date :** 2026-12-12.
**Périmètre :** faut-il ajouter Next.js, NestJS, Go, Rust ou Bun aux `templates/stacks/` ? Quel
serveur HTTP pour le kit (#344) ? Quel runtime ? Ce document consigne les comparaisons et les
décisions prises ; il ne modifie aucun template.
**Suite :** arbitrage humain sur #344 (branche serveur), exécution de #350 (profils privés du Home,
`contexts[]`) — voir §8.

## Résumé des décisions

| Sujet | Décision | Déclencheur de réouverture |
| :--- | :--- | :--- |
| Next.js dans le kit | `Noter` — aucun profil | Site public SEO/SSR écrit en spec, budget LCP (#145) non tenu par Vite + pré-rendu, ou reprise de CoinCidence (Next 15.5.23, en pause) avec retrofit |
| NestJS dans le kit | `Ignorer` — profil privé Home pro uniquement si imposé par écrit | Contrainte d'employeur/équipe sur ≥ 2 dépôts |
| Go | `Noter` — aucun profil | Binaire unique à distribuer sans Node (CLI/daemon), ou budget RAM/p99 mesuré dépassé sous Node après profilage |
| Rust (profil) | `Ignorer` ; crate/module ciblé `Noter` | Goulot CPU/mémoire prouvé par profilage (#145, #305 parseurs/OLAP), module WASM |
| Bun dans le kit | `Ignorer` — Node-first conservé | ≥ 2 projets actifs Bun demandant le même profil (palier 2 de #350) |
| Bun + Hono dans `maisonnee` | **État transitoire tracé, pas d'exception permanente** : le projet s'adaptera à la matrice (front `ts-web` + serveur kit issu de #344, Node) au prochain chantier majeur ou déclencheur. Décision mainteneur consignée sur #350 le 2026-12-12 | Blocage critique sous Bun (ADR 0002 de maisonnee), 2ᵉ projet même contexte en Node, Cage Node seule (#357) |
| Syntaxe effaçable (`erasableSyntaxOnly`) | `Adopter`, déjà en place dans les 3 profils TS — justification écrite ADR 0033 | Sortie uniquement par profil avec build (opt-out journalisé `lint-opt-outs.md` ou profil enfant) |
| Serveur HTTP du kit | **Aucun profil stable à ce jour** ; duel tranché par le spike #344 (branche `ts` Node-first vs branche `ts-effect`), architecture hybride à deux coutures §5 | — |
| `ts-effect` | Conservé jusqu'au verdict #344, couperet au plus tard à `v1.15.0` / 2027-03-31 : découplé de `@effect/ui` si la branche Effect gagne, retiré d'un coup sinon | Verdict #344 ou date butoir atteinte |
| `python` | Conservé, **gel fonctionnel** : vert en CI, pas de portage de nouvelles règles TS sans projet Python actif ; exception assumée à la rétrogradation « 0 projet / 2 releases » | Projet Python actif ou #305 |
| Matrice de contextes | Vit dans `$AGENT_HOME/stacks.json` via `contexts[]` (#350, commenté le 2026-12-12) ; la promotion suit 3 paliers (§7). Le tableau contexte→stack de §5 l'alimentera après #344 | Implémentation de #350 Lot 1 |

## 1. État local au moment du radar

| Fait | Preuve |
| :--- | :--- |
| 4 profils seulement : `python`, `ts`, `ts-web` (Vite + React, SPA sans backend), `ts-effect` (expérimental) | `scripts/ci-plan.mjs` (`STACKS`), `templates/stacks/*` |
| `wishmark` et `voyages` = copies exactes de `ts-web` (diff des devDependencies vide, vérifié) ; `ts` sert comme base | `package.json` des projets vs profil |
| `python` et `ts-effect` : 0 projet actif (fantômes) ; `ts-effect` se déclare expérimental, `@effect/ui` depuis `pkg.pr.new` | ADR 0003 de `ts-effect`, table des projets du Home |
| `maisonnee` (hors kit) : Vite + TanStack + Hono 4.13.21 + Drizzle + Bun, 1 process ; ADR 0001 rejette explicitement Next/SSR (« pas de SEO, shell en cache ») et tRPC ; ADR 0002 motive Bun (mono-outil, `bun:sqlite`, cycles ; Node écarté comme « plus éprouvé, mais deux runners et des cycles plus lents ») | ADR 0001/0002 de maisonnee, `package.json` |
| CoinCidence (pause) utilise Next 15.5.23 avec Server Actions — app finance privée, pas un site SEO public | `package.json`, `src/app/comptes/actions.ts` |
| Socle prêt pour Go/Rust sans profil : `.golangci.yml`/`clippy.toml` protégés, `go.mod`/`Cargo.lock` connus du risque | `agent-guard.sh`, `risk.mjs` de `project-base` |
| Trous vérifiés à corriger avant un 1er projet Go/Rust : motifs d'assertions aveugles à `t.Fatal`/`t.Error` (Go stdlib), tests Rust `#[cfg(test)]` dans `src/*.rs` non détectés, `Cargo.toml` hors configs lint protégées (`[lints.clippy]`), `risk.mjs` sans `high` pour `unsafe`/`//nolint:errcheck` | Lecture `agent-guard.sh`/`risk.mjs` |
| Aucun profil ne sert un HTTP stable : `ts`/`python` = clients HTTP seuls ; `ts-effect` = seul serveur, expérimental, sans `/healthz`, sans export OpenAPI câblé | #344, `api.ts` de `ts-effect` |

## 2. Syntaxe effaçable : enums, propriétés-paramètres, décorateurs

**Définitions.** En JavaScript, les types n'existent pas : tout ce qui est « seulement un type »
s'efface proprement. Trois constructions TypeScript exigent au contraire que le compilateur
**génère** du code :

- **`enum`** : `enum Role { Admin, Member }` devient un objet construit à l'exécution (avec
  pièges connus, ex. le mapping inverse des enums numériques). Remplacement effaçable : type union
  (`type Role = "admin" \| "member"`) + tableau `as const`, ou schéma (`z.enum([...])` — un appel
  de fonction, donc autorisé).
- **Propriété-paramètre** : `constructor(private svc: Svc) {}` déclare et assigne un champ en un
  raccourci ; la version effaçable l'écrit explicitement (champ déclaré, affectation dans le corps).
- **Décorateur** : `@Injectable()` greffe un comportement à l'exécution. Les anciens décorateurs
  « expérimentaux » (NestJS, Angular, TypeORM) génèrent du code via `__decorate` et des métadonnées
  de types (`emitDecoratorMetadata`) ; les décorateurs standard TC39 (Stage 3) passent le
  typecheck mais Node les refuse encore à l'exécution directe (doc Node lue).

**Pourquoi c'est le sens de l'écosystème (2026).** Node exécute le TypeScript directement, sans
build, **à condition** que le code soit effaçable — stable depuis Node 24.12/25.2 (doc Node
officielle lue). TypeScript 5.8 a créé `erasableSyntaxOnly` pour garantir à l'édition ce qui tourne
sous Node. La chaîne moderne (Oxc, SWC, esbuild, Vite/Rolldown) converge : parser vite en
se contentant d'effacer les types. C'est le plus petit dénominateur commun, portable Node/Bun/Deno.

**Ce qu'on perd.** Les mondes construits sur les décorateurs legacy (NestJS, Angular, TypeORM,
class-validator) et le code généré émettant des enums TS. Les garder exigerait une étape de build
et affaiblirait le socle : la sortie se fait **au niveau profil avec build**, jamais par exception
fichier par fichier. Décision écrite : ADR 0033.

**Avis lus (à HEAD).** Pocock ne se prononce pas sur effaçable/enums dans les fichiers ouverts ;
son skill `setup-ts-deep-modules` (source des frontières du kit) est agnostique au gestionnaire de
paquets — il détecte `bun.lockb` et s'adapte. Lauren Tan (pstack) : `typescript-best-practices`
préconise unions discriminées, types brandés, schémas d'abord (`z.infer`), pas d'`as` — tout se
code en style effaçable, et ses exemples utilisent `z.enum(...)`. Signal pragmatique relevé par
Neon : l'outil distribué `statechart` de pstack active lui-même `erasableSyntaxOnly` avec Node
d'abord (Bun/Deno en repli), pendant que son petit CLI interne tourne sous Bun.

## 3. Node vs Bun : ce qui reste différent après le rattrapage

Node a rattrapé l'essentiel côté TypeScript natif (stable, syntaxe effaçable uniquement — le style
du kit) et SQLite intégré (`node:sqlite`, encore release candidate 1.2). Différences restantes,
sources primaires lues (doc Bun, doc Node) :

| Axe | Bun | Node |
| :--- | :--- | :--- |
| Vitesse démarrage/install/tests | Argument constructeur (« significantly faster »), un seul binaire ; non mesuré ici | Plus lent, un outil par tâche |
| Tests | `bun test` Jest-compatible mais incomplet (« not everything is implemented », doc Bun) | Vitest : projets unit/integration/live, couverture V8, `--changed` |
| Librairies | Compatibilité Node « ongoing effort » : chaque librairie pensée Node doit être vérifiée (conséquence assumée ADR 0002 de maisonnee, ex. `web-push`) | Cible par défaut de l'écosystème (Playwright, StrykerJS — aucun runner Bun officiel, Vitest + couverture V8, dependency-cruiser) |
| Moteur | JavaScriptCore (Safari) : `node:v8` partiel, inspecteur réduit | V8 : couverture, inspecteur et profilage complets |
| SQLite | `bun:sqlite` mature et intégré | `node:sqlite` release candidate (pas encore stable) |
| TypeScript complet | Transpile enums/namespaces avec code, JSX | Type stripping uniquement : enums, namespaces à code, propriétés-paramètres et décorateurs en erreur |
| Verrouillage | Mono-outil : `Bun.*`/`bun:*` partout dès qu'on y touche (47 fichiers dans maisonnee, mesuré au radar) | Standard découplé, une seule famille d'images Cage/CI |

**Verdict.** Pour un kit générique multi-projets : Node (LTS, cycle #357) reste la référence.
Bun reste un excellent choix **local** pour un monolithe mono-processus déjà posé sur le VPS
(`maisonnee`) — mais c'est le contexte qui justifie Bun là-bas, pas Bun en général.

## 4. Les frameworks écartés ou différés, et pourquoi

### 4.1 Next.js (`Noter`)

Thèse primaire : « Pages in the `app` directory are Server Components by default » (doc Next.js via
Context7) — le routage par fichiers et le rendu serveur (RSC) sont le cœur du framework.

- **Bénéfice réel** : sites publics (SEO, premier affichage serveur, images optimisées) construits
  dans un cadre que les agents connaissent bien.
- **Pourquoi pas ici** : aucun projet actif n'a ce besoin (PWA privées tailnet, shell en cache ;
  `maisonnee` ADR 0001 rejette explicitement le SSR). Next casserait l'hypothèse de `ts-web`
  (build statique pur → serveur Node, cache `.next`, hydratation : captures et preuves moins
  déterministes), imposerait `eslint-config-next` en double du lint du kit, et hériterait mal
  (Vite ne se retire pas, il se masque — `vite.config.ts`/`index.html` parasites).
  Une seule occurrence réelle : CoinCidence (pause, privé) — déclencheur consigné ci-dessus.

### 4.2 NestJS (`Ignorer` dans le kit)

Thèse primaire : « Nest organizes the whole backend, with modules, dependency injection, guards,
pipes and first-party packages, and it runs on top of Express, Fastify or Node's own `node:http` »
(doc Nest lue). Son produit n'est pas une fonctionnalité HTTP de plus : c'est une **convention
imposée** (chaque fonctionnalité = module + contrôleur + service, injection par conteneur,
guards/pipes/interceptors/filters rangés par rôle, paquets microservices/GraphQL/WS officiels).

- **Valeur pour les humains** : coordination d'une équipe (onboarding, fichiers prévisibles,
  architecture impossible à contourner). En dessous d'environ 5 personnes qui tournent sur le
  code, la contrainte coûte plus qu'elle ne rapporte ; au-dessus, elle devient rentable. Un
  développeur solo peut rationnellement se l'imposer s'il prévoit d'embaucher ou un backend
  multi-protocoles de longue vie — « l'employeur » est alors l'équipe future.
- **Pour les agents** : ils aiment un cadre seulement quand l'erreur tombe vite, sur la ligne
  fautive, avec un message précis. L'injection Nest se résout au démarrage (runtime) : une
  dépendance mal câblée compile vert et casse au lancement ; le graphe d'injection échappe à
  `dependency-cruiser` et `knip` (imports invisibles) ; la cérémonie coûte du contexte. Le kit
  cadre déjà les agents par des machines vérifiables (frontières, fabriques explicites, STD) :
  Nest ajouterait une deuxième gouvernance moins vérifiable. Aucune mesure locale du gain
  agentique (bancs existants = modèles, pas frameworks) — c'est une structure argumentée, pas un
  chiffre.
- **Conflit socle** : décorateurs legacy + `emitDecoratorMetadata` contre `erasableSyntaxOnly` et
  l'exécution Node directe ; `class-validator` double la validation par schémas (STD-011).

### 4.3 Go (`Noter`) et Rust (`Ignorer` en profil)

- **Go gagne quand** : binaire statique unique sans runtime (CLI, agents, sidecars), concurrence
  I/O massive, RAM très inférieure, écosystème infra natif. Ses frontières sont excellentes
  (`internal/` imposé par le compilateur). Il perd sur le CRUD web courant et le typage
  front↔back sans génération.
- **Rust gagne quand** : latence sans GC, calcul CPU-bound, parseurs de données non fiables,
  cibles WASM, sûreté mémoire prouvée. Il perd en boucle agentique (compilation lente, cache
  par worktree jetable, RAM de Cage plafonnée) et il est déjà consommé sans l'écrire : la
  toolchain du kit est Rust (Biome, Oxc, Rolldown, SWC) — « la vague Rust » que l'on voit est
  celle des devtools, pas celle des applis CRUD dont le goulot est la base de données, le réseau
  et l'écran.
- **Coût d'un profil chacun** : racine complète (grimpe l'héritage), outils par langage
  (golangci-lint, clippy, mutation fragile en Go / lourde en Rust), image Cage dédiée, trous du
  socle listés §1. Aucun projet, aucune issue dédiée, aucun budget perf mesuré qui les réclame.

## 5. Le serveur HTTP du kit : le duel #344

**RFC 9457, c'est quoi.** La norme IETF « Problem Details » : un format d'erreur HTTP unique,
`application/problem+json`, avec `type` (URI du problème, `about:blank` par défaut), `title`,
`status`, `detail`, `instance`, plus des extensions libres. Objectif : tout client sait lire
l'erreur sans connaître tes conventions, et l'OpenAPI peut la déclarer une fois.

**Capacité native vérifiée (2026-12-12).** Effect 4.1.7 (épinglé par `ts-effect`) contient
`ProblemDetails` RFC 9457 (`@since 4.0.6`, `@stability unstable` — vérifié dans le tarball npm
`effect@4.1.7`) et `HttpApiError.Problem` : une seule déclaration d'erreur typée qui, côté fil,
rend du `problem+json`, se documente en OpenAPI 3.1 et se décode typée côté client. Le template
ne la câble pas encore. Fastify fournit `createRFC9457Error` dans `@fastify/error` (selon la
lecture du README officiel par Neon) mais demande un handler global maison (~30 lignes).
Hono : format absent du cœur, ~40–60 lignes de colle. Nest : filtre custom. FastAPI : custom
(`{"detail": ...}` par défaut, lu dans le source par Neon). Go + Huma v2 : natif par défaut
(hors kit).

**Où s'arrête le typage des erreurs ?** Les deux styles ne sont pas des camps : ce sont deux
étages. Le cœur métier porte des erreurs typées et exhaustives ; à la frontière HTTP, elles se
traduisent exhaustivement en problem+json ; côté client, elles sont décodées en union typée
**plus** une branche « imprévu » obligatoire (pannes réseau/proxy hors contrat). Pocock inclut
les modes d'erreur dans l'interface d'un module ; pstack impose validation aux frontières et
cœur pur sans framework. Le vrai critère de choix est **qui consomme** :

| Contexte | Le mieux | Preuve du terrain |
| :--- | :--- | :--- |
| Front + back TypeScript dans le même dépôt, déployés ensemble | **Hybride deux coutures** : cœur typé → frontière problem+json/OpenAPI → client décodé typé. Le format standard peut attendre tant que le seul client est déployé avec le serveur ; le code d'erreur stable (STD-013) rend le passage ultérieur trivial | `maisonnee` aujourd'hui : erreurs typées par statut mais **rien n'oblige à toutes les traiter** (un statut oublié compile) — lu dans `auth/server.ts` + client |
| Client non-TypeScript ou déployé à part (mobile, autre service, tiers) | **Classique obligatoire** : OpenAPI publié + problem+json + détection de rupture ; liste d'erreurs **ouverte** côté client | — |
| Front TypeScript + autre service consommateur | **Une source unique, deux vues générées** (client dérivé + OpenAPI) ; jamais deux contrats écrits à la main | Risque mesuré : chez `maisonnee`, la route 404 « hors chaîne » échappe déjà au type du client |
| API TypeScript classique à contrat public (défaut stable proposé) | Fastify 5 + swagger + erreurs RFC 9457 via handler global, sur Node | — |
| API à contrat strict, équipe déjà Effect | Effect `HttpApi` (natif mais `unstable`, 0 projet, paradigme complet) | — |

Pour les agents, les deux filets sont complémentaires et attrapent des fautes différentes : le
compilateur attrape « erreur oubliée dans le dépôt » en moins d'une seconde ; la comparaison de
contrat (oasdiff) attrape « rupture pour des clients absents du dépôt », que le compilateur ne
voit pas. Aucun banc ne compare les deux approches sur des runs réels.

**Décision consignée.** Aucun profil serveur n'est créé avant le spike #344 (AC-2 OpenAPI +
rupture, AC-3 RFC 9457 vs STD-012/013, AC-6 exemple minimal dans le profil retenu). Le duel
oppose la branche `ts` Node-first (Fastify 5 ou Hono + zod-openapi) à la branche `ts-effect`
(HttpApi découplé de `@effect/ui`). Critère : lequel exporte OpenAPI 3.1 + problem+json +
`/healthz` avec le moins de code maison, en restant effaçable.

## 6. `maisonnee` : garder maintenant, aligner plus tard

**Pourquoi garder Bun + Hono là-bas.** Choix adapté à son contexte et prouvé en production :
un process Bun qui sert API + PWA + SSE sur un VPS de 8 Go, SQLite intégré, client typé `hc`
sans génération de code, fabriques explicites (`createApp(deps)`) compatibles avec les
frontières du kit. Ses faiblesses sont des choix locaux, pas des défauts du framework :
erreurs `{error}` non standard, validation faite main (wrapper Zod dans le module auth,
importé par trois autres modules), vérification d'accès recopiée 18 fois, fichiers de 591 et
1 148 lignes (chaînage RPC), aucun OpenAPI. Elles coûtent presque rien à 2–6 utilisateurs.

**Pourquoi ne pas en faire un template.** Un template recopierait ces accidents dans tous les
futurs projets : Bun alors que le kit est Node-first, pas d'OpenAPI ni de format standard
(exactement les critères du spike #344), couplages transverses ad hoc. Un seul projet réel =
palier 0 de la promotion (§7), jamais un profil du kit.

**Pourquoi migrer un jour quand même** (décision du mainteneur, 2026-12-12) : pas d'exception
permanente. La cible de conformité est la matrice : front `ts-web` + serveur kit Node issu de
#344 (`ts-web` seul n'a aucun backend). L'état Bun/Hono est **transitoire et tracé**, avec
déclencheurs : librairie critique cassant sous Bun, deuxième projet du même contexte en Node,
Cage Node seule requise, ou verdict #344 désignant la cible. Coût mesuré de la migration :
~47 fichiers (34 tests `bun:test`, `bun:sqlite`, `Bun.serve`, scripts, Dockerfile) — un chantier
spécifié à part entière dans le dépôt du projet, jamais en douce dans le kit.

## 7. La matrice de contextes et la promotion en 3 paliers

La matrice vit dans `$AGENT_HOME/stacks.json` (`contexts[]`, #350 commenté le 2026-12-12) :
`id`, `label`, `recommended` (clé `approved` uniquement), `fallback`, `when` (critère
mesurable), `avoidWhen`. Une ligne non éprouvée pointe vers `profile: null` (socle + recettes
écrites dans le projet), jamais vers un profil à créer.

| Palier | Où | Condition d'entrée |
| :--- | :---: | :--- |
| 0 — Orientation | `stacks.json`, `profile: null` | 0–1 projet réel |
| 1 — Profil privé Home | `$AGENT_HOME/stacks/<nom>/` (#350) | ≥ 2 projets réels dans le Home **ou** contrainte pro écrite multi-dépôts, + pilote vert (`guard + check + verify`, canaries qui mordent) |
| 2 — Profil kit | `templates/stacks/<nom>/` | ≥ 2 projets actifs généralisables hors une seule entreprise + parité mécanique complète (tests neuf + retrofit, frontières, mutation, Cage dans son budget) |

Rétrogradation symétrique : 0 projet actif pendant 2 releases → expérimental → retrait.
`python` est l'exception assumée et écrite (garantie d'indépendance langage du socle) ;
`ts-effect` sera tranché au verdict de #344 au plus tard (couperet : deux releases ou
2027-03-31). La cohérence de la matrice n'est pas l'uniformité des stacks : c'est **chaque
projet adapté à son contexte, avec le même contrat opérateur** (`just guard/check/verify`,
`harness.json`) — `maisonnee` le respecte déjà.

## 8. Plan d'action ordonné (état au 2026-12-12)

**Maintenant** (écritures d'issues/docs uniquement, zéro template) :

1. Commenter #344 (cadrage hybride deux coutures, duel de branches ouvert, branchement
   `ProblemDetails` dans l'exemple, AC-6 corrigée pour ne pas préjuger du gagnant).
2. Geler #350 dans la file autonome (`ready-for-agent` retiré, bloqué par #344) : le dépôt est
   en dispatch, et #350 sans `contexts[]` entrerait en collision avec #341 sur `compose.sh`.
3. ADR 0033 ci-jointe (justification de la syntaxe effaçable).
4. Issue de garde-fou dans `maisonnee` : état transitoire tracé, zéro nouvelle dépendance
   Bun-spécifique, déclencheurs de migration, bloquée par le verdict #344.

**Ensuite** : #357 (Node 26) puis #341 (déjà prêts) → exécuter #344 → trancher `ts-effect`
(découpler `@effect/ui` ou retirer le profil, en une fois) → implémenter le profil serveur
gagnant → #350 Lot 1 (`stacks.json` + `contexts[]`) → migration `maisonnee` au prochain
chantier majeur ou déclencheur.

**Jamais (hors déclencheurs consignés)** : profils Next/Nest/Go/Rust/Bun dans le kit ;
recopier le patron `maisonnee` tel quel ; deux contrats API écrits à la main ; exception
permanente à la matrice.

## 9. Non lu / non mesuré (honnêteté des preuves)

- Aucun banc ne mesure l'effet d'un framework ou d'un runtime sur les agents (tours, jetons,
  taux de succès) : les arguments « agentiques » sont structurels, pas chiffrés. Le banc A/B
  du kit (#61/#71–#73) n'est pas livré.
- Compatibilité réelle Nest v12 / `emitDecoratorMetadata` avec TypeScript 7 (`tsgo`) et
  `erasableSyntaxOnly` : non testée (raisonnement sur la sémantique).
- `@hono/zod-openapi` : support exact OpenAPI 3.1/Zod 4 non revérifié en session ; RFC 9457
  chez Fastify via `@fastify/error` lu dans son README par un relecteur, non revérifié par
  l'auteur de cette synthèse.
- Vitesses comparées Bun vs Node/Vitest sur `maisonnee` : affirmées par l'ADR 0002, jamais
  mesurées en session.
- Avis Node vs Bun de Pocock/Lauren au-delà des fichiers cités : non trouvés dans les
  fichiers lus (ce n'est pas la preuve qu'ils n'en ont aucun).
- Générateurs de clients OpenAPI (exhaustivité par langage) et classification des ruptures
  par oasdiff : non lus.

## Sources

- Docs primaires lues en session : Next.js (Context7 `/vercel/next.js`), NestJS
  (`/nestjs/docs.nestjs.com`), Hono (`/websites/hono_dev`), Bun/Node (docs officielles via
  Context7), Effect HttpApi/OpenApi/ProblemDetails (source `Effect-TS/effect` et tarball
  `effect@4.1.7`).
- Dépôts du registre radar du Home (`sources.yaml`) lus à HEAD : `mattpocock/skills`
  (`setup-ts-deep-modules`, `codebase-design`, `domain-modeling`), `cursor/plugins` pstack
  (`typescript-best-practices` + patterns, `principle-type-system-discipline`,
  `principle-boundary-discipline`).
- Issues : #344 (spike API HTTP), #350 (profils privés + `contexts[]`), #145 (budget perf),
  #305 (OLAP), #357 (Node 26), #341 (manifeste compose).
- Revues croisées des 2026-12-11/12 : Neon (Orchestrator) et Opus, à effort medium/high/max
  selon les tours — leurs verdicts convergent sauf les divergences notées dans le texte
  (format RFC 9457 différé ou dès le jour 1 ; ADR effaçable maintenant ou sur déclencheur).
