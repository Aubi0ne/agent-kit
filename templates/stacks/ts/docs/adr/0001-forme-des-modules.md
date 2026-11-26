# Modules par domaine, entrées publiques, internes privés

Le code vit dans `src/modules/<domaine>/` : les fichiers à la racine du module (`index.ts`, et au
besoin `client.ts`, `server.ts`…) sont ses entrées publiques ; ses sous-dossiers (`lib/`, `tests/`)
sont privés, pas de barrel qui ré-exporte. `just lint` le vérifie avec dependency-cruiser
(`.dependency-cruiser.cjs` : entrées seulement entre modules et depuis l'app, tests par les entrées,
`tests/` privé, pas de cycle). Pourquoi : les tests et les agents s'appuient sur des interfaces
stables, et un refactoring interne ne casse rien au dehors.

Les ADR sont append-only : une décision revue s'écrit dans une nouvelle ADR qui commence par
« Supersedes ADR-0001 ». Format : `0002-slug.md`, 1 à 3 phrases (contexte, décision, pourquoi).
