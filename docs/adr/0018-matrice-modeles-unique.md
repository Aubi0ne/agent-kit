# Une seule matrice de modèles, dans `models.json` version 2

Le Home Repo portait deux matrices qui divergeaient : une prose de délégation écrite à la main dans
`global/AGENTS.md` (catégories, principaux, fallbacks, pièges à quota) et une table générée depuis
`models.json`. Les workflows ne lisent que `models.json`, dont le schéma v1 n'exprime qu'un modèle
par rôle : quand le quota Antigravity a été épuisé, `review` et `analyse` ont échoué alors que la
prose prévoyait Opus en secours. Les surcharges `projects.<p>.roles` n'apparaissaient pas dans la
table générée.

`models.json` devient l'unique source de toute la matrice. Version 2 :

- `fallback` optionnel, liste ordonnée de specs, sur chaque spec de rôle (`default`, `roles.*`,
  `projects.*.default`, `projects.*.roles.*`). Le fallback appartient à la spec qui fournit le
  principal ; il n'est pas hérité d'un niveau moins spécifique. `[]` = aucun secours.
- section `delegation` (titre, introduction, catégories `id`/`label`/`primary`/`fallback`/`notes`,
  `avoid` avec raison, `free` pour l'exploration à 0 % de quota). Les workflows ne la consomment
  pas ; elle est validée et rendue.
- validation stricte inchangée : clés inconnues refusées à chaque niveau, messages en français.

La version 1 reste lisible ; `fallback` et `delegation` exigent `"version": 2`. Le rendu Markdown
quitte le Home Repo pour le kit : `renderModelsMarkdown` (fonction pure), `scripts/render-models.mjs`
(insertion entre `<!-- models:start -->` et `<!-- models:end -->`, `--check`) et les recettes
`just models` / `just check-models`. Le rendu couvre les catégories, les pièges, l'exploration
gratuite, la table des rôles avec colonne Fallback et les surcharges par projet.

Conséquences :

- `$AGENT_HOME/models.json` est la seule source ; la prose de `global/AGENTS.md` est remplacée par
  le bloc généré (migration du Home Repo hors de ce changement).
- `resolveWorkflowModels` expose `{ primary, fallback[] }` sans casser `resolveWorkflowModel` ni
  `agentModel` ; l'adapter T3 fournit `agentModels` et `agentFallbackModels`. Le comportement des
  workflows est inchangé : l'usage du fallback sur `usage_limit` est le ticket #130.
- Un fallback déclaré ne garantit pas un quota disponible : la politique de reprise et de pause
  reste celle de #130.

Status: accepted

Considered Options:
- Garder la prose comme source et générer `models.json` : la prose n'est pas validable, et les
  workflows ne peuvent pas en dépendre.
- Exprimer plusieurs modèles directement dans le moteur : cela impose un contrat T3 au harnais et
  ne règle pas la documentation humaine (ADR 0009).
- Faire hériter les fallbacks entre niveaux de résolution : plus de magie, des surcharges projet
  ambiguës ; la spec gagnante reste la seule à porter ses secours.
- Garder le rendu dans le Home Repo : chaque home réimplémenterait le format et sa vérification.

## Note 2026-12-07 — le fallback est armé (#166)

Les renvois à #130 ci-dessus datent : #130 a livré le pool de runs et la relance sur place, pas la
bascule de modèle. C'est #166 qui consomme `agentModels` : classification `usage_limit` /
`transient` / `other`, bascule ordonnée sur les fallbacks dans le même run, refroidissement par
compartiment de quota partagé dans `core.stateDir()`, relais des étapes `thread: author` avec le
diff courant, et pause explicite (`quotas épuisés : …`) quand tout est épuisé. La décision de cet
ADR — une matrice unique, des fallbacks ordonnés portés par la spec gagnante — ne change pas.
