# Modèles et matrice de délégation (`models.json`)

`models.json`, optionnel à la racine du Home Repo, est l'**unique source** de la matrice de
délégation et du routage des workflows. Les workflows ne lisent que les specs de rôle (`default`,
`roles.*`, `projects.*`) et leurs `fallback` ; la section `delegation` est humaine (elle documente
les catégories, les pièges à quota et l'exploration gratuite) et n'est jamais consommée par le
harnais.

Schéma : `harness/models.ts` (version courante : **2**). Rendu : `renderModelsMarkdown` dans
`harness/models.ts`, script `scripts/render-models.mjs`, recettes `just models` / `just check-models`.
Décision : ADR 0018 (qui étend l'ADR 0014).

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
pas de comportement. L'usage du fallback sur une erreur `usage_limit` est le ticket #130.

## Versions

- **Version 2** (courante) : `fallback` et `delegation`.
- **Version 1** : toujours lue sans changement ; `fallback` et `delegation` y sont refusés avec un
  message qui demande de passer `"version": 2`.
- Toute autre version est refusée. Les clés inconnues sont refusées à chaque niveau ; les messages
  sont en français.

## Rendu

Le bloc se place dans `global/AGENTS.md` entre les marqueurs :

```md
<!-- models:start -->
<!-- models:end -->
```

Depuis le Home Repo (recettes du template) :

```bash
just models        # régénère le bloc depuis models.json
just check-models  # échoue si le bloc a dérivé (mode --check)
```

Depuis le kit, en passant la racine du home :

```bash
just --justfile "$AGENT_KIT_DIR/justfile" --working-directory "$AGENT_KIT_DIR" models "$AGENT_HOME"
just --justfile "$AGENT_KIT_DIR/justfile" --working-directory "$AGENT_KIT_DIR" check-models "$AGENT_HOME"
```

Le script accepte aussi `--target <fichier>` (relatif au home), `--stdout` et `--check` :

```bash
node "$AGENT_KIT_DIR/scripts/render-models.mjs" "$AGENT_HOME" --check
```

Le rendu français contient : le titre et l'introduction, les catégories de délégation (principal,
fallback ordonné, notes), les pièges à quota avec leur raison, l'exploration gratuite, la table des
rôles de workflow (avec colonne **Fallback**) et les surcharges explicites par projet.

Migration depuis une prose écrite à la main : déplacer les marqueurs pour englober toute la section
(titre, introduction, catégories, table) puis lancer `just models`. Le script ne remplace que le
contenu entre les marqueurs ; la prose laissée à l'extérieur doit être supprimée à la main.

## Exemple de Home

`templates/home/` contient les marqueurs dans `global/AGENTS.md`, les recettes `models` et
`check-models` dans son `justfile`, et le rappel dans son `AGENTS.md`. Un Home réel remplit son
`models.json` puis lance `just models` une première fois ; `just check-models` dans `just check`
garde ensuite la matrice alignée.
