# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.14.0] - 2026-12-22

### ✨ Added

- **pr:** Unifier template PR et core.prBody (risque, preuves, non prouvé) (#123)
- **verify:** Ajouter just prove (rouge sur base, vert sur HEAD) (#148)
- **checks:** Sortie silencieuse et hook anti-filtrage (#91) (#149)
- **bench:** Figer la fixture minishop et son contrat (#68) (#156)
- **dispatch:** Plafonner les runs de la machine depuis le Home (#158)
- **harness:** Canary de la Cage en mode namespace et proxy borné (#159)
- **ts-web:** Vérifier target-size et le zoom bloqué (#144) (#165)
- **harness:** Ouvrir la PR sans question en pr.gate auto (#171)
- **executors:** Sandcastle exécute chaque run dans sa cage (#142) (#172)
- **ts-web:** Règles UI/UX du template, chacune avec sa preuve (#146) (#176)
- **workflows:** Pause du dispatch et drainage avant bascule (#164) (#186)
- **harness:** Basculer sur le fallback quand un quota est épuisé (#166) (#188)
- **harness:** Sauvegarder et signaler un run en échec (#153) (#196)
- **executors:** Contrat JSON gate/finish et preuves pré-remplies (#201)
- **harness:** Filtre test-signal et blast-radius des PR high (#202)
- **templates:** T3.json, pinning SHA des actions et Dependabot (#87) (#203)
- **docs:** Site docsify et Dockerfile pour Dokploy tailnet-only (#211)
- **retro:** GitHub prépare l'issue, files/recipe gardent le run auto (#212)
- **harness:** Mode Cage et risque recalculé sur l'hôte (#183) (#213)
- **workflows:** Brancher ticket-to-pr sur la Cage (#184) (#216)
- **skills:** Vendoriser perfect-docs (Matt Pocock) (#217)
- **workflows:** Activer la Cage agent-kit et les contrôles d'hôte (#218)
- **stacks:** Activer les diagnostics Effect dans ts-effect (#90) (#221)
- **stacks:** Activer oxc/no-barrel-file (seuil 0) pour STD-026 (#92) (#222)
- **features:** Cibler les cartes par globs et prouver le visuel (#225)
- **retro:** Journaliser modèle par rôle et compteurs de retries (#98) (#228)
- **standards:** STD-027 borner la doc à la contradiction factuelle (#236)
- **docs:** Vérifier les liens et pointeurs Markdown du socle (#93) (#229)
- **dispatch:** Signaler sur ntfy ce qui attend un humain (#116) (#238)
- **review:** Un blocker n'existe que prouvé (#108) (#242)
- **pr:** Nommer les modèles par rôle et ouvrir sur le problème (#109) (#243)
- **skills:** Trancher les PR figées avec modernize (#245)
- **harness:** Suivre la forge avec rework et after-merge (#110) (#244)
- **models:** Valider les modèles routés contre le catalogue T3 (#260)
- **harness:** Revue de design sur captures (#150) (#261)
- **tickets:** Lire les commentaires allowlistés dans le brief (#195) (#262)
- **workflows:** Servir l'Exécuteur depuis le snapshot (#230) (#263)
- **dispatch:** Notifier une pause prolongée et continuer les alertes (#271)
- **ts-web:** Squelette DESIGN.md et grille de revue DR-n (#277)
- **docs:** Générer la navigation depuis un manifeste unique (#285)
- **home:** Recette just t3-restart, utilisable depuis un timer systemd (#286)
- **ci:** Préparer la file de merge de main (#303)
- **followups:** Refresh mécanique des branches en retard (#308)
- **skills:** Skill radar — comparer une source externe au SOTA, à l'existant et au backlog (#332)
- **verify:** Check-stacks conditionnel au diff hors Cage (#324)
- **ts-web:** Activer rules-of-hooks et only-export-components (#278) (#330)
- **guard:** Double label de levée et exception bump SHA pur (#334)
- **stacks:** Délai minimum de 24 h avant adoption pnpm (#280) (#336)
- **stacks:** Schémas zod 4 aux frontières ts/ts-web (#340)
- **review:** Un finding par motif, préexistant hors diff exclu (#342)
- **project-base:** Scan de secrets en CI et avant push (#111) (#352)
- **runs:** Just runs et just run en lecture seule sur le store T3 (#353)
- **stacks:** Schémas pydantic v2 aux frontières python (#354)
- **pr:** Comprimer core.prBody en briefing mobile (< 40 lignes) (#356)
- **stacks:** Activer React Compiler dans le profil ts-web (#281) (#360)
- **harness:** Ratchet quotidien, une entrée de dette résorbée par jour (#364)
- **ts-web:** Observabilité navigateur masquée et budget (#288) (#366)
- **executors:** La Cage lance l'agent du provider de la route (#367)
- **home:** Refuser un modèle routé hors de son harness natif (#368)
- **harness:** Brief implement conscient du contrat de design (#369)
- **notify:** Priorités ntfy et jeton Bearer optionnel (dispatch@12, after-merge@2) (#370)
- **ts-web:** Recette Sentry opt-in derrière le port report() (#289) (#376)
- **retro:** Collecter les outcomes post-merge (#311) (#378)
- **docs-site:** Migrer le site vers Starlight (#254) (#379)
- **ts-web:** Recette shots, tokens et index src/ui (#296) (#380)
- **init-project:** Prototypes visuels avant DESIGN.md (#300) (#382)
- **dispatch:** Préflight models.json et alerte tick en erreur (#314) (#384)
- **review:** Vérifier les citations contre le diff et la grille (#400)
- **home:** Signaler branche, upstream et arbre du Home servi (#391)
- **kit:** Valider models.json contre le snapshot (#316) (#387)
- **dispatch:** Détecter les tickets orphelins sans run (#315) (#385)
- **workflows:** Garde statique des transitions avant stop() (#319) (#407)
- **dispatch:** Circuit-breaker sur runs morts en moins de 60 s (#320) (#408)
- **harness:** Pr-link explicite et alerte link-ticket (#335) (#410)
- **agents:** Règles réécrites (V2) et matrice rendue sans la table machine (#418)
- **executors:** Identifiants de Claude Code dans la Cage (#294) (#420)
- **models:** Allowlist fail-closed et catalogue T3 privé du Home (#349) (#419)

### 🐛 Fixed

- **harness:** Transmettre la levée du guard depuis dispatch et couper gate-fix sur un échec soft (#133)
- **harness:** Aligner le pool ticket-to-pr sur le dispatch et relancer sur place (#135)
- **verify:** Un critère observable seulement après merge ne bloque plus le vérificateur (#170)
- **harness:** Ne plus relancer un ticket dont la PR est ouverte (#155) (#174)
- **verify:** Just verify lancé par la machine et verdict typé du vérificateur (#177)
- **workflows:** Snapshot T3 immuable et refus des runs orphelins (#180)
- **harness:** Installer Sandcastle dans chaque worktree de run (recette ci-setup) (#179)
- **harness:** Borner la levée du guard aux fichiers protégés (#189)
- **verify:** Une panne d'environnement sort en 69 et va à l'humain (#190)
- **workflows:** Io() accepte une fonction synchrone (undefined.then) (#194)
- **verify:** Renvoyer à l'auteur et re-vérifier seulement après commit (#197)
- **tickets:** Résoudre `#N (raison)` et garder NOT_PLANNED bloquant (#204)
- **docs:** Remettre main au vert (liens 0003, index ADR, urls) (#226)
- **harness:** Désactiver sandbox.required jusqu'à la configuration du Home (#224)
- **docs:** Aligner dispatch@8 dans runs.md et followups (#248)
- **docs-site:** Publier les blocs de code à l'identique (AC-1, AC-2) (#265)
- **workflows:** Seul le dernier enregistrement T3 fait foi (#246) (#283)
- **docs:** Aligner les contrôles docs sur l'arbre de travail (#272) (#284)
- **docs:** Lire la date d'ADR dans le contenu, pas git (#273) (#290)
- **project-base:** Correctifs de revue du scan de secrets (#111, suivi de #352) (#358)
- **notify:** Rappeler les runs en pause toutes les 24 h (#362)
- **workflows:** Aucun run arrêté ne laisse agent:in-progress (#313) (#381)
- **dispatch:** Reaper des suivis paused en échec sur PR close + branche disparue en refresh/rework (#386)
- **skills:** Valider le frontmatter SKILL.md selon Agent Skills (#338) (#411)
- **harness:** File d'attente de just check et lectures T3 partagées par tick (#413)

## [1.13.0] - 2026-12-05

### ✨ Added

- **skills:** /prune-context et boucle d'élagage de la prose agentique (#100)
- **stacks:** Plugin oxlint STD-032, suppressions et risk.mjs (#84) (#105)
- **harness:** Canari du sandbox et workflow sandbox-probe (#64, jalon 0) (#121)
- **harness:** Coupure réseau de t3-agent et proxy de sortie allowlist (#66) (#129)
- **models:** Matrice unique avec fallbacks et rendu complet dans models.json (#131)
- **harness:** Proxy de sortie en enforce après observation (#66) (#132)

### 🐛 Fixed

- **harness:** Sync-workflows refuse un worktree de ticket et un checkout non aligné sur origin (#122)
- **harness:** Durcir le script d'hôte et fonder le verdict du canari sur un fichier (#64) (#126)
- **harness:** Une PR mergée en blocker ne bloque plus le dispatch (#127)

## [1.12.0] - 2026-12-03

### ✨ Added

- **harness:** Contrat sandbox et préflight fail-closed (#62) (#74)
- **harness:** Spike du point d'insertion d'une sandbox dans T3 Code (#63) (#76)

### 🐛 Fixed

- **workflows:** Schema.Literals pour le rayon d'impact (Effect v4) (#78)
- **workflows:** Versionner ticket-to-pr en v2 et garder le manifeste (#77) (#79)
- **workflows:** Réaligner l'empreinte v2 et corriger la cause documentée (#77) (#81)
- **harness:** Durcir le préflight sandbox et la CLI contract (suivi #62) (#82)

## [1.11.0] - 2026-12-02

### ✨ Added

- **stacks:** Tests de propriété et fakes vérifiés dans les profils (#53)
- **quality:** Mutation testing incrémental du diff, plancher par fichier (#54)
- **harness:** Verify en boîte noire et audit des preuves existantes (STD-034) (#51)
- **guard:** Protéger le runner de tests et poser les règles de valeur des tests (#50)
- **stacks:** Contrôle d'accessibilité axe dans le profil ts-web (#59)
- **guard:** Preuves append-only (assertions et cartes de feature) (#56)

### 🐛 Fixed

- **guardrails:** Le mining compte les blockers du harness T3, résolus compris (#52)
- **features:** Vérifie la recette just et les chemins des preuves (#55)

## [1.10.0] - 2026-12-02

### ✨ Added

- **harness:** Contrat d'architecture, cartes de feature, risque et mining (#48)

### 🐛 Fixed

- **risk:** Rayon d'impact fermé par défaut et branché au gate PR (suite #48) (#49)

## [1.9.0] - 2026-12-02

### ✨ Added

- **harness:** Router les modèles de workflows par rôle via models.json (#47)

## [1.8.0] - 2026-12-01

### ✨ Added

- **skills:** Ajouter le skill /new-project piloté par project-status (#46)

## [1.7.1] - 2026-11-30

### 🐛 Fixed

- **harness:** Finitions gitlab-ci (manual, logs, env de forge) (#45)

## [1.7.0] - 2026-11-30

### ✨ Added

- **workflows:** Déclarer le sujet dans ticket-to-pr et passer dispatch en skipped quand oisif (#27)
- **harness:** Mesurer l'onboarding projet avec just project-status (#33)
- **init-project:** Livraison externe en retrofit (compose.sh --delivery external) (#40)
- **stacks:** Profil corporate — registres internes, CA et proxy paramétrables (#41)
- **harness:** Ci.kind gitlab-ci et lecture de l'état du pipeline (#42)
- **tickets:** Recette Jira Data Center pour tickets.kind recipe (#43)

### 🐛 Fixed

- **tickets:** « Bloqué par : » du contrat reconnu, blockers fermés ignorés, ticket lié à la PR (#24)
- **harness:** Valider ## Dispatch et la cohérence de harness.json (#26)
- **skills:** Harness.json, forge et check-contract dans /init-project (#44)

## [1.6.0] - 2026-11-29

### ✨ Added

- **harness:** Gate PR réglable par projet (pr.gate: human | auto) (#23)

## [1.5.2] - 2026-11-28

### 🐛 Fixed

- **dispatch:** Un run qui attend un agent occupe sa place de WIP (#22)

## [1.5.1] - 2026-11-28

### 🐛 Fixed

- **release:** Les breaking des types exclus font une MAJOR ; emojis dans les sections (#20)
- **tickets:** Claim retire ready-for-agent et file FIFO (#19)

## [1.5.0] - 2026-11-28

### ✨ Added

- **harness:** Lit le contrat de capacités d'un dépôt (#11)
- **harness:** Port ticket avec adaptateurs files, github et recipe (#12)
- **harness:** Résout les tickets par le port du contrat (#13)
- **templates:** Lint type-aware et règles ciblées pour le profil ts (#15)
- **templates:** Profils par héritage et profil ts-web (React, Vite, Playwright) (#16)
- **templates:** Profil ts-effect expérimental (Effect 4 de bout en bout) (#17)
- **harness:** Dispatcher pur des tickets prêts (#14)
- **harness:** Déclencheur T3 du dispatch (#18)

## [1.4.0] - 2026-11-27

### ✨ Added

- **harness:** Sépare kit et homes (ADR 0010, check-home) (#9)

### 🔥 Removed

- **BREAKING** Retire le modèle kit+instance (ADR 0010) (#10)

## [1.3.0] - 2026-11-27

### ✨ Added

- **harness:** Résolution générique des tickets (fichier, issues forge, just ticket) (#5)
- **t3:** Borne les runs via la concurrence native de T3 v0.1.13 (#7)

### 🔥 Removed

- **t3:** Retire concurrency et fige le contrat d'adapter (#6)

### 🐛 Fixed

- **harness:** Ci-setup dans createWorktree, briefs et AGENTS.md allégés (#4)

## [1.2.0] - 2026-11-26

### ✨ Added

- **templates:** Mode brownfield — retrofit d'un dépôt legacy sans le réécrire
- Kit et instance — INSTANCE.md, just adopt, just kit-update
- **templates:** Livraison continue — artefact unique, dev à chaque merge, promotion approuvée (#2)
- GitLab à égalité avec GitHub — CI, revue, release et workflows agents (#3)

## [1.1.0] - 2026-11-26

### ✨ Added

- **templates:** Ratchets, check-changed, dérive et Conventional Commits dans le socle
- **stacks:** Profils Python et TypeScript prouvés de bout en bout

### 🐛 Fixed

- **ci:** Figer setup-uv et pnpm/action-setup à une version publiée

## [1.0.0] - 2026-11-26

### ✨ Added

- Home Repo v1 — consignes, garde-fous, harness et template de projet

### 🐛 Fixed

- **tests:** Neutraliser les variables du guard héritées de la CI

<!-- generated by git-cliff -->
