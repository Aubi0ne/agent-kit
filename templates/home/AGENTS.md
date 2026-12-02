# Home — <nom>

<!-- home-schema: 1 -->

Point d'entrée des sessions agentiques et table des dépôts de ce contexte.

## Session projet
1. Résoudre le projet dans `## Projets` (cloner si absent), lire son `AGENTS.md` et `docs/ARCHITECTURE.md`.
2. Travailler dans un worktree dédié (`<parent>/.worktrees/<projet>/<slug>`), jamais dans le checkout principal.
3. Contrat absent (`just guard`, `just check`, `/verify`) → `/init-project` en retrofit.

## Règles globales
Les règles transverses qui doivent aussi s'appliquer aux agents autonomes dans les worktrees projet
(modèles autorisés, données interdites, conventions) vivent dans `global/AGENTS.md` — lié vers
`~/.claude/CLAUDE.md`, `~/.codex/AGENTS.md`, etc. par `just setup`.
Optionnel : `models.json` à la racine du home route les modèles des workflows par rôle (`implement`,
`verify`, `review`, `analyse`) pour tous les projets, présents et futurs (validé par `just check`).

## Projets
Pointeurs texte (pas de submodules), une ligne par dépôt. Chemin relatif à ce home (ou absolu, ou
`~/…`) ; Remote `—` si aucun ; Statut `actif` | `en pause` | `archivé` (`weekly-retro` ne lit que `actif`).

| Nom | Chemin | Remote | Base | Statut |
| :--- | :--- | :--- | :--- | :--- |

## Dispatch
Projets démarrés automatiquement par le harness, selon leur `harness.json` (cadence et WIP).
Absent ou vide = démarrage manuel.

| Nom |
| :--- |
