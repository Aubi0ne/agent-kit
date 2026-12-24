# Recherche — bases de données applicatives (OLTP) : moteurs, modélisation, migrations, requêtes

**Statut :** sources primaires consultées ; banc local synthétique du 2026-12-23 (§4.1) ; aucune mesure sur un projet réel (spike documentaire, ticket #304).
**Date de consultation :** 2026-12-10 (ajout 2026-12-23 pour §4.1).
**Périmètre :** bases applicatives OLTP pour les projets du kit : choix PostgreSQL/SQLite et couches
d'accès typées des stacks (`ts`/`ts-effect`, `python`), modélisation et invariants, migrations
zero-downtime, optimisation de requêtes, garde-fous agents. Hors périmètre : analytique/Big Data
(OLAP, lakehouse, DuckDB, Iceberg, ClickHouse, Polars) — spike dédié #305.
**Suite :** arbitrage humain d'abord (section 6) ; aucune modification de `templates/`,
`standards/CODING_STANDARDS.md` ni `.agents/skills/` dans ce spike.

## Résumé

| Question | Réponse |
| :--- | :--- |
| PostgreSQL 18 ou 19 ? | **18.0 GA le 2025-09-25, 19.0 GA le 2026-11-19** : les deux sont stables au 2026-12-10. Cible par défaut : 19 pour un nouveau projet, 18 encore supportée. |
| Les nouveautés citées au ticket existent-elles ? | Oui, avec une **précision de ventilation** : le ticket les citait en bloc « PostgreSQL 18/19 » ; or
`REPACK (CONCURRENTLY)` et `pg_plan_advice` sont des nouveautés **PG 19**, le reste est PG 18. AIO, `uuidv7()`, skip scan B-tree et colonnes générées virtuelles sont bien PG 18. |
| PostgreSQL ou SQLite ? | Une instance + lecture-dominante + backup objet → SQLite (WAL, mono-écrivain assumé). Writers concurrents, multi-instances, réseau ou réplication synchrone → PostgreSQL. |
| Drizzle ou Kysely (TS) ? | Drizzle = ORM schéma-d'abord + migrations générées ; Kysely = query builder SQL typé, migrations TS écrites à la main. Le choix se prend par projet (§1.4) : schéma déclaratif + migrations générées ⇒ Drizzle ; SQL explicite composé à la main ⇒ Kysely. |
| SQLAlchemy ou driver brut (Python) ? | SQLAlchemy 2.1 (GA le 2026-09-24, dernière 2.1.10 le 2026-12-04 — PyPI) + Alembic restent le socle par défaut ; psycopg 3 seul (LGPL-3.0) si besoin d'un pilote léger derrière le module propriétaire (STD-025). `asyncpg` = driver asyncio haute performance, sans ORM. |
| Skills tiers Postgres/Drizzle ? | **Aucun** dans trailofbits/skills, getsentry/skills, anthropics/skills, mattpocock/skills (listings API du 2026-12-10). Seul candidat : le skill officiel Drizzle (`drizzle-kit skills`, Apache-2.0), à vendoriser à SHA figé selon ADR 0003, pas à installer à la volée. Pour le reste : skill maison ou squawk (linter). |
| État local des stacks | **Aucun profil ne dépend encore d'une couche DB** (ni Drizzle/Kysely côté TS, ni SQLAlchemy/psycopg côté Python, vérifié le 2026-12-10 dans `templates/stacks/*/package.json` et `pyproject.toml`). Ce spike propose ; il ne documente pas un existant. |

Constats qui cadrent la suite : `templates/project-base/scripts/risk.mjs` (devenu `scripts/risk.mjs` dans un projet instancié) classe déjà `drizzle/`, `migrations/`,
`alembic/`, `db/migrate/` et `storage/` (seul écrivain SQL, STD-025) en risque **high** — la zone est
donc déjà fermée à l'autonomie ; il manque le contenu métier (règles, recette, skill), pas la porte.

## 1. Moteurs et couches d'accès

### 1.1 PostgreSQL 18 et 19 : ventilation vérifiée des nouveautés citées

| Fonctionnalité | Version réelle | Source primaire |
| :--- | :--- | :--- |
| Sous-système Async I/O (seq scans, bitmap heap scans, vacuum) ; `io_method`, `io_combine_limit`, vue `pg_aios` | PG 18 ; workers auto-scalés (`io_min_workers`/`io_max_workers`) en PG 19 | [Release 18](https://www.postgresql.org/docs/18/release-18.html) (2025-09-25) ; [19 Beta 1](https://www.postgresql.org/about/news/postgresql-19-beta-1-released-3313/) (2026-06-04) |
| `uuidv7()` natif (temporellement triable) + alias `uuidv4()` ; `uuid_extract_timestamp/version` | PG 18 | [Release 18](https://www.postgresql.org/docs/18/release-18.html) ; [fonctions UUID](https://www.postgresql.org/docs/current/functions-uuid.html) |
| Skip scan sur index B-tree multicolonnes sans condition sur les colonnes préfixes | PG 18 | [Release 18](https://www.postgresql.org/docs/18/release-18.html) |
| Colonnes générées VIRTUAL (calculées à la lecture ; défaut si ni `VIRTUAL` ni `STORED`) | PG 18 | [Release 18](https://www.postgresql.org/docs/18/release-18.html) |
| `REPACK (CONCURRENTLY)` (remplace `VACUUM FULL`/`CLUSTER` ; en concurrent, seul un bref `AccessExclusiveLock` au swap final des fichiers table/index) | **PG 19** (2026-11-19) | [Release 19.0](https://www.postgresql.org/docs/19/release-19.html) ; [PG 19 Released](https://www.postgresql.org/about/news/postgresql-19-released-3449/) ; [REPACK](https://www.postgresql.org/docs/19/sql-repack.html) ; [verrous](https://www.postgresql.org/docs/current/explicit-locking.html) |
| `pg_plan_advice` + `pg_stash_advice` (stabiliser/contrôler le plan par query id) | **PG 19** | [Release 19.0](https://www.postgresql.org/docs/19/release-19.html) |
| `pg_trgm` (contrib livré avec PG, trusted : `CREATE EXTENSION`, GIN/GiST, `similarity()`) | PG 18/19 (contrib) | [pg_trgm](https://www.postgresql.org/docs/18/pgtrgm.html) |
| `pgvector` (`CREATE EXTENSION vector`, HNSW/IVFFlat, `<->`) | Extension **externe**, pas le core ; licence permissive de type PostgreSQL (LICENSE lu à la source le 2026-12-10) ; README « Postgres 15+ », borne haute non confirmée verbatim | [pgvector](https://github.com/pgvector/pgvector) (v1.0.0) ; [LICENSE](https://github.com/pgvector/pgvector/blob/master/LICENSE) |

Précision `io_uring` : absent des release notes PG 18, mais bien documenté comme valeur de
`io_method` (`worker | io_uring | sync`, `worker` par défaut, `--with-liburing` requis) dans la doc
officielle [runtime-config-resource](https://www.postgresql.org/docs/18/runtime-config-resource.html)
— ne pas en faire pour autant un réglage par défaut du kit sans mesure. PG 19 n'est plus une bêta :
GA le 2026-11-19 ([annonce](https://www.postgresql.org/about/news/postgresql-19-released-3449/)).

### 1.2 SQLite : WAL, mono-écrivain, local-first

- **WAL** (depuis 3.7.0, 2010) : les lecteurs ne bloquent pas l'écrivain et inversement ; un seul
  fichier WAL ⇒ **un seul écrivain à la fois**
  ([WAL](https://www.sqlite.org/wal.html), §2.2). Checkpoint automatique ~1000 pages.
- WAL exige le **même hôte** (fichier `-shm` partagé) : pas de filesystem réseau ; `PRAGMA
  journal_mode=WAL` est persistant ; lecture seule WAL depuis 3.22.0.
- **Licence** : domaine public, « open-source, not open-contribution » (affidavit pour contribuer)
  ([copyright](https://www.sqlite.org/copyright.html)).
- **WASM officiel** : même code C compilé Emscripten (`sqlite3.wasm`), VFS OPFS/persistants,
  mono-thread JS (un handle = un thread) ([API WASM](https://sqlite.org/wasm/doc/tip/api-oo1.md)).
- **Litestream** (Apache-2.0) : réplication streaming asynchrone du WAL vers stockage objet/fichier,
  processus séparé sans changement de code — disaster recovery, **pas** de haute disponibilité
  multi-maître synchrone ([Litestream](https://litestream.io/how-it-works) ;
  [alternatives](https://litestream.io/alternatives) : LiteFS pour HA globale, PG/MySQL pour le
  synchrone).
- **Turso** : `libSQL` (MIT) = fork open-contribution de SQLite, même format/API, hérite du
  mono-écrivain ; « Turso Database » (réécriture Rust, writes concurrents MVCC, sync bidirectionnelle)
  est un produit **distinct et en version séparée**, pas SQLite stable
  ([libSQL](https://github.com/tursodatabase/libsql)).

### 1.3 Arbre de décision (synthèse des sources ci-dessus)

1. **Une seule instance**, application monoposte ou service à faible concurrence d'écriture,
   backup objet acceptable en async → **SQLite + WAL** (+ Litestream si DR objet voulu, + WASM/OPFS
   si local-first navigateur). Ne pas promettre d'écritures concurrentes.
2. **Writers concurrents, plusieurs instances/processus écrivains, accès réseau, réplication
   synchrone, extensions** (`pg_trgm`, `pgvector`, contraintes temporelles) → **PostgreSQL**
   (19 pour un projet neuf, 18 si l'hébergeur n'offre pas encore 19).
3. **Chevauchement** (petit service qui grossira) : commencer SQLite seulement si la migration vers
   PG est assumée comme un ticket explicite ; sinon PG d'emblée. Dans les deux cas, l'accès passe
   par le module propriétaire unique de STD-025 (`storage/`, déjà classé high au risk).

### 1.4 Couches d'accès typées de nos stacks

| Stack | Couche | Modèle | Migrations | Licence |
| :--- | :--- | :--- | :--- | :--- |
| `ts`/`ts-effect` | **Drizzle ORM** `latest` npm 0.45.4 (2026-10-08) ; 1.0.0 en `rc.6` (2026-11-20)/`beta.22` (dist-tags npm au 2026-12-10) | ORM : schéma TS = source de vérité, requêtes SQL-like typées, zéro dépendance runtime | Drizzle Kit : `generate` (diff schéma→SQL versionné) / `migrate` / `push` (proto) / `pull` (introspection) | Apache-2.0 |
| `ts`/`ts-effect` | **Kysely** 0.29.9 `latest` npm (2026-11-12) ; 0.30 en beta.3 (2026-12-05) | Query builder typé, **pas** un ORM : types `Database` écrits ou générés (kysely-codegen), SQL composé explicitement | `Migrator` + `FileMigrationProvider` : fichiers TS `up`/`down` écrits à la main, ordre par nom (préfixe date ISO conseillé) | MIT |
| `python` | **SQLAlchemy 2.1** (2.1.0 GA le 2026-09-24 ; dernière 2.1.10 le 2026-12-04, PyPI — branche 2.0 maintenue : 2.0.59 le 2026-12-04) | Toolkit SQL + ORM unifié (`select()`), authentique fondation pour `storage/` | **Alembic** 1.20.1 (2026-10-22) : `upgrade()`/`downgrade()`, autogenerate, table `alembic_version` | MIT (les deux) |
| `python` | **psycopg 3** | Driver PG moderne sync+async, pools, pipeline/prepared | Aucune (SQL à écrire, Alembic pour migrer) | LGPL-3.0 |
| `python` | **asyncpg** | Driver asyncio protocole binaire, haute performance | Aucune | Apache-2.0 |

Sources : [Drizzle Kit](https://orm.drizzle.team/docs/kit-overview) et
[migrations Drizzle](https://orm.drizzle.team/docs/migrations) ; [Kysely vs Drizzle](https://www.kysely.dev/docs/comparisons/kysely-vs-drizzle)
et [migrations Kysely](https://www.kysely.dev/docs/migrations), [licence Kysely](https://github.com/kysely-org/kysely/blob/master/LICENSE) ;
[SQLAlchemy](https://docs.sqlalchemy.org/en/20/copyright.html) ; versions PyPI/npm : [SQLAlchemy](https://pypi.org/pypi/SQLAlchemy/json), [kysely](https://registry.npmjs.org/kysely), [drizzle-orm](https://registry.npmjs.org/drizzle-orm) (consultés le 2026-12-10), [Alembic](https://github.com/sqlalchemy/alembic/blob/main/README.rst) ;
[psycopg](https://github.com/psycopg/psycopg), [asyncpg](https://github.com/MagicStack/asyncpg/blob/master/LICENSE) ;
[licence PostgreSQL](https://www.postgresql.org/about/licence) (permissive, type BSD/MIT).

Lecture pour le kit : Drizzle/Kysely et SQLAlchemy/Alembic couvrent le même besoin par deux
philosophies (schéma-d'abord génératif vs SQL explicite). Le choix se prend **par projet** dans
`/init-project`, pas dans le template : le template impose le seam (module propriétaire, tests de
contrat STD-037), le projet choisit la couche. Ce que le kit doit figer dès maintenant : migrations
**versionnées en SQL/TS relues en PR** (jamais `push`/`--autogenerate` appliqué sans relecture du
diff), quel que soit l'outil.

## 2. Modélisation et invariants

### 2.1 Clés primaires : `uuidv7()` vs `BIGINT IDENTITY`

- `uuidv7()` (PG 18+) génère des UUID ordonnés temporellement (ms UNIX + sous-ms + aléatoire,
  plage 1970 → ~an 10889) ; `uuid_extract_timestamp()` permet de relire l'horodatage. Contrepartie
  connue : la clé **fuit la date de création** (horodatage relu via `uuid_extract_timestamp()`) ; le reliquat reste aléatoire — à acter dans
  `/grill-me` quand une ressource est publique.
  ([fonctions UUID](https://www.postgresql.org/docs/current/functions-uuid.html))
- `GENERATED ALWAYS AS IDENTITY` = séquence implicite : `ALWAYS` refuse la valeur explicite sauf
  `OVERRIDING SYSTEM VALUE` ; `BY DEFAULT` accepte la valeur fournie. L'identité est `NOT NULL`
  mais **ne garantit pas l'unicité** (reset de séquence, insertion manuelle) : la `PRIMARY KEY` ou
  un `UNIQUE` reste requis. `serial`/`bigserial` sont une commodité historique (séquence +
  `NOT NULL` + `OWNED BY`) avec des trous possibles au rollback.
  ([colonnes identité](https://www.postgresql.org/docs/current/ddl-identity-columns.html) ;
  [types numériques](https://www.postgresql.org/docs/current/datatype-numeric.html), §8.1.4)
- Non mesuré dans ce spike (à ne pas affirmer) : localité/fragmentation d'index `uuidv7` vs
  `bigint`, tailles exactes comparées en volume réel. La doc dit seulement « temporally sortable ».
  Décision par défaut proposée (section 6) : `BIGINT IDENTITY` pour les tables internes à fort
  volume d'écriture, `uuidv7()` quand un identifiant non séquentiel et triable sans colonne de temps est requis (fuite de date de création à acter ci-dessus) — arbitrage humain par projet.

### 2.2 Types stricts

- **Montants : `NUMERIC`** (précision exacte, variable). `real`/`double precision` sont IEEE 754
  approximatifs (~6 / ~15 chiffres) : l'égalité flottante n'est pas fiable, l'arrondi diffère
  (au loin de zéro vs au pair le plus proche). ([types numériques](https://www.postgresql.org/docs/current/datatype-numeric.html), §8.1–8.1.3)
- **Dates : `TIMESTAMPTZ`** (`timestamp with time zone`, 8 o, résolution µs). `timestamp` sans fuseau
  = `without time zone`. ([types datetime](https://www.postgresql.org/docs/current/datatype-datetime.html), §8.5)
- **Texte : `TEXT`** natif, longueur quelconque. `varchar(n)` lève une erreur au dépassement en insertion (hors espaces finaux), mais un **cast explicite tronque silencieusement** ; sans limite, `varchar` se comporte comme `text` (la doc PG §8.3 ne voit aucune différence de
performance entre les deux, hors coût du contrôle de longueur). Choisir `varchar(n)` impose donc de justifier la limite — en sachant que le cast ne la fera pas respecter. ([types caractère](https://www.postgresql.org/docs/current/datatype-character.html), §8.3)
- **booléen** : `BOOLEAN` natif (pas d'entier 0/1).
- Ces choix à eux seuls ne créent pas de garde-fou : ils deviennent le canary/lint de la section 6.

### 2.3 Contraintes en base : le dernier rempart, pas une politesse applicative

La doc PostgreSQL est nette : une contrainte **contrôle et fait échouer**, y compris pour une valeur
venue d'un défaut — c'est une garantie que le code applicatif ne peut pas offrir seul face aux
autres écrivains (scripts, migrations, correctifs manuels). ([DDL constraints](https://www.postgresql.org/docs/current/ddl-constraints.html))

- `PRIMARY KEY` = `UNIQUE` + `NOT NULL`, une seule par table, index B-tree automatique, cible
  par défaut des FK.
- `NOT NULL` : explicite et efficace (équivalent `CHECK (col IS NOT NULL)`) ; conseil doc :
  « la majorité des colonnes devrait être `not null` ». `CHECK` passe sur `TRUE` **ou `NULL`** :
  une colonne nullable échappe au `CHECK`.
- `UNIQUE` : `NULL ≠ NULL` par défaut (doublons possibles avec `NULL`), option `NULLS NOT DISTINCT`.
  Unicité **partielle** ⇒ index unique partiel, pas contrainte.
- `FOREIGN KEY` : `MATCH SIMPLE` par défaut (un `NULL` exonère), actions `ON DELETE/UPDATE …
  NO ACTION/RESTRICT/CASCADE/SET NULL/SET DEFAULT`. **Ne crée pas** d'index sur les colonnes
  référençantes : à ajouter explicitement quand la table parente est balayée/supprimée.
- `CHECK` ne doit pas référencer d'autres lignes (casse dump/restore) : préférer
  `UNIQUE`/`EXCLUDE`/`FOREIGN KEY`. `EXCLUDE USING gist (c WITH &&)` exprime une exclusion entre lignes (chevauchements temporels
  notamment) ; depuis PG 18, `PRIMARY KEY`/`UNIQUE (... WITHOUT OVERLAPS)` et
  `FOREIGN KEY (... PERIOD ...)` — qui reposent sur GiST en interne — remplacent le recours
  manuel à `EXCLUDE` pour les clés temporelles.

Règle proposée pour le kit (section 6) : tout invariant que le métier déclare « toujours vrai »
existe **aussi** en contrainte DB ; l'applicatif peut échouer tôt et mieux, la base garantit.

### 2.4 `JSONB` : souple en écriture, validé en lecture (cohérence STD-011)

- `jsonb` = forme binaire décomposée (saisie un peu plus lente, traitement et **index** possibles),
  clés dédoublonnées (dernier gagne), nombres mappés sur `numeric` (hors plage rejetés, `\u0000`
  refusé). `json` texte = copie exacte, reparsée à chaque usage. La doc recommande `jsonb` sauf
  besoin spécialisé d'ordre de clés. ([types JSON](https://www.postgresql.org/docs/current/datatype-json.html), §8.14)
- La même page prévient : structure « typiquement non contrainte », mises à jour au niveau ligne
  entière — le document est une donnée **atomique**, à garder bornée, avec une structure
  « somewhat fixed ». C'est exactement le point d'application de **STD-011** : tout payload relu
  depuis `JSONB` est validé par un vrai schéma (Zod/Pydantic…) au décodage, jamais par un cast.
  PG n'offre pas JSON Schema en natif : la validation vit dans le module propriétaire (STD-025) et
  se teste par la suite de contrat de STD-037. Les clés réellement interrogées/indexées gagnent
  à devenir de vraies colonnes (expression indexée ou colonne générée VIRTUAL de PG 18).

## 3. Migrations zero-downtime

### 3.1 Expand & contract (parallel change), et son statut de source

Le motif — **expand** (coexistence ancien/nouveau : nouvelle colonne nullable ou avec défaut sûr,
double écriture), **migrate** (backfill + bascule des lectures), **contract** (suppression de
l'ancien, seulement après que N-1 a disparu des instances déployées) — est le « parallel change »
de Martin Fowler : un motif d'interface logicielle, réversible jusqu'au contract
([ParallelChange](https://martinfowler.com/bliki/ParallelChange.html)), **pas** une prescription
DDL de PostgreSQL. La doc PG ne le définit pas ; elle fournit les briques ci-dessous. Le kit peut
l'adopter comme règle maison (STD-024 en est le parent : contrat public rétro-compatible ou
migration dans la même PR), en assumant qu'elle vient du kit, pas de PG.

### 3.2 Ce qui bloque réellement en base (doc PG, verrous)

| Opération | Verrou / coût | Source |
| :--- | :--- | :--- |
| `ADD COLUMN` avec défaut constant non volatil | Métadonnées, rapide | [ALTER TABLE](https://www.postgresql.org/docs/current/sql-altertable.html) |
| `ADD COLUMN` défaut volatil (`clock_timestamp()`), colonne générée **stockée**, identité, domaine contraint | Réécriture totale de la table + index | [ALTER TABLE](https://www.postgresql.org/docs/current/sql-altertable.html), Notes |
| `SET DATA TYPE` | Réécriture sauf coercition binaire ; index parfois reconstruits | [ALTER TABLE](https://www.postgresql.org/docs/current/sql-altertable.html) |
| `ADD CONSTRAINT … NOT VALID` puis `VALIDATE CONSTRAINT` | Scan repoussé ; validation en `SHARE UPDATE EXCLUSIVE` (n'empêche ni lectures ni écritures) | [ALTER TABLE](https://www.postgresql.org/docs/current/sql-altertable.html) |
| Ajout `UNIQUE`/`PRIMARY KEY` via index existant | `CREATE UNIQUE INDEX CONCURRENTLY` puis `ADD … USING INDEX` : pas de blocage long des écritures | [ALTER TABLE](https://www.postgresql.org/docs/current/sql-altertable.html), Note |
| `CREATE INDEX` classique | Verrouille les écritures pendant la construction | [CREATE INDEX](https://www.postgresql.org/docs/current/sql-createindex.html) |
| `CREATE INDEX CONCURRENTLY` | 2 scans, sans verrou anti-écritures, mais **interdit dans un bloc de transaction** ; échec ⇒ index laissé `INVALID` (à `DROP` et recommencer) ; un seul build concurrent par table | [CREATE INDEX](https://www.postgresql.org/docs/current/sql-createindex.html), « Building Indexes Concurrently » |
| La plupart des `ALTER TABLE`, `DROP`, `TRUNCATE`, `REINDEX` | `ACCESS EXCLUSIVE` : en conflit avec **tous** les modes — il bloque tout, **y compris les `SELECT` simples (c'est le seul verrou qui les bloque)** ; son détenteur est la seule transaction à accéder à la table. C'est **le** verrou à proscrire en migration en ligne sur table chaude | [Verrous table](https://www.postgresql.org/docs/current/explicit-locking.html), §13.3.1 |

Gardes associées (doc [runtime-config-client](https://www.postgresql.org/docs/current/runtime-config-client.html), §19.11.1) :
`lock_timeout` (avorte l'attente de verrou, par tentative) et `statement_timeout` (avorte
l'énoncé) se posent **par session de migration**, jamais en réglage global déconseillé ; si
`lock_timeout` ≥ `statement_timeout` **non nul** (défaut `0` = désactivé), c'est `statement_timeout` qui gagne. Une migration qui ne
peut pas obtenir son verrou doit échouer vite et être rejouable, pas attendre en bloquant la file.

### 3.3 Linter de migrations : squawk

Squawk (parser PostgreSQL réel, pas du regex) est un linter/formateur de migrations PG : règles de
verrous et de compatibilité — index concurrent obligatoire, `NOT VALID` sur les contraintes,
unicité interdite en direct, champs avec défaut, `DROP COLUMN`/renommages bannis,
`ban-concurrent-index-creation-in-transaction`, timeouts requis, préférences
identity/`bigint`/`timestamptz` — configuration `pg_version` + `assume_in_transaction`, usage CI,
licences Apache-2.0 + MIT (repo `sbdchd/squawk`) ([règles](https://squawkhq.com/docs/rules) ;
[migrations sûres](https://squawkhq.com/docs/safe_migrations) ; [repo](https://github.com/sbdchd/squawk),
consultés le 2026-12-10). La liste exhaustive des règles et le compteur exact n'ont pas été vérifiés
à la source ce jour-là : ne pas citer de nombre de règles.

### 3.4 Tester une migration contre le schéma N-1 en CI (proposition du kit)

Aucune source primaire n'impose ce protocole : c'est une **proposition** dérivée de STD-024/STD-037,
à valider en section 6. Recette candidate, par projet qui a un `storage/` :

1. figer un dump du schéma **N-1** (celui encore déployé) comme fixture de CI ;
2. restaurer ce schéma dans un PostgreSQL éphémère de CI (Testcontainers module Postgres officiel :
   `PostgreSQLContainer`, JDBC/DSN instrumentés ([Testcontainers](https://testcontainers.com/modules/postgresql/),
   consulté le 2026-12-10) ou service compose équivalent côté Python) ;
3. appliquer la migration du ticket, puis la suite de contrat du module `storage/` (STD-037) contre
   ce schéma migré ;
4. rejouer en plus la migration **depuis zéro** (chemin neuf) pour prouver que le schéma complet
   reste reproductible ;
5. passer le diff SQL à squawk (point 1 de §6.1) avant merge.

Critère de sortie : rouge sur N-1+code neuf si la compatibilité est cassée, vert seulement après
expand complet — même discipline que les cartes `docs/features/`.

## 4. Optimisation de requêtes et exploitation

- **Lecture de plan** : `EXPLAIN` montre plan et coûts estimés ; `EXPLAIN (ANALYZE, BUFFERS)`
  exécute réellement et ajoute temps réels, buffers hit/read/dirtied/written, rows supprimées par
  filtre, index searches — depuis PG 18, `EXPLAIN ANALYZE` affiche les buffers par défaut. Pour un
  DML, enrober dans `BEGIN … ROLLBACK`. ([EXPLAIN](https://www.postgresql.org/docs/current/sql-explain.html) ;
  [guide](https://www.postgresql.org/docs/current/using-explain.html))
- **Pagination keyset/curseur plutôt qu'`OFFSET`** : `LIMIT/OFFSET` force le calcul des lignes
  sautées (« large OFFSET might be inefficient », [LIMIT](https://www.postgresql.org/docs/current/queries-limit.html)) ;
  la forme keyset `WHERE (a,b) > ($1,$2) ORDER BY a,b LIMIT n` va directement aux lignes via un index
  multicolonne. Limites assumées : pas de saut arbitraire à la page k, tri déterministe requis
  (colonne unique en dernier recours). Sources : doc LIMIT ci-dessus ; [seek method](https://www.postgresql.org/message-id/0bf497361892767b9e46df0928ed6554190ca1de.camel@cybertec.at)
  (2025-02-26, liste postgresql.org).
- **Index partiels** (`CREATE INDEX … WHERE prédicat`) : entrées = sous-ensemble, utilisables
  seulement si le `WHERE` de la requête implique mathématiquement le prédicat (ex. index unique
  partiel `WHERE success`). **Index couvrants** : `INCLUDE (col…)` ajoute des colonnes payload non
  clés retournées sans toucher le heap (index-only scans, sous conditions de visibility-map).
  ([index partiels](https://www.postgresql.org/docs/current/indexes-partial.html) ;
  [index-only scans](https://www.postgresql.org/docs/current/indexes-index-only-scans.html) ;
  [CREATE INDEX](https://www.postgresql.org/docs/current/sql-createindex.html))
- **Pooling** : PgBouncer en modes `session` (défaut), `transaction` (rendu en fin de transaction —
  le mode des applications modernes), `statement` (multi-statements interdits) ;
  `default_pool_size=20`, `server_reset_query=DISCARD ALL` inutile en mode transaction.
  ([PgBouncer usage](https://www.pgbouncer.org/usage.html) ; [config](https://www.pgbouncer.org/config.html))
  À décider par projet selon le nombre de processus clients ; jamais un réglage pg par défaut copié.
- **N+1** : SQLAlchemy charge en `lazy='select'` par défaut (un `SELECT` par accès) ; les garde-fous
  sont `selectinload()` (un `IN`), `joinedload()` (un `JOIN`, `unique()`), `raiseload()` en test.
  ([relations SQLAlchemy 2.0](https://docs.sqlalchemy.org/en/20/orm/queryguide/relationships.html) ;
  [glossaire](https://docs.sqlalchemy.org/en/20/glossary.html))
  Drizzle relationnel émet toujours **une** requête SQL (JOIN LATERAL) par `findMany({with})` et gagne
  en statements préparés. ([requêtes relationnelles Drizzle](https://orm.drizzle.team/docs/rqb) ;
  [perf Drizzle](https://orm.drizzle.team/docs/perf-queries)) Dans les deux cas, la preuve du kit est
  le compteur de requêtes en test de contrat (STD-037), pas la relecture du code.

### 4.1 Gros volumes : ingestion, lots et reprise (ajout 2026-12-23)

Constats du radar data du 2026-12-23 et banc local synthétique ci-dessous. Toutes les briques socle
existent en PostgreSQL 15 : `COPY`, `INSERT … ON CONFLICT`, `MERGE`, index partiels et couvrants,
`REFRESH … CONCURRENTLY`, `pg_stat_statements`, `auto_explain`.

- **Ingestion en une passe** : `COPY FROM STDIN` dans une table de staging `UNLOGGED` sans index,
  puis une seule instruction ensembliste `INSERT … SELECT … FROM staging ON CONFLICT (clé) DO UPDATE`
  par lot borné, et `ANALYZE` après le chargement. Créer les index après un chargement initial plutôt
  que de les maintenir ligne à ligne. Dédupliquer le staging avant l'upsert : `ON CONFLICT DO UPDATE`
  échoue si une même ligne cible est touchée deux fois par l'instruction. Une table `UNLOGGED` est
  vidée après un crash : la reprise repart de la source, ou d'un staging journalisé si le staging doit
  survivre. ([PG 15 §14.4](https://www.postgresql.org/docs/15/populate.html) : COPY plus rapide
  qu'INSERT, index après chargement, ANALYZE ; [COPY](https://www.postgresql.org/docs/15/sql-copy.html) ;
  [INSERT](https://www.postgresql.org/docs/15/sql-insert.html) ;
  [CREATE TABLE](https://www.postgresql.org/docs/15/sql-createtable.html) ;
  [psycopg 3 COPY](https://www.psycopg.org/psycopg3/docs/basic/copy.html))
- **Lots bornés et idempotence** : checkpoint (`dernier_id`) validé dans la même transaction que le lot ;
  clé métier `UNIQUE` + `ON CONFLICT` rend le rejeu sûr. `COPY` lit un flux ; ne jamais constituer une
  liste Python de tout le jeu. `MERGE` combine insert/update/delete dans une instruction ; en 15 il
  n'a pas de `RETURNING` et la doc renvoie vers `ON CONFLICT` sous inserts concurrents.
  ([MERGE PG 15](https://www.postgresql.org/docs/15/sql-merge.html))
- **Mises à jour massives sans OOM** : traiter par lots bornés par clé, une transaction courte par lot
  (`UPDATE … FROM staging` ou `WHERE id > dernier ORDER BY id LIMIT n`). Côté Python, `COPY` en flux
  ou curseur nommé / `AsyncServerCursor` ; SQLAlchemy `yield_per` et `stream_results`, jamais
  d'hydratation de millions d'objets ORM ni `.all()` sur un gros résultat. Un trigger synchrone ou un
  index sur une colonne modifiée coûte cher (HOT exige qu'aucune colonne indexée ne change).
- **Vues matérialisées** : `REFRESH MATERIALIZED VIEW` recalcule toute la vue ; `CONCURRENTLY` évite
  de bloquer les lectures mais exige un index `UNIQUE` sur colonnes pures sans `WHERE`, ne fait qu'un
  refresh à la fois et ne gagne qu'avec peu de changements. Préférer des tables de synthèse
  incrémentales (deltas par période ou clé) plutôt qu'un refresh complet. `pg_ivm` (PG 13-19) maintient
  par triggers synchrones, plus lent à l'écriture et limité (pas de fenêtres, `HAVING`, `ORDER BY`,
  tables partitionnées) : à éviter sous gros imports.
  ([REFRESH MV](https://www.postgresql.org/docs/15/sql-refreshmaterializedview.html) ; [pg_ivm](https://github.com/sraoss/pg_ivm))
- **Reprise et exécution hors requête HTTP** : pas de gros import dans `BackgroundTasks` ; job durable
  ou table de jobs + `FOR UPDATE SKIP LOCKED`, voire `pgmq` (PG 15-18) ; outbox transactionnelle pour
  les événements. Le consommateur reste idempotent. ([pgmq](https://github.com/pgmq/pgmq))
- **Diagnostic** : `pg_stat_statements` pour classer les requêtes, `auto_explain` pour les plans réels,
  `pg_stat_progress_copy` pour suivre un `COPY`. `pg_stat_io` n'existe qu'à partir de PG 16 : en 15,
  utiliser `pg_statio_user_tables` et `EXPLAIN (ANALYZE, BUFFERS)`. Un trigger ou un index sur une
  colonne modifiée est le premier suspect d'un upsert lent.
- **PostgreSQL 15.18-15.20** : appliquer 15.19 (2026-08-13, correctifs de sécurité dont exécution de
  code arbitraire) et 15.20 (2026-11-12, corruptions d'index : VACUUM GIN multi-passes, déduplication
  btree `bpchar`, GiST `gist_trgm_ops`), puis `REINDEX` des index `btree` sur `bpchar` (colonnes sans
  longueur imposée ; `CHAR(n)` non concerné) et GiST `gist_trgm_ops`, et des index GIN en cas de
  soupçon ; la branche 15 est supportée jusqu'au 2027-11-11. Les mises à jour majeures
  n'effacent ni les passes multiples, ni le N+1, ni le chargement en RAM : PG 17 ajoute
  `COPY … ON_ERROR ignore` et `MERGE … RETURNING` ; PG 18 `REJECT_LIMIT`, l'I/O asynchrone, le skip
  scan B-tree, `uuidv7()`, les colonnes générées virtuelles ; PG 19 `REPACK (CONCURRENTLY)`,
  `pg_plan_advice` et `COPY` SIMD. ([15.19](https://www.postgresql.org/docs/15/release-15-19.html) ;
  [15.20](https://www.postgresql.org/docs/15/release-15-20.html) ;
  [versioning](https://www.postgresql.org/support/versioning/) ;
  [PG 17](https://www.postgresql.org/docs/17/release-17.html) ;
  [PG 18](https://www.postgresql.org/docs/18/release-18.html) ;
  [PG 19](https://www.postgresql.org/docs/19/release-19.html))

**Banc local synthétique du 2026-12-23 (PostgreSQL 15.20)** — 100 000 lignes dont 20 000 déjà
présentes, 3 runs par variante, médiane ; table cible avec clé primaire et index `(status, updated_at)`,
staging `UNLOGGED` sans index ; variante A : un `execute` Python par ligne dans une transaction ;
variante B : `COPY` en flux vers staging puis `INSERT … ON CONFLICT` par lots de 50 000 avec checkpoint,
`ANALYZE` à la fin ; client `psycopg 3.3.2` sur TCP loopback, image `postgres:15.20`.

| Mesure | A : ligne par ligne | B : COPY + staging + lots |
| :--- | ---: | ---: |
| Durée totale | 43,477 s | 1,236 s |
| Pic RSS Python | 37 708 Ko | 37 964 Ko |
| WAL généré | 36 650 256 o | 36 632 864 o |
| Instructions SQL | 100 001 | 9 |
| Empreinte finale (`md5(string_agg(…) ORDER BY id)`) | `2c69f9a5d706dfc0fc6a0c54ad165f42` | identique |

Rapport : **35,2×** plus rapide. Le WAL est quasi égal (mêmes lignes modifiées) : interprétation non
isolée par ce banc, qui change plusieurs facteurs à la fois — le gain viendrait surtout des
allers-retours et de l'exécution ligne par ligne, pas de la durabilité. Rejeu complet de B sur table déjà remplie :
1,616 s, même empreinte. Une version de B qui stockait le lot de 50 000 lignes dans une liste Python
avant `COPY` a plafonné à ~96 000 Ko de RSS contre ~38 000 Ko en écrivant le flux directement dans
`COPY`. Limites : banc synthétique, pas les données d'un projet réel ; non testés : `kill -9`, volume
doublé, triggers, vues matérialisées, pages filtrées.

## 5. Skills tiers pour agents (évaluation ADR 0003)

Méthode : listings exhaustifs via l'API GitHub (`contents/`) le 2026-12-10 — un résultat négatif
vérifié, pas une impression.

| Source | Contenu DB trouvé | Licence | Verdict |
| :--- | :--- | :--- | :--- |
| [trailofbits/skills](https://github.com/trailofbits/skills) (50 plugins, `pushed_at` 2026-12-10) | Aucun skill Postgres/Drizzle/migration (audit/sécurité uniquement) | CC-BY-SA-4.0 (via API) | **Non** — hors sujet, et licence copyleft incompatible avec un vendoring simple |
| [getsentry/skills](https://github.com/getsentry/skills) (~30 skills, `pushed_at` 2026-12-09) | Aucun (dont `django-perf-review`, pas de PG/Drizzle) | Apache-2.0 | **Non** — rien à prendre pour ce besoin |
| [anthropics/skills](https://github.com/anthropics/skills) (19 skills) | Aucun (pdf/docx/mcp-builder/skill-creator…) | **non portée au niveau dépôt** (champ licence `null` via API ; licences par skill possibles, non vérifiées une à une) | **Non** — hors sujet + licence de dépôt indéterminée |
| [mattpocock/skills](https://github.com/mattpocock/skills) (arborescence niveau 1 relue) | Aucun skill nommé postgres/drizzle/database/migration au niveau 1 | MIT | **Non en l'état** — pas de candidat dédié visible |
| **Skill officiel Drizzle** (`drizzle-kit skills`, révision 15) | Migrations `generate/push/pull/up`, hints, gestion d'erreurs, contrôle de fraîcheur | **Apache-2.0** (vérifié via API GitHub le 2026-12-10 : repo `drizzle-team/drizzle-orm`, `SKILL.md` branche `beta` sha `9fed3ee7…` ; tip de branche `beta` du 2026-12-04 (`fc08ea0…`), dernier commit touchant `SKILL.md` le 2026-10-15) ([doc](https://orm.drizzle.team/docs/drizzle-kit-skills) ; [SKILL.md](https://github.com/drizzle-team/drizzle-orm/blob/beta/drizzle-kit/skills/drizzle/SKILL.md)) | **Seul candidat pertinent** — mais distribué par installation (`drizzle-kit skills`), pas par copie : vendorisation ADR 0003 à cadrer (copier le fichier à SHA figé, licence comprise, diff relu ; ne jamais lancer l'installateur de l'éditeur dans le kit) |

Hors champ vérifié non exploré : contenu niveau 2 de `mattpocock/skills` (`engineering/*`, `misc/*`),
`cursor/plugins` (pstack), registres `vercel-labs/agent-skills`, `supabase/skills`, Neon, Upstash.
Conclusion pour la section 6 : le besoin « agent qui migre du PG sans bloquer la prod » n'est couvert
par **aucun** skill tiers actuel ; le choix réel est skill maison + squawk mécanique, avec le
skill Drizzle officiel en source d'inspiration vendorisée seulement si Drizzle est retenu côté TS.

## 6. Traduction concrète pour `agent-kit` (arbitrage humain requis)

Ce spike ne crée ni règle ni skill. Voici la proposition, classée par niveau de mécanisation
(échelle du kit : impossible → CI → skill → humain).

### 6.1 Garde-fou mécanique (`just guard` / CI / linter de migrations)

1. **canary squawk** : appliquer le linter au diff SQL des `migrations/` (et fichiers générés Drizzle)
   dans le `just check` des projets qui ont un `storage/`, épinglé par version — même mécanique que
   les canaries de templates existants. Règles cœur : index concurrent, `NOT VALID`, timeouts en
   session, interdiction `DROP COLUMN`/renommage dans la même migration qu'un ajout,
   `CREATE INDEX CONCURRENTLY` **interdit dans un bloc de transaction** (il ne s'exécute qu'hors transaction).
2. **recette N-1** (section 3.4) ajoutée au `stack.just` des stacks concernées, derrière un marqueur
   projet (comme STD-037 `live`) : rouge si la migration casse N-1.
3. **refus lint** : type `FLOAT`/`DOUBLE` pour un montant, `TIMESTAMP` sans fuseau, `SERIAL` neuf,
   `VARCHAR(n)` sans justification en commentaire — via les linters SQL des stacks quand ils
   existent, sinon par squawk + review (à trancher : ces quatre règles sont-elles assez stables pour
   être mécaniques, ou restent-elles en STD simples ?)

### 6.2 Candidats `STD-xxx` dans `CODING_STANDARDS.md` (numérotation libre à partir de STD-045 ;
si une rubrique dédiée « Bases de données » est créée à l'arbitrage, STD-050→054 préserverait la
numérotation par dizaine — 040 = « Sécurité de base »)

- **STD-045** — Tout invariant métier « toujours vrai » existe aussi en contrainte DB
  (`NOT NULL`/`UNIQUE`/`FK`/`CHECK`) ; l'applicatif échoue tôt, la base garantit. Les clés étrangères
  sans index sur la colonne référençante se justifient ou s'indexent.
- **STD-046** — Migrations en expand & contract : jamais de changement de contrat destructif dans
  la même release que son usage (parent : STD-024) ; `contract` seulement quand N-1 a disparu.
  Opérations `AccessExclusiveLock` sur table chaude proscrites en ligne ; `CREATE INDEX`
  concurrent, contraintes `NOT VALID` + `VALIDATE`, timeouts par session. Frontière STD-000 :
  STD-046 énonce l'invariant ; son application mécanique est le canary squawk de §6.1 (point 1),
  pas une relecture humaine duplicative.
- **STD-047** — Types par défaut : `TIMESTAMPTZ`, `NUMERIC` pour les montants, `TEXT`, `BOOLEAN`
  natif ; `JSONB` seulement en donnée atomique bornée, validé par schéma au décodage (STD-011),
  jamais interrogé en profondeur sans expression indexée.
- **STD-048** — Requêtes : pagination keyset sur les listes croissantes (pas d'`OFFSET` non borné),
  pas de N+1 (chargement explicite testé par compteur de requêtes, STD-037), `EXPLAIN (ANALYZE,
  BUFFERS)` joint à toute PR qui ajoute une requête sur table chaude.
- **STD-049** — Clés primaires : choix explicite par table (`BIGINT IDENTITY` interne vs `uuidv7()`
  exposé/triable), consigné dans la spec du projet ; une clé qui fuit le temps de création sur une
  ressource publique se justifie. (Alternative : laisser ce point à `/grill-me` seul — à arbitrer.)

### 6.3 Reste dans `/init-project` et `/grill-me` (décisions par projet, jamais par défaut global)

- Moteur (arbre 1.3), version PG cible (19 vs 18 selon l'hébergeur), topologie d'instances.
- Couche d'accès (Drizzle vs Kysely ; SQLAlchemy+Alembic vs psycopg 3) et son module propriétaire.
- Stratégie de clé primaire par table, politique `JSONB` (quels documents, quelle taille max),
  backup/restore et DR (Litestream ou `pg_dump`/PITR), pooling (PgBouncer ou pool du driver).
- Extensions autorisées (`pgvector` : licence permissive type PostgreSQL vérifiée le 2026-12-10 ; borne de version à confirmer au cas par cas).

### 6.4 Skill

Skill maison candidat **`databases`** (à créer après arbitrage) : arbre moteur, checklist
expand & contract, lecture `EXPLAIN`, recette N-1, anti-patterns (§2–4). Source d'inspiration
secondaire : le skill officiel Drizzle **uniquement** si Drizzle est la couche TS retenue —
vendorisé à SHA figé (ADR 0003), jamais installé par `drizzle-kit skills` dans un run. Rien à
vendoriser depuis trailofbits/getsentry/anthropics/mattpocock pour ce sujet au 2026-12-10.

### 6.5 Tickets de suite proposés (non créés)

1. `feat(standards): STD-045 à STD-049 bases OLTP + renvoi depuis STD-011/024/025` — après arbitrage 6.2/6.3.
2. `feat(project-base): canary squawk sur les migrations (CI épinglée, faux jeton SQL bloquant)` — preuve par canary comme #111 pour les secrets.
3. `feat(stacks): recette check-migrations (N-1 restauré + migration + suite de contrat storage/)` — section 3.4, par stack qui adopte une couche DB.
4. `feat(skills): skill maison databases` — contenu 6.4, créé seulement si l'arbitrage retient un skill plutôt que les seules STD + squawk.
5. `feat(init-project): questions moteur/clé/JSONB/backup dans le runbook` — section 6.3, dans `/init-project` et le gabarit de spec.

## 7. Sources datées

| Source | Date | Ce qu'elle établit |
| :--- | :--- | :--- |
| [PostgreSQL 18 Released](https://www.postgresql.org/about/news/postgresql-18-released-3142/) | 2025-09-25 | GA PG 18 : AIO, `uuidv7()`, skip scan, colonnes générées VIRTUAL, contraintes temporelles `WITHOUT OVERLAPS`. |
| [PostgreSQL 19 Released](https://www.postgresql.org/about/news/postgresql-19-released-3449/) | 2026-11-19 | GA PG 19 : `REPACK (CONCURRENTLY)`, `pg_plan_advice`/`pg_stash_advice`. |
| [Release 18](https://www.postgresql.org/docs/18/release-18.html) / [Release 19](https://www.postgresql.org/docs/19/release-19.html) | 2025-09-25 / 2026-11-19 | Notes de version détaillées (attribution correcte des fonctions). |
| [Fonctions UUID](https://www.postgresql.org/docs/current/functions-uuid.html) ; [colonnes identité](https://www.postgresql.org/docs/current/ddl-identity-columns.html) | consulté 2026-12-10 | `uuidv7()` bornes et extraction ; identité ≠ unicité. |
| [Types numériques](https://www.postgresql.org/docs/current/datatype-numeric.html) ; [datetime](https://www.postgresql.org/docs/current/datatype-datetime.html) ; [caractère](https://www.postgresql.org/docs/current/datatype-character.html) ; [JSON](https://www.postgresql.org/docs/current/datatype-json.html) | consulté 2026-12-10 | `NUMERIC` vs IEEE, `TIMESTAMPTZ`, `TEXT` vs `varchar(n)`, `jsonb` atomique/indexable. |
| [DDL constraints](https://www.postgresql.org/docs/current/ddl-constraints.html) | consulté 2026-12-10 | Contraintes = contrôle effectif ; `CHECK` et `NULL` ; FK sans index auto. |
| [Verrous table](https://www.postgresql.org/docs/current/explicit-locking.html) ; [ALTER TABLE](https://www.postgresql.org/docs/current/sql-altertable.html) ; [CREATE INDEX](https://www.postgresql.org/docs/current/sql-createindex.html) | consulté 2026-12-10 | `AccessExclusiveLock`, réécritures, `NOT VALID`/`USING INDEX`, `CONCURRENTLY` hors transaction, index `INVALID`. |
| [Runtime config client](https://www.postgresql.org/docs/current/runtime-config-client.html) §19.11.1 | consulté 2026-12-10 | `lock_timeout` / `statement_timeout` par session. |
| [EXPLAIN](https://www.postgresql.org/docs/current/sql-explain.html) ; [guide](https://www.postgresql.org/docs/current/using-explain.html) ; [LIMIT](https://www.postgresql.org/docs/current/queries-limit.html) | consulté 2026-12-10 | Plans réels et buffers ; coût de l'`OFFSET`. |
| [Index partiels](https://www.postgresql.org/docs/current/indexes-partial.html) ; [index-only scans](https://www.postgresql.org/docs/current/indexes-index-only-scans.html) | consulté 2026-12-10 | Prédicats implications ; `INCLUDE` couvrant. |
| [pg_trgm](https://www.postgresql.org/docs/18/pgtrgm.html) ; [pgvector](https://github.com/pgvector/pgvector) | consulté 2026-12-10 | Contrib core vs extension externe (licence permissive type PostgreSQL, LICENSE lu le 2026-12-10 ; borne haute non confirmée). |
| [WAL SQLite](https://www.sqlite.org/wal.html) ; [copyright](https://www.sqlite.org/copyright.html) ; [WASM](https://sqlite.org/wasm/doc/tip/api-oo1.md) | consulté 2026-12-10 | Mono-écrivain, même hôte ; domaine public ; WASM/OPFS. |
| [Litestream](https://litestream.io/how-it-works) + [alternatives](https://litestream.io/alternatives) ; [libSQL](https://github.com/tursodatabase/libsql) | consulté 2026-12-10 | DR async ≠ HA ; libSQL MIT fork de SQLite. |
| [Drizzle : kit/migrations](https://orm.drizzle.team/docs/kit-overview) ; [requêtes relationnelles](https://orm.drizzle.team/docs/rqb) ; [perf](https://orm.drizzle.team/docs/perf-queries) | consulté 2026-12-10 | Schéma-d'abord, SQL versionné, une requête par `findMany`. |
| [Kysely vs Drizzle](https://www.kysely.dev/docs/comparisons/kysely-vs-drizzle) ; [migrations](https://www.kysely.dev/docs/migrations) | consulté 2026-12-10 | Builder typé ≠ ORM ; migrations TS `up`/`down`. |
| Registres PyPI/npm : [SQLAlchemy](https://pypi.org/pypi/SQLAlchemy/json) (2.1.0 le 2026-09-24, 2.1.10 le 2026-12-04), [kysely](https://registry.npmjs.org/kysely) (0.29.9 le 2026-11-12 ; 0.30.0-beta.3 le 2026-12-05), [drizzle-orm](https://registry.npmjs.org/drizzle-orm) (`latest` 0.45.4 le 2026-10-08) | consulté 2026-12-10 | Dates de version des couches d'accès (§1.4). |
| [SQLAlchemy 2.0](https://docs.sqlalchemy.org/en/20/orm/queryguide/relationships.html) ; [Alembic](https://github.com/sqlalchemy/alembic/blob/main/README.rst) ; [psycopg](https://github.com/psycopg/psycopg) ; [asyncpg](https://github.com/MagicStack/asyncpg/blob/master/LICENSE) | consulté 2026-12-10 | `selectinload`/`joinedload`/`raiseload` ; licences MIT/LGPL-3.0/Apache-2.0. |
| [PgBouncer](https://www.pgbouncer.org/usage.html) ; [config](https://www.pgbouncer.org/config.html) | consulté 2026-12-10 | Modes session/transaction/statement. |
| [Squawk : règles](https://squawkhq.com/docs/rules) ; [repo](https://github.com/sbdchd/squawk) | consulté 2026-12-10 | Linter migrations PG, Apache-2.0 + MIT. |
| [ParallelChange (Fowler)](https://martinfowler.com/bliki/ParallelChange.html) | consulté 2026-12-10 | Motif expand & contract (interface, pas DDL PG). |
| [Testcontainers Postgres](https://testcontainers.com/modules/postgresql/) | consulté 2026-12-10 | Conteneur PG éphémère pour la recette N-1 proposée. |
| Skill Drizzle officiel : [doc](https://orm.drizzle.team/docs/drizzle-kit-skills), [SKILL.md beta](https://github.com/drizzle-team/drizzle-orm/blob/beta/drizzle-kit/skills/drizzle/SKILL.md) | consulté/vérifié 2026-12-10 (API GitHub : Apache-2.0, sha `9fed3ee7…`, tip beta 2026-12-04, dernier commit `SKILL.md` 2026-10-15) | Seul candidat tiers pertinent ; vendorisation à cadrer (ADR 0003). |
| Listings API : [trailofbits/skills](https://github.com/trailofbits/skills), [getsentry/skills](https://github.com/getsentry/skills), [anthropics/skills](https://github.com/anthropics/skills), [mattpocock/skills](https://github.com/mattpocock/skills) | consulté 2026-12-10 | Résultat négatif vérifié : aucun skill PG/Drizzle/migration (licences : CC-BY-SA-4.0 / Apache-2.0 / non portée au niveau dépôt / MIT). |
| [PG 15 §14.4 Populating](https://www.postgresql.org/docs/15/populate.html) ; [COPY](https://www.postgresql.org/docs/15/sql-copy.html) ; [INSERT](https://www.postgresql.org/docs/15/sql-insert.html) ; [MERGE](https://www.postgresql.org/docs/15/sql-merge.html) ; [CREATE TABLE](https://www.postgresql.org/docs/15/sql-createtable.html) ; [REFRESH MV](https://www.postgresql.org/docs/15/sql-refreshmaterializedview.html) | consulté 2026-12-23 | COPY plus rapide qu'INSERT, index après chargement, ANALYZE ; staging `UNLOGGED` ; upsert et limites de `MERGE` en 15 ; refresh complet et exigences de `CONCURRENTLY`. |
| [Release 15.19](https://www.postgresql.org/docs/15/release-15-19.html) / [Release 15.20](https://www.postgresql.org/docs/15/release-15-20.html) / [versioning](https://www.postgresql.org/support/versioning/) | 2026-08-13 / 2026-11-12 / consulté 2026-12-23 | Correctifs de sécurité et corruptions d'index ; `REINDEX` ciblés ; 15.20 mineure courante, fin de support 2027-11-11. |
| [PG 17](https://www.postgresql.org/docs/17/release-17.html) / [PG 18](https://www.postgresql.org/docs/18/release-18.html) / [PG 19](https://www.postgresql.org/docs/19/release-19.html) | consulté 2026-12-23 | `COPY … ON_ERROR ignore` et `MERGE … RETURNING` (17) ; `REJECT_LIMIT`, AIO, skip scan, `uuidv7()`, colonnes virtuelles (18) ; `REPACK (CONCURRENTLY)`, `pg_plan_advice`, `COPY` SIMD (19). |
| [psycopg 3 COPY](https://www.psycopg.org/psycopg3/docs/basic/copy.html) ; [pg_ivm](https://github.com/sraoss/pg_ivm) ; [pgmq](https://github.com/pgmq/pgmq) ; [pg_stat_statements](https://www.postgresql.org/docs/15/pgstatstatements.html) ; [auto_explain](https://www.postgresql.org/docs/15/auto-explain.html) | consulté 2026-12-23 | `COPY` en flux ; maintenance incrémentale par triggers PG 13-19 et limitations ; pgmq PG 15-18 ; classement et capture des plans. |

## 8. Limites de ce spike

- Aucune mesure sur un projet réel : le banc local synthétique du 2026-12-23 (§4.1) ne couvre que
  COPY/staging/upsert sur une table de test ; les affirmations de localité d'index (`uuidv7` vs
  `bigint`) et d'équivalence `TEXT`/`varchar(n)` en volume restent **non vérifiées** et ne doivent
  pas être citées comme établies. `kill -9`, les triggers et les vues matérialisées ne sont pas
  couverts par ce banc.
- Compatibilité haute de `pgvector` non confirmée verbatim (README : « Postgres 15+ ») ; nombre exact de règles squawk non vérifié à la source
  le 2026-12-10.
- Expand & contract et le protocole N-1/CI (§3.1, §3.4) sont des propositions du kit dérivées de
  motifs et de STD-024/037, pas des prescriptions des documentations primaires.
- Niveau 2 de `mattpocock/skills`, `cursor/plugins` (pstack) et registres annexes non explorés (§5).
