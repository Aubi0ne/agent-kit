# Gate PR réglable par projet : `pr.gate` dans harness.json

`ticket-to-pr` demandait toujours un humain avant de pousser la branche et d'ouvrir la PR. Pour un
projet perso où la même personne valide au gate puis relit au merge, c'est deux validations pour un
seul effet. Le contrat de capacités gagne donc `pr.gate` : `human` (défaut, inchangé) ou `auto`.

En `auto`, la PR s'ouvre seule, et l'humain garde le merge, seul point qui livre. Le gate revient
quand même dès qu'une raison le justifie (`prGateReasons` dans `harness/core.ts`) : un blocker de
review encore ouvert, une levée du guard (`allowGuardChanges`), ou une preuve `/verify` qui a dû être
corrigée. Le défaut reste `human` : un projet où une PR est plus exposée (pro, forge partagée) n'a
rien à changer.

Conséquence sur le WIP du dispatch : un run au gate libère sa place, une PR agent ouverte la garde.
En `auto`, chaque ticket occupe donc sa place jusqu'au merge ; augmenter `dispatch.wip` pour garder
du parallélisme.

« Terminé » devient : validation humaine avant PR **ou**, en `auto`, au merge.
