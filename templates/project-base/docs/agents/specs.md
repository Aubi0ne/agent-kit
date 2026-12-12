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

## Écrans et états (quand la spec touche une interface)

- Toute spec qui touche une interface — écran, composant visible, parcours utilisateur — porte une
  section « Écrans et états » : les écrans concernés, le parcours entre eux, et pour chaque écran les
  quatre états, **chargement**, **vide**, **erreur** et **succès**, avec ce qui est visible dans
  chacun (squelette ou `role="status"`, explication + action, cause + « Réessayer », confirmation).
  Un état sans objet pour un écran se dit explicitement (« sans objet : … »), il ne disparaît pas.
- Quand la question est visuelle (« à quoi ça doit ressembler »), la spec passe par le prototype UI
  (`prototype/UI.md`, branche UI du skill `prototype`) : plusieurs variantes structurellement
  différentes sur la route réelle, choix humain. La variante retenue est capturée à un viewport
  explicite ; cette capture devient la référence visuelle de la carte `docs/features/` de la
  capacité, déclarée dans `## Pilotage et pièges` au format lu par `featureCardVisuals` :

  - Référence visuelle : `docs/features/assets/<feature>.png` — viewport `1280x800`.

  Le code du prototype ne part pas en production (règles du skill) : restent la capture versionnée
  et la décision consignée dans la spec.
- Les maquettes et prototypes UI sont faits par **Claude Opus** (décision du 2026-12-10) : la matrice
  de délégation du Home (`models.json`) nomme Claude Opus pour la maquette et le prototype UI.

## Préséance

Une spec est l'historique d'un chantier, pas un contrat vivant : elle vieillit dès que le code évolue.
En cas de conflit, `docs/features/*.md` (comportement + preuve exécutable) l'emporte, puis `docs/adr/`, puis la
spec. Une spec `livré` ou `remplacé par …` se lit comme du contexte, jamais comme
une consigne.
