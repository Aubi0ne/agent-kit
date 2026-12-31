# Documentation

Index généré par `just docs-index` depuis `docs/nav.json` ; ne pas éditer à la main. Les specs, spikes et research sont des archives datées ; les ADR ont leur index généré.

## Démarrer
- [Quick start](quickstart.md)
- [README du Kit](../README.md)

## Comprendre
- [Les 3 couches](learn/les-3-couches.md)
- [La boucle d'un ticket](learn/la-boucle-d-un-ticket.md)
- [Garde-fous et preuves](learn/garde-fous-et-preuves.md)

## Guides
- [Reprendre un run échoué](guides/reprendre-un-run-echoue.md)
- [Lever le guard sur une PR de harnais](guides/lever-le-guard-sur-une-pr-de-harnais.md)
- [Changer le modèle d'un rôle](guides/changer-le-modele-dun-role.md)
- [Débloquer un run depuis son téléphone](guides/debloquer-un-run.md)
- [Relire une PR à regarder](guides/relire-une-pr-a-regarder.md)

## Référence
- [Architecture](ARCHITECTURE.md)
- [Glossaire](../GLOSSARY.md)
- [Standards de code](../standards/CODING_STANDARDS.md)

### Contrats agents
- [Workflows](agents/workflows.md)
- [Runs](agents/runs.md)
- [Dispatch](agents/dispatch.md)
- [Exécuteurs](agents/executors.md)
- [Modèles](agents/models.md)
- [Contrat harness.json](agents/contract.md)
- [Environnement](agents/env.md)
- [Skills](agents/skills.md)
- [Tickets](agents/issue-tracker.md)
- [Labels de triage](agents/triage-labels.md)
- [Specs](agents/specs.md)
- [Domaine](agents/domain.md)
- [Outils retirés](agents/retired-tools.md)

### Features
- [Description de PR](features/pr-description.md)
- [Revue de design](features/design-review.md)
- [Vérification UI (verify-ui)](features/verify-ui.md)
- [Learn : island de la boucle et archify](features/learn-boucle-island.md)
- [Outils retirés](features/retired-tools.md)
- [Catalogue de modèles](features/models-catalogue.md)
- [Allowlist de modèles](features/models-allowlist.md)
- [Branche et état du Home](features/check-home.md)
- [Règles UI](features/ui-rules.md)
- [Specs UI : écrans et états](features/specs-ui.md)
- [Diagnostics Effect](features/effect-diagnostics.md)
- [Schémas zod](features/zod-schemas.md)
- [Schémas pydantic](features/pydantic-schemas.md)
- [React Compiler (ts-web)](features/react-compiler.md)
- [Observabilité navigateur (ts-web)](features/observabilite-navigateur.md)
- [Suivis](features/followups.md)
- [Ratchet quotidien](features/ratchet.md)
- [Disjoncteur du dispatch](features/dispatch-circuit-breaker.md)
- [Commentaires de ticket](features/ticket-comments.md)
- [CI par impact](features/ci-impact.md)
- [Redémarrage T3](features/t3-restart.md)
- [Rétention des worktrees](features/prune-worktrees.md)
- [Runs observables](features/runs.md)
- [Glance](features/glance.md)
- [Nouveautés (whats-new)](features/whats-new.md)
- [Scan de secrets](features/secret-scan.md)
- [Outcomes post-merge](features/outcomes.md)
- [Tickets orphelins](features/orphans.md)
- [Manifeste de pose et diff des templates](features/templates-manifest.md)
- [Réutilisation d'un just check vert](features/reuse-check.md)

### Ops
- [Site de documentation](ops/docs-site.md)

### Pour les agents
- [AGENTS.md](https://github.com/Aubi0ne/agent-kit/blob/main/AGENTS.md)
- [Skills du kit](https://github.com/Aubi0ne/agent-kit/tree/main/.agents/skills)

## Décisions
- [Index des ADR](adr/README.md)

Archives datées : [specs/](specs/) · [spikes/](spikes/) · [research/](research/)
