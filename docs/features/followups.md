# Tâches de suivi d'une PR : `rework`, `refresh` et `after-merge`

## Ce que ça fait

Le tick de `dispatch` relit l'état de la forge avant de démarrer un nouveau ticket. Trois tâches
courtes et idempotentes suivent une PR déjà ouverte :

- `rework` : un check requis échoue sur la tête d'une PR `agent:pr-open`. Le run corrige seulement
  cet échec, repasse `just guard && just check` et `just verify` machine, puis pousse un commit
  normal. Clé `(PR, SHA de tête, check)`, un seul rework à la fois par PR. Au 3e échec du même
  check, aucun run : `ready-for-human` et commentaire nommant le check et les deux essais.
- `refresh` : la branche d'une PR `agent:pr-open` est en retard sur sa base et aucun check requis
  n'est rouge (un rework reste prioritaire). Sans agent : le run fusionne mécaniquement la base
  courante dans la branche (`git merge --no-edit`, jamais de rebase) et pousse le commit de merge
  en fast-forward — la CI repart sur une tête à jour et le merge redevient possible sans geste
  manuel. Clé `(PR, SHA de tête, SHA de pointe de base)`, un seul refresh à la fois par PR ; quand
  la base avance, la clé change et un nouveau refresh redevient lançable.
- `after-merge` : la PR d'une issue `agent:pr-open` est mergée. Le run ferme l'issue si besoin,
  retire `agent:pr-open`, journalise le merge et notifie le prochain ticket prêt (ntfy via
  `NTFY_TOPIC_URL` ou `NTFY_URL` de `~/.t3/service.env`, sinon journal seul).

`rework` ne rebase jamais, ne change jamais la base et ne force-pushe jamais ; un conflit est
commenté (branche à rebaser) puis escaladé. `refresh` ne résout jamais un conflit non plus : la
fusion est avortée, l'arbre reste propre, et le même commentaire de conflit escalade à un humain.
Aucune des trois tâches ne merge, n'active l'auto-merge ni ne ferme une PR. Un rework ou un refresh
en attente passe avant un nouveau `ticket-to-pr` dans le WIP.
Décisions : [ADR 0025](../adr/0025-un-run-n-attend-jamais-l-humain.md),
[ADR 0028](../adr/0028-refresh-mecanique-des-branches-en-retard.md).

## Preuves

| Critère | Commande | Preuve attendue |
| --- | --- | --- |
| Check rouge → un rework par clé, deux ticks sur le même état n'en lancent qu'un ; 3e échec → `ready-for-human` sans run ; merge → un `after-merge` ; conflit → commentaire sans rebase | `just check-core` | `followups : …` verts dans `tests/core.test.ts` |
| Worktree sur la branche de la PR, push normal : un non-fast-forward échoue, aucun force | `just check-core` | `rework : worktree sur la branche de la PR, push normal sans force` |
| Retard sur la base sans check rouge → un refresh par clé (PR, tête, base), check rouge prioritaire, run actif ou place manquante → attente ; retard lu par compare, en best-effort | `just check-core` | `followups : PR en retard…`, `followups : check rouge prioritaire…`, `followups : refresh bloqué…`, `followups : lecture de la forge, retard…` |
| Fusion mécanique : base fusionnée puis branche à jour ; conflit avorté, arbre propre, tête inchangée ; échec sans conflit distinct ; aucun `ci-setup` payé pour rien | `just check-core` | `refresh : mergeBase fusionne la base à jour…`, `refresh : mergeBase en conflit avorte…`, `refresh : mergeBase sans identité git rend une erreur distincte du conflit`, `refresh : createBranchWorktree sans setup ne lance pas ci-setup` |
| Un rework ou un refresh en attente passe avant un nouveau ticket | `just check-core` | `followups : un rework en attente passe avant un nouveau ticket`, `followups : un refresh en attente passe avant un nouveau ticket et consomme la place` |
| Versions `rework@1`, `refresh@1`, `after-merge@1`, `dispatch@10` alignées | `just check-workflows` | `ok` sur les quatre workflows |
| Cartes et ADR indexées, liens valides | `just check-docs` | `docs-index : OK` |

## Hors périmètre

Le déclencheur « nouveau commentaire de review » (après #106 AC-1 et #195), le merge automatique,
la merge queue native GitHub (indisponible sur un dépôt public personnel, ADR 0028) et
le mode « spec » (branche d'intégration). Les questions `ask` de `pr.gate: human` restent
inchangées (dette assumée de l'ADR 0025).

## Risques connus

- Seule la forge GitHub est lue : un Projet GitLab ne déclenche encore ni `rework`, ni `refresh`,
  ni `after-merge` — la mise à jour d'une branche en retard y reste manuelle.
- `rework` et `refresh` refusent un Projet `sandbox.required: true` (aucune Cage pour ces tâches
  courtes) : la PR reste alors à un humain.
- Chaque merge relance un refresh et une CI complète sur chaque PR en retard : coût assumé, il
  remplace le geste manuel de mise à jour.
- La mémoire locale des tentatives vit dans `stateDir()` ; sa perte relance au plus deux reworks
  avant l'escalade, jamais deux runs sur la même clé.
