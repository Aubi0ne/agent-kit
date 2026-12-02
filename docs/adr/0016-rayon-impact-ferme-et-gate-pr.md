# Rayon d'impact fermé par défaut et branché au gate PR

Précise ADR 0015 (paragraphe `just risk`). Telle que livrée, la classification laissait passer en
`low` tout chemin non reconnu, ne voyait que la destination d'un renommage, lisait `pr.gate` dans la
branche évaluée, et classait `low` un diff vide ou une base mal résolue ; surtout, « `pr.gate: auto`
n'auto-merge que le faible » n'était branché nulle part.

`just risk [base]` est désormais **fermé par défaut** : seuls docs, UI et tests *ajoutés* sont low ;
un chemin inconnu est medium. Données, déploiement, dépendances et lockfiles à toute profondeur, CI
(`.github/**`), gate (`justfile`, `*.just`, `harness.json`, `.claude/`), configs lint/types (même
liste que `agent-guard.sh`), secrets, auth et tests modifiés ou supprimés sont high. Les renommages
sont éclatés (source supprimée + destination ajoutée), les changements non commités comptent, un diff
vide est high, une base introuvable ou égale à HEAD sort en code 2. Base par défaut :
`AGENT_GUARD_BASE`, sinon `origin/HEAD`, sinon `main`. `pr.gate` est lu dans le `harness.json` **de
la base**.

Le harness (`core.blastRadius` puis `core.prGateReasons`) exige un rayon `low` pour ouvrir une PR
sans humain en `pr.gate: auto` ; script absent ou sortie illisible = inconnu = humain. Il n'y a pas
d'auto-merge : le merge reste humain (ADR 0012).

Status: accepted

Considered Options:
- Garder une liste de chemins à risque et laisser le reste en low : chaque oubli devient un
  contournement silencieux.
- Brancher l'auto-merge réel : refusé, le merge reste le seul point humain qui livre.
