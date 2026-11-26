# Modules par domaine, entrées publiques, internes privés

[TODO: CUSTOMIZE] Le code est découpé en modules par domaine, jamais par couche technique. Chaque
module expose quelques fichiers d'entrée à sa racine (nommer les fichiers de la stack) ; tout le
reste est privé, et `just lint` refuse un import qui contourne ces entrées (nommer l'outil :
dependency-cruiser, import-linter, ArchUnit, depguard…). Pourquoi : les tests et les agents
s'appuient sur des interfaces stables, et un refactoring interne ne casse rien au dehors.

Les ADR sont append-only : une décision revue s'écrit dans une nouvelle ADR qui commence par
« Supersedes ADR-0001 ». Format : `0002-slug.md`, 1 à 3 phrases (contexte, décision, pourquoi).
