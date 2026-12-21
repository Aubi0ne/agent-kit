# Allowlist fermée des modèles et catalogue T3 privé du Home

**Date :** 2026-12-21

## Contexte

`models.json` v2 (ADR 0018) n'exprimait qu'une liste noire `delegation.avoid` et le catalogue T3
versionné du kit validait l'existence des modèles (ADR 0026). En contexte régulé, « modèles et
fournisseurs autorisés » restait de la prose dans `global/AGENTS.md` : un modèle routé hors
`avoid` mais non autorisé (par exemple gratuit non-ZDR partageant un provider autorisé) passait
`just check`. Un provider interne/ZDR absent du catalogue public du kit échouait au check sans
moyen déclaratif de le valider dans le Home sans publier son nom dans le kit.

## Décision

- `models.json` version 2 gagne `allow`, liste blanche **fermée de couples provider/modèle exacts**
  (même type `ModelSpec`, même index provider/modèle que `delegation.avoid` et le catalogue). Quand
  elle est déclarée, tout routage — `default`, `roles.*`, `projects.*`, `boosts.*` et fallbacks —
  doit y figurer ; le parseur refuse le reste avec le chemin de la route, le couple fautif et la
  correction. Une entrée à la fois dans `allow` et `delegation.avoid` est une contradiction de
  schéma refusée. `allow` absente conserve le comportement historique.
- Le marqueur `policy: "regulated"` rend `allow` obligatoire (fail-closed). Sans marqueur ni `allow`,
  un Home existant reste valide (`home-schema: 1`, aucune migration forcée).
- L'existence et l'autorisation restent deux contrôles distincts. Un Home peut déposer son propre
  `t3-catalogue.json` à sa racine, produit par le générateur existant (`--out`, `--check`, marqueur
  `source: "t3-capabilities"` imposé). Présent, il remplace entièrement le catalogue du kit pour ce
  Home, sans fusion ; absent, le catalogue du kit s'applique. L'allowlist reste le seul verrou
  fail-closed d'autorisation.
- La lecture runtime (`readModelsConfig`) valide déjà l'allowlist : un fallback hors liste blanche
  est refusé avant toute résolution, donc la bascule sur quota ne peut pas l'atteindre.
- Le rendu `just models` affiche la politique régulée et la liste blanche déclarée ; sans elles, le
  rendu reste inchangé pour ne pas migrer les Homes existants.
- Limite assumée et documentée : les délégations lancées à la main en session interactive ne
  passent pas par la matrice et restent hors de cette mécanisation.

Cette décision étend l'ADR 0018 (matrice unique et schéma v2) et l'ADR 0026 (catalogue hors-ligne),
sans modifier leur décision respective.

## Conséquences

- Un Home régulé déclare ses valeurs d'autorisation et son éventuel catalogue privé dans son dépôt
  privé ; le kit reste générique et ne versionne aucune valeur réelle.
- `just check`, `just check-models` et la résolution runtime refusent tôt un routage non autorisé ;
  le canary non-ZDR prouve le refus.
- Un snapshot de workflows antérieur à cette décision refuse `allow`/`policy` jusqu'à son
  alignement, conformément au double contrôle checkout/snapshot (#316).

Status: accepted

Considered Options:
- Allowlist de providers seuls : laisserait passer un modèle gratuit non-ZDR chez un provider dont
  un autre modèle est autorisé ; écartée.
- Fusionner catalogue du kit et catalogue privé du Home : rendrait l'existence ambiguë et
  affaiblirait la séparation existence/autorisation ; écartée au profit du remplacement complet.
- Autoriser un provider interne sans catalogue : supprimerait le contrôle d'existence et la
  régénération versionnée ; écartée.
- Ajouter un second fichier de politique distinct de `models.json` : deuxième matrice rejetée par
  l'ADR 0018 ; le marqueur et l'allowlist vivent dans `models.json`.
