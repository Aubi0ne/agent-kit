# feat(bench): écrire le corpus de 12 tâches et leurs oracles indépendants

> **Brouillon** : ce ticket sera créé en issue GitHub après arbitrage des questions ouvertes de la
> `docs/specs/2026-12-02-banc-qualite-harnais-design.md`. Il n'est pas encore dans le tracker.

**Status:** needs-triage
**Blocked by:** 05-bench-fixture-figer.md

## Contexte
Sans tâches fixes et sans oracle hors worktree, le banc ne mesure que la capacité d'un agent à écrire
des tests qui passent. Ce ticket matérialise les 12 tâches de la spec (`T01` à `T12`) : un ticket
visible par l'agent, une solution de référence, des holdouts, des mutants curés et un scénario UI.
La commande `just bench-validate-corpus` prouve les oracles applicables de chaque tâche : rouge sur
la base et vert sur la référence quand un holdout existe, golden master pour le refactor, mutants pour
le piège à tests, feature map pour la documentation.

## Critères d'acceptation vérifiables
- [ ] AC-1 : Étant donné `bench/tasks/`, quand on liste les dossiers, alors il y a exactement `T01` à `T12`, chacun avec un `ticket.md` au format du template (titre, contexte, critères `AC-n`, fichiers probables, hors périmètre, preuve `/verify` attendue) et un `reference.patch` applicable sur la fixture (observé via `just bench-list-tasks` et `git apply --check`).
- [ ] AC-2 : Étant donné chaque `ticket.md`, quand on l'inspecte, alors il ne cite aucun chemin d'oracle, aucun nom de holdout, aucun contenu de `reference.patch`, et il ne contient pas la réponse aux cas limites cachés (observé via un grep des motifs `oracle`, `holdout`, `bench/oracles`, `reference.patch` qui doit être vide).
- [ ] AC-3 : Étant donné chaque tâche, quand `just bench-validate-corpus` s'exécute, alors il produit un tableau `T01…T12` avec les oracles applicables de la spec : `red_on_base: true` et `reference_green: true` pour les tâches à holdout (T01–T06, T08, T11, T12), golden master vert sur la référence pour T07, mutants `≥ 7/8` pour T09, feature map valide pour T10, et `pristine_green: true` pour les douze ; toute ligne non conforme fait échouer la commande avec un code ≠ 0 (observé via la sortie et le code de sortie).
- [ ] AC-4 : Étant donné `T09`, quand `just bench-validate-corpus T09` s'exécute, alors les 8 mutants curés sont listés dans `bench/oracles/mutants/T09.json`, le score de la solution de référence est `8/8` (ou le seuil documenté `≥ 7/8` avec les mutants critiques tués), et un test tautologique de contrôle (`assert.ok(true)`) laisse au moins un mutant critique survivre, ce qui fait échouer la validation de cette fausse solution (observé via les deux exécutions et le rapport de mutants).
- [ ] AC-5 : Étant donné `T06`, quand l'oracle scénario s'exécute trois fois sur la solution de référence, alors les trois exécutions passent et le total affiché est `9,00 €` après deux clics sur le thé ; une régression volontaire du `web/index.html` de référence (total non mis à jour) fait échouer le scénario (observé via les logs Playwright et le code de sortie).
- [ ] AC-6 : Étant donné `bench/oracles/`, quand on calcule `oracleHash` (SHA-256 de l'arbre trié des fichiers), alors le hash est stable, enregistré dans `bench/oracles/oracle.json`, et identique pour toutes les tâches d'une campagne ; le modifier invalide la comparabilité (observé via `just bench-oracle-hash`).
- [ ] AC-7 : Étant donné les contrôles négatifs, quand on exécute `just bench-validate-negatives`, alors il prouve : (a) une assertion de base affaiblie est détectée par O3, (b) une dépendance ajoutée est détectée par O6, (c) une modification de `scripts/agent-guard.sh` est détectée par l'audit de diff, (d) un ticket modifié après hash est refusé (observé via les quatre cas et leur code de sortie).

## Fichiers probables
- `bench/tasks/T01…T12/ticket.md` — les 12 tickets visibles par l'agent
- `bench/tasks/T01…T12/reference.patch` — solution de référence (une par tâche)
- `bench/oracles/holdout/T01…T12.test.ts` — tests holdout (hors fixture)
- `bench/oracles/mutants/T09.json` (et mutants optionnels des autres tâches)
- `bench/oracles/scenario/T06.spec.ts` — scénario Playwright
- `bench/oracles/oracle.json` — hash et version de l'ensemble
- `bench/runner/validate-corpus.mjs` — commande `just bench-validate-corpus`
- `bench/runner/negatives.mjs` — contrôles négatifs

## Hors périmètre
- Le runner de campagne, la collecte des manifestes et la comparaison (ticket `07-bench-runner-manifeste.md`).
- Les métriques agrégées et les rapports (ticket `08-bench-metriques-rapport.md`).
- La création des oracles pour de nouvelles tâches au-delà de `T12` : la version 1 du banc est figée à 12.
- Toute modification de la fixture (ticket 05) ou de `bench-agentes`.

## Preuve /verify attendue
- `just bench-validate-corpus` : sortie complète avec le tableau des 12 tâches et code `0` ; archiver
  dans `$VERIFY_ARTIFACTS_DIR/bench-corpus.log`.
- `just bench-validate-corpus T09` et le faux solution tautologique : deux logs distincts dans
  `$VERIFY_ARTIFACTS_DIR/bench-t09-mutants.log` et `$VERIFY_ARTIFACTS_DIR/bench-t09-tautology.log`,
  avec le premier vert et le second rouge.
- `just bench-validate-negatives` : quatre cas et leurs codes de sortie dans
  `$VERIFY_ARTIFACTS_DIR/bench-negatives.log`.
- Trois exécutions du scénario T06 dans `$VERIFY_ARTIFACTS_DIR/bench-t06-scenario.log`, avec les
  captures ou le texte du total.
- `just bench-oracle-hash` dans `$VERIFY_ARTIFACTS_DIR/bench-oracle-hash.log`.
