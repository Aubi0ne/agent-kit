# Issue tracker: Local Markdown

Specs et tickets de ce dépôt sont des fichiers markdown versionnés (pas `.scratch/`).

## Conventions

- Une spec par chantier : `docs/specs/<AAAA-MM-JJ>-<slug>-design.md`, avec une ligne `**Statut :**` en
  tête (`brouillon`, `validé`, `livré`, `remplacé par <spec>`). La dernière PR du chantier la passe à
  `livré`. On ne déplace ni ne supprime une spec livrée : les PRs et tickets pointent son chemin.
- Un fichier par ticket : `docs/tickets/<NN>-<slug>.md`, numérotés à partir de `01` dans l'ordre des
  dépendances, au format de `docs/tickets/_TEMPLATE.md` ; jamais un fichier de tickets combiné.
- Lignes en tête de ticket : `**Status:**` (rôles de `triage-labels.md`) et `**Blocked by:**`.
- Les échanges s'ajoutent en bas du fichier sous `## Comments`.

## When a skill says "publish to the issue tracker"

Créer le fichier sous `docs/specs/` ou `docs/tickets/` selon le cas.

## When a skill says "fetch the relevant ticket"

Lire le fichier au chemin donné (l'utilisateur passe le chemin ou le numéro).

## Préséance

Une spec est l'historique d'un chantier, pas un contrat vivant : elle peut vieillir dès que le code
évolue. En cas de conflit, `docs/features/*.md` (comportement + preuve exécutable) l'emporte, puis
`docs/adr/`, puis la spec. Une spec `livré` ou `remplacé par …` se lit comme du contexte, jamais comme
une consigne.

## Passer à un vrai tracker

GitHub ou GitLab : relancer `/setup-matt-pocock-skills`, qui réécrit ce fichier. Le passage à un
tracker forge ne concerne que les **tickets** : les specs restent versionnées dans `docs/specs/`
(même convention de nommage, de statut et de préséance), quel que soit l'outil de suivi. **Jamais
d'issue chapeau** : `/to-spec` n'ouvre pas d'issue pour la spec (ni label `ready-for-agent`), et
`/to-tickets` crée des tickets atomiques qui renvoient vers `docs/specs/<fichier>.md`.

Jira Data Center : le socle fournit la recette `tickets.kind: "recipe"` (`scripts/recipes/jira.mjs`,
recettes `just tickets-*`) ; voir `docs/agents/jira-recipe.md` pour les variables et l'exemple
`harness.json`.
