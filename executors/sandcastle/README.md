# Exécuteur Sandcastle

Contrat JSON, Cage et tests de l'Exécuteur (ADR 0019). Le kit ne l'installe pas : `just check` ne
l'exige jamais. Voir [docs/agents/executors.md](../../docs/agents/executors.md).

```bash
cd executors/sandcastle
npm ci --ignore-scripts
node runner.mjs < requete.json   # réponse JSON sur la dernière ligne de stdout
just check-executor-unit         # depuis la racine du kit, sans Docker ni npm install
just check-executor              # depuis la racine, Docker requis
```
