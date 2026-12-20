# Merge autonome borné et veille des nouveautés

**Statut :** validé le 2026-12-19
**Portée :** contrat `harness.json` (`pr.merge`), décision et planificateur de suivi, nouvelle tâche
`auto-merge`, journal `after-merge`, notifications ntfy, CLI `just whats-new`, ADR 0035, docs et
templates qui énoncent « le merge reste humain »
**Décisions liées :** ADR 0012 (gate PR réglable), 0016 (rayon d'impact fermé), 0020 (PR d'abord),
0025 (un run n'attend jamais l'humain), 0029 (`refresh` remplace la merge queue) ; ADR 0035 à créer ;
avis d'Opus et d'Orchestrator Neon du 2026-12-19

---

## Problème

L'opérateur merge à la main toutes les PR ouvertes par les runs, y compris les non critiques (docs,
tests ajoutés, UI sans risque, corrections locales). Le geste est répétitif, et en rafale chaque
merge périme les autres branches : `refresh` répare le retard, mais ne supprime ni le merge ni la
relecture.

Les ADR 0012, 0016, 0025 et 0029 tiennent aujourd'hui le merge comme le seul point humain qui livre :
pas d'auto-merge, et la merge queue GitHub est indisponible sur un dépôt public personnel (0029).
Or `after-merge` se contente de fermer l'issue, retirer `agent:pr-open`, journaliser
`issue/pr/url/date/message` et notifier « mergé, prochain ticket prêt » : le titre, le mode de merge,
le risque et ce qu'il y a à tester n'apparaissent nulle part. Le CHANGELOG n'existe qu'aux releases
et n'est pas un canal d'alerte.

Deux problèmes liés :

1. **Trop de gestes humains inutiles** : une PR prête, verte et sans risque devrait se merger
   seule, sous conditions strictes.
2. **Perte d'information** : si l'humain ne merge plus, il ne lit plus chaque PR. Il faut un canal
   fiable qui dise ce qui a changé et ce qu'il doit tester, sans bruit et sans LLM.

Contraintes supplémentaires :

- le merge reste **par défaut humain** ; un Projet exposé ne doit pas hériter d'un auto-merge
  silencieux ;
- la lecture actuelle des suivis ne conserve que les checks en échec : `pending` ou une liste vide ne
  doivent jamais passer pour verts ;
- `risk.mjs` classe les chemins UI en `low` : auto-merger de l'UI sans preuve visuelle serait un
  angle mort ;
- ne rien écrire dans le dépôt à chaque merge (un commit de CHANGELOG ou de digest relance `refresh`
  et la CI sur les autres PR).

## Solution

Deux chantiers, **la visibilité d'abord**.

**1. Veille des nouveautés.** `after-merge` enrichit le journal des merges (projet, titre, lien, mode
`auto`/`humain`, risque, niveau de preuve, signaux « à tester ») et la notification ntfy (priorité 2).
`just whats-new` croise ce journal et la règle de visibilité de `cliff.toml` pour afficher les
nouveautés depuis le dernier passage, avec une liste « à tester » dérivée sans LLM. Le curseur « vu »
vit hors dépôt. Aucun CHANGELOG n'est commité par PR.

**2. Auto-merge borné.** Opt-in par Projet (`pr.merge: "human" | "shadow" | "auto"`, défaut
`human`, exige `pr.gate: "auto"`). Une décision pure dit si une PR `agent/*` est éligible ; le tick
de `dispatch` démarre au plus une tâche de suivi `auto-merge` par tick, qui revérifie tout à
l'exécution puis fusionne à la tête exacte (`--squash --match-head-commit`) seulement si tout est
encore vert. Sinon rien n'est mergé : la PR attend ou passe à `ready-for-human`. Le mode `shadow`
journalise « aurait auto-mergé » sans effet. Le merge humain reste le défaut et le veto humain
souverain.

## Récits utilisateur

1. En tant qu'opérateur, je veux qu'une PR non critique, prête et verte se merge sans mon geste,
   afin de ne plus faire de la mécanique sur les changements évidents.
2. En tant qu'opérateur, je veux que le merge reste humain par défaut, afin qu'un Projet neuf ou
   exposé ne prenne aucun risque non demandé.
3. En tant qu'opérateur, je veux activer l'auto-merge projet par projet dans `harness.json`, afin
   de choisir où cette délégation s'applique.
4. En tant qu'opérateur, je veux un mode `shadow` qui journalise ce qui aurait été auto-mergé sans
   rien fusionner, afin de calibrer la règle avant de l'activer.
5. En tant qu'opérateur, je veux qu'une PR en brouillon ou portant `## À regarder` ne soit jamais
   auto-mergée, afin qu'une raison humaine reste une porte à sens unique.
6. En tant qu'opérateur, je veux qu'une PR `medium`, `high` ou `unknown` ne soit jamais
   auto-mergée, afin que seul le rayon explicitement réversible (`low`) passe.
7. En tant qu'opérateur, je veux qu'une PR avec levée du guard (`allow-guard-changes`,
   `allow-protected-changes` ou `## Levée de guard`) ne soit jamais auto-mergée, afin que les
   fichiers protégés gardent une validation humaine.
8. En tant qu'opérateur, je veux qu'une preuve `/verify` incomplète, un blocker ouvert ou un
   `/verify` corrigé après échec interdisent l'auto-merge, afin que « vert et prouvé » reste la
   condition.
9. En tant qu'opérateur, je veux que **tous** les checks requis soient lus et exigés en `pass`, avec
   une liste non vide, afin qu'un check `pending`, sauté ou absent ne vaille jamais vert.
10. En tant qu'opérateur, je veux qu'une PR en conflit ou en retard sur sa base attende `rework` ou
    `refresh`, afin que l'auto-merge ne contourne pas la mise à jour mécanique.
11. En tant qu'opérateur, je veux qu'une tête modifiée depuis la review ou par un `rework` ne soit
    pas auto-mergée, afin que seul le code réellement relu et vérifié le soit.
12. En tant qu'opérateur, je veux qu'un diff UI sans captures et revue de design vertes ne soit pas
    auto-mergé, afin que « UI = `low` » ne supprime pas la preuve visuelle.
13. En tant qu'opérateur, je veux qu'un label `no-auto-merge`, un passage en brouillon ou
    `ready-for-human` bloque l'auto-merge, afin que mon veto soit toujours possible.
14. En tant qu'opérateur, je veux que la pause du dispatch et une CI de `main` rouge gèlent
    l'auto-merge, afin qu'un incident global arrête la chaîne.
15. En tant qu'opérateur, je veux au plus un auto-merge par tick et un plafond quotidien, afin
    d'éviter une cascade de merges et de `refresh`.
16. En tant qu'opérateur, je veux que la fusion vise la tête exacte avec `--match-head-commit`, afin
    qu'un push concurrent ne fasse jamais merger un autre code que celui vérifié.
17. En tant qu'opérateur, je veux qu'un échec d'auto-merge escalade une seule fois à un humain, afin
    qu'aucune boucle ne retente indéfiniment.
18. En tant qu'opérateur, je veux que chaque merge (auto ou humain) soit journalisé avec projet,
    titre, lien, mode, risque et signaux « à tester », afin de garder une trace exploitable.
19. En tant qu'opérateur, je veux une notification ntfy informative par merge, avec projet, titre,
    mode, risque et lien cliquable, afin de savoir ce qui vient de livrer sans ouvrir la PR.
20. En tant qu'opérateur, je veux `just whats-new` liste les fonctionnalités et corrections mergées
    depuis mon dernier passage, afin de rester au courant sans relire chaque PR.
21. En tant qu'opérateur, je veux que `just whats-new` me montre une liste « à tester » dérivée
    sans LLM (features/corrections visibles, diff UI, `Non prouvé` non vide), afin de savoir quoi
    vérifier dans l'application.
22. En tant qu'opérateur, je veux exclure docs, refactors, tests et chores de la liste « à tester »,
    afin qu'elle ne devienne pas du bruit.
23. En tant qu'opérateur, je veux un curseur « vu » par projet stocké hors du dépôt, avec `--ack`,
    `--all` et `--json`, afin de ne pas perdre le fil ni polluer Git.
24. En tant qu'opérateur, je veux qu'un journal ou un curseur absents rendent un message clair et
    un code adapté, afin de ne jamais confondre « rien de neuf » et « source illisible ».
25. En tant qu'opérateur, je veux que le CHANGELOG et `release.sh` restent inchangés, afin que
    l'archive des releases ne devienne pas un journal de merges.
26. En tant que mainteneur, je veux une ADR 0035 qui amende les ADR de merge humain, le contrat
    `harness.json` documenté et `just check-contract` fermé sur `pr.merge`, afin que la règle et le
    code ne divergent pas.
27. En tant que mainteneur, je veux que les PR d'implémentation soient couvertes par les tests
    existants (`tests/core.test.ts`, adapters, cartes de feature), afin que chaque condition et
    chaque refus soient prouvés.
28. En tant que mainteneur, je veux que les PR sans issue liée (ratchet, humain) et les PR des
    autres forges restent hors de l'auto-merge MVP, afin de livrer d'abord un périmètre sûr et
    vérifiable.

## Décisions d'implémentation

### Visibilité (phase 1)

- **Journal `after-merge`** : chaque merge journalisé porte en plus `project`, `title`, `url`,
  `mode` (`auto` ou `human`), `risk`, `proofLevel` et des signaux booléens lisibles : changement
  visible au sens de `cliff.toml`, diff UI, `Non prouvé` non vide dans le corps de PR. Les faits de
  risque et de preuve viennent du même parseur que les outcomes ; le mode `auto` vient de la tâche
  `auto-merge` qui a fusionné (sinon `human`). Un champ absent (PR ancienne, corps tronqué) dégrade
  en `unknown`/`false`, jamais en valeur inventée.
- **Notification** : `after-merge` continue à notifier en priorité 2, avec le titre lisible
  (`projet · titre · auto|humain · risque · lien`). La mention du prochain ticket prêt reste. Aucun
  nouveau canal push dans le MVP : la notification par merge est le push, `just whats-new` est le
  pull.
- **`just whats-new`** : lit le journal local et croise les règles de visibilité de `cliff.toml`
  (source unique : `feat`, `fix`, `perf`, `revert`, breaking ; `docs`, `chore`, `test`, `refactor`
  exclus) ; lancé dans un dépôt, complète avec les commits visibles non journalisés
  (`git-cliff --unreleased` ou équivalent local sans réseau). Options : `--project <nom>`,
  `--all`, `--ack`, `--json`. Par défaut : nouveautés non vues depuis le curseur, sans mutation ;
  `--ack` avance le curseur ; `--all` ignore le curseur. Sortie vide → « rien de neuf » explicite.
- **« À tester »** : entrée retenue si (a) changement visible de type feature/fix/perf/revert, ou
  (b) diff UI, ou (c) `Non prouvé` non vide. Chaque ligne cite la raison et le lien PR. Aucun appel
  LLM, aucune heuristique cachée ; le calcul est pur et testé sur fixtures.
- **État hors dépôt** : journal et curseurs restent dans l'état runtime du Home
  (`stateDir()`), jamais suivis par Git ; une perte de curseur réaffiche au pire l'historique
  disponible.
- **Pas de CHANGELOG par PR** : `release.sh`/git-cliff restent l'archive des releases. Rien n'est
  commité dans le dépôt du Projet à chaque merge.

### Contrat et décision (phase 2)

- **`pr.merge`** : valeurs `"human"` (défaut), `"shadow"`, `"auto"`. `shadow` et `auto` exigent
  `pr.gate: "auto"` ; le contrat est refusé par `just check-contract` sinon. Le réglage est lu sur
  la **branche de base**, jamais sur la branche de la PR, comme `pr.gate`.
- **Décision pure** : un module du harness rend `{ decision: "refuse" | "would-merge" | "merge",
  reasons }` à partir de l'état observé (contrat, PR, checks requis complets, risque recalculé sur
  la base courante, preuve, labels). `dispatch` et la tâche `auto-merge` appellent la même fonction :
  aucune règle dans l'adapter.
- **Éligibilité cumulative** :
  1. PR rattachée à une issue `agent:pr-open` (branche `agent/*`) et non brouillon, sans
     `## À regarder`, sans blocker ouvert, sans preuve incomplète ni `/verify` corrigé ;
  2. rayon `low` recalculé sur la base courante (script de la base, tête exacte), jamais `unknown` ;
  3. aucun label de levée de guard et aucune section `## Levée de guard` ;
  4. aucun veto : pas de label `no-auto-merge`, `ready-for-human` ou équivalent ; la PR n'est pas
     passée en brouillon ;
  5. **tous** les checks requis sont lus ; la liste est non vide et chaque check est `pass` (aucun
     `fail`, `pending`, `skipping`) ;
  6. pas de conflit, pas de retard sur la base, pas de `rework` ni de `refresh` actif ou requis sur
     la PR ;
  7. si le diff touche les chemins UI du Projet ou les motifs UI, preuve visuelle complète
     (`shots` + revue de design vertes sur cette tête) ; sinon UI = pas d'auto-merge ;
  8. configuration du Projet en `shadow` ou `auto` et `pr.gate: auto`.
- **Lecture des checks** : la lecture des suivis doit exposer la liste complète des checks requis en
  plus des constats en échec ; le plan `rework`/`refresh` existant garde son comportement, et la
  décision d'auto-merge refuse liste vide ou état autre que `pass`.
- **Mode `shadow`** : la décision est calculée et écrite dans un journal local
  (`would-merge` + raisons), sans lancer de tâche, sans label, sans ntfy et sans écriture forge.
- **Ordre des suivis** : `after-merge` puis `rework`/`conflit`/`refresh` puis `auto-merge`, avant le
  ratchet et tout nouveau ticket. Une PR dont un suivi est actif ou requis n'est pas éligible.

### Exécution (phase 2)

- **Tâche `auto-merge`** : nouveau workflow T3 versionné, démarré par le tick de `dispatch` sous une
  clé d'idempotence (`auto-merge:<PR>:<tête>`). Payload : projet, issue, PR, URL, branche, base,
  tête. La tâche relit l'état de la forge et **revérifie la décision complète** juste avant d'agir :
  configuration sur la base, même tête, checks tous verts, risque `low`, pas de veto, pas de pause,
  CI de `main` verte.
- **Fusion** : `gh pr merge --squash --match-head-commit <tête>` (GitHub seulement dans le MVP). Si
  la tête a bougé, la commande échoue sans merger : escalade, pas de retry automatique. GitLab
  recevra l'équivalent via l'adapter plus tard ; la décision pure reste forge-agnostique.
- **Rythme** : un seul lancement d'auto-merge par tick de `dispatch` (tous Projets confondus), ordre
  déterministe (plus ancienne PR d'abord), plafond quotidien par Projet (5 par défaut, constante
  testée). Après un merge, le tick suivant laisse `refresh` remettre les autres branches à jour.
- **Arrêts** : aucune décision ni tâche si `dispatch` est en pause ou si les checks requis de
  `main` ne sont pas tous verts ; le gel est visible dans le rapport de tick et journalisé (une
  notification informative à l'entrée en gel). Un check `main` redevenu vert dégèle au tick suivant.
- **Échec** : une seule tentative par clé ; en cas d'échec de la commande de merge ou de la
  revérification, label `ready-for-human`, commentaire qui nomme la raison et la tête concernée,
  aucune relance. `agent:pr-open` reste pour que le merge humain déclenche toujours `after-merge`.
- **Après succès** : la tâche journalise le merge `mode: auto` ; le tick suivant déclenche
  `after-merge` normalement (fermeture d'issue, retrait du label, journal enrichi, notification).
  Un rejeu de la tâche ne peut ni merger deux fois ni journaliser deux fois.
- **Déploiement** : la tâche est un nouveau workflow versionné ; `dispatch` est bumpé et les
  empreintes alignées. Après merge, le déploiement des workflows suit la procédure existante
  (`sync-workflows`/`deploy-workflows`) ; les critères qui dépendent du moteur réel sont marqués
  `[après merge]`.

### ADR, contrat et docs

- **ADR 0035** « Auto-merge borné et veille des nouveautés » : amende 0012, 0016, 0020, 0025 et
  0029 (append-only). Elle fixe le défaut humain, l'opt-in par Projet, les conditions, le mode
  ombre, la fusion à tête exacte, le plafond, les arrêts et l'escalade.
- **Contrat** : `pr.merge` documenté dans la référence du contrat et validé par `check-contract`
  (valeurs, dépendance à `pr.gate: auto`, lecture sur la base).
- **Docs vivantes** : `ARCHITECTURE.md` (invariant « le merge est humain » devient « par défaut,
  auto borné opt-in »), `runs.md` (tâche `auto-merge`, mode ombre, arrêts, labels), cartes de
  feature `followups` et une nouvelle carte pour la veille, glossaire si un terme nouveau est
  retenu. Les templates et règles globales qui disent « seul un humain merge » sont mis à jour.
- **Preuves** : chaque carte de feature déclare une commande exécutable ; `just check-docs` et
  `just features` restent verts.

## Découpage

| # | Ticket | Dépend de |
| :--- | :--- | :--- |
| T1 | Visibilité : journal `after-merge` enrichi + notification ntfy enrichie | — |
| T2 | `just whats-new` : sélection visible, liste « à tester », curseur hors dépôt, `--ack`/`--all`/`--json` | T1 |
| T3 | ADR 0035 + contrat `pr.merge` + décision pure d'éligibilité + lecture complète des checks + mode `shadow` journalisé | — |
| T4 | Tâche `auto-merge` + branchement `dispatch` : revérification, fusion tête exacte, plafond, pause/CI `main`, escalade | T3 |
| T5 | Mise à jour des docs vivantes, cartes de feature et templates (invariant de merge, contrat, runbook) | T1–T4 |

T1–T2 peuvent être livrés et utilisés avant T3–T4. Le mode `shadow` de T3 précède l'activation de
`pr.merge: "auto"` sur un Projet réel ; aucune activation n'est un ticket de code.

## Décisions de test

- **Bon test** : il observe un comportement externe (décision et raisons rendues, ligne de journal,
  arguments de la commande de merge, sortie de `just whats-new`, label/commentaire posé), jamais la
  structure interne d'un module.
- **Décision pure** (`tests/core.test.ts`) : matrice d'éligibilité sur des états faux ; canaries pour
  chaque refus (brouillon, raisons, risque non `low`, levée de guard, preuve incomplète, blocker,
  tête modifiée, UI sans preuve, label veto, conflit, retard, check `pending`/liste vide) ; défaut
  `human` inchangé ; `shadow` ne produit aucun effet ; plafond et un merge par tick.
- **Contrat** (`just check-contract` + tests) : valeurs de `pr.merge`, refus si `pr.gate: human`,
  lecture sur la base et non sur la PR.
- **Adaptateurs T3** : faux `gh` sur le `PATH` et faux `t3`, comme les tests existants de suivis et de
  `after-merge`. Vérifier que la commande de merge porte `--squash --match-head-commit <tête>`,
  qu'une pause, une tête changée, un risque `high` ou un check `pending` arrête tout avant l'appel,
  et qu'un échec escalade une seule fois.
- **Journal et notification** : `after-merge` sur forge factice écrit les champs enrichis, le mode
  `auto`/`human`, les signaux « à tester » ; absence de champ = dégradation sans erreur ; priorité
  ntfy 2 et lien cliquable.
- **`just whats-new`** : fixtures de journal + commits ; visibles vs exclus par la règle
  `cliff.toml` ; liste « à tester » pour feat/fix, UI et `Non prouvé` non vide ; curseur par projet,
  `--ack` idempotent, `--all`, `--json`, journal absent et sortie vide distincts. Aucun réseau.
- **Workflows** : `just check-workflows` vérifie les versions, schémas et empreintes
  (`auto-merge@1`, bumps de `dispatch` et des workflows touchés).
- **Preuve réelle après merge** : déploiement des workflows (`sync-workflows`/`deploy-workflows`),
  passage en `shadow` quelques jours sur agent-kit, comparaison des `would-merge` aux merges
  humains réels, puis activation sur un Projet dont `risk.mjs` est fiable. Ces critères sont
  `[après merge]` dans les tickets concernés.

## Hors périmètre

- Auto-merge des PR `medium`/`high`, des brouillons, des PR humaines ou sans issue liée (ratchet
  compris).
- Merge queue GitHub (indisponible sur dépôt public personnel, ADR 0029) et toute stratégie de
  merge autre que squash.
- Auto-rebase, auto-revert, auto-fermeture ou résolution automatique de conflit.
- Digest push quotidien groupé et issue GitHub hebdomadaire « À tester » : suites possibles après
  `just whats-new`, pas dans le MVP.
- Parité GitLab de l'exécution de l'auto-merge (la décision pure reste compatible).
- Modification de `risk.mjs` (classement UI, backtest #312), de `weekly-retro` ou des outcomes.
- Dashboard web, page de nouveautés sur le site, export externe.
- CHANGELOG ou modification du dépôt à chaque merge ; changement de `release.sh`.

## Notes complémentaires

- **Pourquoi la visibilité d'abord** : l'auto-merge supprime le moment où l'humain lit la PR ; le
  journal enrichi et `just whats-new` doivent exister avant de l'activer, sinon la dérive est
  silencieuse.
- **Pourquoi une tâche T3 et pas l'auto-merge natif GitHub** : la merge queue est indisponible ici
  (0029) ; `gh pr merge --auto` survivrait à la pause du dispatch, ne reverrait pas un rayon changé
  après `rework` et n'offrirait pas de coupe-circuit si `main` casse. La tâche T3 revérifie la
  décision à la tête exacte et s'arrête sur pause ou CI `main` rouge.
- **Angle mort UI** : `risk.mjs` classe les chemins UI en `low` ; l'éligibilité exige donc la preuve
  visuelle (captures + design-review) avant de laisser passer une UI. Un Projet sans recette
  `shots` ne verra pas son UI auto-mergée.
- **Checks requis** : la lecture actuelle ne garde que les `fail` pour déclencher `rework` ; elle
  ne prouve pas que tout est vert. L'auto-merge exige une lecture complète, liste non vide, tous
  `pass`.
- **Effet sur agent-kit** : la plupart des PR du kit touchent le harness et portent une levée de
  guard ; elles resteront humaines. Le gain immédiat porte sur les PR docs/tests/UI sans fichiers
  protégés et sur les Projets dont le `risk.mjs` est fiable. Les 3 PR ouvertes au moment de la
  décision (#385, #386, #387) ne tombent dans aucun cas auto-mergeable.
- **Calibration** : `just risk-backtest` (#312) reste utile avant d'activer `pr.merge: "auto"` sur
  un Projet ; le mode `shadow` sert de mesure complémentaire sur des cas réels.
