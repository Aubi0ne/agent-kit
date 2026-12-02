# Routage des modèles de workflows dans `$AGENT_HOME/models.json`

Le kit (public et générique, ADR 0010) ne code en dur ni fournisseur ni slug de modèle (ADR 0009).
À l'inverse, configurer le modèle par défaut de chaque projet dans le moteur (T3 Code) impose un modèle
unique à toutes les étapes d'un workflow et oblige à reconfigurer chaque futur projet à sa création.

Chaque Home Repo peut donc déclarer un fichier optionnel `models.json` (schéma `version: 1`) qui
associe un couple `{ provider, model, options? }` aux rôles des workflows (`implement`, `verify`,
`review`, `analyse`), avec un repli global `default` et des surcharges optionnelles par projet dans
`projects.<nom>`. La logique agnostique (validation, lecture, résolution) vit dans
`harness/models.ts` et `harness/core.ts` ; l'adapter T3 (`.t3/workflows/lib/models.ts`) ne fait que
traduire vers `{ instanceId, model, options }` (ADR 0001).

Ordre de résolution :
1. `projects[projet].roles[rôle]`
2. `projects[projet].default`
3. `roles[rôle]`
4. `default`
5. `undefined` — absent (ou `models.json` absent), le moteur garde le modèle par défaut du projet.

Le fichier est validé tôt par `just check-home` (y compris que chaque clé de `projects` figure dans
`## Projets`) et par `resolveTicket` avant la création du worktree. Il est relu à chaque nouvelle
étape `agent(...)` : si un fournisseur atteint son quota, éditer `models.json` puis relancer
`t3 workflow resume` bascule immédiatement l'étape suivante sans toucher au kit ni redémarrer T3. Les
étapes de correction (`gate-fix`, `verify-fix`, `review-fix`) continuent le thread auteur existant
sans repasser de `model` (contrainte T3).
