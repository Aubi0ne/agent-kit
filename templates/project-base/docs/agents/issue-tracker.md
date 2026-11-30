# Issue tracker: Local Markdown

Specs et tickets de ce dépôt sont des fichiers markdown versionnés (pas `.scratch/`).

## Conventions

- Une spec par fonctionnalité : `docs/specs/<feature-slug>.md`.
- Un fichier par ticket : `docs/tickets/<NN>-<slug>.md`, numérotés à partir de `01` dans l'ordre des
  dépendances, au format de `docs/tickets/_TEMPLATE.md` ; jamais un fichier de tickets combiné.
- Lignes en tête de ticket : `**Status:**` (rôles de `triage-labels.md`) et `**Blocked by:**`.
- Les échanges s'ajoutent en bas du fichier sous `## Comments`.

## When a skill says "publish to the issue tracker"

Créer le fichier sous `docs/specs/` ou `docs/tickets/` selon le cas.

## When a skill says "fetch the relevant ticket"

Lire le fichier au chemin donné (l'utilisateur passe le chemin ou le numéro).

## Passer à un vrai tracker

GitHub ou GitLab : relancer `/setup-matt-pocock-skills`, qui réécrit ce fichier. Le passage à un
tracker forge ne concerne que les **tickets** : les specs restent versionnées dans `docs/specs/`
(même convention de nommage et de validation), quel que soit l'outil de suivi.

Jira Data Center : le socle fournit la recette `tickets.kind: "recipe"` (`scripts/recipes/jira.mjs`,
recettes `just tickets-*`) ; voir `docs/agents/jira-recipe.md` pour les variables et l'exemple
`harness.json`.
