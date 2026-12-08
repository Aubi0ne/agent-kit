# Documentation

Index des docs vivants du Kit. Les specs, spikes et research sont des archives datées ; les ADR ont
leur index généré.

## Comprendre

- [Architecture](ARCHITECTURE.md) — la carte : couches, composants, boucle d'un ticket, où ajouter X.
- [README du Kit](../README.md) — objectif, modèle en 3 couches, démarrage.
- [AGENTS.md](../AGENTS.md) — consignes du kit.
- [GLOSSARY.md](../GLOSSARY.md) — langage du domaine.
- [standards/CODING_STANDARDS.md](../standards/CODING_STANDARDS.md) — règles `STD-xxx` de la review.

## Contrats agents

- [workflows.md](agents/workflows.md) — workflows T3, versions, déploiement, gate PR, levées du guard.
- [executors.md](agents/executors.md) — Exécuteur, Cage, contrat JSON.
- [models.md](agents/models.md) — matrice de modèles, fallbacks, quotas.
- [skills.md](agents/skills.md) — skills maison et vendorisés.
- [issue-tracker.md](agents/issue-tracker.md) — tickets GitHub, labels, migration.
- [triage-labels.md](agents/triage-labels.md) — rôles canoniques.
- [specs.md](agents/specs.md) — specs dans `docs/specs/`.
- [domain.md](agents/domain.md) — docs de domaine, ADR, glossaire.

## Décisions

- [Index des ADR](adr/README.md) — généré par `just adr-index`.

## Features

- [ui-rules.md](features/ui-rules.md) — règles UI/UX du profil `ts-web`.
- [effect-diagnostics.md](features/effect-diagnostics.md) — diagnostics Effect du profil `ts-effect`.

## Ops

- [Site docsify](ops/docs-site.md) — Dokploy static tailnet-only (`docs.fabertools.app`).

## Archives datées

- [specs/](specs/) — specs de chantier, statut en tête.
- [spikes/](spikes/) — spikes datés.
- [research/](research/) — recherches datées.
