# Issue tracker: GitHub Issues

Specs et tickets du Kit : les **specs restent des fichiers Markdown versionnés** dans `docs/specs/`,
les **tickets vivent sur GitHub** (`https://github.com/Aubi0ne/agent-kit/issues`). Ce choix est déclaré
par `harness.json` (`tickets.kind: "github"`) et lu par `ticketPort` / `ticket-to-pr` / `dispatch`.

## Conventions

- Une spec par chantier : `docs/specs/<AAAA-MM-JJ>-<slug>-design.md`, avec une ligne `**Statut :**` en
  tête (`brouillon`, `validé`, `livré`, `remplacé par <spec>`). La dernière PR du chantier la passe à
  `livré`. On ne déplace ni ne supprime une spec livrée : les PRs et tickets pointent son chemin.
- **Jamais d'issue chapeau** : la spec ne devient pas une issue GitHub. Seuls les tickets atomiques vont
  sur GitHub ; chacun renvoie vers `docs/specs/<fichier>.md` dans son corps.
- Un ticket = une issue GitHub, avec un titre actionnable (`fix(...)`, `feat(...)`) et un corps au format
  de `templates/project-base/docs/tickets/_TEMPLATE.md`.
- Dépendances : ligne `**Blocked by:** #N, #M` dans le corps ; une issue fermée ne bloque plus, un texte
  libre (non `#N`) bloque toujours.
- Labels de cycle de vie : `ready-for-agent` (prêt), `agent:in-progress` (run en cours),
  `agent:pr-open` (PR ouverte), `agent:failed` (run en échec), `allow-guard-changes` (levée humaine du
  guard sur la PR).
- Les échanges s'ajoutent en commentaires de l'issue.

## Quand un skill dit « publish to the issue tracker »

- `/to-spec` : écrire **uniquement** le fichier `docs/specs/…` (dans une PR), sans issue ni label
  `ready-for-agent`. Une spec n'est pas un ticket : un agent AFK ne doit pas la prendre en entier.
- `/to-tickets` : une issue par ticket atomique, dans l'ordre des dépendances, avec
  `**Blocked by:** #N` nu et le label `ready-for-agent`. Pas de sous-issue d'une issue parente.

## Préséance

Une spec est l'historique d'un chantier, pas un contrat vivant : elle peut vieillir dès que le code
évolue. En cas de conflit, les décisions de `docs/adr/` l'emportent sur la spec, et le code testé sur
les deux. Une spec `livré` ou `remplacé par …` se lit comme du contexte, jamais comme une consigne.

## Migration

Les anciens tickets `docs/tickets/01…04` ont été migrés vers les issues #28 à #31 (2026-11-29). Les
fichiers restent dans le dépôt comme historique et ne sont plus la source de vérité.

## Passer à un autre tracker

GitHub ou GitLab : relancer `/setup-matt-pocock-skills`, puis mettre à jour `harness.json`
(`tickets.kind: "github"` ou `"recipe"`) et valider avec `just check-contract .`.
