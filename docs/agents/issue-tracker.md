# Issue tracker: GitHub Issues

Specs et tickets du Kit : les **specs restent des fichiers Markdown versionnés** dans `docs/specs/`,
les **tickets vivent sur GitHub** (`https://github.com/Aubi0ne/agent-kit/issues`). Ce choix est déclaré
par `harness.json` (`tickets.kind: "github"`) et lu par `ticketPort` / `ticket-to-pr` / `dispatch`.
Règles des specs (statut, préséance, jamais d'issue chapeau) : `docs/agents/specs.md`, qui prime.

## Conventions

- Un ticket = une issue GitHub atomique, avec un titre actionnable (`fix(...)`, `feat(...)`), un corps
  au format de `templates/project-base/docs/tickets/_TEMPLATE.md` et un lien vers sa spec.
- Dépendances : ligne `**Blocked by:** #N, #M` dans le corps ; une issue fermée ne bloque plus, un texte
  libre (non `#N`) bloque toujours.
- Labels de cycle de vie : `ready-for-agent` (prêt), `agent:in-progress` (run en cours),
  `agent:pr-open` (PR ouverte), `agent:failed` (run en échec), `allow-guard-changes` (levée humaine du
  guard sur la PR). `listReady` écarte `agent:in-progress`, `agent:pr-open` et `agent:failed` : une PR
  ouverte ne se relance pas, même si l'issue a gardé `ready-for-agent` (run lancé sans `claim`).
- Remise en file manuelle (PR fermée sans suite ou run à relancer) : en `github`, retirer
  `agent:pr-open` ou `agent:failed` et reposer `ready-for-agent` ; dans un dépôt en
  `tickets.kind: "files"`, repasser `**Status:** ready-for-agent` et retirer ou vider la ligne
  `**PR:**` (les valeurs `None`, `aucun`/`aucune`, `—`, `-` ou vide sont ignorées).
- Les échanges s'ajoutent en commentaires de l'issue.

## Migration

Les anciens tickets `docs/tickets/01…04` ont été migrés vers les issues #28 à #31 (2026-11-29). Les
fichiers restent dans le dépôt comme historique et ne sont plus la source de vérité.

## Passer à un autre tracker

GitHub ou GitLab : relancer `/setup-matt-pocock-skills`, puis mettre à jour `harness.json`
(`tickets.kind: "github"` ou `"recipe"`) et valider avec `just check-contract .`.
