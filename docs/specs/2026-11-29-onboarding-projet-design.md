# Conception de l'onboarding projet

**Statut :** validé le 2026-11-29  
**Portée :** Kit (`harness/`, `scripts/`, `justfile`, `templates/home/`, `templates/project-base/`, `.agents/skills/`)  
**Décisions liées :** ADR 0001 (harness indépendant du moteur), ADR 0008 (indépendance de la forge), ADR 0009 (contrats d'adapter dans l'adapter), ADR 0010 (kit et homes séparés), ADR 0012 (gate PR réglable), spec `2026-11-27-contrat-capacites-harness-design.md`

---

## Problème

Démarrer un nouveau Projet de zéro jusqu'à son exécution autonome (`ticket-to-pr` puis `dispatch`) exige aujourd'hui d'enchaîner manuellement plusieurs briques sans contrôle mécanique de progression :

1. **Contrat `harness.json` absent de `/init-project`.** La décision 6 de la spec `2026-11-27-contrat-capacites-harness-design.md` prévoit que `/init-project` écrive et valide `harness.json`. En pratique, ni `.agents/skills/init-project/SKILL.md` ni `templates/project-base/` ne génèrent ou ne contrôlent ce fichier.
2. **Silence sur `## Dispatch` dans `just check-home`.** `validateHome` valide la table `## Projets`, mais ignore `## Dispatch`. Un Projet inscrit dans `## Dispatch` mais absent de `## Projets`, non `actif`, ou dépourvu de bloc `dispatch` valide dans `harness.json`, est ignoré silencieusement sans jamais démarrer.
3. **Validation croisée tardive.** Un `harness.json` incohérent avec le remote ou les recettes `just` du dépôt (décision 8 de la spec capacités) n'échoue qu'au moment où un ticket démarre, au lieu d'être bloqué dès `/init-project`.
4. **Tension poule/œuf entre cadrage produit et Socle.** `/init-project` exige en sortie zéro `TODO: CUSTOMIZE` : un `GLOSSARY.md` de 3 à 10 termes validés, une `docs/adr/0001-*` sur la forme réelle des modules, et un scénario `/verify` joué pour de vrai. Or ces choix découlent du cadrage produit qui vient logiquement avant la spécialisation du Socle.

---

## Solution

Retenir l'**option E : réparer les fondations → mesurer sans état stocké → poser un skill fin `/new-project`**, sans ajouter de workflow durable T3 Code pour l'onboarding.

### 1. Pourquoi aucun workflow T3 d'onboarding

Le Kit sépare le mode **Interactif** (arbitrages produit humains : un agent n'arbitre pas le produit) du mode **Autonome** (`ticket-to-pr`). Un workflow T3 qui resterait suspendu sur `ask()` pendant des jours entre plusieurs sessions de cadrage :
- dupliquerait un état qui existe déjà dans le dépôt, le Home Repo et la forge ;
- occuperait inutilement une place de `concurrency` du moteur ;
- risquerait de casser à la reprise lors d'une montée de `kit_ref` (problème même qu'ADR 0010 résout).

Le seul test autonome pertinent de l'onboarding reste l'exécution du premier `ticket-to-pr`, qui existe déjà.

### 2. Ordre validé : cadrer d'abord, puis `/init-project` en une passe stricte

Le cadrage produit précède la pose complète du Socle afin de préserver la garantie stricte de `/init-project` (`0 TODO: CUSTOMIZE`, glossaire réel, ADR réelle, `/verify` joué pour de vrai) :
- **Projet clair ou taille standard (1 session)** : cadrer avec `/grill-with-docs` → `/to-spec` → créer le dépôt et poser tout le Socle en une passe avec `/init-project`.
- **Projet gros ou flou (multi-sessions)** : créer d'abord un dépôt nu (`git init` + éventuel remote/tracker sur confirmation humaine) pour héberger la carte et les branches `research/*` de `/wayfinder`, converger vers `/to-spec`, puis lancer `/init-project` en une passe stricte une fois la stack, le glossaire et la forme des modules tranchés.

**Sortie commune de cadrage :** que l'on passe par `/grill-with-docs` ou `/wayfinder`, les deux chemins convergent vers `/to-spec` pour produire une spec versionnée dans `docs/specs/` (même si les tickets vivent ensuite sur GitHub ou GitLab) et un `GLOSSARY.md` d'au moins 3 termes définis.

### 3. Mesure sans état stocké : `just project-status <nom>`

Aucune donnée de progression n'est persistée sur disque ou dans le stockage d'un moteur. La recette `just project-status <nom>` (implémentée dans `harness/`, exposée par le Kit et par `templates/home/justfile`) recalcule à chaque appel l'état réel de 8 étapes ordonnées :

1. `repo` → `cadre` → `socle` → `contrat` → `enregistre` → `backlog` → `prouve` → `dispatche` *(informatif, non bloquant)*.

Comportement **honnête et complet par défaut** : l'étape `socle` exécute réellement `just guard && just check`, et les étapes `backlog` et `prouve` interrogent le tracker et la forge déclarés pour ne jamais produire de faux positif. Un flag `--fast` permet un aperçu structurel rapide (en marquant explicitement `socle` comme `skipped`, jamais `pass`), et `--json` produit une sortie structurée consommable par `/new-project`.

Conformément à l'ADR 0001, `harness/` reste indépendant du moteur : l'enregistrement dans T3 Code (`t3 project add`) n'est pas testé par `project-status` (d'autant que `t3 project` n'offre pas de sous-commande de lecture) et reste vérifié par le skill `/new-project`.

### 4. Skill runbook `/new-project`

`.agents/skills/new-project/SKILL.md` est un runbook concis sans état stocké :
1. Lance `just project-status <nom> --json` depuis `$AGENT_HOME` si le dossier existe déjà ; sinon démarre directement au cadrage.
2. Reprend à la première étape bloquante en échec :
   - `repo` / `cadre` → `/grill-with-docs` (ou dépôt nu + `/wayfinder`) puis `/to-spec` → `docs/specs/` + `GLOSSARY.md` ;
   - `socle` / `contrat` / `enregistre` → `/init-project` (en une passe stricte avec génération et validation de `harness.json`) ;
   - `backlog` → `/to-tickets` (tranches verticales prêtes sur le tracker déclaré) + vérification de l'enregistrement T3 (`t3_project_list` / `t3 project add`) ;
   - `prouve` → lancement manuel du premier `ticket-to-pr`.
3. Une fois `prouve` vert, affiche à l'humain la ligne exacte à ajouter dans `## Dispatch` de `$AGENT_HOME/AGENTS.md` (sans jamais l'écrire lui-même, en respect de la décision 7 : un dépôt et un skill ne décident pas seuls d'activer le dispatch automatique).

### 5. Automatisation externe (sur confirmation humaine)

Lorsqu'une forge distante est utilisée, `/init-project` (et l'étape de dépôt nu pour `/wayfinder`) automatisent sur confirmation explicite de l'humain :
- la création du dépôt distant (privé par défaut) via `gh` ou `glab` ;
- le provisionnement des labels canoniques de triage (`docs/agents/triage-labels.md`) et de cycle de vie (`ready-for-agent`, `agent`, `agent:in-progress`, `agent:pr-open`, `agent:failed`, `allow-guard-changes`) ;
- l'enregistrement du Projet dans T3 Code (`t3 project add`).

La création des environnements protégés de livraison (`dev`, `staging`, `prod`) et de leurs validateurs reste manuelle.

---

## User Stories

1. En tant que créateur d'un petit Projet clair, je veux lancer `/new-project`, répondre au `/grill-with-docs` pour fixer la spec dans `docs/specs/` et le `GLOSSARY.md`, puis poser le Socle via `/init-project` sans aucun `TODO: CUSTOMIZE` résiduel, afin d'éviter de retoucher des fichiers factices après coup.
2. En tant que créateur d'un Projet ambitieux ou flou, je veux que `/new-project` initialise d'abord un dépôt nu avec forge et tracker sur ma confirmation, me guide dans `/wayfinder` sur plusieurs sessions jusqu'à `/to-spec`, puis déclenche `/init-project` une fois la stack et l'architecture stabilisées, afin de ne pas figer les choix techniques trop tôt.
3. En tant qu'utilisateur reprenant un onboarding interrompu plusieurs jours plus tôt, je veux exécuter `just project-status <nom>` (ou relancer `/new-project`) et voir immédiatement la première étape bloquante à compléter sans dépendre d'aucun fichier de suivi ni d'un workflow en pause, afin de reprendre gratuitement dans une session fraîche.
4. En tant que mainteneur du Home Repo, je veux que `just check-home` échoue si un Projet listé dans `## Dispatch` est absent de `## Projets`, inactif, ou dépourvu d'un bloc `dispatch` valide dans son `harness.json` local, afin d'éviter qu'un Projet censé être dispatché reste muet.
5. En tant que mainteneur d'un Projet, je veux que `just check-contract <chemin>` échoue dès `/init-project` si `harness.json` contredit le remote Git, le dossier `.github/workflows/` ou les recettes `just` présentes, afin de détecter l'erreur avant le premier run de `ticket-to-pr`.
6. En tant que créateur de Projet sur GitHub ou GitLab, je veux que l'agent crée le dépôt distant privé, provisionne les labels de triage et cycle de vie, et enregistre le Projet dans T3 Code après ma confirmation, afin de ne pas exécuter ces tâches répétitives à la main.
7. En tant que propriétaire du Home Repo, je veux que `/new-project` me propose la ligne `## Dispatch` prête à copier après la première PR prouvée, mais ne modifie jamais `## Dispatch` tout seul, afin de conserver la maîtrise humaine de l'automatisation.

---

## Décisions d'implémentation

### 1. Contrôle de `## Dispatch` dans `validateHome` (`harness/core.ts`)

Étendre `validateHome` pour vérifier chaque nom présent dans la table `## Dispatch` (lue via `readDispatchProjects`) :
- Si le Projet est absent de `## Projets` → erreur bloquante.
- Si son statut dans `## Projets` n'est pas `actif` → erreur bloquante.
- Si son dossier sur disque existe localement : lire `harness.json` via `readCapabilities` ; si le fichier est invalide ou si `capabilities.dispatch === undefined` → erreur bloquante avec le correctif attendu.
- Si son dossier sur disque est absent localement (ex. exécution de `just check-home` en CI du Home Repo seul sans les dépôts frères clonés) → avertissement (`warnings`) non bloquant.

### 2. Validation croisée du contrat projet dans `harness/`

Extraire une fonction pure de validation croisée (par ex. `validateProjectContract` dans `harness/core.ts` ou `harness/capabilities.ts` avec exécution de `just --summary` injectable) réutilisée à trois endroits (pas de logique dupliquée) :
1. **`resolveTicket`** : avant d'ouvrir un worktree sur un ticket.
2. **`scripts/check-contract.mjs` / `just check-contract <chemin>`** : appelée par la Preuve §5 de `/init-project`.
3. **`harness/status.ts`** : pour le prédicat `contrat`.

Contrôles réalisés :
- validité intrinsèque de `harness.json` via `readCapabilities` (ou présence requise lorsque le contrat est vérifié comme étape d'onboarding) ;
- cohérence `tickets.kind: "github"` ↔ remote reconnu comme GitHub ;
- cohérence `shots.kind: "recipe"` ↔ présence de la recette `shots.run` dans `just --summary` ;
- cohérence `ci.kind: "github-actions"` ↔ présence de workflows sous `.github/workflows/` ;
- cohérence `ci.kind: "recipe"` ↔ présence des recettes `just` pour `ci.status` (et `ci.logs` si défini, lorsqu'elles invoquent `just <recette> …`).

### 3. Module pur `harness/status.ts` et CLI `scripts/project-status.mjs`

Nouveau module `harness/status.ts` en TypeScript effaçable, sans dépendance externe et sans import de moteur (ADR 0001), avec `CommandRunner` et options injectables pour des tests déterministes sans réseau :

| Étape | `blocking` | Prédicat machine | Cas particulier / dégradation |
| :--- | :--- | :--- | :--- |
| `repo` | oui | Dépôt `.git` présent au chemin résolu | Accepte un nom de `## Projets` ou un chemin direct |
| `cadre` | oui | Au moins un fichier `.md` dans `docs/specs/` et `GLOSSARY.md` contenant ≥ 3 termes définis | Vérifie le format canonique (`**Terme**:` / titres de termes) sans compter les commentaires ni exemples vides |
| `socle` | oui | Zéro `TODO: CUSTOMIZE`, recettes `guard` et `check` dans `just --summary`, présence de `.agents/skills/verify/SKILL.md`, et `just guard && just check` verts | Avec `--fast`, les contrôles structurels s'exécutent mais `just guard && just check` passent en statut `skipped` avec raison explicite (jamais `pass`) |
| `contrat` | oui | `harness.json` présent sur disque, valide selon `capabilities.ts` et validé par la validation croisée | Si `harness.json` est absent, échoue explicitement (ne se rabat pas sur les défauts historiques) |
| `enregistre` | oui | Projet présent dans `## Projets` de `$AGENT_HOME` avec statut `actif` | Si `$AGENT_HOME` n'est pas fourni et introuvable, échoue avec consigne |
| `backlog` | oui | `listReady` du port ticket déclaré (`ticketPort`) retourne ≥ 1 ticket prêt, **ou** l'étape `prouve` est déjà verte | Évite qu'un Projet mature dont la file est momentanément vide après merge soit marqué rouge ; erreur forge/CLI remontée explicitement |
| `prouve` | oui | Au moins une PR/MR forge (ouverte, mergée ou fermée) issue de `ticket-to-pr` (branche `agent/*`) | Si aucun remote GitHub/GitLab n'est configuré (dépôt purement local), passe en statut `na` (non bloquant) avec note explicite |
| `dispatche` | **non** | Nom présent dans `## Dispatch` **et** bloc `dispatch` défini dans `harness.json` | Toujours informatif (`blocking: false`) : n'affecte jamais le code de sortie |

Interface CLI `scripts/project-status.mjs <nom-ou-chemin> [--home <chemin>] [--fast] [--json]` (exécutable, `node --check`) et recettes `project-status` dans `justfile` (Kit) et `templates/home/justfile` (Home Repo) :
- sortie humaine lisible affichant chaque étape (`pass` / `fail` / `skipped` / `na`), le détail actionnable en cas d'échec, et la **prochaine action recommandée** (première étape bloquante non `pass`/`na`) ;
- code de sortie `0` si toutes les étapes bloquantes sont `pass` ou `na`, `1` si au moins une étape bloquante est `fail` ou `skipped`.

### 4. Mise à jour de `/init-project` et `templates/project-base/`

- **`.agents/skills/init-project/SKILL.md`** :
  - §1 Détection : proposer (sur confirmation humaine) la création du dépôt distant privé sur la forge si absent, et ajouter `PR_GATE` (`human` par défaut selon ADR 0012, ou `auto`) + réglages optionnels `dispatch` (`every`, `wip`) sans jamais modifier `## Dispatch` dans `$AGENT_HOME/AGENTS.md`.
  - §3 Spécialisation : ajouter l'écriture de `harness.json` selon les capacités détectées et arbitrées (`tickets`, `shots`, `ci`, `pr`, et `dispatch` optionnel), rappeler que les specs restent versionnées dans `docs/specs/` même avec un tracker forge, et provisionner (sur confirmation) les labels de triage et cycle de vie sur la forge.
  - §5 Preuve : ajouter l'exécution obligatoire de `just --justfile "$KIT_ROOT/justfile" check-contract "$TARGET"` et vérifier que les environnements protégés (`dev`, `staging`, `prod`) restent bien rappelés à l'humain.
- **`templates/project-base/docs/agents/issue-tracker.md`** : clarifier que le passage à GitHub ou GitLab concerne les tickets et que les specs continuent d'être versionnées dans `docs/specs/`.

### 5. Création de `/new-project` et mise à jour documentaire

- **`.agents/skills/new-project/SKILL.md`** : frontmatter `name: new-project`, `description:` claire, `disable-model-invocation: true`, contenu runbook (~1 page) piloté exclusivement par `just project-status <nom> --json`, couvrant les 2 modes de cadrage (`/grill-with-docs` vs dépôt nu + `/wayfinder`), `/init-project`, `/to-tickets`, la vérification T3 (`t3_project_list` / `t3 project add`), le premier `ticket-to-pr` manuel, et la proposition finale de ligne `## Dispatch` sans modification automatique.
- **`README.md` et `AGENTS.md`** : ajouter la mention de `just check-contract`, `just project-status` et `/new-project` en gardant `AGENTS.md` sous la limite de 120 lignes.

---

## Stratégie de tests et vérification

### Seams principaux
- **`tests/core.test.ts`** : exécute `validateHome`, la validation croisée du contrat et `harness/status.ts` sur de vrais dépôts Git/`just` jetables dans un dossier temporaire, avec `CommandRunner` injecté pour simuler `gh`/`glab` sans aucun appel réseau ni mutation de `$HOME`.
- **`tests/home-template.test.sh`** : instancie un vrai Home Repo depuis `templates/home/` avec des dépôts frères jetables et vérifie de bout en bout `just check` (échec sur `## Dispatch` incohérent) et `just project-status` (passage progressif au vert).
- **`tests/check-workflows.mjs`** : vérifie automatiquement tout nouveau `.ts` dans `harness/` (`harness/status.ts`) contre le type stripping Node et l'absence d'import `effect`.
- **Contrôles du Kit (`just check`)** : `check-templates` (permissions exécutables et `node --check` sur `scripts/check-contract.mjs` et `scripts/project-status.mjs`), `check-skills` (`name: new-project` et `description:` valides), `check-docs` (`AGENTS.md` < 120 lignes).

### Levée humaine (`allowGuardChanges`)
Les fichiers `harness/`, `scripts/`, `tests/` et `justfile` sont protégés par `just guard` dans le Kit. Les tickets d'implémentation qui les modifient nécessiteront une **Levée humaine** (`allowGuardChanges: true` lors du lancement de `ticket-to-pr` / `ALLOW_GUARD_CHANGES=1 just guard`). Les tickets ne touchant que `.agents/skills/`, `templates/` et la documentation passent `just guard` sans levée.

---

## Hors périmètre

- Aucun workflow T3 Code supplémentaire pour l'onboarding (ni `store` T3 ni suivi d'état sur disque).
- Aucune écriture automatique dans la table `## Dispatch` de `$AGENT_HOME/AGENTS.md`.
- Aucune création automatique des environnements protégés (`dev`, `staging`, `prod`) ou des validateurs associés sur la forge.
- Aucune modification directe de `home-perso` dans ce travail : `home-perso` bénéficiera des nouveautés en montant `kit_ref` après la release d'`agent-kit`.
