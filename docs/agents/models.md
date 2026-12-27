# Modèles et matrice de délégation (`models.json`)

`models.json`, optionnel à la racine du Home Repo, est l'**unique source** de la matrice de
délégation et du routage des workflows. Les workflows ne lisent que les specs de rôle (`default`,
`roles.*`, `projects.*`) et leurs `fallback` ; la section `delegation` est humaine (elle documente
les catégories, les pièges à quota et l'exploration gratuite) et n'est jamais consommée par le
harness.

Schéma : `harness/models.ts` (version courante : **2**). Rendu : `renderModelsMarkdown` dans
`harness/models.ts`, script `scripts/render-models.mjs`, recettes `just models` / `just check-models`.
Décision : ADR 0018 (qui étend l'ADR 0014) pour la matrice, ADR 0022 pour l'exécution du fallback,
ADR 0026 pour le catalogue T3 hors-ligne, ADR 0035 pour l'allowlist fail-closed et le catalogue
privé du Home.

## Schéma version 2

```json
{
  "version": 2,
  "default": {
    "provider": "provider-a",
    "model": "model-principal",
    "options": { "variant": "max" },
    "fallback": [{ "provider": "provider-a", "model": "model-secours" }]
  },
  "roles": {
    "review": {
      "provider": "provider-b",
      "model": "model-review",
      "options": { "effort": "medium" },
      "fallback": [
        { "provider": "provider-c", "model": "model-review-secours" }
      ]
    }
  },
  "projects": {
    "app": {
      "default": {
        "provider": "provider-a",
        "model": "model-app",
        "fallback": []
      },
      "roles": {
        "verify": {
          "provider": "provider-b",
          "model": "model-app-verify",
          "fallback": [{ "provider": "provider-b", "model": "model-app-verify-secours" }]
        }
      }
    }
  },
  "delegation": {
    "title": "Matrice de délégation & modèles (T3 Code)",
    "intro": "Préserver les petits quotas pour les tâches à fort levier.",
    "categories": [
      {
        "id": "architecture",
        "label": "Architecture, Plan & Review critique",
        "primary": [
          {
            "provider": "provider-c",
            "model": "model-plan",
            "label": "Planificateur",
            "options": { "effort": "high" }
          }
        ],
        "fallback": [
          {
            "provider": "provider-b",
            "model": "model-review",
            "label": "Relecteur",
            "options": { "effort": "medium" }
          }
        ],
        "notes": ["Ne jamais utiliser le modèle allégé seul pour cette catégorie."]
      }
    ],
    "avoid": [
      { "provider": "provider-a", "model": "model-piege", "reason": "préférer model-principal" }
    ],
    "free": [
      { "provider": "provider-a", "model": "model-gratuit", "note": "exploration 0 % quota" }
    ]
  }
}
```

- `fallback` est **optionnel** et **ordonné** sur chaque spec de rôle : `default`, `roles.*`,
  `projects.*.default`, `projects.*.roles.*`. Chaque entrée est une spec `{ provider, model,
  options? }` ; une entrée de fallback ne peut pas contenir elle-même un `fallback`.
- `delegation` est optionnel. S'il est présent, `categories` est une liste non vide ; chaque
  catégorie a un `id` unique, un `label`, un `primary` non vide, un `fallback` optionnel et des
  `notes` libres. Chaque entrée de `primary`, `fallback` et `free` accepte un `label` et une `note`
  rendus à côté du modèle ; `avoid` exige une `reason`.
- `title` et `intro` sont optionnels et rendus tels quels.

### Liste blanche et politique régulée (optionnelles, version 2)

```json
{
  "version": 2,
  "policy": "regulated",
  "allow": [
    { "provider": "provider-a", "model": "model-principal" },
    { "provider": "provider-a", "model": "model-secours" }
  ],
  "default": {
    "provider": "provider-a",
    "model": "model-principal",
    "fallback": [{ "provider": "provider-a", "model": "model-secours" }]
  }
}
```

- `allow` est une liste blanche **fermée** de couples `{ provider, model }` exacts (l'identité est
  le couple provider/modèle ; les options ne changent pas l'appartenance) ; un doublon est refusé.
  Quand elle est déclarée, tout modèle routé — `default`, `roles.*`, `projects.*`, `boosts.*`,
  fallbacks et surcharges de projet compris — doit y figurer, sinon le schéma refuse avec le chemin
  de la route, le couple fautif et la correction à faire. Absente, le comportement historique
  s'applique (aucune restriction hors catalogue T3 et `delegation.avoid`).
- `policy: "regulated"` est le marqueur de politique régulée : il rend `allow` **obligatoire**
  (fail-closed). Sans marqueur ni `allow`, un Home existant reste valide sans migration.
- Une même entrée dans `allow` et `delegation.avoid` est une contradiction de schéma refusée.
- `boosts` (optionnel, objet nommé → `RoleModels` comme `projects`) est couvert par `allow` ; il
  reste hors du refus catalogue/`delegation.avoid` : un boost peut dépenser sur un modèle évité en
  temps normal.

## Catalogue T3 et modèles évités

`just check` du Home valide les modèles routés contre `harness/t3-catalogue.json`, le manifeste
hors-ligne versionné du kit. Il refuse :

- un couple `{ provider, model }` de `default`, `roles` ou `projects` (fallbacks compris) absent du
  catalogue ;
- un modèle routé listé dans `delegation.avoid` ;
- un modèle à harnais natif routé via un agrégateur : si le nom nu du modèle
  (`model.split("/").at(-1)`) existe chez un provider natif du catalogue différent du provider
  routé, le check échoue en nommant la route et le harnais attendu — par exemple
  `opencode` + `opencode-go/claude-haiku-5-5` est refusé au profit de
  `claudeAgent` + `claude-haiku-5-5`. Aucune liste de familles de modèles n'est maintenue : le
  croisement se fait dans le catalogue, où un provider natif liste le nom nu tel quel. Un
  provider qui liste déjà ce nom nu tel quel passe (ainsi `claudeAgent` + `claude-opus-5-5`
  reste valide alors même qu'`antigravity` liste aussi ce nom). Un modèle routé via un
  agrégateur avec un préfixe éditeur (`anthropic/*`, `openai/*`, `openrouter/*`) est refusé de
  la même façon, même si son provider natif manque au catalogue.

La prose de `delegation` (catégories, `free`) n'est pas contrôlée pour l'existence au catalogue
ni pour `avoid` : elle documente des recommandations humaines et n'est pas une seconde matrice.
La règle du harnais natif y produit seulement un **avertissement** (jamais une erreur), sur
`delegation.categories` et `free`, et rien sur `avoid`. `boosts.*` (#168), surcouche explicite,
reste hors de cette validation catalogue/`avoid` : un boost peut dépenser sur un modèle évité en
temps normal ; la liste blanche `allow`, elle, le couvre.

Le manifeste est généré depuis `orchestrator_capabilities`, sans réseau au moment du check. Passer
plusieurs réponses `--from` quand le moteur omet des modèles (`omittedModels`) :

```bash
node "$AGENT_KIT_DIR/scripts/t3-catalogue.mjs" --from capabilities.json
node "$AGENT_KIT_DIR/scripts/t3-catalogue.mjs" --from capabilities.json --from recherche-2.json
node "$AGENT_KIT_DIR/scripts/t3-catalogue.mjs" --from capabilities.json --check
```

Un modèle ajouté côté T3 demande de régénérer le manifeste, puis de monter `kit_ref` sur le Home.

### Catalogue privé du Home (provider interne/ZDR)

Un Home peut fournir son propre catalogue hors-ligne à sa racine : `$AGENT_HOME/t3-catalogue.json`.
**Présent, il remplace entièrement celui du kit** pour la validation de ce Home (jamais de fusion) ;
absent, le catalogue du kit (`harness/t3-catalogue.json`) s'applique comme avant. Un fichier
présent mais invalide échoue (aucun repli silencieux). Il se produit avec le générateur existant,
marqueur `source: "t3-capabilities"` imposé, et se contrôle en dérive avec `--check` :

```bash
node "$AGENT_KIT_DIR/scripts/t3-catalogue.mjs" --from capabilities.json --out "$AGENT_HOME/t3-catalogue.json"
node "$AGENT_KIT_DIR/scripts/t3-catalogue.mjs" --from capabilities.json --out "$AGENT_HOME/t3-catalogue.json" --check
```

Existence et autorisation restent deux questions séparées : l'appartenance au catalogue dit qu'un
couple existe dans T3 (ou dans le catalogue privé du Home), la liste blanche `allow` dit qu'il est
autorisé ; avec `policy: "regulated"`, `allow` reste le verrou fail-closed. Un provider interne
absent du catalogue du kit devient ainsi déclarable dans le Home sans publier son nom dans le kit.

## Double contrôle : checkout et snapshot (#316)

Le checkout du kit n'est pas le harness réellement servi par T3 : les workflows tournent depuis
le snapshot immuable `~/.t3/workflow-releases/<sha>` (voir [workflows.md](workflows.md)), dont le
`harness/models.ts` peut diverger de celui du checkout. Valider `models.json` contre le seul
checkout a répondu `ok` pendant l'incident du 2026-12-10 alors que le harness déployé refusait le
rôle `design-review` : faux vert. Deux contrôles ferment l'écart, au moment où il peut encore
être rattrapé :

| Moment | Contrôle | Refus |
| :--- | :--- | :--- |
| `just check-home <home>` (le `just check` du Home), via `scripts/check-home.mjs` | Si `$T3CODE_WORKFLOWS` (défaut `~/.t3/workflows`) pointe vers un snapshot distinct du checkout, `models.json` est relu par le `harness/models.ts` de ce snapshot déployé, en plus du checkout | Écart explicite, dans les deux sens : un rôle connu du checkout mais pas du snapshot, ou l'inverse, est refusé en nommant les deux racines et l'erreur du parseur qui refuse |
| `just sync-workflows`, via `scripts/check-models-snapshot.mjs` | Si `AGENT_HOME` est défini, `$AGENT_HOME/models.json` est relu par le `harness/models.ts` du snapshot **candidat** — avant le `mv` du temporaire quand le snapshot est neuf, et avant la bascule des liens quand il existe déjà | La bascule ne se fait pas : liens actuels intacts, temporaire supprimé quand le candidat était neuf. Corriger `models.json` ou le candidat, puis relancer |

Sans snapshot déployé détectable derrière `$T3CODE_WORKFLOWS`, `check-home` garde son comportement
historique (checkout seul) ; sans `AGENT_HOME` défini, `sync-workflows` ne valide pas le Home.
Le contrôle catalogue ci-dessus reste celui du checkout du kit : seul le schéma des rôles (versions,
rôles connus, clés) est relu dans le snapshot. `models.json` n'est jamais figé ni copié dans le
snapshot — il reste une donnée du Home, pour garder la bascule de quota d'urgence ; le snapshot ne
porte que le parseur.

## Résolution

Le modèle **principal** suit l'ordre habituel :

1. `projects[<projet>].roles[<rôle>]`
2. `projects[<projet>].default`
3. `roles[<rôle>]`
4. `default`
5. `undefined` : le moteur garde le modèle par défaut du projet.

Le **fallback** est la liste de la spec qui fournit le principal. Il n'est pas hérité d'un niveau
moins spécifique : une surcharge `projects.app.roles.review` sans `fallback` n'utilise pas le
`fallback` de `roles.review`. `fallback: []` équivaut à l'absence de secours.

Exemple d'API :

```ts
const { primary, fallback } = resolveWorkflowModels("review", "app");
const agent = agentModels("review", "app");
// agent.model, agent.fallback : modèles T3, fallback dans l'ordre déclaré
```

`resolveWorkflowModel` et `agentModel` restent les API principales historiques : elles ne changent
pas de comportement.

### Rôle `design-review` (optionnel)

La passe de design (`harness/briefs.ts`, brief `designReview`) lit un rôle **optionnel**
`design-review` : `projects[<projet>].roles["design-review"]`, puis `roles["design-review"]`. S'il
n'est déclaré nulle part, le harness **replie automatiquement sur `review`** (même principal, mêmes
fallbacks) : les `models.json` existants restent valides, et un dépôt sans UI ne paie pas un modèle
multimodal dédié. Un `default` seul ne compte pas comme un rôle déclaré : le repli reste `review`.

```json
{ "roles": { "design-review": { "provider": "claudeAgent", "model": "claude-opus-5-5", "options": { "effort": "medium" } } } }
```

API : `resolveWorkflowDesignReviewModels` (`harness/core.ts`), `designReviewCageModel`
(`.t3/workflows/lib/models.ts`).

Sur un ticket UI, `design-review` et `verify-ui` peuvent tous deux router vers Opus ; le
recouvrement et ses bornes sont décrits dans
[runs.md](runs.md#vérification-ui-et-passes-opus).

### Rôle `verify-ui` (optionnel)

La preuve `/verify` d'un changement UI lit un rôle **optionnel** `verify-ui` :
`projects[<projet>].roles["verify-ui"]`, puis `roles["verify-ui"]`. S'il n'est déclaré nulle part,
le harness **replie automatiquement sur `review`** (même principal, mêmes fallbacks) : les
`models.json` existants restent valides, et un dépôt sans UI ne paie pas un modèle multimodal
dédié. `ticket-to-pr` choisit `verify-ui` quand le diff touche `shots.uiPaths` ou qu'une carte
`docs/features/` ciblée porte une référence visuelle ; sinon le rôle `verify` reste inchangé
([runs.md](runs.md#vérification-ui-et-passes-opus)).

```json
{ "roles": { "verify-ui": { "provider": "claudeAgent", "model": "claude-opus-5-5", "options": { "effort": "medium" } } } }
```

API : `resolveWorkflowVerifyUiModels` (`harness/core.ts`), `verifyUiCageModel`
(`.t3/workflows/lib/models.ts`). Quand il a servi, son modèle est journalisé dans `modelByRole` et
nommé en pied de PR (`vérifié (verify-ui) par …`).

## Fallback à l'exécution

`ticket-to-pr` consomme `agentModels` et ne se contente plus de relancer le même modèle. Un
`models.json` dont un principal ou un fallback sort de `allow` est refusé à la lecture
(`readModelsConfig`), donc la bascule sur quota ne peut jamais atterrir sur un couple hors liste
blanche :

1. **Classification** (`harness/quota.ts`, `classifyAgentFailure`) : `agent.try` rend un `reason` ;
   quand un thread existe, l'adapter lit aussi son erreur (`t3 thread show`) pour récupérer la classe
   et le message du provider. Le résultat est `usage_limit`, `transient` ou `other`. `transient`
   garde la relance sur place actuelle (15 s puis une seconde tentative) ; `other` aussi.
2. **Bascule** : sur `usage_limit`, l'étape repart sur le premier fallback disponible du rôle, dans
   l'ordre déclaré, dans le **même run** et la même place du pool (aucun `queue ticket-to-pr`).
3. **Compartiments** : un compartiment regroupe les modèles qui consomment le même quota. OpenCode
   Go = un pot commun pour tous les modèles payants (les gratuits n'en ont pas) ; Antigravity =
   Gemini et Claude séparés ; Claude Code = un compartiment. Les autres providers = un compartiment
   par provider. Un modèle dont le compartiment est refroidi n'est pas retenté.
4. **Refroidissement** : `markQuotaExhausted` écrit une borne de 5 h dans
   `core.stateDir()/quota-cooldowns.jsonl`. Le journal est partagé entre runs ; une réussite sur le
   même pot le lève (`clearQuotaCooldown`). Un run qui retape l'état relit les compartiments actifs.
5. **Threads repris** : les étapes `thread: author` (`gate-fix`, `mutate-fix`, `verify-fix`,
   `review-fix`) qui tombent en `usage_limit` démarrent un agent neuf sur le fallback avec
   `brief.resumeAfterQuota` : diff courant (`core.worktreeDiff`, borné) + consigne d'origine.
6. **Épuisement** : si le principal et tous les fallbacks sont refroidis, une étape `quota-wait`
   échoue avec « quotas épuisés : … ». Le run est en pause, sans boucle ; il ne repart qu'au reset
   d'un compartiment ou sur `resume`.

## Versions

- **Version 2** (courante) : `fallback`, `delegation`, `allow`, `policy` et `boosts`.
- **Version 1** : toujours lue sans changement ; `fallback`, `delegation`, `allow`, `policy` et
  `boosts` y sont refusés avec un message qui demande de passer `"version": 2`.
- Toute autre version est refusée. Les clés inconnues sont refusées à chaque niveau ; les messages
  sont en français.

## Rendu

Le bloc se place dans `global/AGENTS.md` entre les marqueurs :

```md
<!-- models:start -->
<!-- models:end -->
```

Le pas-à-pas pour changer le modèle d'un rôle — modifier `models.json`, régénérer la table,
valider, déployer les workflows et vérifier le snapshot déployé — est dans le guide
[Changer le modèle d'un rôle](../guides/changer-le-modele-dun-role.md).

Le script accepte aussi `--target <fichier>` (relatif au home), `--stdout` et `--check` :

```bash
node "$AGENT_KIT_DIR/scripts/render-models.mjs" "$AGENT_HOME" --check
```

Le rendu contient ce qu'une session doit savoir pour déléguer : le titre et l'introduction, les
catégories (principal, secours ordonnés, notes), les modèles à éviter avec leur raison et les modèles
gratuits. Il affiche aussi la politique régulée et la liste blanche déclarée quand elles existent,
puis la table des rôles optionnels `design-review` et `verify-ui` : modèle résolu, options,
fallback et origine (`explicite` ou `repli review`). Le reste de la table des rôles de workflow et
les surcharges par projet ne sont pas recopiés : ils vivent dans `models.json`, que le harness lit
directement.

Migration depuis une prose écrite à la main : déplacer les marqueurs pour englober toute la section
(titre, introduction, catégories, table) puis lancer `just models`. Le script ne remplace que le
contenu entre les marqueurs ; la prose laissée à l'extérieur doit être supprimée à la main.

## Limite : sessions interactives

La matrice et son allowlist ne s'appliquent qu'aux workflows et aux runs qui lisent
`$AGENT_HOME/models.json`. Les délégations lancées à la main dans une session interactive ne
passent pas par cette matrice : elles restent hors du périmètre mécanisé, à cadrer par les règles
globales du Home.

## Exemple de Home

`templates/home/` contient les marqueurs dans `global/AGENTS.md`, les recettes `models` et
`check-models` dans son `justfile`, et le rappel dans son `AGENTS.md`. L'application au `models.json`
d'un Home réel suit le guide [Changer le modèle d'un rôle](../guides/changer-le-modele-dun-role.md).
