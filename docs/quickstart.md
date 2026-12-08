# Faire passer un ticket jusqu'à la PR

Résultat : une issue prête est prise par le dispatch, un run `ticket-to-pr` la mène jusqu'à une PR,
et vous savez où répondre quand il s'arrête. Concepts : [ARCHITECTURE.md §4](ARCHITECTURE.md#4-la-boucle-dun-ticket) ;
déroulé détaillé : [agents/runs.md](agents/runs.md).

## Prérequis

- Un Home Repo dont la table `## Dispatch` liste le Projet ([modèle](../templates/home/AGENTS.md)).
- `harness.json` valide : depuis le Kit, `just check-contract <chemin-du-projet>`.
- Workflows déployés depuis le checkout principal du Kit : `just deploy-workflows`.
- Serveur T3 démarré (`t3 workflow list --json` répond).

## Étapes

1. Créer l'issue au format de [`_TEMPLATE.md`](../templates/project-base/docs/tickets/_TEMPLATE.md) :
   titre actionnable, critères `AC-n` observables et ligne `**Blocked by:**` (`None` si rien ne
   bloque).
2. Poser le label prêt :

   ```bash
   gh issue edit <N> --add-label ready-for-agent
   ```

3. Laisser le dispatch la prendre : il lit `dispatch.every` et `dispatch.wip` du `harness.json` du
   Projet. Depuis le checkout principal du Kit, `just dispatch-pause "<raison>"` coupe tout départ
   et `just dispatch-resume` le rétablit.
4. Suivre le run :

   ```bash
   t3 workflow list --json
   t3 workflow show <runId> --json
   t3 workflow questions --json
   t3 workflow signal --run <runId> --wait <questionId> '{"choice": "<choix>"}'
   t3 workflow cancel <runId>
   ```

## Je vois… → je fais…

| Je vois | Je fais |
| :--- | :--- |
| « Bloqué : décision humaine » sur `gate-blocked` (`guard`/`check` rouge après 3 corrections) | corriger dans le worktree indiqué, puis « Re-tester » ; sinon « Abandonner » ([étapes et questions](agents/runs.md#étapes-et-questions)) |
| `gate-blocked/…/guard` ou `gate-lift/…/guard` (fichiers protégés seulement) | lire la liste, puis « Lever le guard » ou « Abandonner » ([levée du guard](agents/runs.md#levée-du-guard)) |
| `verify-blocked` | « Renvoyer à l'auteur » (raison, 2 renvois max), « Re-vérifier » après un commit, ou « Abandonner » ([vérification bloquée](agents/runs.md#vérification-bloquée)) |
| `mutate-blocked` | corriger, puis « Re-tester » ; sinon « Abandonner » ([étapes et questions](agents/runs.md#étapes-et-questions)) |
| `review-blocked` | « Continuer vers le gate PR » en prenant les blockers, ou « Abandonner » ([étapes et questions](agents/runs.md#étapes-et-questions)) |
| « PR à valider » (`open-pr`) | « Créer la PR » ou « Abandonner » ([gate PR](agents/runs.md#gate-pr)) |
| run en pause « quotas épuisés : … » (`quota-wait`) | attendre la libération d'un compartiment ou `t3 workflow resume` ([fallback](agents/models.md#fallback-à-lexécution)) |
| issue passée à `agent:failed` | relancer = retirer `agent:failed`, reposer `ready-for-agent` ([labels](agents/runs.md#labels-du-cycle-de-vie), [run en échec](agents/runs.md#run-qui-naboutit-pas)) |
