# [TODO: CUSTOMIZE] Nom du projet

[TODO: CUSTOMIZE] Ce que fait le projet, pour qui, en deux phrases.

## Démarrer

```sh
just setup   # une fois : active le pre-commit
just check   # lint, types, tests unitaires, docs, canaries
[TODO: CUSTOMIZE] commande de lancement local
```

Prérequis : [TODO: CUSTOMIZE] toolchain et versions, `just`, `git`.

## Configuration

Chaque variable d'environnement est listée ici et dans `.env.example`. Tickets dans Jira Data
Center : la recette du socle (`scripts/recipes/jira.mjs`, `harness.json` en `tickets.kind: "recipe"`)
et ses variables sont documentées dans `docs/agents/jira-recipe.md`.

| Variable | Obligatoire | Défaut | Rôle |
| :--- | :--- | :--- | :--- |
| [TODO: CUSTOMIZE] | | | |

<!-- >>> livraison-kit -->
## Déployer

Circuit (ADR 0002) : merge sur `main` → `just build` construit l'artefact du commit → déploiement et
vérification en dev → promotion du même artefact vers staging puis prod (workflow `promote`), après
approbation. Tags `deploy/<env>/<sha>` (historique) et `deployed/<env>` (ce qui tourne) ; vérification
en échec ⇒ retour automatique au précédent ; la mise en prod pose la version SemVer et ses notes.

À configurer une fois :
- `deploy.just` : `build`, `deploy-to <env> <sha>`, `smoke <env>` ([TODO: CUSTOMIZE] plateforme) ;
- forge : environnements `dev`, `staging`, `prod` ; validateurs requis sur `staging` et `prod`
  (GitHub : Settings → Environments ; GitLab : Protected environments + `DEPLOY_TOKEN`).

<!-- <<< livraison-kit -->
<!-- >>> livraison-externe -->
## Déployer

Livraison externe (ADR 0002) : [TODO: CUSTOMIZE] outil et circuit (ex. pipeline de déploiement, GitOps).
Ce dépôt prouve chaque changement par sa CI de PR/MR (`just guard`, `just check`, `just test`).

<!-- <<< livraison-externe -->
## Contribuer

Agents et humains suivent `AGENTS.md`. Décisions : `docs/adr/`. Langage du domaine : `GLOSSARY.md`.
