# CI plus rapide, impact ciblé et refresh paresseux

**Statut :** validé le 2026-12-20
**Portée :** CI du Kit (workflow `check`, plan d'impact, `check.sh` du socle, justfile, tests), refresh
des branches en retard (`followups`, `dispatch`), ADR 0036 ; action humaine de règles sur `main`
(`guard` requis)
**Décisions liées :** ADR 0002 (livraison), 0015 (preuves et guardrails), 0027 (file de merge),
0028 (contrôles légers dans `pr-meta`), 0029 (`refresh` remplace la file native), spec
[`2026-12-19-merge-autonome-et-nouveautes-design.md`](2026-12-19-merge-autonome-et-nouveautes-design.md)
(#394/#396) ; avis d'Opus et d'Orchestrator Neon du 2026-12-19/20

---

## Problème

Avec `strict_required_status_checks_policy: true`, chaque merge sur `main` rend toutes les autres
PR `BEHIND` : chaque mise à jour relance la CI requise. Mesures du 2026-12-19 : le check requis
`check` prend **2m13 à 2m30** (docs-only 2m14), `check-templates` en pèse **71 s** (115 s en local),
les 18 recettes de `just check` tournent séquentiellement. En rafale, le coût est quadratique : le
tick `dispatch` de `refresh` (ADR 0029) lance une mise à jour pour **toutes** les PR en retard
qu'il peut, jusqu'à saturer le pool, et chaque PR mise à jour paie une CI complète.

S'y ajoutent trois surcoûts :

1. **Impact trop large.** Un changement du `justfile` racine est déclaré partagé et réveille les
   quatre profils de stacks ; sur #387, `stacks (ts-web)` a duré **8m16** pour deux mutations
   complètes dont une redondante (`mutate --all` puis `mutate-raise --all`) et une stack de
   **2m30** de preuve dupliquée. Le push sur `main` relance aussi toutes les stacks (`--all`) sur un
   arbre déjà validé sur la PR.
2. **Docs-only paie tout.** Un diff de documentation (fichier `.md`, spec, `site/urls.txt`) paie
   les 18 recettes, et rien ne distingue un changement inoffensif d'un changement du harnais.
3. **Conformité incomplète.** L'ADR 0028 exige `guard`, `check` et `pr-title` dans la protection de
   `main` ; le ruleset vivant n'exige que `check` et `pr-title` (vérifié par l'API le 2026-12-19).
   `guard` reste donc informatif au lieu d'être une porte.

Les jobs `stacks (*)` ne sont pas des checks requis par le ruleset vivant : ils ne bloquent pas le
merge, mais consomment des runners et allongent la file d'attente. La merge queue native reste
indisponible sur un dépôt public personnel (ADR 0029) ; `strict=false` sans file est écarté par
l'ADR 0027.

## Solution

Quatre leviers, sans toucher à la couverture ni à `strict=true` :

1. **Paralléliser le check, pas le réduire.** `check.sh` exécute les recettes dans des travaux
   bornés (4 par défaut) avec répertoires temporaires isolés et journaux par recette ; le contrat
   de sortie reste identique (`RESULT: PASS`, `RESULT: FAIL (<recette>)`, `CHECK_TEE`, `?recette`,
   `--changed`). Les cinq scripts de `check-templates` tournent en parallèle ; la preuve de mutation
   redondante de `ts-web` est retirée en gardant le plancher et le mutant survivant. Cible : check
   complet **~45–75 s** au lieu de 2m13–2m30, sans aucun job sauté.
2. **Cibler l'impact.** Le `justfile` racine du Kit n'est plus partagé par défaut ; chaque recette
   dont le comportement dépend réellement d'un fichier touché est couverte par une règle testée,
   défaut fermé. Le push sur `main` garde `check` (garde « CI `main` verte » de #396) mais route les
   stacks et la forge sur le diff ; un passage nocturne périodique garde le `--all`.
3. **Fast path docs-only dans le même job `check`.** Une liste blanche fermée (`docs/**`,
   `README.md`, `site/urls.txt`) fait tourner un sous-ensemble documenté (`check-secrets`,
   `check-docs`, `check-retired-tools`, `check-guardrails`) en ~15 s ; tout autre chemin reprend le
   check complet. Le job requis `check` existe toujours et rapporte son statut. Une recette ajoutée
   à `just check` sans être classée fait échouer un test de garde.
4. **Refresh paresseux.** `refresh` ne rafraîchit plus toutes les PR en retard : au plus **une PR
   candidate par tick et par Projet**. Le candidat est la PR portant le label humain `merge-next`
   s'il existe, sinon la plus ancienne PR prête (non brouillon, sans conflit, sans check requis en
   échec) en retard sur sa base. Les autres restent en retard jusqu'à leur tour. Une nouvelle ADR
   0036 amende 0029. Le futur `auto-merge` (#396) se conforme à cette sélection et n'active jamais
   un refresh global.

La politique `strict=true` reste inchangée. Le transfert dans une organisation GitHub pour obtenir
la merge queue native reste une option de moyen terme, hors de ce chantier. L'ajout de `guard` aux
checks requis de `main` est une action opérateur hors dépôt (ADR 0028), pas une modification de
workflow.

## Récits utilisateur

1. En tant qu'opérateur, je veux qu'un `update-branch` ou un rebase coûte ~1 min au lieu de 2m30,
   afin de merger une rafale sans attendre dix fois la même suite.
2. En tant qu'opérateur, je veux qu'une PR docs-only revienne en ~15–20 s, afin de merger les
   specs, guides et docs sans payer les tests du harnais.
3. En tant que mainteneur, je veux que la parallélisation n'enlève aucune recette ni aucun test
   couvert, afin de garder exactement les mêmes preuves.
4. En tant que mainteneur, je veux que l'échec d'une recette parallèle rende le même code et la
   même ligne `RESULT: FAIL (<recette>)` qu'en séquentiel, afin que les scripts et agents continuent
   de lire le résultat sans changer.
5. En tant que mainteneur, je veux que `CHECK_TEE` conserve les journaux complets des recettes,
   dans l'ordre demandé, afin que `/verify` garde des artefacts lisibles.
6. En tant que mainteneur, je veux que `?recette`, `--changed` et les variables d'environnement des
   recettes se comportent comme avant en parallèle, afin que les Projets et le Kit ne divergent pas.
7. En tant que mainteneur, je veux un mode séquentiel de secours (`CHECK_JOBS=1`), afin de
   diagnostiquer une recette qui suppose l'ordre.
8. En tant que mainteneur, je veux que les cinq tests de `check-templates` tournent en parallèle
   dans des répertoires isolés, afin que cette recette de 71 s descende sous la barre des ~50 s.
9. En tant que mainteneur, je veux supprimer le `mutate --all` redondant de la fixture `ts-web`,
   afin que `stacks (ts-web)` perde ~2m30 sans perdre la preuve du plancher ni du mutant survivant.
10. En tant qu'opérateur, je veux qu'une modification du `justfile` racine du Kit ne réveille plus
    les quatre stacks par défaut, afin qu'un changement de recette locale ne coûte pas 8 min.
11. En tant que mainteneur, je veux qu'une modification du `justfile` qui touche réellement une
    recette partagée garde sa règle d'impact testée, afin que le défaut fermé ne cache pas une
    régression de stack.
12. En tant que mainteneur, je veux que le push sur `main` garde un `check` léger et route les
    stacks sur le diff, afin de ne plus relancer quatre stacks sur un arbre déjà validé en PR.
13. En tant que mainteneur, je veux un passage nocturne `--all` des stacks et de la forge, afin de
    détecter une dérive que le routage par diff pourrait laisser passer.
14. En tant que mainteneur, je veux que le job requis `check` soit toujours présent et jamais
    « sauté = succès » par filtrage `paths:`, afin que la protection de branche reste honnête.
15. En tant que mainteneur, je veux une liste blanche fermée pour le fast path docs-only, afin
    qu'un chemin inconnu retombe toujours sur le check complet.
16. En tant que mainteneur, je veux un test qui échoue si une recette de `just check` n'est
    classée ni dans le fast path ni dans le check complet, afin qu'aucune preuve ne disparaisse
    silencieusement.
17. En tant que mainteneur, je veux que `guard` soit exigé sur `main` comme le dit l'ADR 0028,
    afin que la levée de guard ne soit pas seulement un signal.
18. En tant qu'opérateur, je veux qu'après un merge, seule la prochaine PR candidate soit
    rafraîchie et repassoie la CI, afin de passer de N mises à jour à une seule.
19. En tant qu'opérateur, je veux désigner la prochaine PR à merger par un label `merge-next`,
    afin de choisir l'ordre sans attendre qu'un critère automatique choisisse à ma place.
20. En tant qu'opérateur, je veux sans label que la plus ancienne PR prête en retard soit
    rafraîchie, afin que le mécanisme fonctionne par défaut.
21. En tant qu'opérateur, je veux qu'un brouillon, une PR en conflit ou une PR avec un check en
    échec ne soit pas rafraîchi comme candidat, afin de ne pas lancer de CI inutile ou masquer
    `rework`.
22. En tant qu'opérateur, je veux qu'au plus un refresh soit lancé par tick et par Projet, afin
    qu'une rafale ne sature pas le pool ni la file de runners.
23. En tant qu'opérateur, je veux que le label `merge-next` soit prioritaire sur la plus ancienne
    PR prête, afin de forcer un ordre ponctuel.
24. En tant qu'opérateur, je veux qu'un refresh actif ou un rework reste prioritaire et bloque le
    candidat, afin de ne pas doubler les runs sur la même PR.
25. En tant que mainteneur, je veux que l'ADR 0036 remplace la règle « toutes les PR en retard »
    de l'ADR 0029 par « un candidat par vague », afin que la décision reste écrite et relue.
26. En tant que mainteneur, je veux que #396 s'appuie sur cette sélection unique et ne déclenche
    jamais un refresh global, afin que l'auto-merge n'amplifie pas le problème.
27. En tant qu'opérateur, je veux que `strict=true` reste actif, afin qu'aucune PR verte sur un
    `main` périmé ne casse `main`.
28. En tant que mainteneur, je veux que les cartes de feature `ci-impact` et `followups` portent
    les nouvelles commandes de preuve, afin que `just check`/`just features` restent la référence.

## Décisions d'implémentation

### Parallélisation du check

- **`check.sh` (contrat partagé du Socle)** : ajoute un ordonnanceur borné qui lance les recettes
  demandées avec un maximum de travaux simultanés (`CHECK_JOBS`, 4 par défaut pour le Kit et la CI
  du Kit, 1 = comportement séquentiel de secours). Chaque recette tourne dans son répertoire
  temporaire et écrit son journal à part ; l'affichage et `CHECK_TEE` restituent les blocs dans
  l'ordre des arguments. La première recette en échec dans l'ordre rend `RESULT: FAIL (<recette>)`
  et un code non nul ; `?recette` absente est sautée comme aujourd'hui ; les variables `CHANGED_*`
  et les options sont transmises sans mutation partagée.
- **Compatibilité Projets** : les Projets dérivés du Socle héritent du script ; le parallélisme ne
  s'active par défaut que là où les recettes sont déclarées indépendantes (Kit et CI du Kit). Un
  Projet peut l'activer par `CHECK_JOBS` ou rester en 1 ; aucun changement de nom de recette.
- **`check-templates`** : les cinq scripts (`agent-guard`, `template`, `delivery`, `profiles`,
  `corporate`) tournent en parallèle avec un même plafond, chacun dans son répertoire isolé ; le
  verdict et le code de sortie restent agrégés de la même façon. La copie des fichiers de secrets
  évite les boucles inutiles sans changer la preuve.
- **Mutation `ts-web`** : supprimer le premier `just mutate --all` de `tests/stacks.test.sh` ;
  `just mutate-raise --all` prouve déjà le run vert et pose le plancher par fichier, puis le test
  ciblé conserve le mutant survivant rejeté sous le plancher. La preuve de mutation n'est pas
  réduite, seul le doublon l'est.

### Plan d'impact et fast path

- **`ci-plan.mjs`** (source unique, toujours sans action tierce) : produit en plus le booléen
  `docs_only` ; la liste blanche est **fermée** : `docs/**`, `README.md`, `site/urls.txt` (fichier
  généré par le staging docs). Tout chemin hors liste (y compris `templates/**`, `.agents/**`,
  `standards/**`, `scripts/**`, `harness/**`, `.github/**`, `justfile`) n'est jamais docs-only.
- **`justfile` racine** : retiré des motifs `SHARED` de `ci-plan` ; une règle ciblée teste qu'une
  modification qui touche une recette réellement partagée réveille le bon profil, et qu'un
  changement de recette purement Kit ne réveille pas les quatre stacks.
- **Push `main`** : `check` continue de tourner (garde « CI `main` verte » de #396) ; les jobs
  `stacks` et `forges` sont calculés depuis le diff `before..HEAD` (repli `--all` si la base est
  absente ou nulle, ex. nouveau dépôt) ; une planification nocturne (`schedule`) lance `--all` pour
  la dérive. Le job `check` reste le seul requis et n'est jamais filtré par `paths:`.
- **Fast path docs-only** : `plan` calcule `docs_only` ; le job requis `check` choisit dans le même
  job soit le sous-ensemble documenté (`check-secrets`, `check-docs`, `check-retired-tools`,
  `check-guardrails`) soit le check complet. Aucun job requis n'est sauté. Un test de garde
  (`check-ci-plan` ou `check-guardrails`) vérifie que **chaque** recette listée par la recette
  `check` du `justfile` est classée explicitement dans le fast path ou dans le check complet : une
  recette non classée fait échouer le test.
- **Conformité ADR 0028 (action humaine)** : ajouter `guard` aux checks requis du ruleset `main`
  (en plus de `check` et `pr-title`). Aucun workflow ne change pour cela ; la preuve est la lecture
  du ruleset via l'API GitHub. Cette action est documentée dans le runbook opérateur.

### Refresh paresseux et candidat unique

- **Critères d'un candidat** : PR rattachée à une issue `agent:pr-open`, non fusionnée/fermée, en
  retard sur sa base (`behindBy > 0`), sans conflit, sans check requis en échec, sans refresh ni
  rework actif sur elle. Un brouillon n'est candidat par défaut que s'il porte `merge-next` ;
  sinon seules les PR prêtes (non brouillon) sont éligibles.
- **Sélection** : d'abord les PR portant le label `merge-next` (si plusieurs, plus ancien numéro ;
  le label est un ordre humain ponctuel, documenté dans `runs.md`) ; sinon la plus ancienne PR
  prête candidate. Exactement **une** action `refresh` planifiée par tick et par Projet ; les
  autres PR en retard restent en retard et ne consomment ni pool ni CI.
- **Priorités existantes** : `after-merge`, `rework`, conflit et `refresh` en cours gardent leur
  ordre ; un check rouge reste prioritaire et n'est jamais rafraîchi à la place ; une PR sans place
  au pool attend le tick suivant.
- **Lecture de la forge** : `readFollowups` expose `isDraft` et les labels nécessaires à la
  sélection (lus avec les champs déjà demandés, mêmes fakes `gh`/`t3` dans les tests). Les états
  illisibles retombent sur le comportement fermé (aucun refresh lancé).
- **Invariant #396** : le planificateur d'auto-merge ne rafraîchit jamais toutes les PR ; il utilise
  le même candidat unique (ou bloque l'auto-merge tant que le candidat n'est pas à jour). La tâche
  `auto-merge` ne doit pas non plus provoquer de refresh concurrent.
- **ADR 0036** : complète l'ADR 0029 (append-only), décrit le candidat, le label `merge-next`, le
  plafond d'un refresh par tick/Projet et la conformité `strict=true`. L'ADR 0029 reste en place
  pour le principe de remplacement de la merge queue.

### Documentation et exploitation

- Mettre à jour la carte `docs/features/ci-impact.md` (plan, `docs_only`, routage push/nuit,
  classification des recettes), `docs/features/followups.md` (refresh paresseux, label `merge-next`),
  `docs/agents/runs.md` (labels et cycle de refresh), `docs/agents/workflows.md` si le déclencheur
  planifié est ajouté, et l'ADR 0036.
- Les changements touchent des fichiers protégés : la levée de guard suit la règle existante
  (`allow-protected-changes` pour les seuls constats protected, justification écrite dans la PR) ;
  jamais `ALLOW_GUARD_CHANGES=1` local pour pousser.

## Découpage

| # | Ticket | Dépend de |
| :--- | :--- | :--- |
| C1 | `feat(ci): exécuter just check et check-templates en parallèle borné` | — |
| C2 | `perf(ci): retirer le double mutate --all de la stack ts-web` | — |
| C3 | `perf(ci): ci-plan cible justfile et push main sans --all` | — |
| C4 | `perf(ci): fast path docs-only dans le job check requis` | C3 |
| C5 | `feat(followups): refresh paresseux, un candidat merge-next par vague, ADR 0036` | #394, #395 ; bloque #396 |

C1 et C2 sont indépendants et livrables tout de suite. C3 précède C4 (même plan d'impact et job
`check`). C5 touche `followups`/`dispatch` déjà modifiés par #394 et #395 : il passe après eux et
**avant** #396, qui doit être bloqué par C5 pour ne jamais activer l'auto-merge avec un refresh
global. #398 suit le reste.

## Décisions de test

- **Bon test** : il observe le comportement externe (code de sortie, ligne `RESULT`, contenu de
  `CHECK_TEE`, décision de plan de CI, action de suivi rendue, argument `gh`), jamais les détails
  d'implémentation du scheduler.
- **Scheduler `check.sh`** : suite factice de recettes (succès, échec unitaire, optionnelle
  `?absente`, `--changed`, variables d'environnement) exécutée en `CHECK_JOBS=1` et `CHECK_JOBS=4` ;
  codes, lignes `RESULT`, sorties et `CHECK_TEE` identiques dans l'ordre ; un travail en échec
  n'empêche pas les autres de terminer et le premier en échec dans l'ordre est nommé ; test de
  concurrence bornée sans test de temps fragile ; `just check` complet vert.
- **`check-templates`** : les cinq scripts passent en parallèle avec la même sortie agrégée ;
  `just check-templates` vert ; aucun répertoire temporaire partagé.
- **Mutation `ts-web`** : `just check-stacks ts-web` vert, le plancher par fichier est posé, un
  mutant survivant hors plancher échoue toujours ; la commande de preuve est consignée dans la PR.
- **`ci-plan`** : tests unitaires `tests/ci-plan.test.mjs` des chemins docs-only (liste blanche
  fermée, un chemin hors liste reste complet), du `justfile` (ne réveille plus tous les stacks ;
  une recette réellement partagée réveille le bon profil), du push `main` (`before..HEAD`, repli
  `--all` si base absente) et de la classification exhaustive des recettes de `just check`.
- **Workflow `check`** : `just check-workflows` et le contrôle statique vérifient que le job requis
  `check` existe toujours, que les jobs `stacks/forges` peuvent être sautés sans faire disparaître
  le check requis, et que `docs_only` ne déclenche que la liste blanche. Preuve réelle en CI après
  merge : logs du workflow avec temps `check` réduit et `stacks` sautés sur docs-only.
- **Refresh paresseux** : tests purs dans `tests/core.test.ts` : N PR en retard → une seule action
  `refresh` ; `merge-next` prioritaire, sinon plus ancienne prête ; brouillon sans label, conflit,
  check rouge, refresh/rework actif → aucun refresh ; une PR non candidate ne lance rien ; le tick
  suivant après merge désigne la suivante. Test adapter avec faux `gh`/`t3` : lecture `isDraft`/
  labels, arguments et clé d'idempotence inchangés, un seul run par tick. `just check-workflows`
  après bump éventuel de `dispatch` et `versions.json`.
- **ADR et docs** : `just check-docs` vert ; `docs/features/ci-impact.md` et `followups.md` portent
  les commandes de preuve exécutables ; `just check-guardrails`/`just check-ci-plan` verts.
- **Preuve opérateur** : `gh api repos/Aubi0ne/agent-kit/rulesets/29174000` montre `guard` requis ;
  `gh pr checks` d'une PR docs-only montre `check` en ~15–20 s ; un `update-branch` sur une PR
  harnais montre `check` ~45–75 s ; les stacks ne tournent plus sur un diff de simple recette Kit
  ni sur un push `main` qui ne les touche pas.

## Hors périmètre

- `strict=false` sans file de revalidation, filtrage `paths:` au niveau workflow, job requis
  sautable/skipped, suppression de `push: main`.
- Migration du dépôt dans une organisation GitHub et merge queue native (option de moyen terme,
  décision humaine séparée) ; file de merge maison à base d'Action/PAT.
- Cache `just`/Node/uv (ROI quasi nul) ; cache pnpm/Playwright (optimisation ultérieure si mesuré).
- Fast path pour d'autres types de diff que docs-only (ex. `.agents/**`, `templates/**`) ; matrice
  fine recette par recette au-delà de la classification fermée docs/full.
- Réduire la couverture des tests ou supprimer une preuve de mutation (seul le doublon `ts-web`
  disparaît).
- Modifier le comportement de l'auto-merge au-delà du branchement au candidat unique (#394/#396) ;
  l'activation de `pr.merge: "auto"` reste une décision humaine après `shadow`.

## Notes complémentaires

- **Chiffres de référence (2026-12-19)** : `check` requis 2m13–2m30 ; docs-only 2m14 ; local
  `check-templates` 115 s (CI 71 s), `check-core` 39 s (CI 22 s), le reste < 11 s ; `just check` CI
  ~2m20 ; `stacks (ts-web)` 8m16 dont ~2m30 de mutation dupliquée ; push `main` ~8m40 avec `--all`.
  Les gains annoncés (~45–75 s, ~15–20 s docs) sont des cibles de mesure, pas des SLA ; les logs
  de CI feront foi.
- **Pourquoi pas `strict=false`** : l'ADR 0027 le refuse sans file de revalidation ; deux PR vertes
  séparément peuvent casser `main` ensemble, et la garde « CI `main` verte » de #396 deviendrait un
  rouge permanent. La merge queue native résoudrait la mise à jour et le batch, mais exige une
  organisation (ADR 0029) : à rouvrir si le WIP dépasse durablement 3.
- **File actuelle** : pendant une rafale manuelle, `just dispatch-pause` coupe les départs de runs
  et de refresh ; on met à jour et merge **une PR à la fois**. #387 (stacks lourdes) est à traiter
  en premier s'il est à jour et accepté, sinon en dernier. Aucun « update all ».
- **Ruleset** : l'absence de `guard` dans les checks requis n'est pas un choix d'optimisation mais
  un écart à l'ADR 0028 ; l'ajouter coûte ~5 s par PR et ne change pas les jobs `stacks`.
- **Ordre d'activation** : C1–C4 peuvent se livrer sans attendre #394/#396 ; C5 doit lander avant
  l'activation de `pr.merge: "auto"` (#396). Toutes les PR touchent des fichiers protégés : prévoir
  la levée de guard bornée et la preuve `just guard && just check` (et `/verify` sur le commit
  livré) selon le workflow habituel.
