# Spike — projeter la factory d'agent-kit en Open Factory Spec v0.1

**Statut :** spike terminé. Conclusion : **la factory est exprimable dans le standard en projection
générée (15/15 fichiers valident), mais 5 % du kit n'a pas de champ OFS — et ce sont les 5 % qui font
marcher le kit**. Décision proposée : garder l'export comme **vue dérivée vérifiée**, jamais comme
source de vérité ; pas d'adoption.
**Date :** 2026-12-10
**Machine :** VPS Linux, Node 24.17.0, Python 3.12.3 (`jsonschema` 4.10.3 + PyYAML, déjà présents)
**Versions :** Open Factory Spec v0.1, dépôt `warpdotdev/open-factory-spec@a2e08ab586c0c962b19a74cec89781c8bd6f88fa`
(2026-12-10T17:17:47Z, MIT) ; `agent-kit@a0412db` ; `models.json` v2 du Home (`$AGENT_HOME`).
**Portée :**
- lecture seule du kit et du Home ; écriture limitée à `out/` dans ce dossier de spike ;
- aucun fichier du kit modifié, aucune recette `just` ajoutée, aucun schéma vendorisé hors de ce
  spike (`schemas/` (sous `docs/spikes/export-ofs/`) = copie datée pour la vérification) ;
- rien n'entre dans `just check` : c'est un banc jetable.

**Code :** [export-ofs/](export-ofs/) — `export-ofs.mjs`, `validate.py`, `schemas/`.

**Contexte :** radar du 2026-12-10 (source lue : billet Warp + `SPEC.md` + les 9 schémas). Les deux
relecteurs (Opus 5.5 medium, Neon) concluaient `Noter`, avec un risque unique : une deuxième source
de vérité. Ce spike teste l'alternative : ni adopter, ni ignorer, mais **projeter**.

## Résultat mesuré

```
node export-ofs.mjs   → 53 fichiers, 504 K, 1 commande, sortie déterministe (diff vide sur 2 runs)
python3 validate.py   → 15 fichiers validés contre les 9 schémas, 0 échec, 0 invariant violé
```

Contenu projeté : `factory.yaml`, 6 workers, 8 stages de blueprint, 5 automations, 1 runner,
1 scorer, 30 skills, 1 suite de benchmark. Aucun `x-` n'a été nécessaire pour *valider* : les
extensions servent uniquement à porter ce que le schéma ne sait pas dire.

## Correspondance réelle

| Concept agent-kit | Champ OFS natif | Verdict |
| :--- | :--- | :--- |
| Rôles `implement` / `verify` / `review` / `analyse` | `workers/<name>/worker.md`, `workerRole` ∈ {foreman, triage, spec, implement, review, verify, custom} | **1:1** — la taxonomie OFS contient exactement nos noms |
| Séquence de `harness/core.ts` | `blueprint.stages` + `to` conditionnels | **1:1**, y compris les 3 tours (`when: "moins de 3 corrections"`) |
| Gate PR (ADR 0020, `pr.gate: auto`) | `blueprint.stages.pr.gates.approve` (`when` / `prompt` / `outputs`) | **1:1** — le gate humain conditionnel est un concept OFS |
| Workflows T3 (`dispatch`, `rework`, `after-merge`, `weekly-retro`) | `automations/*/automation.md` + `triggers` (`schedule`/`cron_fired`, provider + event + filter) | **presque** — `ticket-to-pr` n'a pas de déclencheur « lancement manuel/CLI » |
| Cage Docker (ADR 0019) | `runners/cage-linux.yaml` → `platform.linux.dockerImage` | **1:1** (image en env, valeur réelle hors dépôt) |
| Skills | `skills/**/SKILL.md` + `workers/<name>/skills/**` | **partiel** — 27/30 skills ont des sous-fichiers que la projection ne porte pas |
| Banc A/B | `benchmarks/<suite>/suite.yaml` + `tasks/*.yaml` épinglées à un SHA 40 | **1:1** sur la fixture ; `tasks: []` est l'état réel (#69) |
| Forges | `codeForges`, `repositories`, `requiredRepos` | **1:1** |
| Repli de modèles (`models.json`) | *(aucun champ)* | `x-agent-kit.fallback` |
| `pr.gate`, `dispatch.every/wip`, `sandbox.required/network`, quotas | *(aucun champ)* | `x-agent-kit.*` |
| Verdict machine `just guard && just check` + `/verify` | `scorers/*/scorer.md` = **juge LLM** seulement | **pas de place** : porté en `x-agent-kit.deterministic` et assumé comme approximation |
| Briefs typés de `harness/briefs.ts` (bornés, INV-11) | `worker.md` **doit** contenir le prompt en Markdown | **bloquant** : sortir les briefs du code perd la borne anti-injection testée |

## Ce que coûterait une vraie adoption

1. **Sortir les prompts de `briefs.ts`** vers `workers/*/worker.md` : la borne INV-11 (ticket +
   commentaires allowlistés, figés à la résolution) est construite par du code testé ; un prompt
   statique ne peut pas porter cette borne. C'est le seul écart non cosmétique.
2. **Un interpréteur YAML/Markdown** pour T3 : il réimplémenterait ce que `core.ts` fait déjà, et
   `just check` ne vérifie pas un YAML sémantiquement — seule la validation de forme est mécanisable.
3. **Un second artefact** à garder synchronisé : mitigé seulement par un `--check` de déterminisme.

## Coût du spike

339 lignes de `.mjs` (zéro dépendance, même patron que `scripts/render-models.mjs`) + 176 lignes de
`.py` de vérification (hors kit, remplacées par les schémas une fois l'outil stabilisé). Deux échecs
de schéma rencontrés et corrigés en minutes (`workerDefaults.harness` et le préfixe `x-`).

## Recommandation

- **Ne pas adopter** OFS comme format de définition : la source de vérité reste `harness.json` +
  `models.json` + `core.ts`.
- **Garder ce spike comme réponse documentée** : si un second runtime implémente OFS, la migration
  est une projection de 339 lignes, pas un chantier d'architecture.
- **Si un jour l'export devient un outil** : `just factory-export` + `just factory-check` (généré,
  déterministe, `just guard` interdit l'édition à la main), et la revue porte sur le diff de
  `factory.yaml` — le seul bénéfice réel de l'exercice.
- **Ligne de veille** : `warpdotdev/open-factory-spec` dans `sources.yaml` du Home, revoyure quand
  un deuxième runtime apparaît (pas avant).

## Reproduire

```bash
cd docs/spikes/export-ofs
node export-ofs.mjs            # AGENT_HOME=~/workspace/home-perso par défaut
python3 validate.py            # 15 fichiers / 9 schémas + invariants SPEC.md §5
```

Scripts : [export-ofs.mjs](export-ofs/export-ofs.mjs) (339 lignes, zéro dépendance) et
[validate.py](export-ofs/validate.py) (176 lignes, hors kit). Schémas OFS copiés sous
[export-ofs/schemas/](export-ofs/schemas/) avec leur licence MIT ; `out/` est ignoré par git.
