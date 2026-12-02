## Ticket
`docs/tickets/…` (ou lien) — critères `AC-n` couverts :

## Risque
**<faible | moyen | élevé>** — `just risk <base>` (`RISK:` / `AUTO-MERGE:`).
Une phrase : le rayon d'impact, pas la probabilité. Données, déploiement, dépendances, CI, gate ou
authentification = porte à sens unique ; UI, docs et tests = réversible.

## Changement
Ce qui change et pourquoi, en 3 lignes.

## Preuves
- [ ] `just guard && just check` : `RESULT: PASS` sur le dernier commit
- [ ] `/verify` : scénario joué, artefacts (logs, captures) joints ou liés
- [ ] Décision difficile à défaire → nouvelle ADR ; nouveau terme → `GLOSSARY.md`
- [ ] Config lint/types touchée → ligne dans `docs/lint-opt-outs.md`

## Assistance IA
Agent(s) et workflow utilisés (ex. `ticket-to-pr`), ou « aucune ». Un humain relit et merge.
