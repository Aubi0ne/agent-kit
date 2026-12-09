# Tâches de suivi d'une PR : `rework` et `after-merge`

## Ce que ça fait

Le tick de `dispatch` relit l'état de la forge avant de démarrer un nouveau ticket. Deux tâches
courtes et idempotentes suivent une PR déjà ouverte :

- `rework` : un check requis échoue sur la tête d'une PR `agent:pr-open`. Le run corrige seulement
  cet échec, repasse `just guard && just check` et `just verify` machine, puis pousse un commit
  normal. Clé `(PR, SHA de tête, check)`, un seul rework à la fois par PR. Au 3e échec du même
  check, aucun run : `ready-for-human` et commentaire nommant le check et les deux essais.
- `after-merge` : la PR d'une issue `agent:pr-open` est mergée. Le run ferme l'issue si besoin,
  retire `agent:pr-open`, journalise le merge et notifie le prochain ticket prêt (ntfy via
  `NTFY_TOPIC_URL` ou `NTFY_URL` de `~/.t3/service.env`, sinon journal seul).

`rework` ne rebase jamais, ne change jamais la base et ne force-pushe jamais ; un conflit est
commenté (branche à rebaser) puis escaladé. Aucune des deux tâches ne merge, n'active l'auto-merge
ni ne ferme une PR. Un rework en attente passe avant un nouveau `ticket-to-pr` dans le WIP.
Décision : [ADR 0025](../adr/0025-un-run-n-attend-jamais-l-humain.md).

## Preuves

| Critère | Commande | Preuve attendue |
| --- | --- | --- |
| Check rouge → un rework par clé, deux ticks sur le même état n'en lancent qu'un ; 3e échec → `ready-for-human` sans run ; merge → un `after-merge` ; conflit → commentaire sans rebase | `just check-core` | `followups : …` verts dans `tests/core.test.ts` |
| Worktree sur la branche de la PR, push normal : un non-fast-forward échoue, aucun force | `just check-core` | `rework : worktree sur la branche de la PR, push normal sans force` |
| Un rework en attente passe avant un nouveau ticket | `just check-core` | `followups : un rework en attente passe avant un nouveau ticket` |
| Versions `rework@1`, `after-merge@1`, `dispatch@8` alignées | `just check-workflows` | `ok` sur les trois workflows |
| Cartes et ADR indexées, liens valides | `just check-docs` | `docs-index : OK` |

## Hors périmètre

Le déclencheur « nouveau commentaire de review » (après #106 AC-1 et #195), le merge automatique et
le mode « spec » (branche d'intégration). Les questions `ask` de `pr.gate: human` restent
inchangées (dette assumée de l'ADR 0025).

## Risques connus

- Seule la forge GitHub est lue : un Projet GitLab ne déclenche encore ni `rework` ni `after-merge`.
- `rework` refuse un Projet `sandbox.required: true` (aucune Cage pour cette tâche courte) : la PR
  reste alors à un humain.
- La mémoire locale des tentatives vit dans `stateDir()` ; sa perte relance au plus deux reworks
  avant l'escalade, jamais deux runs sur la même clé.
