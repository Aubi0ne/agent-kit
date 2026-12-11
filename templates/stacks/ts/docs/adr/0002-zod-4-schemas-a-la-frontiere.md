# zod 4 (API classique) : les entrées externes se parscent par un schéma

Toute entrée externe (réponse HTTP, variable d'environnement, JSON relu) est parsée une fois, à la
frontière, par un schéma zod de l'API classique (`zod`) ; le type est inféré du schéma
(`z.infer`), et un type marqué (`.brand()`) n'est produit que par ce parse, jamais par une assertion
`as`. Pourquoi : un schéma prouve la forme réelle et donne le type, quand un garde manuel (`typeof`,
`in`) recopie les deux et dérive ; quand un `undefined` explicite doit être refusé
(`exactOptionalPropertyTypes`), le schéma utilise `.exactOptional()` plutôt que `.optional()`. Voir
l'exemple de l'annuaire (`src/modules/directory/`) et, en `ts-web`, le module `env` unique
(`src/config/`). Décision du kit du 2026-12-10 (ADR 0030 du kit) ; `ts-effect` garde `effect/Schema`.
