# Cartes de feature

Une carte par **capacité visible** : ce qui doit être vrai, et **la commande qui le prouve**. C'est
la version exécutable d'un critère d'acceptation — un agent peut se vérifier seul, et une revue
humaine peut valider sans lire le code.

- Copier `_TEMPLATE.md` vers `docs/features/<feature>.md`.
- Chaque ligne de `## Preuves` porte une commande **exécutable** (`just …`, `bun …`, `uv run …`,
  `pytest …`, `make …`). `just check` refuse une carte sans section obligatoire ou sans preuve.
- `just features` vérifie la **forme** de chaque preuve sans l'exécuter : une recette `just <x>`
  existe dans le justfile (`just --summary`), et tout argument qui ressemble à un chemin
  (`src/a.test.ts`, `tests/`) existe relativement à la racine — un glob est accepté s'il matche au
  moins un fichier. `just` absent échoue, jamais de faux vert.
- La carte décrit le **comportement**, pas l'implémentation : elle doit survivre à un refactoring.
- Si le projet a un registre d'écrans E2E, la section `## Écrans` le cite ; un écran sans carte est
  signalé, pas bloquant.

Une carte se met à jour **dans le même ticket** que le comportement qu'elle décrit.
