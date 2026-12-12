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

## Frontmatter `globs:` (optionnel)

Une carte peut déclarer les fichiers qu'elle couvre, dans un frontmatter YAML en tête de fichier :

```markdown
---
globs:
  - src/billing/**
  - tests/billing/**
---
```

`/verify` et `review` injectent en priorité les cartes dont un glob matche un fichier du diff ; sans
frontmatter, ou si aucune carte ne matche, le harnais replie sur ce README (fail-closed). `just
features` vérifie chaque glob : la liste doit être non vide et chaque motif doit matcher au moins un
fichier (sauf exemples de `_TEMPLATE.md` / README). Une carte sans frontmatter reste valide.

## Pilotage et pièges

La section `## Pilotage et pièges` (optionnelle) décrit comment atteindre et piloter la capacité du
point de vue utilisateur (commande, route, écran) et les pièges connus : données à préparer, état à
éviter, limite déjà observée. Elle ne remplace aucune des quatre sections obligatoires (`Ce que ça
fait`, `Preuves`, `Hors périmètre`, `Risques connus`).

Une carte UI peut y déclarer une **référence visuelle** versionnée et le viewport de comparaison :

```markdown
## Pilotage et pièges

- Référence visuelle : `docs/features/assets/<feature>.png` — viewport `1280x800`.
```

La référence est la capture de la variante retenue du prototype UI (`prototype/UI.md`, cf.
`docs/agents/specs.md`, « Écrans et états »). Quand cette carte est ciblée par le diff, `/verify`
exige une capture (ou une vidéo) du parcours au même viewport dans `$VERIFY_ARTIFACTS_DIR`, puis une
comparaison explicite à la référence : écarts listés, ou « Non prouvé » si la référence manque. Un
build vert ne vaut jamais preuve visuelle.
`just features` refuse une référence déclarée dont le fichier n'existe pas.

Une carte se met à jour **dans le même ticket** que le comportement qu'elle décrit.
