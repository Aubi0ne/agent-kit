# Coding Standards transverses

Règles citables en review (`STD-xxx`). Un finding sans règle citée (ici, `AGENTS.md#…` local,
`INV-xx` de `docs/ARCHITECTURE.md`, ou `AC-n` du ticket) n'est pas un finding.
L'`AGENTS.md` local d'un projet prime en cas de contradiction.

- **STD-000** — Ce qu'un outil peut vérifier (format, imports, types, complexité, règle de lint)
  vit dans la config du projet, pas ici. Une règle d'ici qui devient vérifiable migre vers le
  linter (c'est le rôle de `weekly-retro`). Les numéros ne sont jamais réattribués. Quand une
  correction revient, la règle, son canary et la correction des instances existantes arrivent dans
  le même changement (`just guardrail-mine` repère les récurrences).

## Sévérités
| Sévérité | Définition | Effet |
| :--- | :--- | :--- |
| `blocker` | Bug, faille, perte/corruption de données, contrat cassé, critère `AC-n` non satisfait, ou règle marquée ⛔. | Bloque la PR ; boucle de correction. |
| `warning` | Dette réelle qui rendra un futur changement risqué. | Listé au gate humain. |
| `nit` | Préférence. À éviter : si ça compte, en faire une règle de lint. | Listé au gate humain. |

## Classes de bugs (`bugClass`)
`logic` · `error-handling` · `boundary` · `contract` · `data-integrity` · `concurrency` ·
`security` · `test-gap` · `spec-drift` · `performance` · `maintainability` · `design`
(liste fermée, validée par le schéma de `.t3/workflows/lib/schemas.ts`). `design` est réservé à la
passe de revue de design sur captures (`DR-n`), jamais à un goût personnel.

## Clarté
- **STD-001** — Un nom dit ce que la chose est ou fait, dans le langage du domaine. Pas de
  `data`, `info`, `handle`, `manager`, `utils`, `helper` sans qualificatif métier.
- **STD-002** — Une fonction fait une chose, à un seul niveau d'abstraction. Un nom qui appelle
  « et » signale deux fonctions.
- **STD-003** — Pas de code mort, commenté ou spéculatif : aucun paramètre, flag, branche ou
  abstraction sans appelant réel aujourd'hui (YAGNI).
- **STD-004** — Un commentaire explique le pourquoi (contrainte, décision, piège), jamais le quoi.
- **STD-005** — Pas de valeur magique : constante nommée ou configuration.
- **STD-006** — Un fichier trop long pour être lu d'un trait (≈ 5 000 tokens) se découpe le long d'un
  seam, pas arbitrairement.

## Gestion d'erreurs
- **STD-010** ⛔ — Aucune erreur avalée : chaque `catch` traite, enrichit et relance, ou convertit
  en résultat typé. Logger puis continuer dans un état incohérent est un blocker. Une lecture en
  échec (CLI, API, fichier, git) ne se convertit jamais en valeur vide qu'un consommateur ne
  distingue pas d'un résultat vide légitime (`[]`, `false`, `undefined`, date de secours). La
  fonction rend un résultat typé (`ok` / `absent` / `error`) ou remonte une raison dans le rapport
  du step. Une décision (alerte, claim, reaper, verdict de check) ne se prend jamais sur une lecture
  en échec. Le relecteur vérifie chaque nouveau consommateur d'une lecture existante.
- **STD-011** ⛔ — Toute entrée externe (HTTP, CLI, fichier, env, file de messages, sortie de LLM)
  est validée par un schéma au point d'entrée ; à l'intérieur, on fait confiance aux types. Tout
  payload sérialisé ou polymorphe relu depuis le stockage (colonne JSON, cache, file) est validé
  par un vrai schéma au moment du décodage : jamais par un `as` ni par un validateur opaque
  (prédicat maison, `z.custom`), qui ne prouvent rien sur la forme réelle.
- **STD-012** — Les erreurs attendues (métier) sont des valeurs typées ; les exceptions sont
  réservées à l'imprévu.
- **STD-013** — Une erreur porte un code stable lisible par la machine (`not_found`) et un message
  pour l'humain : ce qui a échoué, avec quelle entrée (sans secret), et quoi faire.
- **STD-014** ⛔ — Toute ressource acquise est libérée sur tous les chemins (`finally`, `using`,
  `defer`, scope).

## Frontières de modules
- **STD-020** ⛔ — Le sens des dépendances de `docs/ARCHITECTURE.md` est respecté ; un import
  interdit est un blocker.
- **STD-021** — La logique métier est pure : I/O, horloge, aléa et env sont injectés.
- **STD-022** — Un module expose une interface étroite et profonde ; on n'exporte pas un détail
  interne pour pouvoir le tester.
- **STD-023** — Une règle métier vit à un seul endroit ; pas de duplication de logique.
- **STD-024** ⛔ — Un contrat public (API, schéma de DB, format de fichier, événement) change de
  façon rétro-compatible, ou avec sa migration dans la même PR.
- **STD-025** — Chaque global ou lib sensible (env, horloge, base, lib UI) a un seul module
  propriétaire, listé dans `docs/ARCHITECTURE.md` ; les autres passent par lui.
- **STD-026** — Les modules se découpent par domaine, jamais par couche technique ; aucun fichier ne
  fait que ré-exporter un autre module. Les profils TS refusent mécaniquement tout `export *`
  (`oxc/no-barrel-file`, seuil 0, `export type *` et fichiers mixtes compris) ; le ré-export
  nommé (`export { x } from`) reste à la review, car c'est aussi la forme du point d'entrée
  `index.ts` d'un module.

## Documentation
- **STD-027** ⛔ — Un diff qui contredit factuellement une doc vivante (`docs/ARCHITECTURE.md`,
  `docs/features/*.md`, `AGENTS.md`) la met à jour dans le même diff, en citant l'`AC-n` du ticket
  qui change le contrat. Seule une **contradiction** avec le comportement livré est un finding
  (`bugClass` : `spec-drift`) ; une doc simplement absente ou périmée hors du périmètre du ticket
  n'en est pas un.

## Testabilité
- **STD-030** ⛔ — Tout changement de comportement arrive avec un test qui échouait avant (TDD),
  écrit contre l'interface publique.
- **STD-031** — Un test vérifie un comportement, pas une implémentation : pas d'assertion sur des
  appels internes ; doubles de test seulement aux frontières qu'on ne possède pas, et alors le fake
  unique de STD-037 plutôt qu'un mock local.
- **STD-032** ⛔ — Tests déterministes : pas de `sleep`, d'horloge réelle, d'ordre implicite ni de
  réseau non simulé. Les profils TS le mécanisent : `kit/no-real-time-wait-in-tests` (pas de
  `setTimeout`/`setInterval` dans `*.test.*`/`*.spec.*`), `kit/no-test-timeout-or-unreasoned-skip`
  (pas de `retry`/`timeout` par test), `retry: 0` dans `vitest.config.ts` ; toute suppression inline
  nomme sa raison via `kit/require-suppression-reason` (STD-034).
- **STD-033** — Un bug corrigé laisse un test de régression nommé d'après le symptôme.
- **STD-034** ⛔ — Une assertion existante n'est jamais affaiblie pour faire passer un test :
  prédicat élargi (`toEqual(42)` → `toBeDefined()`/`toBeTruthy()`), erreur attendue sans son type ou
  son message (`toThrow(NotFound)` → `toThrow()`), cas retiré d'un `it.each`/`parametrize`,
  tolérance numérique élargie, snapshot régénéré sans que le ticket change ce comportement. Un
  changement de spec se cite (`AC-n`) dans le message du commit qui modifie l'assertion. La règle 9
  de `just guard` refuse mécaniquement un retrait net d'assertion (tests, `e2e/`) ou une ligne de
  `## Preuves` d'une carte `docs/features/*.md` ; un affaiblissement sans retrait (`toBe(3)` →
  `toBeGreaterThan(0)`) reste à la review.
- **STD-035** — Un test est nommé par le comportement observé (« une réponse rejoint le fil
  parent »), pas par la fonction ; il montre tout son setup, sans hooks partagés.
- **STD-036** — Un état impossible à créer par l'interface s'obtient par une fabrique de test du
  projet, jamais en écrivant directement dans le stockage.
- **STD-037** — Fake vérifié : au plus un fake par service externe, rangé à côté de son adaptateur
  propriétaire (STD-025). Une même suite de contrat tourne contre le fake (dans `just check`) et
  contre le vrai service ou sa sandbox quand il en existe une (projet/marqueur `live`, lancé à la
  main ou en CI planifiée). Le test réel est choisi par le runner, jamais sauté par `skipIf`.
- **STD-038** — Un test peut échouer pour une raison métier. Pas de test sans conséquence (vérifie
  qu'un argument est transmis ou qu'un format existe), redondant (même comportement au même seam
  qu'un test existant), sur-mocké (ce qui est vérifié est le comportement du double) ou de
  couverture artificielle (exécute du code sans en vérifier l'effet). `bugClass` : `test-gap`.
- **STD-039** — Une logique métier pure (STD-021) qui porte un invariant (aller-retour, idempotence,
  conservation, ordre, « ne plante jamais ») le prouve par un test de propriété (fast-check,
  Hypothesis) à graine reproductible ; les exemples restent pour documenter les cas nommés.

## Sécurité de base
- **STD-040** ⛔ — Aucun secret dans le code, les tests, les logs ou les messages d'erreur ;
  configuration par variables d'environnement, `.env.example` à jour. Un secret ou un jeton à
  usage unique n'est jamais stocké en clair dans un stockage intermédiaire ou éphémère (table de
  challenges, payload sérialisé, cache, file) : on n'y stocke que son empreinte. Tout `userinfo`
  d'URL (`https://user:token@…`) est masqué avant affichage.
- **STD-041** ⛔ — Entrée non fiable ⇒ requêtes paramétrées, échappement à la sortie, jamais de
  commande shell construite par concaténation, chemins canonisés et confinés.
- **STD-042** ⛔ — L'autorisation est vérifiée côté serveur à chaque accès à une ressource, pas
  seulement l'authentification.
- **STD-043** — Toute dépendance ajoutée est justifiée dans la PR (besoin, maintenance, licence) ;
  pas de dépendance pour moins de ~20 lignes de code.
- **STD-044** ⛔ — Bases de données et services internes ne sont jamais exposés publiquement :
  écoute sur loopback ou réseau privé, accès public uniquement via une couche authentifiée.
