# Catalogue T3 hors-ligne de `models.json`

## Ce que ça fait

Le `just check` d'un Home refuse un couple `{ provider, model }` routé dans `default`, `roles` ou
`projects` (fallbacks compris) qui n'existe pas dans `harness/t3-catalogue.json`, le manifeste
hors-ligne versionné du kit généré depuis `orchestrator_capabilities`. Il refuse aussi un modèle
routé listé dans `delegation.avoid`, sauf `boosts.*` (#168) : un boost peut dépenser sur un modèle
évité en temps normal. Il refuse enfin un modèle à harnais natif routé via un agrégateur (nom nu
listé tel quel chez un autre provider natif du catalogue, ou id préfixé `anthropic/*`,
`openai/*`, `openrouter/*`) en nommant la route et le harnais attendu (#295). La prose de
`delegation` (catégories, `free`, `avoid`) reste humaine et rendue par `just models`, sans
seconde matrice : la règle du harnais natif y avertit sur les catégories et `free`, sans jamais
errer, et reste muette sur `avoid`.

Régénération du manifeste, sans réseau dans le check :

```sh
node "$AGENT_KIT_DIR/scripts/t3-catalogue.mjs" --from capabilities.json
node "$AGENT_KIT_DIR/scripts/t3-catalogue.mjs" --from capabilities.json --check
```

## Preuves

| Critère | Commande | Preuve attendue |
| --- | --- | --- |
| Modèle inconnu refusé, modèle évité refusé, prose et `boosts.*` ignorés | `just check-core` | `ok` sur « catalogue T3… » et « validateHome refuse un modèle hors catalogue T3… » |
| Modèle à harnais natif routé via un agrégateur refusé (et accepté via son harnais), préfixe éditeur refusé sans natif au catalogue, délégation en avertissement et `avoid` muet | `just check-core` | `ok` sur « catalogue T3 : un modèle à harness natif routé via un agrégateur est refusé, via son harness il passe… » et « catalogue T3 : préfixe éditeur refusé même sans provider natif au catalogue… » |
| Manifeste généré depuis `orchestrator_capabilities`, trié, `--check` détecte une dérive | `just check-core` | `ok` sur « script t3-catalogue… » |
| Home instancié : modèle inconnu et `delegation.avoid` routé refusés par `just check` | `just check-kit` | `ok   home-template : models.json avec modèle inconnu du catalogue T3 refusé` et `… modèle de delegation.avoid routé refusé` |
| Le kit reste vert | `just check` | `RESULT: PASS` |

## Hors périmètre

Le banc A/B de comparaison des modèles (#61), les rôles supplémentaires (`review-high`, `frontend`,
`explore`, #150) et l'activation du mode boost (#168) ; `WORKFLOW_ROLES` reste à quatre.

## Risques connus

Le manifeste est un instantané : un modèle ajouté côté T3 reste refusé tant que le kit n'est pas
régénéré et que le Home ne monte pas `kit_ref`. `orchestrator_capabilities` peut omettre des modèles
(`omittedModels`) ; le générateur le signale et accepte plusieurs réponses `--from` fusionnées.
