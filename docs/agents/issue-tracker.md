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
- Cycle de vie des labels (dispatch, `agent:failed`, `allow-guard-changes`, remise en file) :
  [runs.md](runs.md#labels-du-cycle-de-vie).
- Les échanges s'ajoutent en commentaires de l'issue. Seuls les commentaires d'un `OWNER`, `MEMBER`
  ou `COLLABORATOR` entrent dans le brief (allowlist `tickets.comments` de `harness.json`) ; les
  autres sont ignorés et le rejet est journalisé. Le corps seul porte `**Blocked by:**` : un blocker
  ne s'obtient jamais en commentaire ([carte](../features/ticket-comments.md)).

## Migration

Les anciens tickets Markdown `01…04` ont été migrés vers les issues #28 à #31 (2026-11-29), puis
retirés du dépôt (#198) : l'historique git les conserve, et leurs anciennes URL redirigent ici.

## Passer à un autre tracker

GitHub ou GitLab : relancer `/setup-matt-pocock-skills`, puis mettre à jour `harness.json`
(`tickets.kind: "github"` ou `"recipe"`) et valider avec `just check-contract .`.
