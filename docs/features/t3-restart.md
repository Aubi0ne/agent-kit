# Redémarrage de T3 : `just t3-restart`

## Ce que ça fait

Depuis un Home Repo, `just t3-restart` redémarre `t3code.service` avec `systemctl --user`, attend que
le serveur ait journalisé les `name@version` attendus — même contrôle que `deploy-workflows`, seul
le dernier enregistrement fait foi (#246) — puis liste les runs non terminés avec l'action de
reprise (`t3 workflow resume`) ou de réponse à une question (`t3 workflow signal`). Un serveur muet
jusqu'à l'échéance échoue sans lister de run.

La recette fixe un `PATH` explicite (`$HOME/.local/bin`, `/usr/local/bin`, `/usr/bin`, `/bin`) pour
fonctionner depuis un timer systemd utilisateur, dont le `PATH` n'inclut pas `~/.local/bin`. Le
serveur T3 n'est jamais redémarré par un run : la preuve n'utilise qu'un faux `systemctl` et un faux
journal.

## Preuves

| Critère | Commande | Preuve attendue |
| --- | --- | --- |
| Redémarrage, attente de l'enregistrement, dernier enregistrement, serveur muet et `PATH` du timer, avec faux `systemctl` et faux journal | `just check-t3-restart` | `t3-restart: tous les cas passent` |
| Le contrôle d'enregistrement partagé refuse toujours un écart à l'échéance | `just check-sync-workflows` | `sync-workflows : tous les cas passent` |
| Le kit reste vert | `just check` | `RESULT: PASS` |

## Hors périmètre

- Synchroniser ou déployer les workflows (`just sync-workflows`, `just deploy-workflows`,
  `just drain-workflows`) : `t3-restart` ne touche ni aux liens ni à la pause du dispatch.
- Installer le timer systemd et son unité : opération du Home Repo, hors dépôt du kit.
- Relancer automatiquement les runs listés : un humain choisit `resume`, répond à la question ou
  annule.

## Risques connus

- L'échéance par défaut (240 × 500 ms) peut être courte sur un hôte lent : augmenter
  `T3_RESTART_ATTEMPTS` ou `T3_RESTART_INTERVAL_MS`.
- Un service T3 renommé exige `T3CODE_SERVICE`.
- L'attente compare l'enregistrement aux `versions.json` du kit épinglé par le Home (`kit_ref`) ; un
  déploiement fait depuis un autre commit peut demander `just setup` avant de conclure que le
  serveur est sain.
