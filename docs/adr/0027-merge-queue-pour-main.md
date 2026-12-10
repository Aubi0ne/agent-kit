# Une merge queue pour `main` : la file gère le retard, le merge reste humain

**Date :** 2026-12-10

Sur la PR #290, « Squash and merge » a échoué en « Repository rule violations found — 2 of 2
required status checks are expected ». La PR était `1 behind main` : le ruleset
`main — PR verte obligatoire` exige les checks `check` et `pr-title` **sur le dernier `main`**
(`strict_required_status_checks_policy: true`). Dès qu'une autre PR est mergée pendant qu'une PR
est ouverte, celle-ci doit être mise à jour et repasser sa CI avant de pouvoir être mergée. Avec un
WIP de trois PR agent, ce cas revient à chaque merge en rafale. La mise à jour est un geste manuel,
absent de l'application mobile qui affichait l'erreur, et le lot se transforme en « relancer la CI
de toutes les PR ouvertes » à chaque merge.

Décision :

1. Le ruleset `main — PR verte obligatoire` gagne la règle `merge_queue` (méthode `SQUASH`,
   `max_entries_to_build: 1`, `min_entries_to_merge: 1`, `max_entries_to_merge: 1`, attente 0,
   `grouping_strategy: ALLGREEN`, timeout de réponse 30 min) et perd
   `strict_required_status_checks_policy` (passé à `false`). La file fournit le même bénéfice : avant
   de merger, elle reconstruit la PR sur le `main` courant et y relance les checks requis. Le merge
   reste humain : « Merge when ready » met la PR en file, rien ne se merge tout seul.
2. `.github/workflows/check.yml` répond à `merge_group` et rapporte `check` et `pr-title` sur le
   groupe. `pr-title` réussit sans revalider : le titre a déjà été validé sur la PR avant l'entrée en
   file, et un job sauté ne rapporte aucun check — la file attendrait indéfiniment. La levée du guard
   relit le label `allow-guard-changes` sur la PR dont la ref de file porte le numéro.
3. Un seul PR par groupe (`max_entries_to_merge: 1`) : la ref de file ne porte qu'un numéro de PR,
   la levée du guard est donc sans ambiguïté, et le temps de merge reste celui d'une CI complète.

Conséquences : les merges sont sérialisés par la file et chaque merge paie une CI complète sur le
groupe, en plus de celle de la PR. La séquence d'activation compte : la règle ne s'applique qu'une
fois le workflow présent sur `main` ; l'activer avant ferait attendre des checks qui ne partent pas.
Les projets dérivés du template gardent le réglage strict avec mise à jour manuelle tant qu'ils
n'activent pas leur propre file. ADR 0012, 0016 et 0025 restent intacts : ni auto-merge, ni merge par
un run, ni attente d'un humain.

Status: accepted

Considered Options:
- **Garder `strict` et mettre la branche à jour à la main** : c'est l'état d'avant, rejeté. Le geste
  revient à chaque merge en rafale, n'existe pas dans l'application mobile, et transforme une erreur
  de produit en corvée d'opérateur.
- **Un workflow sur push `main` qui appelle `update-branch` sur les PR ouvertes** : rejeté. Il
  relance la CI de toutes les PR à chaque merge, demande un token en écriture, et ne dit rien de la
  compatibilité réelle au moment du merge.
- **Désactiver `strict` sans file** : rejeté. Le merge redeviendrait possible sur un `main` périmé :
  deux PR vertes séparément pourraient casser `main` ensemble, sans que rien ne revalide le résultat.
- **Activer l'auto-merge GitHub** : rejeté par ADR 0016 et 0025. Le merge reste le seul point humain
  qui livre, et l'auto-merge ne supprime pas l'exigence de mise à jour, il l'attend.
