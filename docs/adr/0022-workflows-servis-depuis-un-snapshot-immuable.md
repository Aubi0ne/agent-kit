# Workflows T3 servis depuis un snapshot immuable

Le 2026-12-06, `~/.t3/workflows/*.ts` pointait par symlink vers le checkout vivant d'agent-kit : un
`git pull` changeait `.t3/` et `harness/` sous les runs en vol. Après un bump, `just sync-workflows`
puis le redémarrage du serveur ont retiré `ticket-to-pr@5` alors que deux runs n'étaient pas finis ;
T3 les a gelés en `waiting` (« is no longer defined, and 2 of its runs have not ended »). Garder la
vN en parallèle ne suffit pas : elle importerait le `harness/` de la vN+1.

Décision :

1. `just sync-workflows` extrait le commit mergé (`git archive HEAD` : `.t3/`, `harness/`,
   `standards/` lu via `KIT_ROOT` par les briefs, et tout ce qu'ils importent) dans
   `~/.t3/workflow-releases/<sha>/`, puis lie `~/.t3/workflows/*.ts` aux fichiers de ce snapshot. T3
   ne lit jamais un checkout git mutable ; un commit ou un `git pull` après la synchro ne change pas
   la cible servie.
2. Avant toute bascule, la recette lit les runs non terminés (`running`, `paused`, `waiting`) et leur
   `workflow@version` via l'adapter (`.t3/workflows/lib/t3-cli.ts`, ADR 0001). Si un run dépend d'une
   version absente du nouveau `versions.json` (bump ou workflow supprimé), la bascule échoue sans
   toucher aux liens et liste `runId`, statut (`actif` ou `ask`) et les sorties possibles. Un run
   dont la version est conservée continue : son contrat ne change pas.
3. Seuls le snapshot courant et le précédent sont gardés ; le précédent sert au retour arrière
   manuel.
4. `just deploy-workflows` enchaîne la synchro gardée, le redémarrage du service T3 et la preuve
   post-démarrage que le serveur a enregistré exactement les `name@version` de `versions.json`
   (journal `~/.t3/userdata/logs/boot-service.log`).

Conséquences : le redémarrage ne doit pas court-circuiter la garde, et un déploiement interrompt les
sessions en cours. La pause du dispatch et le drainage des runs sont le ticket suivant.
