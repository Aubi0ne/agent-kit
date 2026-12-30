# Refresh paresseux : un seul candidat par tick et par Projet

**Date :** 2026-12-29

Amende l'ADR 0029 (append-only : son texte reste en place, la présente décision fait foi pour la
sélection). Avec `strict=true`, chaque merge sur `main` rend toutes les autres PR en retard ; le
tick de `dispatch` lançait alors un `refresh` pour chacune, saturant le pool et multipliant les CI
complètes. L'ADR 0029 garde le principe du refresh mécanique qui remplace la merge queue native ;
seule la règle « toutes les PR en retard » change.

- **Un seul candidat par tick et par Projet.** `planFollowups` ne planifie au plus qu'une action
  `refresh` par tick et par Projet. Les autres PR en retard restent en retard, sans action ni run,
  jusqu'à leur tour ; une PR sans place au pool attend le tick suivant. La borne est portée par le
  planificateur pur, pas par l'adapter.
- **Critères du candidat.** PR rattachée à une issue `agent:pr-open`, ouverte et non fusionnée, en
  retard sur sa base (`behindBy > 0`), sans conflit, sans check requis en échec, sans `refresh` ni
  `rework` actif sur elle. Un brouillon n'est candidat que s'il porte le label humain `merge-next`.
  Un état illisible (brouillon, labels, mergeabilité, retard ou pointe de base inconnus, lecture
  des checks impossible) ne déclenche aucun refresh : le défaut est fermé. Une PR sans aucun check
  requis reste lisible : sa liste de checks est vide.
- **Sélection.** Priorité au label humain `merge-next` porté par la PR (plusieurs PR labelées →
  la plus ancienne, plus petit numéro) ; sans label, la plus ancienne PR prête (non brouillon).
  Le label est posé et retiré à la main par l'humain, jamais par le harness.
- **Priorités conservées.** `after-merge`, `rework`, conflit et refresh actif gardent leur ordre :
  un check rouge reste un `rework` et n'est jamais rafraîchi à la place ; un conflit escalade ;
  une PR avec un refresh ou un rework actif n'est jamais candidate.
- **Lecture de la forge.** `readFollowups` expose `isDraft` et les labels nécessaires à la
  sélection, lus avec les champs déjà demandés de `gh pr list` ; les faux `gh`/`t3` gardent les
  mêmes arguments et la clé d'idempotence `refresh:<PR>:<SHA de tête>:<SHA de pointe de base>`.
- **`strict=true` inchangé.** Le refresh reste la réponse au retard imposé par la politique stricte ;
  la présente décision ne l'assouplit pas et ne réintroduit pas de merge queue.
- **Auto-merge (#396).** Le futur planificateur d'auto-merge reste bloqué par cette décision et se
  conforme à la même sélection de candidat unique ; il ne déclenche jamais de refresh global.
  L'activation de `pr.merge: "auto"` reste hors de ce ticket (décision humaine séparée).

Conséquences : `dispatch` passe en v23 (`versions.json`), `docs/features/followups.md` et
`docs/agents/runs.md` documentent le candidat unique et le label `merge-next`. Les
refreshs s'étalent, un par tick et par Projet : la borne ne porte que sur le tick. Sans nouveau
merge, la PR suivante part dès le tick d'après, sans attendre la CI ni le merge de la précédente ;
N PR en retard relancent donc leur CI en N ticks. La file d'attente implicite est l'ordre des
numéros, modifiable ponctuellement par `merge-next`.

Status: accepted

Considered Options:
- **Tout rafraîchir puis espérer que le pool absorbe** : rejeté, chaque merge relance une CI
  complète par PR en retard et sature runners et pool.
- **Une file persistante de refresh** : rejeté, état supplémentaire à maintenir et à réconcilier ;
  un candidat recalculé à chaque tick relit l'état réel de la forge.
- **Uniquement `merge-next`, sans repli automatique** : rejeté, le mécanisme doit fonctionner par
  défaut sans label ; le label sert seulement à forcer un ordre ponctuel.
- **Accepter les brouillons par défaut** : rejeté, un brouillon n'a pas vocation à être rafraîchi
  tant qu'il n'est pas prêt, sauf désignation explicite `merge-next`.
- **Sélectionner sur les états illisibles par supposition** : rejeté, un état inconnu peut cacher
  un conflit ou un check rouge ; aucun refresh n'est lancé.
