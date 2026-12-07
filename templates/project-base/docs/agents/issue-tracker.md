# Issue tracker: Local Markdown

Specs et tickets de ce dépôt sont des fichiers markdown versionnés (pas `.scratch/`).
Règles des specs (statut, préséance, jamais d'issue chapeau) : `docs/agents/specs.md`, qui prime.

## Conventions

- Un fichier par ticket : `docs/tickets/<NN>-<slug>.md`, numérotés à partir de `01` dans l'ordre des
  dépendances, au format de `docs/tickets/_TEMPLATE.md` ; jamais un fichier de tickets combiné.
- Lignes en tête de ticket : `**Status:**` (rôles de `triage-labels.md`), `**Blocked by:**` et,
  une fois une PR ouverte par `linkPr`, `**PR:**` (`**Status:**` passe à `agent:pr-open`).
- Run qui n'aboutit pas en `pr.gate: auto` : aucune PR, le harness pousse la branche `agent/*` et
  passe `**Status:** failed`. Pour relancer, repasser `**Status:** ready-for-agent` ; le harness ne
  remet jamais le ticket prêt de lui-même.
- Remise en file manuelle (ex. PR fermée à relancer) : repasser `**Status:** ready-for-agent` et
  retirer ou vider la ligne `**PR:**` (`None`, `aucun`/`aucune`, `—`, `-` ou vide sont ignorés).
- Les échanges s'ajoutent en bas du fichier sous `## Comments`.

## When a skill says "publish to the issue tracker"

Créer le fichier sous `docs/specs/` ou `docs/tickets/` selon le cas.

## When a skill says "fetch the relevant ticket"

Lire le fichier au chemin donné (l'utilisateur passe le chemin ou le numéro).

## Passer à un vrai tracker

GitHub ou GitLab : relancer `/setup-matt-pocock-skills`, qui réécrit ce fichier. Le passage à un
tracker forge ne concerne que les **tickets** : les specs restent régies par `docs/agents/specs.md`,
que le setup ne touche pas.

Jira Data Center : le socle fournit la recette `tickets.kind: "recipe"` (`scripts/recipes/jira.mjs`,
recettes `just tickets-*`) ; voir `docs/agents/jira-recipe.md` pour les variables et l'exemple
`harness.json`.
