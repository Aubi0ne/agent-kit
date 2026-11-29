# fix(skills): générer harness.json, valider le contrat et provisionner la forge dans /init-project

> **Migré** vers l’issue #30 — ce fichier reste comme historique, il n’est plus le tracker (voir `harness.json` et `docs/agents/issue-tracker.md`).

**Status:** migrated
**Blocked by:** 01-check-home-dispatch-and-contract-validation.md

## Contexte
Selon `docs/specs/2026-11-29-onboarding-projet-design.md` et la décision 6 de `docs/specs/2026-11-27-contrat-capacites-harness-design.md`, `/init-project` ne génère ni ne contrôle encore `harness.json`, et ne couvre pas le provisionnement du dépôt forge privé ni des labels. Ce ticket met à jour `.agents/skills/init-project/SKILL.md` et clarifie la convention de versionnage des specs dans `templates/project-base/docs/agents/issue-tracker.md`.

## Critères d'acceptation vérifiables
- [ ] AC-1 : Étant donné `.agents/skills/init-project/SKILL.md`, quand on lit la section Détection (§1) et Enregistrement (§4), alors la création d'un dépôt forge distant privé par défaut (sur confirmation humaine explicite), le provisionnement des labels canoniques (`docs/agents/triage-labels.md` + `agent`, `agent:in-progress`, `agent:pr-open`, `agent:failed`, `allow-guard-changes`) et l'enregistrement T3 Code (`t3 project add`) y sont spécifiés, tout en maintenant manuels les environnements protégés (`dev`, `staging`, `prod`) (observé par inspection du skill).
- [ ] AC-2 : Étant donné la section Spécialisation (§3) de `.agents/skills/init-project/SKILL.md`, alors elle décrit l'écriture de `harness.json` à partir des capacités détectées et arbitrées (`tickets`, `shots`, `ci`, `pr.gate` avec `human` par défaut selon ADR 0012, et bloc `dispatch` optionnel sans jamais écrire dans `## Dispatch` du Home Repo), ainsi que l'ajout de `harness.json` au périmètre attendu en sortie (observé par inspection du skill).
- [ ] AC-3 : Étant donné `templates/project-base/docs/agents/issue-tracker.md` et `.agents/skills/init-project/SKILL.md`, alors les deux fichiers précisent que les specs restent versionnées dans `docs/specs/` même lorsque le suivi des tickets utilise GitHub ou GitLab (observé par inspection des deux fichiers).
- [ ] AC-4 : Étant donné la section Preuve (§5) de `.agents/skills/init-project/SKILL.md`, alors elle exige l'exécution de `just --justfile "$KIT_ROOT/justfile" check-contract "$TARGET"` au vert ; de plus, `just guard` (sans levée humaine) et `just check` passent sur le Kit après modification (observé via `just guard && just check`).

## Fichiers probables
- `.agents/skills/init-project/SKILL.md` — création forge/labels sur confirmation, écriture et validation de `harness.json`, `pr.gate`, preuve `check-contract`
- `templates/project-base/docs/agents/issue-tracker.md` — précision sur le maintien des specs dans `docs/specs/` avec un tracker externe

## Hors périmètre
- Modification des templates de stacks ou des scripts du Harness (`harness/`, `scripts/`, `justfile`).
- Création du skill runbook `/new-project` (ticket `04-new-project-skill.md`).
- Exécution réelle d'une création de dépôt distant sur GitHub/GitLab pendant les tests automatisés.

## Preuve /verify attendue
- Scénario `/verify` du Kit : `just guard` (sortie `0` sans `ALLOW_GUARD_CHANGES=1`) et `just check > "$VERIFY_ARTIFACTS_DIR/check.log" 2>&1`, plus `$VERIFY_ARTIFACTS_DIR/scratch-guard.log`.
- Vérification documentaire : sortie d'un contrôle vérifiant la présence des sections `harness.json`, `check-contract`, labels et `docs/specs/` dans `.agents/skills/init-project/SKILL.md` et `templates/project-base/docs/agents/issue-tracker.md`, archivée dans `$VERIFY_ARTIFACTS_DIR/skills-check.log`.
