# Outils retirés

Liste noire versionnée du Kit : un outil listé ici ne revient pas dans le code, les templates ou les
tests sans décision explicite. `just check` (`check-retired-tools`) échoue sur toute mention hors
des ADR, des specs et des archives datées (`docs/adr/`, `docs/specs/`, `docs/spikes/`,
`docs/research/`, `docs/tickets/`, `CHANGELOG.md`) et hors de cette page.

Pour retirer un outil : ajouter une ligne `- \`nom\`` ci-dessous, retirer ses mentions du code, des
templates et des tests dans le même changement, puis laisser le canary de
`tests/guardrails.test.mjs` prouver que le contrôle mord.

## Liste

- `archon` — ancien moteur de workflows ; remplacé par T3 Code et le harness (`harness/core.ts`, ADR 0001).
- `paseo` — ancien orchestrateur de sessions ; remplacé par T3 Code (`.t3/workflows/`).
- `forgejo` — ancienne forge ; remplacée par GitHub et GitLab (ADR 0008).
