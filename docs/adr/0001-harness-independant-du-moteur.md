# Harness indépendant du moteur, adapters fins

Tout le déterministe des workflows (worktree, gate, preuve, registre de review, rétro, forge) vit
dans `harness/`, en TypeScript effaçable sans dépendance ; un moteur durable n'apporte que le journal,
les threads d'agents, les questions et le stockage, via un adapter (T3 Code en premier,
`.t3/workflows/`). Pourquoi : changer de moteur (Archon, Temporal, CI, sans moteur) ne doit réécrire
que l'orchestration, et le cœur reste testable sans moteur (`tests/core.test.ts`).
