# Documentation

Index des docs vivants du Kit. Les specs, spikes et research sont des archives datées ; les ADR ont
leur index généré.

## Démarrer

- [quickstart.md](quickstart.md) — faire passer un ticket jusqu'à la PR.

## Comprendre

- [Architecture](ARCHITECTURE.md) — la carte : couches, composants, boucle d'un ticket, où ajouter X.
- [README du Kit](../README.md) — objectif, modèle en 3 couches, démarrage.
- [AGENTS.md](../AGENTS.md) — consignes du kit.
- [GLOSSARY.md](../GLOSSARY.md) — langage du domaine.
- [standards/CODING_STANDARDS.md](../standards/CODING_STANDARDS.md) — règles `STD-xxx` de la review.

## Contrats agents

- [workflows.md](agents/workflows.md) — versions, snapshot, garde-fou et déploiement drainé.
- [runs.md](agents/runs.md) — étapes, questions, gate PR, échecs, levée du guard, labels.
- [executors.md](agents/executors.md) — Exécuteur, Cage, contrat JSON.
- [models.md](agents/models.md) — matrice de modèles, fallback à l'exécution.
- [contract.md](agents/contract.md) — champs de `harness.json` : type, valeurs, défaut, effet.
- [env.md](agents/env.md) — variables d'environnement et constantes lues par le kit.
- [skills.md](agents/skills.md) — skills maison et vendorisés.
- [issue-tracker.md](agents/issue-tracker.md) — tickets GitHub, conventions, migration.
- [triage-labels.md](agents/triage-labels.md) — rôles canoniques.
- [specs.md](agents/specs.md) — specs dans `docs/specs/`.
- [domain.md](agents/domain.md) — docs de domaine, ADR, glossaire.
- [retired-tools.md](agents/retired-tools.md) — liste noire des outils retirés ; leur mention hors historique échoue.

## Décisions

- [Index des ADR](adr/README.md) — généré par `just adr-index`.

## Features

- [pr-description.md](features/pr-description.md) — problème d'abord, modèles en pied, secrets masqués.
- [design-review.md](features/design-review.md) — captures `shots` en Cage, relecteur `DR-n` distinct, publication PR.
- [retired-tools.md](features/retired-tools.md) — liste noire versionnée et canary du contrôle.
- [models-catalogue.md](features/models-catalogue.md) — modèles routés validés contre le catalogue T3 hors-ligne.
- [ui-rules.md](features/ui-rules.md) — règles UI/UX du profil `ts-web`.
- [effect-diagnostics.md](features/effect-diagnostics.md) — diagnostics Effect du profil `ts-effect`.
- [followups.md](features/followups.md) — `rework` et `after-merge`, déclenchés par le tick de `dispatch`.
- [ticket-comments.md](features/ticket-comments.md) — commentaires d'issue allowlistés, en bloc de données figé.
- [t3-restart.md](features/t3-restart.md) — `just t3-restart`, attente de l'enregistrement et runs à reprendre.

## Ops

- [Site docsify](ops/docs-site.md) — Dokploy static tailnet-only (`docs.fabertools.app`).

## Archives datées

- [specs/](specs/) — specs de chantier, statut en tête.
- [spikes/](spikes/) — spikes datés.
- [research/](research/) — recherches datées.
