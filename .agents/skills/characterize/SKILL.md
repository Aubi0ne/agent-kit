---
name: characterize
description: Fige le comportement ACTUEL d'un code legacy sans tests par des tests de caractérisation (golden master), avant de le modifier ou de le refactorer. Utiliser quand un ticket touche du code non couvert, quand la couverture du fichier visé est faible, ou avant tout refactoring de legacy.
---

# /characterize — filet de sécurité avant de toucher au legacy

Un test de caractérisation décrit ce que le code **fait**, pas ce qu'il devrait faire. Il rend
visible toute modification de comportement, voulue ou non.

## 1. Délimiter
- Le point d'entrée public que le ticket va toucher (fonction, endpoint, commande, job) et les
  fichiers qu'il traverse. Couverture actuelle : `just unit`, puis le rapport du fichier.
- Les effets de bord (base, fichiers, réseau, horloge) et comment les observer ou les isoler
  à la frontière (vraie base jetable, horloge injectée), jamais en mockant l'interne.

## 2. Capturer
- Choisir des entrées représentatives : cas courants, limites, erreurs connues, données de prod
  anonymisées si l'humain les fournit. Jamais de donnée réelle non anonymisée.
- Lancer le code actuel et enregistrer ses sorties telles quelles (approval / snapshot) dans
  `tests/characterization/` : un test par comportement, nommé
  `caractérise_<comportement>` (ex. `caractérise_total_ignore_les_lignes_sans_montant`).
- Un comportement qui semble être un bug : le figer **tel quel**, avec un commentaire
  `# comportement actuel, voir ticket <n>`, et le signaler à l'humain. Le corriger est un autre ticket.

## 3. Prouver le filet
- Les tests passent sur le code actuel, sans modification du code.
- Une mutation volontaire et locale du code (changer une condition, une constante) fait échouer
  au moins un test ; annuler la mutation. Sans cela, le filet ne protège rien.
- `just coverage-raise` : le plancher monte et fige le gain.

## 4. Seulement ensuite, changer
Le ticket est implémenté par-dessus ce filet (skill `tdd`). Un test de caractérisation qui
change doit être expliqué dans la PR : c'est un changement de comportement.

## Rendre
Point d'entrée couvert, nombre de tests ajoutés, couverture avant/après, mutation qui a échoué,
comportements suspects signalés.
