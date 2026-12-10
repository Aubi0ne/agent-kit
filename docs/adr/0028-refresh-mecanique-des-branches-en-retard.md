# Un refresh mécanique des branches en retard : la fusion de la base est un geste du harness

**Date :** 2026-12-10

Sur la PR #290, « Squash and merge » a échoué en « 2 of 2 required status checks are expected » :
la PR était en retard d'un commit sur `main`, et le ruleset `main — PR verte obligatoire` exige les
checks sur le dernier `main` (`strict_required_status_checks_policy`, ADR 0027). Le même incident
s'est reproduit sur la PR #303, préparée pour la merge queue : chaque merge invalide toutes les PR
ouvertes, qui doivent être mises à jour puis repasser leur CI — un geste manuel, absent de
l'application mobile, à répéter à chaque merge en rafale.

La voie native est fermée ici : GitHub réserve la merge queue aux dépôts publics appartenant à une
organisation (ou privés Enterprise Cloud). `agent-kit` est un dépôt public personnel ; la règle
`merge_queue` y est refusée (HTTP 422, « Invalid rule 'merge_queue' »). Le support `merge_group`
du workflow (PR #303) reste en place et prêt si le dépôt passe un jour sous une organisation. La
présente ADR amende donc l'ADR 0027 : son point 1 (activer la règle `merge_queue` et passer
`strict_required_status_checks_policy` à `false`) est inappliqué sur ce dépôt et remplacé par
`refresh` tant qu'il reste public et personnel — l'ADR 0027 n'est pas réécrit (append-only), ce
paragraphe fait foi.

Décision : une troisième tâche de suivi, **`refresh`**, déterministe et sans agent, fait
mécaniquement la mise à jour que la merge queue ferait : fusionner la base courante dans la branche
de la PR et pousser le commit de merge, pour que la CI reparte sur une tête à jour. Les cinq
questions d'ADR 0025, dans son ordre :

1. **Déclencheur** : l'issue porte `agent:pr-open`, sa PR est ouverte et non conflictuelle, aucun
   check requis n'est en échec (un rework reste prioritaire, car il va changer la tête), et le
   retard sur la base est mesuré > 0 par la forge (compare `<branche de base>...<tête>` résolue à
   l'appel, `behind_by`). Un retard inconnu (autre forge, lecture partielle) ne déclenche rien.
2. **Ce qu'elle lit et écrit** : elle lit la tête et la base de la PR ; elle écrit un commit de
   merge local (`git merge --no-edit origin/<base>` dans le worktree détaché de la branche, jamais
   de rebase, sans `ci-setup`), le pousse en fast-forward sur la branche de la PR, et commente
   l'issue. Le push part avec les credentials locaux du harness — pas un `GITHUB_TOKEN` — donc la
   CI se relance sur la nouvelle tête, ce que la politique stricte exige de toute façon.
3. **Ce qu'elle déclenche ensuite** : aucun enchaînement direct. Le push relance la CI de la PR ;
   au tick suivant, un check rouge sur la nouvelle tête déclenche un `rework`, et le merge humain
   déclenche `after-merge` comme aujourd'hui. Une tête qui bouge entre le plan et le run arrête le
   refresh proprement (aucun run en pause, aucune notification) et le tick suivant repart sur la
   nouvelle tête.
4. **Où l'humain reprend la main** : au merge (toujours — `refresh` ne merge jamais la PR, n'active
   pas l'auto-merge, ne ferme rien et ne change pas la base) ; sur un conflit de fusion, qui avorte
   (`git merge --abort`, arbre propre) et escalade par le commentaire de conflit existant, jamais
   résolu automatiquement ; sur un échec de fusion sans conflit (identité git, hooks), rendu
   distinctement et escaladé sans jamais pousser ; et sur un Projet `sandbox.required: true`, que
   `refresh` refuse comme le rework (pas de Cage pour cette tâche courte).
5. **Ce qui empêche deux runs de faire le même travail** : clé `refresh:<PR>:<SHA de tête>:<SHA de
   pointe de base>` (la pointe vient de la réponse de compare), un seul refresh à la fois par PR
   (runs actifs lus par l'adapter ; un rework actif bloque aussi le refresh, et réciproquement).
   Quand la base avance, la clé change : la même tête redevient rafraîchissable. Le run consomme
   une place du pool et du plafond machine — au tick qui le lance comme dans les suivants
   (`slotWorkflows` de l'adapter) — et passe avant tout nouveau ticket, comme `rework`.

Conséquences : chaque merge relance un refresh et une CI complète sur chaque PR en retard — le coût
est assumé, il remplace un geste manuel par une attente. `dispatch` passe en v10 et `versions.json`
gagne `refresh@1`. Sur une forge autre que GitHub, le retard reste inconnu et aucun refresh ne
part : le geste manuel y subsiste. Si le dépôt passe un jour sous une organisation avec merge queue
activée, `refresh` devient redondant mais inoffensif (la file reconstruit déjà les groupes sur la
base courante) et pourra être retiré.

Status: accepted

Considered Options:
- **Déplacer le dépôt dans une organisation pour la merge queue native** : écarté pour l'instant.
  Le transfert change l'URL et l'identité du dépôt ; `refresh` couvre le besoin sans migration, et
  le workflow sait déjà répondre à `merge_group` le jour venu.
- **Un workflow sur push `main` qui appelle `update-branch` avec un PAT** : écarté. Il exige un
  secret en écriture durable, et un push par `GITHUB_TOKEN` ne relancerait pas la CI des PR.
- **Désactiver `strict` sans rien mettre à la place** : écarté (ADR 0027). Deux PR vertes
  séparément pourraient casser `main` ensemble, sans qu'aucune CI ne revalide le résultat combiné.
- **Une recette manuelle (mettre la branche à jour avant merge)** : écartée. Le geste revient à
  chaque merge en rafale et n'existe pas dans l'application mobile — c'est l'incident #290.
