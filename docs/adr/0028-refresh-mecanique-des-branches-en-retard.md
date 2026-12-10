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
du workflow (PR #303) reste en place et prêt si le dépôt passe un jour sous une organisation.

Décision : une troisième tâche de suivi, **`refresh`**, déterministe et sans agent, fait
mécaniquement la mise à jour que la merge queue ferait : fusionner la base courante dans la branche
de la PR et pousser le commit de merge, pour que la CI reparte sur une tête à jour.

1. **Déclencheur** (les cinq questions d'ADR 0025) : l'issue porte `agent:pr-open`, sa PR est
   ouverte et non conflictuelle, aucun check requis n'est en échec (un rework reste prioritaire, car
   il va changer la tête), et le retard sur la base est mesuré > 0 par la forge (compare
   `baseRefOid...headRefOid`, `behind_by`). Un retard inconnu (autre forge, lecture partielle) ne
   déclenche rien.
2. **Ce qu'elle lit et écrit** : elle lit la tête et la base de la PR ; elle écrit un commit de
   merge local (`git merge --no-edit origin/<base>` dans le worktree détaché de la branche, jamais
   de rebase), le pousse en fast-forward sur la branche de la PR, et commente l'issue. Le push part
   avec les credentials locaux du harness — pas un `GITHUB_TOKEN` — donc la CI se relance sur la
   nouvelle tête, ce que la politique stricte exige de toute façon.
3. **Idempotence** : clé `refresh:<PR>:<SHA de tête>:<SHA de pointe de base>`, un seul refresh à la
   fois par PR (runs actifs lus par l'adapter, et un rework actif bloque aussi le refresh). Quand la
   base avance, la clé change : la même tête redevient rafraîchissable. Le run consomme une place du
   pool et du plafond machine et passe avant tout nouveau ticket, comme `rework`.
4. **Échecs** : un conflit de fusion avorte (`git merge --abort`, arbre propre) et escalade à un
   humain par le commentaire de conflit existant — résolution manuelle, jamais de rebase ni de
   force-push. Un arbre combiné qui casse les tests est attrapé par la CI sur la nouvelle tête,
   puis par `rework` au tick suivant. Un Projet `sandbox.required: true` refuse le refresh comme le
   rework (pas de Cage pour cette tâche courte) et escalade.
5. **Jamais de merge** : `refresh` ne merge pas la PR, n'active pas l'auto-merge, ne ferme rien et
   ne change pas la base. Le merge reste le seul point humain qui livre (ADR 0012, 0020, 0025).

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
