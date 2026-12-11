# effect/Schema : les entrées externes se parscent par un schéma

Toute entrée externe (réponse HTTP, JSON relu) est parsée une fois, à la frontière, par un schéma
du profil — ici `effect/Schema`, jamais recopié à la main ; le type est déduit du schéma, et un
type marqué (`Schema.brand`) n'est produit que par ce parse. Pourquoi : un schéma prouve la forme
réelle et donne le type, quand un garde manuel (`typeof`, `in`) recopie les deux et dérive. Voir
l'exemple de l'annuaire (`src/modules/directory/`, masqué en `effect/Schema` dans ce profil ; la
version zod de l'API classique vit dans les profils `ts`/`ts-web`, ADR 0030 du kit). Ce fichier
masque l'ADR 0002 du profil `ts`, dont la recommandation zod ne s'applique pas ici.
