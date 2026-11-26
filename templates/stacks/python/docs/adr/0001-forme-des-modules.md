# Modules par domaine, entrées publiques, internes privés

Le code vit dans `src/app/<domaine>/` : son `__init__.py` est l'entrée publique du module, et tout
sous-module préfixé `_` (par convention `_lib/`) est privé. `just lint` le vérifie avec import-linter
(`private_modules` : un module `_xxx` ne s'importe que depuis son package parent, tests compris ;
`acyclic_siblings` : pas de cycle entre domaines). Pourquoi : les tests et les agents s'appuient sur
des interfaces stables, et un refactoring interne ne casse rien au dehors.

Les ADR sont append-only : une décision revue s'écrit dans une nouvelle ADR qui commence par
« Supersedes ADR-0001 ». Format : `0002-slug.md`, 1 à 3 phrases (contexte, décision, pourquoi).
