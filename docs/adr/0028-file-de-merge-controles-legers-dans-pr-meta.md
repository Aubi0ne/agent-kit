# La file de merge lit ses contrôles légers dans `pr-meta.yml`

**Date :** 2026-12-10

L'ADR 0027 fait répondre `.github/workflows/check.yml` à `merge_group` pour y rapporter `check` et
`pr-title`. La séparation des contrôles légers (#274, `docs/features/ci-impact.md`) déplace `guard`,
`actionlint` et `pr-title` dans `.github/workflows/pr-meta.yml` : laissée telle quelle, la décision
0027 n'aurait plus de `pr-title` ni de `guard` sur le groupe de file, et la file attendrait des
checks que plus aucun workflow ne rapporte.

Décision :

1. `pr-meta.yml` répond aussi à `merge_group` (`checks_requested`) et y rapporte `guard` et
   `pr-title`, sous les mêmes noms de jobs : les checks requis de la protection de `main` ne changent
   pas.
2. La levée du guard sur un groupe de file relit le label `allow-guard-changes` de la PR dont
   `github.event.merge_group.head_ref` porte le numéro, avec la permission `pull-requests: read`
   (déplacée de `check.yml` vers `pr-meta.yml`).
3. `pr-title` réussit sans revalider sur un groupe de file, comme prévu par l'ADR 0027 : le titre a
   déjà été validé sur la PR avant l'entrée en file.
4. Les groupes `concurrency` des deux workflows incluent `github.event.merge_group.head_ref` quand
   il existe : une entrée de file n'annule pas le check d'une autre.

Conséquences : l'ADR 0027 reste valable pour la file et le merge humain, mais son point 2 se lit
désormais via cette décision pour l'emplacement des contrôles légers. `check.yml` garde `check`,
`plan`, `stacks (*)` et `forges` ; la protection de `main` doit exiger `guard` et `pr-title` en plus
de `check`.

Status: accepted

Considered Options:
- **Laisser `pr-title` et `guard` dupliqués dans `check.yml`** : rejeté. Cela annule le bénéfice de
  #274 (éditer une PR ou poser un label relancerait à nouveau les jobs lourds) et entretient deux
  définitions du même check.
- **Modifier l'ADR 0027** : rejeté. Les ADR sont append-only ; une décision qui change l'emplacement
  d'un contrôle s'écrit dans une nouvelle ADR qui la complète.
