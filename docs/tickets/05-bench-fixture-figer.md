# feat(bench): figer la fixture minishop et poser son contrat

> **Brouillon** : ce ticket sera créé en issue GitHub après arbitrage des questions ouvertes de
> `docs/specs/2026-12-02-banc-qualite-harnais-design.md`. Il n'est pas encore dans le tracker.

**Status:** needs-triage
**Blocked by:** None (peut démarrer dès que la spec est acceptée)

## Contexte
Le banc A/B a besoin d'une fixture immuable : `bench-agentes` est aujourd'hui un checkout local à un
seul commit, sans `harness.json`, sans recette `guard`/`check` au format du Socle et sans skill
`verify`, donc `ticket-to-pr` ne peut pas y démarrer. Ce ticket crée une copie dérivée taguée
`bench-fixture-v1`, avec le Socle du Kit, sans changer le comportement du panier.

## Critères d'acceptation vérifiables
- [ ] AC-1 : Étant donné un clone neuf de la fixture au tag annoté `bench-fixture-v1`, quand `just guard && just check` s'exécute, alors les deux recettes sortent `0`, `check.sh` affiche `RESULT: PASS`, et les trois tests d'origine (`addItem merges the same sku`, `subtotal sums price x qty`, `total applies the coupon`) passent (observé via les logs de `just guard` et `just check`).
- [ ] AC-2 : Étant donné la fixture, quand `just --justfile <kit>/justfile check-contract <fixture>` s'exécute, alors la validation sort `0` avec un `harness.json` valide (`tickets.kind: "files"`, `pr.gate: "auto"` provisoire selon Q-6, `shots.kind: "none"`, `ci.kind: "none"`, pas de bloc `dispatch`) et les recettes `guard`, `check`, `test`, `features` existent dans `just --summary` (observé via `just check-contract` et `just --summary`).
- [ ] AC-3 : Étant donné le tag `bench-fixture-v1`, quand on inspecte `fixture.json`, alors il contient le commit de la fixture, le SHA-256 de l'archive `git archive`, la provenance (`bench-agentes` commit `1911836`), la date de gel et la version du Kit utilisée pour poser le Socle ; le tag est annoté et son commit ne bouge plus (observé via `git tag -v`, `git rev-parse`, `sha256sum`).
- [ ] AC-4 : Étant donné un diff entre le seed `bench-agentes` et la fixture, quand on l'inspecte, alors il ne contient que des ajouts de Socle (contrat, guard, check, verify, feature map, tests runner) et aucune modification de comportement de `src/cart.ts` / `src/cart.test.ts` / `web/index.html` (observé via `git diff --stat` et la suite de tests).
- [ ] AC-5 : Étant donné la fixture, quand `git grep -in "holdout\|oracle\|reference.patch"` s'exécute, alors il ne trouve rien : aucun oracle, aucune solution de référence, aucun holdout n'est présent dans le dépôt de la fixture (observé via la commande et son code de sortie).
- [ ] AC-6 : Étant donné un dry-run `t3 workflow start ticket-to-pr` sur un ticket trivial de la fixture, quand le workflow résout le projet, alors il crée un worktree et atteint l'étape `implement` sans échouer sur `resolveTicket` (observé via `t3 workflow show <run> --json` et le log des étapes).
- [ ] AC-7 : Étant donné le dépôt de la fixture hébergé sur une forge privée, quand on pousse une branche `agent/test-fixture` et qu'on ouvre une PR de test, alors la PR est créée puis fermée immédiatement, `main` reste la base protégée et `gh repo view` / `glab` confirme le remote privé (observé via l'URL de la PR de test et le log de fermeture).

## Fichiers probables
- `bench/fixture/` — copie de `bench-agentes` avec `harness.json`, `justfile`, `scripts/agent-guard.sh`, `scripts/check.sh`, `scripts/check-feature-map.mjs`, `scripts/risk.mjs`, `scripts/guardrail-mine.mjs`, `.agents/skills/verify/SKILL.md`, `docs/features/_TEMPLATE.md`, `docs/ARCHITECTURE.md`, `GLOSSARY.md`
- `bench/fixture/fixture.json` — provenance, commit, hash d'archive, version du Kit
- `bench/fixture/tag.sh` — script de création/vérification du tag annoté (idempotent)
- `bench/fixture/README.md` — comment cloner, vérifier et régénérer la fixture

## Hors périmètre
- Les 12 tickets de référence et leurs oracles (ticket `06-bench-corpus-taches-oracles.md`).
- Le runner de campagne et le manifeste (ticket `07-bench-runner-manifeste.md`).
- Toute modification de `bench-agentes` lui-même.
- Le choix définitif de `pr.gate` (Q-6) : la fixture utilise `auto` à titre provisoire, révisable.

## Preuve /verify attendue
- Cloner la fixture dans un répertoire neuf au tag `bench-fixture-v1`, puis archiver les logs de
  `just guard` et `just check` dans `$VERIFY_ARTIFACTS_DIR/fixture-check.log`.
- Archiver `git tag -v bench-fixture-v1`, `git rev-parse bench-fixture-v1^{commit}`,
  `sha256sum` de l'archive et le contenu de `fixture.json` dans
  `$VERIFY_ARTIFACTS_DIR/fixture-provenance.log`.
- Archiver `just check-contract` et `just --summary` dans `$VERIFY_ARTIFACTS_DIR/fixture-contract.log`.
- Archiver le dry-run T3 (`t3 workflow start` + `t3 workflow show --json`) dans
  `$VERIFY_ARTIFACTS_DIR/fixture-dry-run.log`, avec le worktree créé puis supprimé.
- Archiver la PR de test `agent/test-fixture` (URL, création, fermeture) et `gh repo view --json
  visibility` dans `$VERIFY_ARTIFACTS_DIR/fixture-remote.log`.
