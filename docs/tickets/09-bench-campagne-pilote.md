# feat(bench): campagne pilote sur 3 tâches et première comparaison de deux arms

> **Brouillon** : ce ticket sera créé en issue GitHub après arbitrage des questions ouvertes de la
> `docs/specs/2026-12-02-banc-qualite-harnais-design.md`. Il n'est pas encore dans le tracker.

**Status:** needs-triage
**Blocked by:** 05-bench-fixture-figer.md, 06-bench-corpus-taches-oracles.md, 07-bench-runner-manifeste.md, 08-bench-metriques-rapport.md, arbitrage humain de Q-3, Q-5 et Q-6

## Contexte
Avant d'engager 72 runs, on prouve le protocole sur un pilote : 3 tâches, 2 arms, 1 répétition, avec
un rapport et un budget réels. Le pilote valide la mécanique (clone, T3, collecte, oracle, coût) et
produit une première estimation de la variance et du temps par run. Il ne prétend pas conclure sur la
qualité des arms.

## Critères d'acceptation vérifiables
- [ ] AC-1 : Étant donné les réponses humaines à Q-3 (budget), Q-5 (arms) et Q-6 (gate), quand la campagne est créée, alors `campaign.json` est écrit avant le premier run avec : les deux `arm_id` (tag + hash `models.json` + rôles résolus), les 3 tâches choisies, `repetitions: 1`, l'ordre, le budget maximal en euros et en heures, la règle de verdict et le `bench_version` ; son SHA-256 est recopié dans chaque manifeste (observé via le fichier et les manifestes).
- [ ] AC-2 : Étant donné le pilote, quand il s'exécute, alors les 6 runs (3 tâches × 2 arms × 1 répétition) produisent chacun un `manifest.json` complet, et l'ensemble est résumé dans `report.md` et `report.json` : par tâche et par arm, `oracle_pass`, O1…O8, blockers, rounds, mutants, durée, coût et `outcome` ; chaque run a soit une PR, soit un `outcome` d'abandon documenté (observé via le répertoire de campagne et le rapport).
- [ ] AC-3 : Étant donné le pilote, quand on lit le rapport, alors il contient une section « Limites » qui dit explicitement que 3 tâches × 1 répétition ne permettent pas de conclure sur une différence de qualité, et il ne contient aucun verdict `A meilleur` / `B meilleur` (observé via le rapport).
- [ ] AC-4 : Étant donné le pilote, quand on lit le rapport, alors il contient les mesures de temps et de coût par run, la variance observée, et une recommandation pour la campagne complète : nombre de répétitions (3 ou 5), budget estimé, tâches à retirer ou à rendre plus stables (observé via les sections « Coût », « Durée » et « Recommandation »).
- [ ] AC-5 : Étant donné le pilote, quand l'audit de contamination s'exécute, alors chaque run porte `diff.contaminated: false` ou une justification ; tout run `true` est exclu du rapport et listé dans les incidents (observé via les manifestes et la section « Incidents »).
- [ ] AC-6 : Étant donné le pilote, quand le budget ou le temps maximal est atteint, alors le runner arrête les runs restants, marque la campagne `incomplete`, et le rapport liste les runs non exécutés ; aucun run n'est lancé au-delà du budget (observé via un test de dépassement artificiel et le rapport).
- [ ] AC-7 : Étant donné le pilote terminé, quand un humain le relit, alors il dispose d'une décision écrite : lancer la campagne complète, corriger le protocole, ou arrêter ; cette décision est un commentaire sur l'issue de suivi, pas une modification du rapport (observé via l'issue et le rapport inchangé).

## Fichiers probables
- `bench/campaigns/<date>-pilote/campaign.json` — plan scellé
- `bench/campaigns/<date>-pilote/runs/…` — runs et manifestes
- `bench/campaigns/<date>-pilote/report.md`
- `bench/campaigns/<date>-pilote/report.json`
- `bench/campaigns/<date>-pilote/decision.md` — recommandation factuelle pour l'humain

## Hors périmètre
- La campagne complète 12 tâches × 3 répétitions (décidée après le pilote).
- Toute conclusion sur la supériorité d'un Kit ou d'un modèle : le pilote mesure la mécanique et les
  coûts, pas l'effet.
- La sandbox : le pilote tourne avec l'isolation disponible et documente ses limites (ticket 10).
- Toute modification du Kit, de la fixture ou de `bench-agentes`.

## Preuve /verify attendue
- Répertoire de campagne complet avec `campaign.json`, les 6 runs (3 tâches × 2 arms × 1
  répétition), `report.md`, `report.json` et `decision.md`.
- `just bench-report <campagne>` deux fois : sorties identiques (hash) dans
  `$VERIFY_ARTIFACTS_DIR/bench-pilot-report.log`.
- Test de dépassement de budget : log et manifeste `incomplete` dans
  `$VERIFY_ARTIFACTS_DIR/bench-pilot-budget.log`.
- Audit de contamination : liste des runs et booléens dans
  `$VERIFY_ARTIFACTS_DIR/bench-pilot-contamination.log`.
- Commentaire de décision humaine sur l'issue de suivi, cité dans `decision.md`.
