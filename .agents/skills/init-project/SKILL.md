---
name: init-project
description: Pose le socle agentique du Home Repo (templates/project-base) dans un nouveau projet ou, en mode retrofit, dans un projet existant — copie non destructive, spécialisation des [TODO: CUSTOMIZE] à la stack réelle (recettes, frontières de modules, canaries, glossaire, ADR, /verify), enregistrement dans la table ## Projets, preuve par just check. Utiliser quand l'utilisateur veut créer un projet, l'outiller pour les agents, ou quand un workflow signale « contrat du projet non rempli ».
disable-model-invocation: true
---

# /init-project

`HOME_REPO` = le dépôt qui contient ce skill (`readlink -f` de ce fichier, puis 3 niveaux au-dessus :
il peut être lié depuis `~/.claude/skills`). `TPL=$HOME_REPO/templates/project-base`.
Arbitrages (stack, commandes, vocabulaire, scénario /verify) : demander à l'humain, ne jamais deviner.

## 1. Détection
Établir et afficher avant d'agir :
- `TARGET` : chemin absolu du dépôt (par défaut, dossier frère du Home Repo : `$HOME_REPO/../<nom>`) ;
  `NAME` = son nom de dossier (ou celui demandé) ;
- `REMOTE` (`git -C "$TARGET" remote get-url origin`, ou `—`) et `BASE` (branche par défaut, sinon demander) ;
- mode : **neuf** (dossier absent ou sans commit) ou **retrofit** (historique existant) ;
- stack réelle : manifestes (`package.json`, `pyproject.toml`, `go.mod`, `Cargo.toml`, `*.csproj`,
  `pom.xml`…), CI, linters et ADR déjà présents. Neuf : demander la stack.

Neuf : `git clone "$REMOTE" "$TARGET"` (ou `git init -b "$BASE" "$TARGET"`), puis travailler sur `BASE`.
Retrofit : jamais dans le checkout principal —
`git -C "$TARGET" worktree add -b chore/agent-harness "$(dirname "$TARGET")/.worktrees/$NAME/agent-harness" "origin/$BASE"`
et `TARGET` désigne désormais ce worktree.

## 2. Copie non destructive
```bash
cd "$TPL" && find . \( -type f -o -type l \) | sort | while read -r f; do
  if [ -e "$TARGET/$f" ] || [ -L "$TARGET/$f" ]; then echo "CONFLIT $f"; fi; done
cp -a --update=none "$TPL/." "$TARGET/"   # n'écrase jamais un fichier existant
```
Pour chaque `CONFLIT` : montrer `diff -u`, proposer une fusion qui garde l'existant (`AGENTS.md`,
`GLOSSARY.md`, `README.md` : ajouter les sections manquantes ; CI : ajouter `just guard`, `just check`,
`just test`) et **attendre une confirmation explicite**. Refus = fichier inchangé, noté au compte rendu.
ADR déjà numérotées : renommer `docs/adr/0001-forme-des-modules.md` au prochain numéro libre et mettre
à jour le canary `canaries/adr-edit/` en conséquence.

## 3. Spécialisation
Remplacer chaque `[TODO: CUSTOMIZE]`, chaque commande vérifiée en la lançant :
- `justfile` : `fix` (format + lint --fix des fichiers passés), `lint` (lint + format:check + frontières),
  `typecheck`, `unit`, `integration`, `verify`. Rien d'autre ne change : `check`/`test` passent par
  `scripts/check.sh`.
- Frontières de modules (dans `lint`), avec au départ les 4 règles : entrées publiques seulement entre
  modules, tests privés, tests par les entrées, pas de cycle. TS : dependency-cruiser (skill
  `setup-ts-deep-modules`) ; Python : import-linter ; JVM : ArchUnit ; Go : depguard ; .NET : NetArchTest.
- `scripts/agent-guard.sh` : compléter `lintcfg` avec les configs de la stack (ex. `pyproject.toml`).
- `canaries/` : un canary par garde-fou de la stack (au minimum un import interdit → `lint`, une erreur
  de type → `typecheck`) ; dépendances nécessaires au worktree jetable → `canaries/_setup.sh`
  (ex. `ln -s "$ROOT/node_modules" .`).
- `.github/workflows/ci.yml` : branche, runner, toolchain + install verrouillée. Garder `fetch-depth: 0`.
- `AGENTS.md` (< 80 lignes), `README.md` (variables d'env comprises), `.github/CODEOWNERS`.
- `GLOSSARY.md` : 3 à 10 termes du domaine validés par l'humain, chacun avec ses `_Avoid_`
  (skill `grill-with-docs`) ; `docs/adr/0001-*` : la forme réelle des modules et l'outil de frontières.
- `docs/ARCHITECTURE.md` : arborescence réelle, modules, propriétaires uniques, invariants `INV-xx`.
- `.agents/skills/verify/SKILL.md` : avec l'humain, le **vrai** scénario (démarrage, parcours par
  l'interface publique, artefacts, critères d'échec), joué une fois pour de vrai.
- Tracker : markdown local par défaut ; GitHub ou GitLab → skill `setup-matt-pocock-skills`.

Sortie : `grep -rn "TODO: CUSTOMIZE" "$TARGET" --exclude-dir=.git` ne renvoie rien.

## 4. Enregistrement
Ajouter (ou mettre à jour, jamais dupliquer) la ligne du projet en fin de table `## Projets` de
`$HOME_REPO/AGENTS.md`, chemin du checkout principal relatif au Home Repo :
`| NAME | \`<chemin relatif, ex. ../NAME>\` | REMOTE | BASE | actif |`
Moteur de workflows utilisé : y enregistrer aussi le dépôt (T3 Code : `t3 project add <chemin>`).
`just check` reste vert dans le Home Repo.

## 5. Preuve
Dans `TARGET` : `just setup`, puis
- `just check` → `RESULT: PASS`, canaries compris (chaque garde-fou mord) ;
- `just guard` → neuf : passe ; retrofit : échoue sur les fichiers protégés ajoutés (preuve qu'il
  mord), puis `ALLOW_GUARD_CHANGES=1 just guard` passe : levée humaine du bootstrap, la PR portera le
  label `allow-guard-changes` ;
- `just verify` → joue le scénario.
Compte rendu : mode, fichiers copiés, conflits et décisions, commandes réelles, sorties des `just`.
Commit / push / PR seulement si l'humain le demande (retrofit : skill `pr`, label `allow-guard-changes`).
