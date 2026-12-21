---
name: new-project
description: "Runbook de création d'un Projet de bout en bout, sans état stocké — cadrage (/grill-with-docs ou /wayfinder) → /to-spec → /init-project en une passe stricte → /to-tickets → enregistrement T3 (t3_project_list / t3 project add) → premier ticket-to-pr manuel, puis proposition de la ligne ## Dispatch à copier (jamais écrite automatiquement). Chaque reprise repart de `just project-status <nom> --json` depuis $AGENT_HOME. Utiliser quand l'utilisateur veut créer un nouveau Projet ou reprendre un onboarding de Projet interrompu."
disable-model-invocation: true
---

# /new-project

Crée un Projet complet, de l'idée à la première PR prouvée, **sans jamais stocker d'état** : la seule
source de vérité de la progression est `just project-status`, recalculée à chaque appel.

`AGENT_HOME` = Home Repo courant (variable `AGENT_HOME`, sinon dossier portant `<!-- home-schema: 1 -->`).
`NAME` = nom du Projet (résolu dans `## Projets` de `$AGENT_HOME/AGENTS.md`, ou un chemin demandé).

## 1. Reprendre ou démarrer
Depuis `$AGENT_HOME` :

```bash
just project-status NAME --json
```

Lire `nextStep` (première étape bloquante non `pass`/`na`) et `nextAction`. Dossier absent → `repo` en
échec : démarrer au cadrage. Aucun fichier d'état à maintenir : relancer la commande à tout moment rend
le même point de reprise, gratuit, même après plusieurs jours.

## 2. Enchaîner strictement selon `nextStep`
- **`repo` / `cadre`** — cadrage d'abord, `/init-project` seulement après une spec :
  - Projet clair, taille standard (1 session) : `/grill-with-docs`, puis `/to-spec` → `docs/specs/` +
    `GLOSSARY.md` ≥ 3 termes.
  - Projet gros ou flou (multi-sessions) : dépôt nu d'abord (`git init -b main NAME`), remote forge privé
    sur **confirmation humaine explicite** (`gh repo create NAME --private` / `glab project create`),
    puis `/wayfinder` sur plusieurs sessions, puis convergence vers `/to-spec`.
- **`socle` / `contrat` / `enregistre`** — `/init-project` **en une passe stricte** : socle + profil, zéro
  `TODO: CUSTOMIZE`, `harness.json` généré et validé (`just check-contract`), enregistrement `## Projets`
  (`actif`). Ne pas repartir morceau par morceau : `/init-project` termine au vert en une passe.
  Pour un `ts-web` neuf, direction visuelle optionnelle sur prototypes : pointeur dans
  `/init-project` (§3), pas en phase `cadre` (l'app n'existe pas encore).
- **`backlog`** — `/to-tickets` : tranches verticales prêtes sur le tracker déclaré (≥ 1 ticket prêt),
  puis vérifier l'enregistrement T3 Code : `t3_project_list` ; absent → `t3 project add <chemin>`.
  Les workflows héritent automatiquement de `$AGENT_HOME/models.json` (aucun réglage de modèle par projet requis).
- **`prouve`** — lancer **manuellement** le premier `ticket-to-pr` (aucun workflow d'onboarding ne le
  fait) et vérifier sa PR/MR (`agent/*`) sur la forge.
- **`dispatche`** — informatif, non bloquant : voir §3.

Après chaque étape, relancer `just project-status NAME --json` et poursuivre au `nextStep` suivant.

## 3. Fin : proposer ## Dispatch, ne jamais l'écrire
Une fois `prouve` vert, afficher à l'humain la ligne exacte à ajouter dans `## Dispatch` de
`$AGENT_HOME/AGENTS.md` :

    | NAME |

Rappeler ensuite `just check` dans `$AGENT_HOME` (via `just check-home` du kit) pour valider le Home Repo.

**Interdiction explicite : ne jamais modifier `## Dispatch` automatiquement.** Activer le dispatch
automatique est une décision humaine (un dépôt et un skill ne décident pas seuls) — le skill ne fait
que proposer la ligne prête à copier.
