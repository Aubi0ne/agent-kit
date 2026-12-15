---
globs:
  - harness/notify.ts
  - harness/tickets.ts
  - harness/runs.ts
  - .t3/workflows/dispatch.ts
  - .t3/workflows/lib/t3-cli.ts
---

# Tickets orphelins : alerte sur les tickets en cours sans run

## Ce que ça fait

Le tick de `dispatch` lit les tickets portant le label/statut en cours (`agent:in-progress` par
défaut) sur chaque Projet, et les références des tickets réellement pris en charge par un run
`ticket-to-pr` non terminé. Un ticket en cours sans run depuis au moins 10 min — invisible pour
`listReady`, qui l'écarte, et pour le WIP, qui ne compte que les runs actifs — produit une alerte
ntfy dédoublonnée par (projet, référence, date de pose). Le plan de dispatch reçoit ces mêmes
références dans `state.running` : un ticket déjà pris en charge n'est jamais relancé.

## Pilotage et pièges

- À l'alerte, vérifier les runs (`t3 workflow list --json`), puis relancer ou libérer le ticket à
  la main : le dispatch ne merge, ne ferme, ne relance ni ne libère rien de lui-même.
- Date de pose inconnue (tracker illisible) : l'alerte part tout de suite, une seule fois par
  clé `sans-date`, comme la pause du dispatch.
- Un run en file, en pause ou arrêté sur une question couvre le ticket : il a sa propre
  notification et ne déclenche pas l'alerte orphelin.

## Preuves

| Critère | Commande | Preuve attendue |
| --- | --- | --- |
| Run actif → 0 alerte ; <10 min → 0 ; ≥10 min → 1 ; deux ticks sur le même état → 1 seule alerte ; date inconnue → signalé | `just check-core` | `notify : ticket en cours sans run depuis ≥10 min…` dans `tests/core.test.ts` |
| Les refs des runs non terminés du projet sont lues (sujet d'issue, `resolve.ticketFile`, titre en file), autre projet et doublons exclus | `just check-core` | `dispatch : les refs des runs ticket-to-pr non terminés…` |
| Extraction pure de la référence (file, objet ou chaîne tronquée, sujet d'issue ; jamais le numéro d'une PR ni un autre workflow) | `just check-runs` | `ticketRefOf : titre en file, resolve.ticketFile…` dans `tests/runs.test.ts` |
| Tickets en cours et date de pose lus sur les ports `files` et `github` | `just check-core` | `tickets : listInProgress expose les tickets en cours…` |
| Version `dispatch@13` alignée | `just check-workflows` | `ok` sur `dispatch.ts (dispatch)` |

## Hors périmètre

L'auto-release des tickets orphelins et la transition de label en fin de run (ticket séparé).
Les Projets `tickets.kind: "recipe"` ne sont pas lus : sans recette dédiée, la détection n'y est
pas alimentée plutôt que devinée.

## Risques connus

- Une référence de run illisible (ni titre en file, ni sujet d'issue, ni étape `resolve`
  montrable) ne couvre pas le ticket : l'alerte part malgré le run, une fois.
- Côté GitHub, la date de pose vient des 100 premiers événements de timeline ; au-delà, ou si la
  timeline est illisible, `updatedAt` fait foi et un commentaire récent repousse l'âge mesuré.
