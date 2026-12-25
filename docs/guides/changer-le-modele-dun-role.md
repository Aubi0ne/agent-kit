# Changer le modèle d'un rôle

Changer le modèle d'un rôle (`implement`, `verify`, `verify-ui`, `review`, `design-review`,
`analyse`) se fait dans le `models.json` du Home Repo, puis demande de régénérer la table de
délégation et de valider le fichier. Les rôles optionnels `design-review` et `verify-ui` replient
sur `review` s'ils sont absents. Le piège : un rôle ajouté au `models.json` mais inconnu du snapshot
de workflows réellement déployé fait échouer tout run au préflight `resolve` — l'incident du 2026-12-10 a
bloqué 15 tickets en `agent:in-progress`. Savoir où modifier, régénérer et vérifier évite de
relire toute la référence des modèles.

À la fin : `models.json` porte le nouveau modèle, la section de `global/AGENTS.md` est régénérée,
`just check-models` et `just check-home` passent, et le snapshot déployé connaît les rôles
utilisés.

## Étapes

1. **Modifier `models.json` dans `$AGENT_HOME`.** Le rôle se déclare dans `roles` (ou
   `projects.<projet>.roles` pour une surcharge par projet) :

   ```json
   {
     "roles": {
       "review": {
         "provider": "<provider>",
         "model": "<modele>",
         "options": { "effort": "medium" },
         "fallback": [{ "provider": "<provider>", "model": "<modele-de-secours>" }]
       }
     }
   }
   ```

   Les champs, le `fallback` ordonné et la priorité de résolution entre niveaux vivent dans
   [Schéma version 2](../agents/models.md#schéma-version-2) et
   [Résolution](../agents/models.md#résolution). Si le Home déclare une liste blanche `allow`
   (obligatoire avec `policy: "regulated"`), ajoutez le nouveau couple provider/modèle à `allow`
   et retirez-le de `delegation.avoid` s'il y figurait. Si le rôle est nouveau pour le kit, déployez
   d'abord le snapshot (étape 4) : un `models.json` en avance sur le snapshot déployé bloque les
   runs, rôles déjà configurés compris.

2. **Régénérer la section de délégation.** Depuis le Home Repo :

   ```bash
   just models
   ```

   La recette réécrit le bloc entre les marqueurs de `global/AGENTS.md` depuis `models.json` ;
   les marqueurs et le contenu rendu sont décrits dans [Rendu](../agents/models.md#rendu).

3. **Valider le fichier et la matrice rendue.** Depuis le Home Repo, puis depuis le kit :

   ```bash
   just check-models
   just check-home "$AGENT_HOME"
   ```

   `check-models` échoue si la section a dérivé de `models.json` ([Rendu](../agents/models.md#rendu)).
   `check-home` valide le schéma, les rôles connus du kit, la liste blanche déclarée et les
   modèles routés contre le catalogue T3 (celui du kit ou le `t3-catalogue.json` privé du Home)
   ([Catalogue T3 et modèles évités](../agents/models.md#catalogue-t3-et-modèles-évités)).

4. **Déployer les workflows, si le rôle est nouveau pour le snapshot.** Un changement de modèle
   sur un rôle déjà connu du snapshot prend effet sans déploiement : les workflows lisent
   `$AGENT_HOME/models.json` au moment de résoudre le rôle
   ([Résolution](../agents/models.md#résolution)). En revanche, un rôle que le snapshot ne
   connaît pas encore exige un snapshot à jour : depuis le **checkout principal** du kit (jamais
   un worktree de ticket, code mergé seulement), après merge du changement de rôle dans le kit,

   ```bash
   just deploy-workflows
   ```

   Des runs en cours ? `just drain-workflows` met le dispatch en pause, attend les runs sortants
   puis déploie ([Déploiement](../agents/workflows.md#déploiement)).

5. **Vérifier que le snapshot déployé connaît les rôles utilisés.** Le snapshot servi est celui
   que les liens de `~/.t3/workflows/` désignent ([Source : un snapshot immuable du commit
   mergé](../agents/workflows.md#source--un-snapshot-immuable-du-commit-mergé)) :

   ```bash
   snapshot=$(dirname "$(dirname "$(dirname "$(readlink -f ~/.t3/workflows/ticket-to-pr.ts)")")")
   grep "WORKFLOW_ROLES =" "$snapshot/harness/models.ts"
   MODEL_SNAPSHOT="$snapshot" AGENT_HOME="$AGENT_HOME" node --input-type=module -e '
     const m = await import(`${process.env.MODEL_SNAPSHOT}/harness/models.ts`);
     const c = m.readModelsConfig(process.env.AGENT_HOME);
     console.log(c.ok ? "snapshot OK" : c.errors.join("\n"));
     if (!c.ok) process.exit(1);
   '
   ```

   Le `grep` affiche les rôles connus du snapshot ; le parseur du snapshot doit ensuite accepter
   le `models.json` du Home (`snapshot OK`). En échec (« rôle inconnu »), le snapshot est en
   retard sur le Home : déployez (étape 4) puis revérifiez, sans lancer de ticket entre-temps —
   c'est le blocage du 2026-12-10.

## Résultat

- `just check-models` et `just check-home "$AGENT_HOME"` sortent sans erreur (code 0). Le modèle du
  rôle se lit dans `models.json` : la section de `global/AGENTS.md` ne recopie pas les rôles.
- La vérification de l'étape 5 affiche `snapshot OK` : le parseur du snapshot déployé accepte le
  `models.json` du Home, donc le préflight `resolve` d'un nouveau run trouve le rôle.
