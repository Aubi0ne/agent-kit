# [TODO: CUSTOMIZE] Nom du projet

[TODO: CUSTOMIZE] Une phrase : ce que fait le projet, pour qui.

## Préséance
Ce fichier prime sur l'`AGENTS.md` du Home Repo. Les garde-fous de `just guard` ne se négocient pas ici.

## Commandes
| Commande | Rôle |
| :--- | :--- |
| `just setup` | Une fois après le clone : active les hooks (`pre-commit`, `commit-msg`). |
| `just check-changed` | Retour rapide pendant le travail : lint et tests limités aux fichiers modifiés. |
| `just check` | Avant de rendre la main : secrets, lint, types, tests, `contract`, `features`, docs, canaries. Affiche `RESULT: PASS` ou `RESULT: FAIL (<étape>)`. |
| `just features` | Cartes de feature : ce qui doit être vrai et la commande qui le prouve. |
| `just risk [base]` | Rayon d'impact du diff (high/medium/low, fermé par défaut) ; en `pr.gate: auto`, seul low ouvre la PR prête, sinon brouillon. |
| `just guard` | Garde-fous transverses : diff vs `main` (`AGENT_GUARD_BASE`). |
| `just secrets` | Scan de secrets de l'arbre présent (gitleaks, `.gitleaks.toml`) ; inclus dans `just check` et dans la CI. |
| `just test` | Suite complète (CI). |
| `just integration-live` | Contrats contre les vrais services ou leurs sandbox (STD-037) ; hors `check`/`test`, à la main ou en CI planifiée. |
| `just mutate` / `just mutate-raise` | Mutation testing incrémental (fichiers modifiés), hors `just check`, et plancher par fichier. |
| `just verify` | Démarre l'app et joue le scénario réel : `.agents/skills/verify/SKILL.md`. |
| `just debt-update` / `just coverage-raise` | Après amélioration : baisser la dette enregistrée, monter le plancher de couverture. |

Terminé = `just guard && just check` verts **et** preuve `/verify` sur le même commit.
Ne lance jamais `just fix` : commite, le pre-commit corrige et n'affiche que le reste.
La dette (`*-baseline.tsv`) ne monte jamais et la couverture (`coverage-floor.tsv`) ne baisse jamais :
la référence est la branche de base, les modifier dans ta branche n'y change rien.
Commits et titres de PR : Conventional Commits (`type(portée): sujet`), source du CHANGELOG et de la version.
<!-- >>> livraison-kit -->
Livraison (ADR 0002) : merge sur `main` ⇒ dev automatique ; staging et prod par promotion approuvée.
Un agent ne déploie ni ne promeut jamais : c'est la CI et l'humain.
<!-- <<< livraison-kit -->
<!-- >>> livraison-externe -->
Livraison externe (ADR 0002) : hors de ce dépôt. La preuve d'un changement est la CI de la PR/MR.
Un agent ne déclenche jamais la livraison externe (pipelines de déploiement, promotions, synchro GitOps).
<!-- <<< livraison-externe -->

## Interdits
- Désactiver, isoler ou supprimer un test ; affaiblir une assertion.
- Toucher une config lint/types sans entrée dans `docs/lint-opt-outs.md` ; suppression inline.
- Réécrire une ADR : en écrire une nouvelle qui la remplace (« Supersedes ADR-NNNN »).
- Un terme `_Avoid_` de `GLOSSARY.md` dans le code.
- `--no-verify`, push forcé, modifier CI, hooks ou guard pour passer au vert.

## Pointeurs
- Langage du domaine : `GLOSSARY.md`. Décisions : `docs/adr/` (append-only).
- Specs (`docs/specs/`, statut, préséance, jamais d'issue chapeau) : `docs/agents/specs.md`, qui prime sur `to-spec` et survit à `/setup-matt-pocock-skills`.
- Architecture, frontières, propriétaires, invariants : `docs/ARCHITECTURE.md`.
- Contrat de capacités : `harness.json` (tickets, shots, ci, pr.gate, sandbox) ; `just check-contract .` le valide.
- Contrat d'architecture pour les agents, échelle de correction : `docs/architecture-contract.md`.
- Tests : une logique pure à invariant se prouve par propriété (skill `property-testing`, STD-039) ; un service externe a un seul fake, vérifié par une suite de contrat rejouée contre le réel par `just integration-live` (STD-037).
- Preuves exécutables par capacité : `docs/features/`. Preuve comportementale : `.agents/skills/verify/SKILL.md`. Exceptions de lint : `docs/lint-opt-outs.md`.
<!-- >>> ui-rules -->
- Règles UI/UX (`UI-nn`, projets `ts-web`) : `docs/agents/ui-rules.md` — autorité, preuve, pièges ; seule une preuve norme ou mesure peut bloquer.
<!-- <<< ui-rules -->
<!-- >>> design -->
- Contrat de design : `docs/design/DESIGN.md` ; tokens exécutables : `docs/design/tokens.css` ; index des composants partagés : `src/ui/README.md` ; grille de revue de design : `docs/agents/design-review.md`.
<!-- <<< design -->

## Règles locales
[TODO: CUSTOMIZE] Uniquement ce qu'aucun outil ne vérifie, une règle par ligne, citable `AGENTS.md#<mot-clé>`.

## Agent skills

### Issue tracker
Markdown local : specs dans `docs/specs/`, tickets dans `docs/tickets/`. See `docs/agents/issue-tracker.md`.

### Triage labels
Rôles canoniques, inchangés. See `docs/agents/triage-labels.md`.

### Domain docs
Single-context : `GLOSSARY.md` + `docs/adr/` à la racine. See `docs/agents/domain.md`.
