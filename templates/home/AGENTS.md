# Home — <nom>

<!-- home-schema: 1 -->

Point d'entrée des sessions agentiques et table des dépôts de ce contexte.

## Session projet
1. Résoudre le projet dans `## Projets` (cloner si absent), lire son `AGENTS.md`,
   `docs/architecture-contract.md` et `docs/ARCHITECTURE.md`.
2. Travailler dans un worktree dédié (`<parent>/.worktrees/<projet>/<slug>`), jamais dans le checkout principal.
3. Contrat absent (`just guard`, `just check`, `/verify`) → `/init-project` en retrofit.

## Règles globales
Les règles transverses qui doivent aussi s'appliquer aux agents autonomes dans les worktrees projet
(modèles autorisés, données interdites, conventions) vivent dans `global/AGENTS.md` — lié vers
`~/.claude/CLAUDE.md`, `~/.codex/AGENTS.md`, etc. par `just setup`.
Optionnel : `models.json` à la racine du home route les modèles des workflows par rôle (`implement`,
`verify`, `review`, `analyse`) pour tous les projets, présents et futurs (validé par `just check`).

## Garde-fous et preuves
Un projet ne se valide pas en relisant le diff : il se valide par ce que la machine vérifie.

- `docs/architecture-contract.md` : les 5 comportements prévisibles d'un agent, les 5 règles qui y
  répondent, comment chacune est mécanisée, et la dette assumée (« non couvert »).
- `docs/features/<capacité>.md` : le comportement attendu et **la commande qui le prouve**.
  `just features` la vérifie dans `just check`.
- `just risk [base]` : rayon d'impact (`high`/`medium`/`low`), fermé par défaut (chemin inconnu =
  medium). En `pr.gate: auto`, le harness n'ouvre la PR sans humain que si le rayon est `low`
  (`core.prGateReasons`) ; le merge reste humain.
- Une correction qui revient monte l'échelle (impossible → CI → skill → review humaine) :
  `just guardrail-mine` agrège les findings des runs. La règle, son canary et la correction des
  instances existantes vont dans le même changement.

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
