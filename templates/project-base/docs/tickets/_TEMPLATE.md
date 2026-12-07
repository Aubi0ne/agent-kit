# <type>(<scope>): <titre court à l'impératif>

**Status:** needs-triage
**Blocked by:** None (can start immediately)

## Contexte
Pourquoi ce ticket existe (lien spec `docs/specs/…`, bug observé). 3 phrases max.

## Critères d'acceptation vérifiables
Chaque critère dit comment on l'observe ; les reviewers les citent comme `AC-n`. Un critère
observable seulement après le merge (workflow qui exécute le run, déploiement, tâche planifiée) porte
`[après merge]` sur sa ligne : sa preuve est le test qui le rejoue dans `just verify`.
- [ ] AC-1 : Étant donné …, quand …, alors … (observé via …)
- [ ] AC-2 [après merge] : … (rejoué par …)

## Fichiers probables
- `chemin/…` — ce qui y change

## Hors périmètre
- Ce qui ne doit pas être fait ici (et ira dans un autre ticket).

## Preuve /verify attendue
- Scénario à jouer et artefacts attendus (log, capture, sortie CLI) pour chaque AC.
