# Ratchet quotidien : une entrée de dette résorbée par jour

## Ce que ça fait

Chaque jour, pour chaque Projet qui a opté dans `harness.json` (`ratchet.files`, liste de baselines
de dette au format `fichier<TAB>règle<TAB>compte`), le tick de `dispatch` peut lancer un run
`ratchet` qui résorbe **une** entrée : l'agent corrige le fichier jusqu'à ce que la règle passe,
`just debt-update` abaisse la baseline (l'entrée y disparaît — le run le vérifie mécaniquement
avant d'ouvrir la PR), puis gate (`just guard && just check`) et `/verify` machine passent et une
PR s'ouvre — en brouillon si le rayon d'impact n'est pas `low`, sans question à un humain (le merge
reste humain). La dette ne fait que descendre, une petite PR relisible à la fois.

Cadence et anti-doublon : au plus un run par jour et par Projet (jour UTC, mémoire locale
`ratchet/<projet>.json`, clé T3 `ratchet:<jour>:<entrée>`, runs actifs lus par l'adapter) ; le
corps de la PR porte `ratchet-entry: <baseline>:<fichier>:<règle>` et une entrée déjà en PR est
ignorée (la suivante est prise). Dette vide, jour déjà lancé, aucun run actif possible ou aucune
place après les suivis : aucun run, et le jour n'est pas consommé. Ordre dans le tick : suivis
(`rework`, `refresh`, `after-merge`), puis ratchet, puis nouveaux tickets.

Décision : [ADR 0032](../adr/0032-ratchet-quotidien-une-entree-de-dette-par-jour.md) ; les cinq
questions de l'ADR 0025 sont répondues dans [runs.md](../agents/runs.md#tâche-ratchet-quotidienne).

## Preuves

| Critère | Commande | Preuve attendue |
| --- | --- | --- |
| Dette non vide → un run par jour ; même jour → rien ; lendemain → repart | `just check-core` | `ratchet : dette non vide → un run par jour, puis rien le même jour (AC-2)` dans `tests/core.test.ts` |
| Dette vide → aucun run, jour non consommé | `just check-core` | `ratchet : dette vide → aucun run (AC-2)` |
| Entrée déjà en PR → ignorée ; toutes en PR → aucun run, jamais deux PR sur la même entrée | `just check-core` | `ratchet : entrée déjà en PR → ignorée, l'entrée suivante est prise (AC-3)` |
| Désactivé, `sandbox.required`, run actif, sans place → aucun run | `just check-core` | `ratchet : désactivé, sandboxé, run actif ou sans place…` |
| Suivis avant ratchet, ratchet avant nouveau ticket | `just check-core` | `ratchet : dans le tick du projet, après les suivis et avant un nouveau ticket` |
| Opt-in `ratchet.files` validé, baseline déclarée absente refusée au contrat | `just check-core` | `capacités : une recette incomplète ou un dispatch invalide…` |
| Résolution synthétique sans ticket, worktree `agent/ratchet-…`, brief borné à l'entrée | `just check-core` | `ratchet : résolution synthétique, worktree et brief bornés à l'entrée (AC-2)` |
| Versions `ratchet@1`, `dispatch@11` alignées | `just check-workflows` | `ok` sur les deux workflows |
| Cartes, ADR et contrat indexés, liens valides | `just check-docs` | `docs-index : OK` |

## Hors périmètre

Choisir quelles règles activer ni quelles baselines déclarer : c'est le Projet (`ratchet.files`),
le kit ne fournit que le mécanisme quotidien. La revue agentique complète d'un `ticket-to-pr`
(le run ratchet fait gate + `/verify` machine, comme `rework`, pas de tour de review) et le suivi
automatique de la PR ratchet (`rework`/`refresh` lisent les issues `agent:pr-open` ; la PR ratchet
n'a pas d'issue).

## Risques connus

- Une entrée insoluble (gate ou `/verify` toujours rouge) est retentée chaque jour — borné à un
  run par jour — tant qu'elle est la première entrée triée : l'humain la résorbe à la main ou la
  retire de la baseline sur la base.
- `sandbox.required: true` refuse le ratchet (pas de Cage pour cette tâche courte, comme
  `rework`/`refresh`) : le tick journalise le refus en `skipped`, aucun run ne part.
- La perte de la mémoire locale (`~/.local/state/home-repo/ratchet/`) relance au plus un run de
  plus le même jour — le marqueur de PR empêche toujours le doublon sur une même entrée.
