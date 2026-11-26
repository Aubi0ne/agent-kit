# Lint opt-outs

Chaque changement de configuration lint, format ou types (règle coupée, assouplie, ajoutée) a sa
ligne ici, dans le même commit : `just guard` refuse sinon, même avec la levée humaine. Une règle
n'est coupée que si elle en contredit une autre ou bloque un cas légitime nommé.

| Date | Outil | Règle | Changement | Portée | Pourquoi | ADR |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| 2026-11-26 | oxlint | catégories `pedantic`, `style`, `restriction`, `nursery` | non activées | tout | Départ sur `correctness`, `suspicious`, `perf` ; à activer une par une, avec le ratchet pour l'existant | — |
| 2026-11-26 | Biome | linter | coupé | tout | oxlint est le linter ; Biome ne sert qu'au format | — |
| 2026-11-26 | knip | `ignoreDependencies` : Biome, oxlint, @swc/core | ajout | `package.json` | Outils appelés par `just` (et parser de dependency-cruiser), pas par des scripts npm | — |
