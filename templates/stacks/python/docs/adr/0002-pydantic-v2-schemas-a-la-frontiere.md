# pydantic v2 : les entrées externes se parscent par un schéma

Toute entrée externe (réponse HTTP, variable d'environnement, JSON relu) est parsée une fois, à la
frontière, par un modèle pydantic v2 (`model_validate`) ; le type manipulé est celui du modèle,
et un type marqué (`NewType`, produit uniquement par `parse_user_id`) n'est jamais fabriqué par
une assertion de type. Pourquoi : un schéma prouve la forme réelle et donne le type, quand un
garde manuel (`isinstance`, `cast`) recopie les deux et dérive ; les modèles de réponse sont
`strict` et `frozen`, les champs inconnus ignorés. Voir l'exemple de l'annuaire
(`src/app/directory/`) et le module `config` unique (`src/app/config/`), qui valide un
`Mapping` injecté par le point d'entrée. Décision du kit du 2026-12-11 (ADR 0031 du kit).
