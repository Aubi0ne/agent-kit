# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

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
