# Auto-merge borné et veille des nouveautés

**Date :** 2026-12-24

Amende les ADR 0012, 0016, 0020, 0025 et 0029 (append-only : leurs textes restent en place, la
présente décision fait foi). Le merge était jusqu'ici le seul acte toujours humain ; la veille
des nouveautés (journal `after-merge` enrichi et `just whats-new`) est livrée séparément pour que
déléguer un merge ne fasse pas perdre la trace de ce qui a changé.

- **Défaut humain, opt-in par Projet.** `harness.json` gagne `pr.merge: "human" | "shadow" |
  "auto"`, défaut `"human"`. `shadow` et `auto` exigent `pr.gate: "auto"` ; `just check-contract`
  refuse sinon. Le réglage est lu sur la **branche de base** de la PR, jamais sur la branche PR,
  comme `pr.gate` et le rayon d'impact.
- **Décision pure `mergeDecision`.** Elle rend `{ decision: "refuse" | "would-merge" | "merge",
  reasons }` à partir de l'état observé. N'accepte qu'une PR `agent/*` liée à une issue
  `agent:pr-open`, non brouillon, sans `## À regarder`, sans blocker ouvert, avec preuve `/verify`
  complète (pass, niveau de preuve ≥ 4, sans `/verify` corrigé), rayon `low` recalculé sur la base
  et la tête, sans levée du guard ni section `## Levée de guard`, sans veto (`no-auto-merge`,
  `ready-for-human`), sans conflit ni retard, sans `rework`/`refresh` actif ou requis, config
  `shadow|auto` + `pr.gate: auto`, et pour un diff UI seulement si `shots` + revue de design sont
  vertes sur cette tête. Un diff non UI n'exige pas de preuve visuelle.
- **Lecture complète des checks requis.** Le lecteur de suivis expose tous les checks (pass, fail,
  pending, skipping), plus seulement les échecs ; `rework`/`refresh` gardent leur comportement.
  L'éligibilité exige une liste non vide et chaque check `pass` : `pending`, `skipping` ou liste
  vide ne valent jamais vert.
- **Mode `shadow` sans effet.** Le tick calcule la décision et l'écrit dans un journal local
  append-only (`would-merge` + raisons), sans lancer de tâche, sans label, sans ntfy et sans
  écriture forge. `pr.merge: "human"` reste le défaut inchangé ; `auto` ne produit aucun effet
  tant que la tâche `auto-merge` (T4) ne l'exécute pas.
- **Garde-fous conservés.** Le merge reste humain par défaut et le veto humain reste souverain ;
  une PR `medium`, `high` ou `unknown` n'est jamais auto-mergée, et les PR humaines ou rattachées
  sans `agent:pr-open` restent hors du périmètre.

## Conséquences

- `pr.merge` est documenté dans `docs/agents/contract.md` et validé par `just check-contract`.
- `just check-core` couvre la matrice d'éligibilité, la lecture complète des checks, le contrat et
  le journal `shadow`.
- L'installation de la tâche d'exécution `auto-merge` et de son branchement de dispatch reste un
  ticket séparé (T4) ; la décision pure est partagée par le tick et cette future tâche.

Status: accepted

Considered Options :
- **Auto-merge activé par défaut** : refusé, un Projet exposé ne doit pas hériter d'un merge
  silencieux ; le défaut reste `human`.
- **Lire `pr.merge` sur la branche PR** : refusé, une PR ne choisit pas elle-même de se merger.
- **Exiger seulement que les checks en échec soient absents** : refusé, `pending`, `skipping` ou
  une liste vide passeraient pour verts.
- **Auto-merger l'UI classée `low` sans preuve visuelle** : refusé, `risk.mjs` classe les chemins
  UI en `low` et l'angle mort serait invisible.
