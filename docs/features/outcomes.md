---
globs:
  - harness/core.ts
  - harness/briefs.ts
  - tests/core.test.ts
---

# Outcomes post-merge : la rétro lit ce qui casse après le merge

## Ce que ça fait

`collectRetroFacts` (`harness/core.ts`) écrit une section `outcomes` dans `facts.json`, en plus
des signaux pré-merge (findings de review, coût par modèle). Les événements comptés sont ceux de
la semaine de rétro ; leurs PR d'origine sont cherchées avec une fenêtre glissante
(`OUTCOME_WINDOW_DAYS = 30` jours avant la semaine), pour attraper le fix d'une PR mergée avant
la semaine.

Trois kinds, définis par `buildRepoOutcomes` (pur, testé sans appel réseau) :

- `revert` : commit `Revert "…"` (la forme reconnue par `conventional.sh`), relié à la PR par le
  SHA reverti (`This reverts commit …`), une référence `#N`/`pull/N`, ou le titre reverti.
- `fix-forward` : commit `fix(…)` postérieur au merge, dans les 30 jours, qui touche les fichiers
  de la PR ou la référence. Le squash qui land une PR n'est pas son propre fix-forward ; un fix
  hors fenêtre ou sans PR concernée n'est pas un outcome du tout.
- `bug-issue` : issue labellée `bug` référençant une PR agent (branche `agent/…` ou corps
  produit par le harness).

Chaque outcome lié porte la PR d'origine (`pr`, `prUrl`), son rayon `risk.mjs` et son niveau de
preuve tels qu'enregistrés dans le corps de la PR à son ouverture (`parsePrProofFacts`, inverse
des lignes écrites par `prBody`), ses jours après merge (`daysAfterMerge`) et ses `bugClasses`
croisés avec les findings du run lié par `Closes #N` (`prOutcomeContext`). Sans lien prouvé,
l'outcome est `unlinked` : `risk: unknown`, aucun `bugClass` inventé. Le total est toujours
accompagné de ses identifiants (`by_kind[kind].ids`, `ids`, `by_risk`) — explain-the-number ;
le brief `analyse` (`harness/briefs.ts`) exige de citer les deux et de croiser `bugClass` :
un outcome sur une PR `risk: low` dont les findings portaient déjà la même classe signale un
angle mort de review ou de vérification. Une source illisible (forge, git local) est nommée dans
`outcomes.skipped`, jamais convertie en zéro. Une semaine sans PR mergée ni finding mais avec
outcome n'est plus sautée par `weekly-retro@5`.

## Preuves

| Critère | Commande | Preuve attendue |
| --- | --- | --- |
| Builder pur : revert (SHA), fix-forward dans la fenêtre, bug lié ; squash, hors-fenêtre, PR non-agent et labels non-`bug` exclus ; comptages et ids | `just check-core` | `rétro outcomes : revert, fix-forward et bug reliés à la PR agent (risk, preuve, bugClass)` vert dans `tests/core.test.ts` |
| Intégration : dépôt git réel daté + faux `gh`, PR mergée avant la semaine retrouvée par la fenêtre, section `outcomes` de `facts.json`, brief `analyse` qui croise `bugClass` | `just check-core` | `rétro outcomes : collectRetroFacts relie une semaine de git et de forge à la PR mergée avant la semaine` vert |
| Workflow `weekly-retro@5` : schéma `outcomes` de l'étape `facts`, semaine outcome-only non sautée, empreinte alignée | `just check-workflows` | `ok .t3/workflows/weekly-retro.ts (weekly-retro)` |
| Cartes et navigation indexées | `just check-docs` | `docs-index : OK` |
| Le kit reste vert | `just check` | `RESULT: PASS` |

## Hors périmètre

- Alerte ou suivi automatique au fil de l'eau (le digest reste hebdomadaire et lu par un humain
  en `weekly-retro` ; `after-merge` ne journalise que le merge).
- Cause racine, sévérité réelle en production, incidents et SLO : un outcome est un signal de
  rétro daté et lié, pas un diagnostic.
- Calibration automatique de `risk.mjs` ou du gate PR à partir des outcomes : les outcomes
  informent l'analyste, ils ne changent aucune porte tout seuls.
- Outcomes au-delà de la fenêtre de 30 jours (revert tardif, bug vieux) : non collectés.

## Risques connus

- Lien par fichiers heuristique : un fix qui retouche les fichiers d'une PR dans la fenêtre peut
  être fortuit ; l'outcome est un candidat à regarder, pas une preuve de causalité.
- Merges non-squash : les commits de branche d'une PR `fix…` mergée par merge commit ne portent
  pas le SHA de merge ; seul le SHA du commit de merge est connu — des faux positifs non liés
  restent possibles sur ces dépôts.
- PR sans corps harness (humaine, ancienne, tronquée) : risque `unknown`, preuve absente,
  `bugClasses` vides — jamais devinés.
- Fichiers de PR lus par l'API de la forge (100 par page) : une PR monstre peut perdre le lien
  par fichiers ; la référence explicite reste liante.
- Fenêtre non écoulée : une PR récente sans outcome n'est pas prouvée sûre.
