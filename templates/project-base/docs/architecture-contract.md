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

Couvert : préfixe exécutable, recette `just <x>` présente dans le justfile (`just --summary`),
chemins cités existants (globs compris) ; `just` absent échoue au lieu de passer (STD-010).
Non couvert : la commande n'est **pas exécutée** — la preuve est réelle, pas encore jouée.

## 6. Ce que les tests prouvent — et comment un agent les contourne

Un test écrit par l'agent sur son propre code partage ses angles morts ; un agent pressé de passer
au vert préfère tordre la preuve que le code. Chaque contournement connu a sa parade et sa limite :

| Contournement | Parade mécanique | Non couvert |
| --- | --- | --- |
| Désactiver, isoler ou supprimer un test | `just guard` (règles 1 et 3) + canary | — |
| Truquer le runner (hook pytest, setup ou reporter qui réécrit les verdicts) | `just guard` (règles 5 et 8) + canary `runner-hook` | Un hook déguisé que les motifs ne reconnaissent pas |
| Affaiblir une assertion existante (STD-034 ⛔) | `just guard` (règle 9) refuse un retrait net d'assertion ou de ligne de `## Preuves` + canary `assertion-removal` | Une assertion affaiblie sans être retirée (`toBe(3)` → `toBeGreaterThan(0)`) reste non couverte : review |
| Tests creux, redondants ou sur-mockés (STD-038) | Review (`test-gap`) ; plancher de couverture | La couverture se gonfle avec des tests creux |
| Mock local qui diverge du vrai service (STD-037) | Suite de contrat partagée fake / réel | Dérive tant que le projet `live` n'est pas lancé |
| Se vérifier soi-même | Agent `verify` frais, sur un autre modèle (`models.json` du Home) | Il lit encore le code du worktree |

[TODO: CUSTOMIZE] ajouter les contournements propres au projet (ex. seed de base de données
modifiée, fixture partagée élargie).

## 7. Mutation testing incrémental

La couverture prouve qu'une ligne est exécutée, pas qu'un test la défend. `just mutate` mute les
fichiers source du diff (StrykerJS ou mutmut) et `just mutate-raise` fige le score par fichier dans
`mutation-floor.tsv` ; un score qui baisse échoue. Hors `just check` (trop lent), lancé par la CI et
avant `/verify` quand la recette existe. Voir ADR 0017.

## 8. Risque et gate PR

`just risk [base]` classe les chemins touchés depuis la merge-base, renommages éclatés (source et
destination) et changements non commités compris. **Fermé par défaut** : seuls docs, UI et tests
*ajoutés* sont low ; un chemin inconnu est medium. Données, déploiement, dépendances (à toute
profondeur), CI, gate (`justfile`, `harness.json`, `.claude/`…), configs lint/types, secrets, auth et
tests modifiés ou supprimés sont high. Diff vide, base introuvable ou égale à HEAD : high, code 2.
Base par défaut : `AGENT_GUARD_BASE`, sinon `origin/HEAD`, sinon `main`. `pr.gate` est lu dans le
`harness.json` **de la base** : une branche ne choisit pas son gate.

Mécanisation : en `pr.gate: auto`, `core.prGateReasons` n'ouvre la PR prête que si le rayon est
`low` et qu'aucune autre raison n'est signalée ; toute raison l'ouvre en brouillon (`## À regarder`),
sans question (script absent ou illisible = inconnu = brouillon). Un échec soft du guard **limité à
des fichiers protégés** vaut levée déléguée, bornée à ces fichiers (`## Levée de guard`, label
`allow-guard-changes` posé sur la PR) ; un autre constat soft reste à corriger. Un run qui
n'aboutit pas (`/verify` rouge après correction, review encore bloquée, `just check` rouge, mutation
rouge) n'ouvre **aucune PR** : commit de sauvegarde, branche `agent/*` poussée, issue commentée avec
la raison et le lien `compare`, label `agent:failed` ; le ticket n'est jamais remis prêt. En
`human`, ces échecs posent leur question avant tout push. Le merge reste humain.

Status: accepted (ADR 0015, précisée par ADR 0016, 0017 et 0020)
