# Contrat d'architecture pour les agents

But : **rendre le changement localement évident globalement correct**. Un contributeur — humain ou
agent — arrive avec un prompt étroit, quelques fichiers proches et aucun modèle complet du système.
L'architecture ne peut pas supposer qu'il lira le dépôt ; elle met le bon chemin là où il se tient,
et fait échouer les autres bruyamment.

La carte des modules (responsabilités, frontières, invariants) est dans `docs/ARCHITECTURE.md`.
Ce contrat-ci dit **pourquoi** elle est ainsi et **comment chaque règle est mécanisée**. Une règle
qu'aucune machine ne vérifie n'est pas une règle, c'est un vœu.

## 1. Comportements prévisibles de l'agent

| Comportement observé | Conséquence de conception |
| --- | --- |
| Recopie le pattern le plus proche | Le pattern le plus proche doit être le bon ; supprimer vite les mauvais exemples |
| Édite le fichier déjà ouvert | Le bon fichier doit être le plus évident : tout ce qui concerne un domaine vit dans son dossier |
| Prend le chemin le plus court qui compile | Le chemin correct doit être le plus court ; les raccourcis échouent au lint, aux types ou aux seams |
| N'ose pas supprimer du code dont il ne voit pas les appelants | Les appelants doivent être découvrables (un dossier par domaine, des entrées explicites) |
| Suit l'implémentation demandée même si elle viole un invariant | L'invariant doit être mécanique : la demande échoue avec une erreur qui nomme le chemin supporté |

## 2. Les cinq règles

| # | Règle | Comment c'est mécanisé ici | Preuve que ça mord | Non couvert |
| --- | --- | --- | --- | --- |
| 1 | Le chemin conventionnel demande moins de décisions que le raccourci | [TODO: CUSTOMIZE] structure des dossiers, scaffolding, noms réservés | [TODO: CUSTOMIZE] lint, test de structure | [TODO: CUSTOMIZE] |
| 2 | Une dépendance interdite échoue mécaniquement | [TODO: CUSTOMIZE] import-linter / dependency-cruiser / tsconfig | [TODO: CUSTOMIZE] canary | [TODO: CUSTOMIZE] |
| 3 | Chaque valeur durable a un seul écrivain | [TODO: CUSTOMIZE] config, horloge, base, état | [TODO: CUSTOMIZE] règle de dépendance | [TODO: CUSTOMIZE] |
| 4 | Le travail produit ajoute des fichiers isolés, pas des branches dans des racines partagées | [TODO: CUSTOMIZE] découverte par fichiers réservés | [TODO: CUSTOMIZE] check de structure | [TODO: CUSTOMIZE] |
| 5 | Les exceptions sont étroites, explicites et relues comme des changements d'architecture | `docs/lint-opt-outs.md` + ADR | garde-fou + canary | [TODO: CUSTOMIZE] |

Remplir la colonne « non couvert » honnêtement : c'est la dette, et elle sert de feuille de route.

## 3. Une erreur doit nommer le chemin supporté

Chaque garde-fou refusé doit dire quoi faire à la place, dans son message. Un nouveau garde-fou sans
message utile sera contourné.

## 4. L'échelle de correction

Quand une erreur se répète, monter l'échelle — du plus fort au plus faible :

1. **Rendre l'erreur impossible** : structure, type, API.
2. **La faire échouer en CI** : lint, typecheck, seam, test, carte de feature.
3. **Écrire un skill ou une règle** : l'agent peut l'oublier.
4. **La rattraper en review humaine** : le pire étage, celui qui coûte l'attention.

Une correction qui reste à l'étage 4 revient. Le passage à l'étage 2 exige **dans le même
changement** : la règle, un **canary** qui prouve qu'elle mord, et la correction des **instances
existantes**. `just guardrail-mine` agrège les findings des runs pour repérer les motifs récurrents.

## 5. Cartes de feature

`docs/features/<feature>.md` : ce qui doit être vrai, et **la commande qui le prouve**. C'est la
version exécutable d'un critère d'acceptation ; `just features` la vérifie dans `just check`.

## 6. Risque et auto-merge

`just risk <base>` classe les chemins touchés (high / medium / low). Données, déploiement,
dépendances, CI, gate et authentification sont des portes à sens unique ; UI, docs et tests sont
réversibles. `harness.json` → `pr.gate: auto` n'autorise l'auto-merge que du rayon faible, après CI
verte et review convergée.

Status: accepted (ADR 0015)
