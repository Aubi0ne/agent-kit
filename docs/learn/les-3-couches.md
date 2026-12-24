# Les 3 couches

## Le problème

Tu veux que des agents codent pour toi sur plusieurs dépôts. Certains sont perso, d'autres pro.

Chaque dépôt a besoin des mêmes outils : des règles de review, des garde-fous, des workflows qui
transforment un ticket en PR. Si tu copies ces outils dans chaque dépôt, les copies divergent vite.
Une correction faite à un endroit manque partout ailleurs.

Tu as aussi des choses que tu ne veux pas partager. La liste de tes projets pro, les modèles que ton
employeur autorise, tes règles personnelles. Elles ne doivent pas fuir d'un contexte à l'autre.

Enfin, un outil qui change sous un agent en plein travail casse ce travail. Les mises à jour doivent
arriver quand tu le décides.

## Trois dépôts, trois rôles

Le kit répond à ces trois besoins en séparant le travail en trois couches. Chaque couche est un
dépôt git à part.

<figure class="archify-diagram">
  <img class="archify-light" src="/archify/les-3-couches-light.svg" alt="Les trois couches, de haut en bas : le Projet, le Home Repo et le Kit ; le Projet vit seul, le Home Repo utilise le Kit à un tag précis." />
  <img class="archify-dark" src="/archify/les-3-couches-dark.svg" alt="Les trois couches, de haut en bas : le Projet, le Home Repo et le Kit ; le Projet vit seul, le Home Repo utilise le Kit à un tag précis." />
</figure>

### Le Kit

Le **Kit** est l'outillage commun. C'est ce dépôt, `agent-kit`.

Il contient tout ce qui ne dépend d'aucun contexte : les règles de review, les skills, les
workflows qui pilotent les agents, et les modèles de départ pour un nouveau dépôt. Il ne connaît
aucun de tes projets. Il pourrait être public sans rien révéler.

### Le Home Repo

Le **Home Repo** est ton contexte privé. Tu en as un par contexte : un pour le perso, un pour le pro.

Il liste tes projets et dit lesquels les agents peuvent prendre seuls. Il fixe les modèles autorisés
pour chaque rôle, et les règles qui s'appliquent à tous tes projets. Il ne contient jamais le code de
ces projets. Il pointe seulement vers eux.

Le Home Repo utilise le Kit à une version précise, un tag. Il ne suit pas la dernière version du Kit.
Tu montes de version quand tu le décides, avec une seule commande.

### Le Projet

Un **Projet** est un dépôt sur lequel les agents travaillent : une application, une librairie, un
site.

Il reçoit une copie de départ du Kit, le **Socle**, puis il vit sa vie. Il a ses propres règles, ses
propres tests et ses propres commandes de vérification. Il ne dépend ni du Home Repo ni du Kit pour
fonctionner. Un humain peut le cloner et travailler dessus sans rien savoir des deux autres.

## Un exemple

Imagine un Home Repo `home-perso` qui liste deux Projets : un blog et une appli de budget.

- Le Kit fournit les workflows. Quand un ticket du blog est prêt, un agent le prend, code, vérifie
  et ouvre une PR.
- Le Home Repo dit que le blog et l'appli de budget sont actifs, et quels modèles servent à coder
  et à relire.
- Chaque Projet dit comment se vérifier lui-même : ses tests, son lint, sa preuve de fonctionnement.

Un deuxième Home Repo, `home-pro`, peut lister d'autres Projets avec d'autres modèles. Il utilise le
même Kit. Rien ne passe de `home-perso` à `home-pro`.

<details>
<summary>Comment les contextes perso et pro restent étanches</summary>

Une machine T3 sert un seul Home Repo. Pour isoler le perso du pro, on utilise une machine, un
utilisateur système ou un conteneur de développement dédié à chaque contexte. Détail dans le
[modèle de Home Repo](../../templates/home/README.md).

</details>

## La règle : la dépendance descend

Un Projet ne dépend de rien. Le Home Repo dépend du Kit. Le Kit ne dépend de rien d'autre.

Rien ne remonte jamais. Le Kit ne lit aucun fichier d'un Home Repo ou d'un Projet pour savoir quoi
faire. Il reçoit ce dont il a besoin au moment où on l'appelle.

Cette règle a trois conséquences pratiques :

- Tu corriges un outil une fois, dans le Kit. Chaque Home Repo en profite à sa prochaine montée de
  version.
- Un contexte privé ne fuit pas dans le Kit, puisque le Kit ne le lit jamais.
- Un agent en pause ne voit pas ses outils changer sous lui. Le Home Repo reste sur son tag tant que
  tu ne le changes pas.

<details>
<summary>Pourquoi un tag, et pas un sous-module ou un paquet</summary>

Un sous-module git ou un paquet npm auraient aussi pu relier le Home Repo au Kit. Le tag a été
retenu parce qu'il ne crée aucun conflit de fusion et qu'une montée de version reste un geste
volontaire. Le raisonnement complet est dans
[la décision qui a séparé les couches](../adr/0010-kit-et-homes-separes.md).

</details>

## Ce que ça débloque

Avec ces trois rôles en tête, tu peux suivre ce qui se passe quand un ticket devient une PR : le
Kit fournit la boucle, le Home Repo choisit quand et avec quels modèles, et le Projet prouve que
le changement marche.

Pour la carte exacte de ce que contient chaque couche, voir
[l'architecture, section 2](../ARCHITECTURE.md#2-les-3-couches-et-la-règle-de-dépendance).
