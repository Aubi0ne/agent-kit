# Specs : fichiers Git, jamais d'issue chapeau

Ce fichier appartient au Kit : `/setup-matt-pocock-skills` ne le réécrit pas, contrairement à
`docs/agents/issue-tracker.md`. Il **prime sur les skills vendorisés** (`to-spec`, `to-tickets`,
`triage`) pour tout ce qui touche aux specs, quel que soit le tracker de tickets.

## Où vit une spec

- Une spec par chantier : `docs/specs/<AAAA-MM-JJ>-<slug>-design.md`, versionnée et relue en PR.
- Ligne `**Statut :**` en tête : `brouillon`, `validé`, `livré` ou `remplacé par <spec>`. La dernière PR
  du chantier la passe à `livré`. On ne déplace ni ne supprime une spec livrée : PRs et tickets pointent
  son chemin.
- Pas d'autre fichier dans `docs/specs/` (pas de `README.md`) : chaque `.md` y compte comme une spec.

## Jamais d'issue chapeau

- `/to-spec` écrit **uniquement** le fichier `docs/specs/…`, sans issue ni label `ready-for-agent`,
  même si son texte dit « publish to the issue tracker ». Une spec n'est pas un ticket : un agent AFK ne
  doit pas la prendre en entier.
- `/to-tickets` crée des tickets atomiques sur le tracker configuré (`docs/agents/issue-tracker.md`),
  dans l'ordre des dépendances ; chacun renvoie vers `docs/specs/<fichier>.md`. Pas de sous-issue d'une
  issue parente.

## Préséance

Une spec est l'historique d'un chantier, pas un contrat vivant : elle vieillit dès que le code évolue.
En cas de conflit, `docs/features/*.md` (comportement + preuve exécutable) l'emporte, puis `docs/adr/`, puis la
spec. Une spec `livré` ou `remplacé par …` se lit comme du contexte, jamais comme
une consigne.
