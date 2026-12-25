# Home — <nom>

<!-- home-schema: 1 -->

Point d'entrée des sessions agentiques et table des dépôts de ce contexte.

## Branche du Home
Branche servie : `main`

Le serveur T3 sert ce checkout. `just check-home` (et `just check` du home) signale par des
avertissements non bloquants un checkout sur une autre branche, un écart avec son upstream ou un
arbre sale (y compris un fichier hors contrat).

## Session projet
1. Résoudre le projet dans `## Projets` (cloner si absent), lire son `AGENTS.md`,
   `docs/architecture-contract.md` et `docs/ARCHITECTURE.md`.
2. Travailler dans un worktree dédié (`<parent>/.worktrees/<projet>/<slug>`), jamais dans le checkout principal.
3. Contrat absent (`just guard`, `just check`, `/verify`) → `/init-project` en retrofit.

## Règles globales
Les règles transverses qui doivent aussi s'appliquer aux agents autonomes dans les worktrees projet
(modèles autorisés, données interdites, conventions) vivent dans `global/AGENTS.md` — lié vers
`~/.claude/CLAUDE.md`, `~/.codex/AGENTS.md`, etc. par `just setup`.
Optionnel : `models.json` à la racine du home est l'unique source de la matrice de délégation et du
routage des workflows (`implement`, `verify`, `verify-ui`, `review`, `design-review`, `analyse`) :
fallbacks ordonnés, catégories humaines, pièges à quota, exploration gratuite et surcharges par
projet. La section générée de
`global/AGENTS.md` (marqueurs `<!-- models:start -->` / `<!-- models:end -->`) se régénère avec
`just models` et se vérifie avec `just check-models`. `just check` refuse un modèle routé inconnu du
catalogue T3 versionné du kit (ou du `t3-catalogue.json` privé du Home) ou listé dans
`delegation.avoid` ; une liste blanche `allow` (obligatoire avec `policy: "regulated"`) restreint
le routage aux seuls couples provider/modèle autorisés. Schéma et exemple : `docs/agents/models.md`
du kit.

## Machine
Plafond de runs simultanés de l'hôte, tous les Projets du Home confondus : `machine.json`
(optionnel) à la racine du home, `{ "version": 1, "maxRuns": 3 }`. Absent ou `maxRuns` omis =
aucun plafond (comportement historique). Un Projet peut demander moins (`dispatch.wip` de son
`harness.json`), jamais plus. `just check` refuse un `maxRuns` non entier ou inférieur à 1. Le
dispatch compte, comme le WIP, les runs actifs de tous les Projets et ignore ceux qui attendent un
humain ; quand la place manque, le ticket est différé avec la raison `plafond machine atteint`.

## Garde-fous et preuves
Un projet ne se valide pas en relisant le diff : il se valide par ce que la machine vérifie.

- `docs/architecture-contract.md` : les 5 comportements prévisibles d'un agent, les 5 règles qui y
  répondent, comment chacune est mécanisée, et la dette assumée (« non couvert »).
- `docs/features/<capacité>.md` : le comportement attendu et **la commande qui le prouve**.
  `just features` la vérifie dans `just check`.
- `just risk [base]` : rayon d'impact (`high`/`medium`/`low`), fermé par défaut (chemin inconnu =
  medium). En `pr.gate: auto`, une PR ne s'ouvre prête que si le rayon est `low` et qu'aucune autre
  raison n'est signalée ; sinon elle s'ouvre en brouillon, `## À regarder` en tête
  (`core.prGateReasons`) ; le merge reste humain.
- Une correction qui revient monte l'échelle (impossible → CI → skill → review humaine) :
  `just guardrail-mine` agrège les findings des runs. La règle, son canary et la correction des
  instances existantes vont dans le même changement.
- Levée du guard en CI, deux labels (#276) : `allow-protected-changes` = levée bornée aux fichiers
  protégés (voie par défaut) ; `allow-guard-changes` = levée complète des soft. Les deux présents,
  la complète l'emporte. Détail : `docs/agents/runs.md` du kit, « Levée du guard ».

## Sortie réseau des cages
La politique d'egress est une **donnée d'instance** (ADR 0019), pas du kit : copier
`egress-policy.example.json` en `egress-policy.json`, puis lancer
`node <kit>/harness/egress-proxy.ts --policy <chemin> --listen <socket>`. `mode: enforce` coupe
tout sauf `allow` ; une liste vide coupe tout. Une règle est un nom exact (`opencode.ai`) ou un
suffixe (`*.exemple.interne`, qui n'inclut pas `exemple.interne`). Ajouter le registre de paquets
de la stack (miroir interne, ou public si l'instance l'assume). Le proxy refuse de démarrer sans
`--policy`.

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
