---
name: init-project
description: Pose le socle agentique du kit (templates/project-base + un profil de stack Python ou TypeScript) dans un nouveau projet ou, en mode retrofit, dans un projet existant — copie non destructive, spécialisation des [TODO: CUSTOMIZE] (recettes, frontières de modules, canaries, ratchets, contrat d'API, glossaire, ADR, /verify), enregistrement dans la table ## Projets du Home Repo ($AGENT_HOME/AGENTS.md), preuve par just check. Utiliser quand l'utilisateur veut créer un projet, l'outiller pour les agents, ou quand un workflow signale « contrat du projet non rempli ».
disable-model-invocation: true
---

# /init-project

`KIT_ROOT` = le dépôt qui contient ce skill (`readlink -f` de ce fichier, puis 3 niveaux au-dessus :
il peut être lié depuis `~/.claude/skills`). `AGENT_HOME` = le Home Repo courant (variable
`AGENT_HOME`, sinon le dossier courant s'il porte `<!-- home-schema: 1 -->`). Socle :
`templates/project-base/` + un profil `templates/stacks/<stack>/`.
Arbitrages (stack, commandes, vocabulaire, scénario /verify) : demander à l'humain, ne jamais deviner.

## 1. Détection
Établir et afficher avant d'agir :
- `TARGET` : chemin absolu du dépôt (par défaut, dossier frère du Home Repo ou du kit : `${AGENT_HOME:-$KIT_ROOT}/../<nom>`) ;
  `NAME` = son nom de dossier (ou celui demandé) ;
- `REMOTE` (`git -C "$TARGET" remote get-url origin`, ou `—`) et `BASE` (branche par défaut, sinon demander) ;
- `FORGE` : `github` ou `gitlab` (d'après le remote ; GitLab interne sans « gitlab » dans l'hôte :
  l'ajouter à `GITLAB_HOSTS`) ; workflows agents : `gh` ou `glab` authentifié sur l'hôte ;
- `TRACKER` (détecté automatiquement) : lire `docs/agents/issue-tracker.md` s'il existe ; sinon
  vérifier les issues/templates de la forge (`gh issue list --limit 1` / `.github/ISSUE_TEMPLATE/`),
  ou des indices Jira/Linear (clés `PROJ-123` dans l'historique, config CLI) ; à défaut `markdown`
  (`docs/tickets/`). Ne demander à l'humain qu'en cas d'ambiguïté ;
- mode : **neuf** (dossier absent ou sans commit) ou **retrofit** (historique existant) ;
- `DELIVERY` : `kit` (défaut, ADR 0002 du socle : artefact unique, `deploy`/`promote`/release) ou
  `external` quand un autre outil livre : indices `Jenkinsfile`, manifestes ArgoCD (`kind: Application`)
  ou Flux, config Octopus (`.octopus/`, `octo`), Helm/Kustomize déployés par un dépôt GitOps séparé,
  plateforme qui déploie depuis la branche de base. Les indices ne font que proposer : **toujours faire
  confirmer `external` par l'humain**, et noter l'outil et le circuit pour l'ADR ;
- stack réelle : manifestes (`package.json`, `pyproject.toml`, `go.mod`, `Cargo.toml`, `*.csproj`,
  `pom.xml`…), CI, linters et ADR déjà présents. Neuf : demander la stack ;
- `STACK` : un profil de `$KIT_ROOT/templates/stacks/` (`python`, `ts`, `ts-web` pour une app web React, `ts-effect` (expérimental) pour Effect de bout en bout) s'il correspond, sinon `none`
  (recettes de `stack.just` à écrire). Full-stack Python + React : `python` à la racine, `ts-web` dans
  le dossier du front (`web/`), chacun avec ses recettes.

Neuf : `git clone "$REMOTE" "$TARGET"` (ou `git init -b "$BASE" "$TARGET"`), puis travailler sur `BASE`.
Retrofit : jamais dans le checkout principal —
`git -C "$TARGET" worktree add -b chore/agent-harness "$(dirname "$TARGET")/.worktrees/$NAME/agent-harness" "origin/$BASE"`
et `TARGET` désigne désormais ce worktree.

## 2. Copie non destructive
```bash
# neuf : profil + socle ; retrofit : --retrofit (ni code d'exemple ni canaries de stack) ; GitLab : --forge gitlab
# livraison hors du dépôt : --delivery external (ni deploy.just, ni deploy/promote/release, ADR 0002 « externe »)
"$KIT_ROOT/scripts/compose.sh" [--retrofit] --forge "$FORGE" --delivery "$DELIVERY" "$STACK" "$TARGET"
```
Rien n'est écrasé ; un `.gitignore` existant reçoit seulement les lignes manquantes. Pour chaque
`CONFLIT` : montrer `diff -u`, proposer une fusion qui garde l'existant et **attendre une confirmation
explicite** (refus = fichier inchangé, noté au compte rendu). Cas fréquents :
- manifeste existant (`pyproject.toml`, `package.json`) : ajouter les outils aux versions exactes du
  profil (`uv add --dev …` ; `pnpm add -D …`), sans toucher aux dépendances du projet ;
- CI existante (GitLab, Jenkins, Azure…) : y appeler `just ci-setup`, `just guard`, `just check`, `just test` ;
- hooks existants (husky, lefthook, pre-commit) : rien à faire, `.githooks/` les enchaîne ;
- ADR déjà numérotées : renommer `docs/adr/0001-forme-des-modules.md` au prochain numéro libre et
  mettre à jour `canaries/adr-edit/`.
Verrouiller les dépendances : `uv lock` (python), `pnpm install` (ts, ts-web, ts-effect) ; commiter le lockfile.

## 3. Spécialisation
Remplacer chaque `[TODO: CUSTOMIZE]`, chaque commande vérifiée en la lançant :
- Avec un profil : `stack.just`, configs, frontières et canaries sont prêts ; adapter le nom du projet,
  la recette `verify` et le squelette d'exemple (`greeting`) au vrai domaine.
- Adapter T3 Code : si le dépôt cible a `.t3/workflows/` **et** oxlint, ajouter une règle custom
  `t3-workflow-options` (options littérales de `workflow(...)`) générée depuis
  `$KIT_ROOT/.t3/workflows/lib/t3-workflow-options.json`, avec un canary. Sans oxlint, garder le
  check de chargement de l'adapter et `/verify`. Ne jamais poser cette règle dans le profil `ts`
  générique : il doit rester utilisable sans T3.
- Sans profil : écrire `stack.just` (`ci-setup`, `fix`, `lint`, `typecheck`, `unit`, `integration`, `verify`) en
  faisant passer lint et types par `scripts/ratchet.sh debt`, la couverture par `ratchet.sh floor` ;
  frontières dans `lint` avec les 4 règles de base (TS : dependency-cruiser ; Python : import-linter ;
  JVM : ArchUnit ; Go : depguard ; .NET : NetArchTest) ; un canary par garde-fou de la stack ;
  `lintcfg` du guard complété ; `.github/actions/setup/action.yml` (toolchain + install verrouillée).
- API exposée : recette `contract` = `./scripts/drift.sh <générateur>` (ex. FastAPI : export
  `openapi.json` puis `openapi-typescript` vers le client du front) ; les artefacts générés sont commités.
- Retrofit, dans cet ordre :
  1. en tête de `stack.just` : `src`, `pkgs` (python), `format_scope := "changed"` sauf si l'humain
     choisit de tout reformater d'un coup (commit `style:` seul, listé dans `.git-blame-ignore-revs`) ;
  2. chemins des configs vers le vrai code (python : `pyrightconfig.json`, `.importlinter`,
     `.coveragerc`, `pytest.ini` ; ts : `knip.json`, `vitest.config.ts`, `biome.json`,
     `.dependency-cruiser.cjs`) ; dossier de tests absent : le créer vide ;
  3. un canary par garde-fou de la stack, écrit sur le vrai code, avec son `match` (modèles :
     `templates/stacks/<stack>/canaries/` et ceux des profils qu'il étend, fichier `.extends`) ;
  4. `ALLOW_GUARD_CHANGES=1 just debt-init` (lint, types, frontières, dépendances, code mort) puis
     `just coverage-raise` : décisions humaines, commitées avec la levée ;
  5. avant de toucher du code non couvert : skill `characterize`.
- `.github/workflows/` (`ci`, `promote`, `release`) : branche, runner. Garder `fetch-depth: 0`.
- Livraison `kit` (ADR 0002) : `deploy.just` (`build`, `deploy-to`, `smoke`) pour la vraie plateforme ;
  demander à l'humain de créer les environnements `dev`, `staging`, `prod` et leurs validateurs.
  Une librairie sans déploiement : supprimer `deploy-dev` et `promote.yml`, garder `release`.
- Livraison `external` : compléter `docs/adr/0002-livraison-externe.md` et la section « Déployer » du
  README avec l'outil et le circuit confirmés (renuméroter l'ADR si besoin, comme la 0001). La preuve
  d'un changement est la CI de la PR/MR ; ne jamais brancher sur la CD externe un job qui déploie,
  ni demander à un agent de la déclencher, la relancer ou l'approuver.
- `AGENTS.md` (< 80 lignes), `README.md` (variables d'env comprises), `.github/CODEOWNERS`.
- `GLOSSARY.md` : 3 à 10 termes du domaine validés par l'humain, chacun avec ses `_Avoid_`
  (skill `grill-with-docs`) ; `docs/adr/0001-*` : la forme réelle des modules et l'outil de frontières.
- `docs/ARCHITECTURE.md` : arborescence réelle, modules, propriétaires uniques, invariants `INV-xx`.
- `.agents/skills/verify/SKILL.md` : avec l'humain, le **vrai** scénario (démarrage, parcours par
  l'interface publique, artefacts, critères d'échec), joué une fois pour de vrai.
- Tracker : `markdown` (`docs/tickets/`) par défaut ; `github` / `gitlab` → natif dans `resolveTicket`
  (`#N` + `Closes #N`) et skill `setup-matt-pocock-skills` ; tracker externe (Jira, Linear…) → ajouter
  une recette `just ticket <ref>` dans `stack.just` / `justfile` qui sort le ticket en Markdown sur stdout.

Sortie : `grep -rn "TODO: CUSTOMIZE" "$TARGET" --exclude-dir=.git` ne renvoie rien.

## 4. Enregistrement
Ajouter (ou mettre à jour, jamais dupliquer) la ligne du projet en fin de table `## Projets` de
`$AGENT_HOME/AGENTS.md`, chemin du checkout principal relatif au Home Repo :
`| NAME | \`<chemin relatif, ex. ../NAME>\` | REMOTE | BASE | actif |`
Moteur de workflows utilisé : y enregistrer aussi le dépôt (T3 Code : `t3 project add <chemin>`).
`just check` reste vert dans `$AGENT_HOME` (via `just check-home` du kit).

## 5. Preuve
Dans `TARGET` : `just setup`, puis
- premier commit par les hooks (`fix`, lint, message Conventional Commits) ;
- `just check` → `RESULT: PASS`, canaries compris (chaque garde-fou mord) ; `just coverage-raise` ;
- `just guard` → neuf : passe ; retrofit : échoue sur les fichiers protégés ajoutés (preuve qu'il
  mord), puis `ALLOW_GUARD_CHANGES=1 just guard` passe : levée humaine du bootstrap, la PR portera le
  label `allow-guard-changes` ;
- `just verify` → joue le scénario.
Compte rendu : mode, fichiers copiés, conflits et décisions, commandes réelles, sorties des `just`.
Commit / push / PR seulement si l'humain le demande (retrofit : skill `pr`, label `allow-guard-changes`).
