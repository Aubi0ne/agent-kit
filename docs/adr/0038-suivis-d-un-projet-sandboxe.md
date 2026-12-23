# Les suivis d'un Projet sandboxé : rework en Cage, refresh sur l'hôte sans code du Projet

**Date :** 2026-12-22

Amende les ADR 0019 et 0029, qui faisaient refuser `rework` et `refresh` à un Projet
`sandbox.required: true`. Activer la Cage aurait donc coupé la mise à jour automatique des PR, lancée
52 fois sur 28 PR d'agent-kit.

- `refresh` n'a pas d'agent et n'exécute aucun code du Projet. Il reste sur l'hôte : git seul, hooks
  neutralisés (`core.hooksPath=/dev/null`) pour le worktree, la fusion et le push.
- `rework` fait tourner agent, gate et `just verify` en Cage. Le clone part de la tête de la PR
  (`start`) ; `base` reste l'ancêtre commun avec la base, référence du guard et du bundle. L'hôte lit
  le journal du check, importe le bundle et pousse exactement le commit de la gate, en fast-forward.
- Le ratchet refuse toujours un Projet sandboxé.

Considered Options :
- **`refresh` en Cage** : écarté, une Cage par fusion coûte de la mémoire sans rien isoler de plus.
- **Donner `gh` et un jeton à la Cage** : écarté, l'agent lirait un identifiant de la forge.
- **`base` = tête de la PR** : écarté, le guard ne verrait que la correction, pas toute la PR.

Consequences : hors GitHub Actions, l'agent n'a pas le journal du check et doit reproduire l'échec.
Porte réversible.
