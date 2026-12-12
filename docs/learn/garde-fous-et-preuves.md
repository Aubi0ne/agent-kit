# Garde-fous et preuves

## Le problème

Tu confies un ticket à un agent.
L'agent te rend un changement qui a l'air fini.
Tu dois décider si tu peux ouvrir une PR.
Tu veux décider sans relire chaque diff en entier.
Relire chaque diff annule le gain de la délégation.
À l'inverse, croire l'agent sur parole déplace le risque au moment du merge.

Il faut donc des contrôles séparés.
Chaque contrôle doit répondre à une seule question.
Ils doivent passer dans un ordre fixe.
Le dernier doit dire quand tu peux t'arrêter.

## Le guard

Le premier contrôle est `just guard`.
`just guard` compare le diff courant à sa branche de base.
Il refuse ce que le dépôt s'interdit.

Il répond à une seule question.
Ce changement respecte-t-il les interdits du dépôt ?
Un test désactivé est refusé.
Une preuve affaiblie est refusée.
Un fichier protégé touché sans décision explicite est refusé.

La liste des fichiers protégés n'est pas recopiée ici.
Elle est définie par le guard lui-même.
[L'architecture, section 5](../ARCHITECTURE.md#5-où-jajoute-x) renvoie au guard plutôt que de la recopier.

<details>
<summary>Et quand il faut justement toucher un fichier protégé ?</summary>

Certains refus ne se corrigent pas en codant.
Ils demandent d'accepter de toucher des fichiers protégés.
La levée est alors bornée aux seuls fichiers protégés.
Elle est recalculée à chaque passage.
Les autres constats restent rouges.
Le détail vit dans la [levée du guard](../agents/runs.md#levée-du-guard).

</details>

## Le check

Le deuxième contrôle est `just check`.
`just check` lance les contrôles que le dépôt s'est donnés pour lui-même.
Chaque Projet déclare comment se contrôler lui-même.
Le check du Kit enchaîne ses propres contrôles dans une seule recette.

Son verdict est mécanique.
Vert veut dire que la suite déclarée passe.
Rouge veut dire qu'elle casse.
Le check ne dit pas si le changement répond au ticket.
Le check ne juge pas le sens du changement.

Le contenu exact du check du Kit vit dans
[l'architecture, section 7](../ARCHITECTURE.md#7-prouvé-ou-en-chantier).

<details>
<summary>Le check est-il le même partout ?</summary>

Non.
Chaque Projet a sa propre suite.
La suite du Kit ne se recopie pas ici.
L'architecture la nomme, section 7.

</details>

## La preuve `/verify`

Le troisième contrôle est la preuve `/verify`.
La machine lance `just verify` sur le commit exact produit par l'auteur.
Un agent frais lit ensuite le journal de cette preuve.
Il n'a pas codé le changement.

Il dit si le comportement observé répond au ticket.
Il peut aussi dire qu'un défaut persiste.
Il peut encore dire que la preuve est incomplète.

Les cas qui bloquent vivent dans la
[vérification bloquée](../agents/runs.md#vérification-bloquée).

<details>
<summary>Et si l'environnement tombe, plutôt que le code ?</summary>

Une panne d'environnement n'est pas un défaut du code.
Le run distingue les deux cas.
Il rejoue la preuve quand l'environnement revient.
Il ne demande pas de corriger du code qui n'est pas en cause.
La [vérification bloquée](../agents/runs.md#vérification-bloquée) distingue
le défaut, l'environnement et la preuve incomplète.

</details>

<details>
<summary>Où la preuve tourne-t-elle ?</summary>

Selon le Projet, la preuve tourne dans un environnement isolé ou sur la machine.
Dans un environnement isolé, la machine rejoue le contrôle complet du dépôt.
Aucun contrôle Docker ne s'y ajoute.
Sur la machine, des contrôles Docker peuvent s'ajouter.
Les deux preuves sont distinctes.
Elles ne se remplacent pas l'une l'autre.
Le détail vit dans [les preuves selon l'environnement](../agents/executors.md#preuve-de-la-cage-et-contrôles-dhôte).

</details>

## Le rayon d'impact

Le quatrième contrôle classe le changement.
On appelle ce classement le rayon d'impact.
La machine classe le diff livré.

`low` veut dire que le changement est borné et réversible.
`medium` veut dire que le risque est intermédiaire.
Un chemin que la machine ne connaît pas vaut `medium`.
`high` veut dire qu'il franchit une porte à sens unique.
`unknown` veut dire que la machine n'a pas pu classer.

Le classement est fermé par défaut.
La machine ne devine pas qu'un chemin inconnu est sans risque.
Elle le classe donc avec prudence.

<details>
<summary>Que classe la machine en `high` ?</summary>

Les données.
Le déploiement.
Les dépendances.
La CI.
Les dispositifs de protection.
L'authentification.
Un test modifié ou supprimé.
Ces chemins sont des portes à sens unique.
La liste complète vit dans [l'architecture, section 7](../ARCHITECTURE.md#7-prouvé-ou-en-chantier).

</details>

<details>
<summary>Et quand le classement est `high` ?</summary>

Un agent frais relit alors le changement.
Il travaille en lecture seule.
Il nomme le fait unique qui rend le changement sûr.
Il liste aussi ce qui reste non prouvé.
Le détail vit dans la [décision d'ouverture](../agents/runs.md#gate-pr).

</details>

## Le gate PR

Le dernier contrôle décide de l'ouverture de la PR.
On l'appelle le gate PR.
Le Projet choisit entre deux modes dans son contrat.

En mode `human`, la machine pose toujours la question d'ouvrir la PR.
Tu réponds avant tout envoi.

En mode `auto`, la machine ne pose aucune question.
Sans raison, elle ouvre une PR prête.
Avec une raison, elle ouvre une PR en brouillon.
Le corps commence alors par `## À regarder`.
Il liste ces raisons en tête.
Seul un rayon `low`, sans autre raison, s'ouvre prêt en mode `auto`.

Le merge reste humain dans les deux modes.
Le détail des raisons et de la question vit dans le
[gate PR](../agents/runs.md#gate-pr).

<details>
<summary>Où le mode se déclare-t-il ?</summary>

Le mode se déclare dans le contrat du Projet.
Absent, le défaut est `human`.
La [référence du champ](../agents/contract.md#prgate) le nomme.

</details>

## Ce que « terminé » veut dire

« Terminé » veut dire que `just guard` est vert.
`just check` est vert aussi.
Le même commit porte une preuve `/verify` acceptée.
La relecture n'a laissé aucun problème bloquant.
Le gate PR a ensuite tranché selon le mode du Projet.

Terminé ne veut pas dire mergé.
Le merge reste un geste humain.
Une PR en brouillon peut donc clore un run sans être prête à merger.

L'ordre complet des étapes vit dans la
[référence des runs](../agents/runs.md#étapes-et-questions).
Il vit aussi dans [l'architecture, section 4](../ARCHITECTURE.md#4-la-boucle-dun-ticket).

## Ce que ça débloque

Avec ces réponses en tête, tu peux lire une PR sans ouvrir la mécanique.
Tu sais quelle question chaque contrôle a tranchée.
Tu sais aussi ce qui reste à regarder avant de merger.

Pour replacer ces contrôles dans le run, relis
[La boucle d'un ticket](la-boucle-d-un-ticket.md).
