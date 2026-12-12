# La boucle d'un ticket

## Le problème

Tu veux confier un ticket à un agent, puis produire une PR fiable sans relire chaque diff.
Relire chaque diff en entier annule le gain de la délégation.
À l'inverse, faire confiance sans preuve déplace le risque au moment du merge.

La boucle répond à ce piège en séparant les rôles.
Coder, vérifier mécaniquement, prouver, relire et merger ne sont pas le même geste.
Chaque geste a son responsable, sa place et, quand il peut échouer, un nombre fini d'essais.

## Les rôles en clair

Une exécution complète s'appelle un run.
Elle va du ticket prêt à la PR, ou à l'échec.

- **Le dispatch.** Il choisit le prochain ticket prêt et démarre le run.
  Il ne code pas et ne fusionne rien.
- **L'agent qui code.** Il lit les critères du ticket et écrit le code, test par test.
  Il corrige son travail quand la machine lui rend une erreur.
- **La machine qui vérifie.** Elle lance les contrôles du dépôt et la preuve de fonctionnement.
  Son résultat est mécanique : vert ou rouge, sans avis sur le sens du changement.
- **L'agent qui relit.** Il n'a pas écrit le code, pas plus que l'agent frais qui juge la preuve.
  Il repart des critères du ticket et bloque seulement sur un problème prouvé.
- **L'humain qui merge.** Il garde la décision finale sur la PR.
  Aucun run ne fusionne à sa place.

## Les étapes

La même exécution suit toujours le même ordre.

### 1. Ticket prêt : l'agent code

Le dispatch prend un ticket dont chaque critère est observable et dont la preuve attendue est écrite.
L'agent code alors sur une copie isolée du dépôt, critère par critère.
Il soumet ensuite son travail au gate, la vérification mécanique du dépôt.

### 2. La boucle du gate

Si le gate rougit, la machine rend l'erreur visible et l'agent corrige.
Après chaque correction, le gate rejoue entièrement, jusqu'à ce qu'il passe.
L'agent a au plus trois corrections du gate pour y arriver, comme l'explique la
[référence des runs](../agents/runs.md#étapes-et-questions).

<details>
<summary>Et si le refus ne concerne que des fichiers protégés ?</summary>

Certains refus ne se corrigent pas en codant : ils demandent d'accepter de toucher des fichiers
protégés.
La levée est alors bornée à ces fichiers et recalculée à chaque passage.
Le détail est dans la [levée du guard](../agents/runs.md#levée-du-guard).

</details>

### 3. La preuve : un agent frais juge

Quand le gate est vert, la machine lance la preuve de fonctionnement sur le commit exact.
Un agent frais lit le journal de cette preuve et rend un verdict, sans avoir codé le changement.
Si un défaut persiste, l'humain peut renvoyer le travail à l'auteur, au plus deux envois, selon la
[vérification bloquée](../agents/runs.md#vérification-bloquée).

<details>
<summary>Et si la preuve manque ou si l'environnement tombe ?</summary>

Une preuve incomplète ou un environnement tombé ne se corrige pas en codant.
Le run rejoue alors la vérification, ou demande un nouveau commit si le code doit changer.
La [vérification bloquée](../agents/runs.md#vérification-bloquée) distingue ces cas.

</details>

### 4. La relecture : un agent frais relit

Un autre agent frais relit le diff à partir des critères du ticket et des règles du projet.
Il ne bloque que sur un problème prouvé, avec une commande rejouée, une sortie observée et une
sortie attendue.
Si un problème bloquant est confirmé, l'auteur corrige et une nouvelle relecture peut suivre, au
plus trois tours, comme le liste la [référence des runs](../agents/runs.md#étapes-et-questions).

<details>
<summary>Et si un doute n'est pas prouvé ?</summary>

Un problème sans commande rejouée ni sortie recevable ne bloque pas la boucle.
Il reste visible comme une remarque non bloquante.
La relecture garde ainsi son prix : elle bloque sur des faits, pas sur des impressions.

</details>

### 5. PR prête ou brouillon

Quand la preuve est acceptée et qu'aucun problème bloquant ne reste ouvert, le run ouvre la PR sur
le commit exact qui a passé ces étapes.
Selon le mode du projet, elle s'ouvre prête ou en brouillon.
En brouillon, elle nomme en tête ce qu'il faut regarder.

<details>
<summary>Qu'est-ce qui décide entre prête et brouillon ?</summary>

Dans le mode sans question, seul un changement à faible rayon d'impact, sans autre raison, s'ouvre
en prêt.
Sinon, dans ce mode, la PR part en brouillon avec ses raisons en tête.
Dans le mode avec question, l'humain valide avant l'ouverture et la PR part prête, sauf preuve
incomplète, comme le décrit le [gate PR](../agents/runs.md#gate-pr).

</details>

### 6. Borne atteinte : la branche est sauvée

Quand une borne est atteinte, la boucle cesse de tourner en rond.
Dans le mode sans question, la branche est sauvée et poussée, un commentaire explique l'échec, et le
ticket attend une reprise humaine.
Le travail reste ainsi récupérable, sans PR ouverte à moitié.

<details>
<summary>Et dans le mode où l'humain est interrogé ?</summary>

Dans ce mode, rien n'est poussé avant sa réponse.
La référence liste les échecs possibles et le devenir de chacun dans le
[run qui n'aboutit pas](../agents/runs.md#run-qui-naboutit-pas).

</details>

## Après la PR : les suivis

Une PR ouverte n'est pas la fin du travail automatique.
À chaque passage, le dispatch relit l'état de la forge et démarre au plus une courte tâche de
suivi par état, comme le décrit la
[référence des runs](../agents/runs.md#tâches-de-suivi-rework-refresh-et-after-merge).

- **Rework.** Si un contrôle requis échoue sur la PR, un run corrige seulement cet échec.
  Il pousse un commit normal, sans réécrire l'historique ni forcer la branche.
- **Refresh.** Si la branche est en retard sur sa base, la base y est fusionnée mécaniquement,
  sans agent.
  Si les deux ont touché les mêmes lignes, la fusion est abandonnée et un humain reprend la main.
- **After-merge.** Quand un humain a mergé la PR, l'issue liée est fermée si elle est toujours
  ouverte.
  La tâche signale alors le prochain ticket prêt, ou dit qu'aucun n'est prêt.

Aucun de ces suivis ne fusionne la PR à la place de l'humain.

<details>
<summary>Et si le suivi échoue à nouveau ?</summary>

Après deux essais automatiques, un troisième échec du même contrôle laisse la PR en attente d'un
humain.
Un commentaire nomme alors le contrôle et les deux essais déjà faits.
Un conflit avec la base se signale de la même façon, sans résolution automatique.
Un contrôle rouge reste prioritaire sur le retard de branche, car le rework change la tête et le
refresh repartira au passage suivant.

</details>

## Ce que ça débloque

Après [Les 3 couches](les-3-couches.md), tu peux maintenant suivre un run sans ouvrir la mécanique.
Un ticket prêt entre d'un côté, et il en sort soit une PR, soit une issue nommée : branche sauvée
ou question à l'humain.

Pour l'ordre exact des composants, voir
[l'architecture, section 4](../ARCHITECTURE.md#4-la-boucle-dun-ticket).
Pour les questions posées en route, les bornes et les suivis, la
[référence des runs](../agents/runs.md#étapes-et-questions) fait foi.
