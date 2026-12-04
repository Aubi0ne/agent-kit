## Ticket
`docs/tickets/…` (ou lien) — critères `AC-n` couverts :

## Risque
**faible | moyen | élevé** — porte **réversible | à sens unique**, rayon `just risk <base>` (`RISK:` / `AUTO-MERGE:`).
Données, déploiement, dépendances, CI, gate ou authentification = sens unique ; UI, docs, tests = réversible.

## Changement
Ce qui change et pourquoi, en 3 lignes max, ou un schéma / diff-sketch.
`Tradeoffs / Hors périmètre` :

## Preuves
Niveau de preuve 1→5 (blast-radius) : 1 aucune · 2 déclarative (`just check` seul) · 3 artefact ciblé · 4 scénario AC-n observé · 5 scénario + cas limite/erreur sur le commit livré.
- **Avant :** test rouge / sortie constatée
  **Après :** test vert / sortie observée — `just check` `RESULT: PASS`
- **Non prouvé :** ce qui n'a pas été observé (obligatoire si niveau < 4 ; « rien » sinon)
- Décision difficile à défaire → ADR ; nouveau terme → `GLOSSARY.md` ; config lint/types → `docs/lint-opt-outs.md`

## Assistance IA
Agent(s) et workflow (ex. `ticket-to-pr`). Un humain relit et merge. Supprimer les sections vides.
