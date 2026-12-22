---
globs:
  - harness/models.ts
  - harness/catalogue.ts
  - scripts/t3-catalogue.mjs
  - scripts/render-models.mjs
---

# Allowlist de modèles et catalogue privé du Home

## Ce que ça fait

`models.json` version 2 accepte une liste blanche fermée `allow` de couples provider/modèle exacts
et un marqueur `policy: "regulated"` qui rend `allow` obligatoire (fail-closed). Quand `allow` est
déclarée, tout routage — `default`, `roles.*`, `projects.*`, `boosts.*` et fallbacks — doit y
figurer ; un modèle hors liste (canary non-ZDR par exemple) est refusé avec le chemin de la route,
le couple fautif et la correction à faire. Une entrée présente à la fois dans `allow` et
`delegation.avoid` est une contradiction de schéma refusée. Sans `allow` ni `policy`, le
comportement historique reste inchangé (`home-schema: 1`, Home personnel non migré).

Le rendu `just models` affiche la politique régulée et la liste blanche déclarée ; sans elles, le
bloc rendu ne change pas. À l'exécution, `readModelsConfig` refuse un `models.json` dont un
fallback sort de `allow`, donc la bascule sur quota ne peut pas atterrir sur un couple non autorisé.

Un Home peut fournir `$AGENT_HOME/t3-catalogue.json`, produit par `scripts/t3-catalogue.mjs --out`
(marqueur `source: "t3-capabilities"` imposé, dérive contrôlée par `--check`). Présent, il remplace
entièrement le catalogue du kit pour ce Home, sans fusion ; absent, le catalogue du kit s'applique.
Un provider interne/ZDR devient déclarable dans le Home sans publier son nom dans le kit, avec
existence (catalogue) et autorisation (`allow`) comme deux contrôles séparés. Limite documentée :
les délégations manuelles en session interactive ne passent pas par la matrice.

## Preuves

| Critère | Commande | Preuve attendue |
| --- | --- | --- |
| Schéma `allow`/`policy` strict, doublon et contradiction `allow`/`avoid` refusés, routage hors liste refusé (rôles, projets, boosts, fallbacks) | `just check-core` | `ok` sur « models.json v2 : allowlist exacte, politique régulée et contradiction avec avoid (AC-1, AC-3, AC-5) » |
| `validateHome` refuse un modèle hors liste blanche (canary non-ZDR), accepte la liste absente et refuse `policy: "regulated"` sans `allow` | `just check-core` | `ok` sur « models.json allowlist : validateHome refuse tout routage hors liste (canary non-ZDR) (AC-2, AC-4) » |
| Catalogue privé du Home : remplacement sans fusion, marqueur `source` imposé, provider interne, générateur et dérive | `just check-core` | `ok` sur « catalogue T3 du Home : remplacement complet sans fusion, source imposée, provider interne (AC-5) » |
| Fallback runtime hors liste blanche refusé avant toute sélection | `just check-core` | `ok` sur « allowlist : la résolution runtime refuse un fallback hors liste blanche (AC-2) » |
| Rendu de la liste blanche et de la politique régulée, rendu inchangé sans elles | `just check-core` | `ok` sur « rendu de la matrice : liste blanche et politique régulée affichées, absentes = rendu inchangé » |
| Home instancié : routage hors liste blanche refusé par `just check` et `just check-models`, allow/avoid contradictoires refusés, rendu vert, catalogue privé valide et remplace le kit | `just check-kit` | `ok   home-template : models.json hors liste blanche refusé (canary non-ZDR)`, `… just check-models refuse aussi un routage hors liste blanche`, `… catalogue T3 privé du Home valide un provider interne hors catalogue du kit` et `… catalogue T3 du Home remplace celui du kit sans fusion` |
| Le kit reste vert | `just check` | `RESULT: PASS` |

## Hors périmètre

Les valeurs réelles d'autorisation d'une entreprise vivent dans le Home privé, jamais dans le kit.
Le routage des sessions interactives manuelles n'est pas mécanisé (limite documentée). Le mode
boost lui-même (#168) reste hors périmètre : seule la validation allowlist de `boosts` déclarés
est couverte.

## Risques connus

Le catalogue privé du Home est un instantané comme celui du kit : un modèle ajouté côté T3 reste
refusé tant que le fichier privé n'est pas régénéré. Un snapshot de workflows plus ancien que le
Home refuse `allow`/`policy` jusqu'à l'alignement du kit déployé (#316).
