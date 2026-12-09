# Investigation #103 — QA navigateur, garde-fous destructifs et evals

> **Date de relevé des sources primaires :** 2026-12-06
> **Issue :** [Aubi0ne/agent-kit#103](https://github.com/Aubi0ne/agent-kit/issues/103) · **Tickets dépendants :** `#146`, `#147`, `#150` · **Tickets liés :** `#57`, `#88`, `#61`, `#143`
> **Statut :** verdict humain rendu le 2026-12-06 : toutes les propositions de la §4 sont retenues. Appliqué dans #146, #147 et #150.

## 1. Résumé

- **Garde-fous destructifs (`gstack` `careful`/`freeze`/`guard`)** : redondants en autonome face à l'ADR 0002 (`agent-guard.sh`) et à la cage Sandcastle (ADR 0019), et non appliqués (`advisory`) sous OpenCode. À écarter en vendoring ; retenir au plus quelques motifs `deny` ciblés dans `.claude/settings.json` pour les sessions interactives Claude Code.
- **Outil navigateur `/verify` (`ts-web`)** : retenir **`playwright-cli`** via `npx --no-install playwright cli`, **déjà embarqué sans nouvelle dépendance** dans `@playwright/test@1.65.1` de la stack `ts-web` (vérifié sur `maisonnee`), plutôt que `vercel-labs/agent-browser` (binaire Rust + second Chrome ~684 Mo sans intégration `@playwright/test`) ou `gstack browse` (Aside macOS + binaire Bun ~58 Mo).
- **Articulation `just prove` (`#88`)** : `playwright cli` sert aux sondes boîte noire `/verify` (lancé depuis `$VERIFY_ARTIFACTS_DIR` pour ne pas salir le worktree) et au debug (`playwright test --debug=cli`), tandis que `just prove` reste porté par des tests `@playwright/test` déterministes.
- **Publication visuelle en PR (`#150`)** : ni `gstack` (`design-review` n'uploade rien ; `gstack-pr-shots` dépend de Capy) ni `agent-browser` ne résolvent le manque du harness ; **`playwright-cli`** documente `gh` ≥ 2.99 **`--attach`** (`gh 2.106.1` déjà présent sur l'hôte), ce qui permet à `harness/core.ts` d'attacher les PNG sur GitHub (et `glab api .../uploads` sur GitLab, ADR 0008) sans `orphan-branch` ni commit dans le dépôt.
- **Evals (`benchmark`/`benchmark-models`/`eval-plan`)** : ne créer aucun skill séparé ; `/benchmark` mesure la perf web (hors sujet `#61`), `/benchmark-models` est trop léger, et **`eval-plan`** fournit 6 garde-fous méthodologiques directement intégrables au banc A/B `#61` (pré-enregistrement, ledger de budget/`--seat-metered`, blinding candidat, grader hostile-repo, bras sans kit, diagnostics plantés).
- **Conséquences immédiates** : `#146` précise deux niveaux de preuves (`@playwright/test` + `playwright cli`), `#147` reste compact sans importer `gstack/design-review` (77,7 Ko), et `#150` gagne un AC explicite de publication visuelle (`shots.publish: "pr-attach"`) en gardant la capture déterministe (`just shots`) dans la cage ADR 0019.

---

## 2. Analyse par source

### 2.1 `garrytan/gstack`

- **Dépôt** : `https://github.com/garrytan/gstack` · **Licence** : `MIT` (`LICENSE`)
- **Activité relevée (2026-12-06)** : commit `fedbb82`, release `v1.109.0.0` (2026-12-06), 142,7k ★, 21,2k forks, 45 issues ouvertes — cadence quotidienne très élevée, architecture monolithique pilotée par Bun (`engines.bun: ">=1.4.2"`, `package.json`) avec `playwright@^1.65.0` patché (`patches/playwright-core@1.65.0.patch`), `@huggingface/transformers`, `@anthropic-ai/sdk`, et de nombreux binaires compilés dans `~/.claude/skills/gstack/bin/*`.

| Sous-module | Fichiers sources primaires | Verdict proposé | Justification factuelle |
| :--- | :--- | :--- | :--- |
| **`careful`** | `careful/SKILL.md` (5 260 o), `careful/bin/check-careful.sh`, `careful/bin/hook-extract.sh`, `careful/bin/mask-commit-message.awk` | **À adapter** (motifs seuls, optionnel interactif) ; **à écarter en vendoring** | Hook `PreToolUse` Bash/PowerShell à deux niveaux (`HIGH` = deny, `MEDIUM` = ask) testé sur 254 322 commandes rejouées (98,1 % rappel, 0,39 % faux positifs selon `README.md`). Mais : (1) couplé à `gstack-paths` et télémétrie locale ; (2) `hosts/opencode.ts` déclare `safetyHooks: 'advisory'` (seuls `hosts/claude.ts` et `hosts/codex.ts` sont `'enforced'`) ; (3) en headless, `ask` se dégrade en simple warning (`README.md`) ; (4) l'auteur reconnaît *« best-effort string matching, not a security boundary »* (`check-careful.sh:4`). |
| **`freeze` / `unfreeze`** | `freeze/SKILL.md` (4 448 o), `freeze/bin/check-freeze.sh`, `freeze/bin/freeze-state.sh`, `unfreeze/SKILL.md` | **À écarter** | Restreint `Edit`/`Write`/`NotebookEdit` à un dossier via hook fail-closed. Inopérant sur `Bash`/`sed` (*« not a security boundary »*, `freeze/SKILL.md:94`), non appliqué sur OpenCode, et redondant avec les worktrees/clones jetables imposés par `agent-kit` (`AGENTS.md`, ADR 0019). |
| **`guard`** | `guard/SKILL.md` (3 915 o) | **À écarter** | Simple composition de `careful` + `freeze` ; mêmes limites structurelles et couplage `gstack`. |
| **`browse`** | `browse/SKILL.md` (29 506 o), `BROWSER.md`, `browse/src/cli.ts`, `package.json` | **À écarter** | Pilote en priorité **Aside** (app macOS 15+ propriétaire, absente sur Linux). Le repli headless `$B` est un binaire Bun compilé (~58 Mo, `BROWSER.md`), embarquant un `playwright-core` patché et un classifieur ONNX local (`@huggingface/transformers`), incompatible avec la sobriété du kit (ADR 0009) et redondant avec `playwright cli` déjà présent dans `ts-web`. |
| **`design-review`** | `design-review/SKILL.md` (77 710 o !), `design-review/sections/build-loop.md`, `design-review/sections/craft-audit.md`, `bin/gstack-design-md.ts`, `bin/gstack-design-lint` | **À adapter** (idées ponctuelles) ; **à écarter en vendoring** | Prompt massif (~19,4k tokens rien que pour `SKILL.md` hors sections), couplé à Aside/`$B` et à un détecteur binaire tiers (`pbakaus/impeccable` via `gstack-design-detect.ts`), et qui **mélange audit + boucle de correction + commits** dans le même agent (`Phase 8: Fix Loop`), à l'opposé de la séparation auteur/relecteur d'`agent-kit` (`#150`). Idées exploitables : classification de surface (`OPERATE`/`READ`/`PERSUADE`, `design-review/SKILL.md:783-787`) et validateur/tokens front-matter de `DESIGN.md` (`bin/gstack-design-md.ts`, à coordonner avec `#102`/`#147`). |
| **Preuves visuelles en PR (gstack)** | `ship/sections/pr-body.md`, `ship/sections/capy-pr.md`, `bin/gstack-pr-shots`, `lib/gstack-post.ts`, `bin/gstack-artifact`, `bin/gstack-artifacts-init` | **À adapter** (discipline de repli seul) ; **code à écarter** | **Constat clé pour `#150`** : `design-review` n'uploade aucune image en PR (rapport local dans `$GSTACK_STATE_ROOT/projects/$SLUG/designs/`), et `ship/sections/pr-body.md` confirme *« no rendered /design-review runs inside /gstack-ship yet »*. Le seul flux PR avec images (`capy-pr.md` + `bin/gstack-pr-shots`) produit des avant/après de diff texte/terminal et délègue l'upload à l'outil propriétaire **Capy** (`tools.pr.uploadAsset`) ; `lib/gstack-post.ts` n'utilise pas `gh --attach`. À retenir comme bonne pratique : **légende 1 ligne + repli texte `<details>` + ne jamais bloquer la PR sur un échec d'upload + opt-in sur dépôts privés** (`capy-pr.md` §3-4). |
| **`benchmark`** | `benchmark/SKILL.md` (26 173 o), `benchmark/sections/vet-the-number.md` | **À écarter** (pour `#103`/`#61`) | Faux ami : ce n'est **pas** une eval de skills/modèles, mais un audit de **performance web** (TTFB, FCP, LCP, taille de bundle JS/CSS via `performance.getEntries()`). Référence mineure éventuellement utile pour `#145` (5 runs, médiane + `range_ms`), hors sujet pour le banc A/B. |
| **`benchmark-models`** | `benchmark-models/SKILL.md` (10 839 o), `bin/gstack-model-benchmark` | **À écarter** | Lance un prompt unique sur plusieurs CLI (`claude`, `codex`, `gemini`, OpenRouter) avec juge LLM optionnel (~0,05 $/run). Pas de holdouts, pas de répétitions, pas d'oracles déterministes : très en retrait de la spec `#61`. |
| **`eval-plan`** | `eval-plan/SKILL.md` (27 406 o), `bin/gstack-eval-plan` | **À adapter** (dans le protocole `#61`, pas en skill vendu) | Excellente discipline d'expérimentation payante : pré-enregistrement vérifiable (`prereg --check`), décisions `if <result>: <action>` obligatoires avant dépense, bras témoin `#no-gstack` obligatoire, dry-run à 0 $, ledger de budget sous lock (`spend.json`) avec distinction `--seat-metered`, blinding côté candidat (`Step 1c`), grader traitant le dépôt agent comme hostile, et cas plantés obligatoires pour tout compteur susceptible d'afficher `0` (`Diagnostics`). |

---

### 2.2 `vercel-labs/agent-browser`

- **Dépôt** : `https://github.com/vercel-labs/agent-browser` · **Licence** : `Apache-2.0` (`LICENSE`)
- **Activité relevée (2026-12-06)** : commit `f5457ea`, release `v0.45.0` (2026-11-25), 55,7k ★, 3,9k forks, 435 issues ouvertes — très actif (badge `LABS-PRODUCT`).
- **Architecture** (`README.md`, `package.json`, `cli/Cargo.toml`, `vercel-labs/agent-browser/docs/content/docs/installation.mdx`) : binaire natif **Rust** (distribué via `optionalDependencies` `@agent-browser/cli-*`, Cargo ou Homebrew) pilotant un daemon CDP persistant par `--session`, **sans dépendance Playwright ni Puppeteer**. Télécharge son propre **Chrome for Testing** (~684 Mo selon `installation.mdx`) sauf override `--executable-path` / `AGENT_BROWSER_EXECUTABLE_PATH`.
- **Fichiers skills & evals** : `skills/agent-browser/SKILL.md` (3 306 o, stub de découverte) pointe sur `agent-browser skills get core` (`skill-data/core/SKILL.md`, 19 102 o, soit 22 408 o combinés). `vercel-labs/agent-browser/docs/content/docs/snapshots.mdx` et `diffing.mdx` documentent les snapshots filtrés (`-i`, `-c`, `-d N`, `-s`), `diff snapshot`, `diff screenshot` (diff de pixels), `screenshot --if-changed`, ainsi que des commandes `a11y` (axe-core embarqué, `package.json:15`), `vitals` et `react` (`commands.mdx`). `vercel-labs/agent-browser/docs/content/docs/security.mdx` ajoute coffre-fort chiffré AES-256-GCM, allowlist de domaines et politiques d'actions.
- **Verdict proposé** : **À écarter** comme outillage navigateur de `/verify` sur `ts-web`. Il duplique Chromium/Playwright déjà présents dans `ts-web`, ne génère ni ne débugge de tests `@playwright/test`, met en avant un diff de pixels écarté par l'ADR 0004 de `ts-web`, élargit la surface d'image Docker Sandcastle (binaire natif + Chrome dédié) et évolue à un rythme labs très large (Electron, Slack, WebMCP, iOS, Eve). À garder en veille uniquement si une stack **non-JS** (ex. `python`) avait un jour besoin d'un pilote CDP autonome.

---

### 2.3 `microsoft/playwright-cli`

- **Dépôt** : `https://github.com/microsoft/playwright-cli` · **Licence** : `Apache-2.0` (`LICENSE`)
- **Activité relevée (2026-12-06)** : commit `bca79d3`, release `v0.1.25` (2026-11-18), 15,7k ★, 984 forks, 0 issue ouverte — maintenu officiellement par Microsoft (équipe Playwright), aligné en continu sur les releases `playwright` (`1.66.0-alpha-2026-11-18` dans `package.json`).
- **Architecture** (`playwright-cli.js`, `package.json`, `README.md`, `skills/playwright-cli/SKILL.md`) : wrapper Node mince (`>=20`) sur `playwright-core/lib/tools/cli-client/program`. **Fait décisif vérifié localement** : `skills/playwright-cli/SKILL.md` indique que la CLI est disponible localement via **`npx playwright cli`** dès **Playwright ≥ 1.59** ; or `templates/stacks/ts-web/package.json:18` épingle `"@playwright/test": "1.65.1"`, et `maisonnee/node_modules/.bin/playwright cli --help` confirme que la sous-commande `cli` complète est **déjà opérationnelle sans rien installer**.
- **Atouts directs pour `agent-kit`** :
  - Sobriété par conception (`README.md`, `SKILL.md`) : les commandes d'action (`goto`, `click`, `press`) écrivent le snapshot dans `.playwright-cli/page-*.yml` et ne renvoient qu'un lien de quelques lignes ; `find <texte|--regex>`, `snapshot --depth=N`, `--raw` évitent d'inonder la fenêtre de contexte.
  - Pont natif avec `@playwright/test` (`references/playwright-tests.md`, `references/test-generation.md`) : chaque action CLI affiche le code TypeScript Playwright exact (`getByRole`, etc.) ; `npx playwright test --debug=cli` + `attach <session>` permet de débugger pas à pas un test e2e en échec.
  - Émulation UI native complète (`playwright cli --help`) : `set-color-scheme`, `set-reduced-motion`, `set-forced-colors`, `set-contrast`, `open --device="iPhone 15"`, `screenshot --full-page`, `video-start --cursor` (`references/video-recording.md`).
  - **Preuves visuelles en PR (`references/pr-attachments.md`)** : documente `gh` ≥ 2.99 `--attach '<file>#<alt>'` sur `gh pr create`/`comment`/`edit` (jusqu'à 50 fichiers, images ≤ 10 Mo, vidéos ≤ 10 Mo gratuit / 100 Mo payant, réécriture automatique de `![alt](./image.png)` dans `--body-file`). **Vérifié sur l'hôte** : `gh version 2.106.1 (2026-12-04)` expose déjà `--attach` sur `gh pr create`.
- **Point de vigilance mécanique** : par défaut, `playwright cli` écrit ses snapshots/captures dans `.playwright-cli/` sous le répertoire courant — dans `/verify`, il faut exécuter depuis `$VERIFY_ARTIFACTS_DIR` (ou forcer `--filename="$VERIFY_ARTIFACTS_DIR/..."` et un `outputDir` hors dépôt) pour ne pas déclencher l'invalidation de worktree sale (`harness/core.ts:680`, `restoreIfTouched`).
- **Verdict proposé** : **Réutilisable tel quel pour le binaire** (`npx --no-install playwright cli` / `./node_modules/.bin/playwright cli`, zéro dépendance nouvelle sur `ts-web`) ; **à adapter** pour la documentation (intégrer un court mode d'emploi dans `ts-web` / `/verify` et le motif `gh --attach` dans `harness/core.ts`, sans charger globalement les 16,1 Ko de `SKILL.md` sur des projets backend).

---

### 2.4 Comparaison mesurable : `agent-browser` vs `playwright-cli`

| Critère | `vercel-labs/agent-browser` (`v0.45.0`) | `microsoft/playwright-cli` (`v0.1.25` / embarqué dans `playwright >= 1.59`) |
| :--- | :--- | :--- |
| **Tokens par action (documenté)** | **Non publié en benchmark reproductible.** `benchmarks/README.md` mesure latence (ms), RSS, cold start et taille binaire — pas les tokens. Seul un tweet tiers cité dans `vercel-labs/agent-browser/docs/content/landing/home.ts` évoque *« 70% less token consumption vs Chrome DevTools MCP »*. `evals/context-footprint.ts` mesure le coût d'amorçage CLI vs MCP (`ceil(bytes/4)`). | **Non publié en tableau chiffré dans le dépôt.** `README.md` revendique l'économie de tokens par conception : les snapshots sont écrits sur disque (`.playwright-cli/page-*.yml`, retour stdout = 4 lignes + lien), complétés par `find`, `snapshot --depth=N` et `--raw`. |
| **Empreinte contexte du skill (mesurée)** | Stub `skills/agent-browser/SKILL.md` : **3 306 octets** (~827 tokens) + `skill-data/core/SKILL.md` obligatoire au 1er usage : **19 102 octets** → **22 408 octets** (~5 602 tokens) hors `--ref`. | `skills/playwright-cli/SKILL.md` : **16 122 octets** (~4 030 tokens) ; mode sans skill documenté via `playwright cli --help` (`README.md`). |
| **Mécanique de réduction par action** | Snapshot sur stdout filtré (`-i`, `-c`, `-d N`, `-s`), `diff snapshot` (lignes `+/-` seules), `screenshot --if-changed`. | Snapshot écrit sur fichier (non injecté en contexte sauf lecture), `find` (`grep -C 3` sur l'arbre), `--depth=N`, `--raw`. |
| **Dépendances & empreinte binaire** | Binaire natif Rust (`cli/Cargo.toml`, ~25 crates) distribué via npm `optionalDependencies` + **Chrome for Testing (~684 Mo)** à télécharger séparément (ou `AGENT_BROWSER_EXECUTABLE_PATH`). | Node `>=20`, `playwright` + `playwright-core`. **0 dépendance ajoutée et 0 navigateur supplémentaire sur `ts-web`** (`@playwright/test@1.65.1` l'embarque déjà). |
| **Licence** | `Apache-2.0` (`LICENSE`) | `Apache-2.0` (`LICENSE`) |
| **Maintenance & maturité** | Très actif (commit 2026-12-05, 55,7k ★, 435 issues ouvertes), statut `LABS-PRODUCT`, surface large et mouvante (Electron, Slack, WebMCP, iOS, plugins). | Officiel Microsoft/Playwright (commit 2026-11-30, 15,7k ★, 0 issue ouverte), couplé au cycle de release de `playwright-core`. |
| **Compatibilité stack `ts-web` & cage ADR 0019** | **Faible** : aucune passerelle vers `@playwright/test` ni `e2e/*.spec.ts` ; impose d'ajouter binaire + Chrome (ou config chemin) dans l'image Docker Sandcastle hors réseau. Atout propre : `a11y`/`vitals`/`react` intégrés (recoupe toutefois `@axe-core/playwright` déjà présent dans `ts-web`). | **Totale** : même binaire `./node_modules/.bin/playwright`, même Chromium hors réseau (`just ci-setup`), même sélecteurs (`getByRole`, `getByTestId`), debug interactif `playwright test --debug=cli` + `attach`, émission directe de code TS pour `e2e/*.spec.ts`, émulation `color-scheme`/`reduced-motion`/`forced-colors`/`--device`. |
| **Publication visuelle PR (`#150`)** | Produit PNG/WebM locaux, aucun guide/flux PR. | Produit PNG/WebM locaux + guide `references/pr-attachments.md` basé sur **`gh --attach`** (`gh >= 2.99`, présent en `2.106.1` sur l'hôte). |

---

## 3. Réponse argumentée aux « Questions à trancher »

### Q1 — Garde-fous destructifs : complément utile à l'ADR 0002 et au sandbox (`#57` / ADR 0019) ou redondant ?

Il faut séparer **deux contextes d'exécution** qui n'ont pas du tout le même modèle de menace :

1. **Runs autonomes (`ticket-to-pr`, `dispatch`) → Redondant et inadapté.**
   - L'ADR 0002 (`templates/project-base/scripts/agent-guard.sh`) contrôle le **diff git** indépendamment du moteur et bloque mécaniquement les contournements de tests, configs lint, fichiers protégés, ADR et assets PR.
   - Le sandbox `#57` a convergé vers l'**ADR 0019** (*T3 orchestre, Sandcastle exécute*) : chaque phase tourne dans une **cage Docker jetable sans privilèges**, sur un **clone jetable** (jamais sur le `.git` partagé), avec proxy egress coupé pendant le gate ; l'hôte n'importe qu'un `git bundle` et du JSON validé. Un `rm -rf` ou `git reset --hard` dans la cage ne peut endommager ni l'hôte, ni `main`, ni un autre run.
   - Côté technique, les hooks `gstack` (`careful`/`freeze`/`guard`) sont **contournables par nature** (`freeze` laisse passer Bash `sed`, `careful` repose sur du string-matching), se dégradent en simples warnings en mode headless (`gstack/README.md`), et sont déclarés **`safetyHooks: 'advisory'`** sur OpenCode (`garrytan/gstack/hosts/opencode.ts:7`) — alors qu'OpenCode exécute 80–90 % du volume autonome selon la matrice de modèles du Home.
   - Sur l'échelle de correction de `templates/project-base/docs/architecture-contract.md` §4, l'ADR 0019 est à l'**étage 1** (erreur rendue impossible sur l'hôte) et l'ADR 0002 à l'**étage 2** (gate CI/pre-commit) ; ajouter un hook regex best-effort en autonome n'apporte aucune garantie supplémentaire.

2. **Sessions interactives locales (hors cage, sur l'hôte) → Complément mince envisageable, sans vendoring `gstack`.**
   - `templates/project-base/.claude/settings.json` bloque déjà en dur (`permissions.deny`) `git push --force`, `git commit --no-verify`, `git config core.hooksPath`, `just fix`, `just deploy/promote`, `Read(**/.env|*.pem|*.key)` et pose le hook `PreToolUse` `.claude/hooks/block-check-output-filtering.sh`.
   - En session interactive Claude Code non sandboxée, deux risques subsistent : `rm -rf` hors scratch/worktree et `git reset --hard` / `git clean -fdx` / `DROP TABLE` / `docker system prune`.
   - Toutefois, vendoriser `gstack/careful` importerait un couplage fort (`gstack-paths`, `hook-extract.sh`, analytics) pour un seul client (Claude Code). La réponse proportionnée est : (a) compléter au besoin la liste `permissions.deny` de `.claude/settings.json` pour les formes catastrophiques (`git reset --hard`, `git clean -f*`, `docker system prune`), et (b) n'envisager un micro-hook POSIX dédié dans `.claude/hooks/` qu'en cas de 2e occurrence constatée (`#92`). `freeze` et `guard` restent inutiles (règle du worktree dédié + contournable en Bash).

---

### Q2 — Outillage navigateur de `/verify` : articulation avec `just prove` (`#88`) et publication PR (`#150`) ?

Les outils jouent **trois rôles distincts et complémentaires** sur la stack `ts-web` — il ne faut pas les confondre :

1. **Preuves déterministes rejouables (`just integration`, `just verify`, `just prove` `#88`) → `@playwright/test` (`e2e/*.spec.ts`).**
   - `templates/project-base/scripts/prove.sh` (`#88`, PR `#148`) exige une **commande exécutable autonome** (`bash -c "$cmd"`) qui échoue sur un worktree jetable de `<base>` (ou `--repro-commit <sha>`) puis réussit sur `HEAD`.
   - Seul un test `@playwright/test` (ou un script Node/Playwright non interactif) satisfait ce contrat reproductible. Une suite de commandes CLI pilotées par un agent en temps réel n'est pas directement rejouable par `just prove`.
   - *Point d'attention pratique sur `prove.sh`* : un `git worktree add --detach` neuf de `<base>` n'a pas `node_modules/` ; comme le note déjà `templates/project-base/.agents/skills/verify/SKILL.md:49` (*« dépendance non versionnée absente du worktree »*), un `just prove` sur test Playwright nécessite soit que `<cmd>` pointe un binaire/install accessible, soit un passage honnête en `Non prouvé`. Ce constat vaut pour tout outil navigateur.

2. **Sondes boîte noire `/verify` et debug de tests sur `ts-web` → `npx --no-install playwright cli` (`@playwright/test` ≥ 1.59).**
   - L'agent `/verify` (`harness/briefs.ts:33-40`) travaille en boîte noire sans lire `src/`. Avec `npx --no-install playwright cli` (déjà installé dans `ts-web`, zéro nouvelle dépendance, fonctionne hors réseau dans la cage ADR 0019), il peut piloter `vite preview` sur un port libre, vérifier des critères non couverts par axe (`press Tab`, `set-forced-colors active`, `set-reduced-motion reduce`, `set-color-scheme dark`, `resize`), consulter `console` / `requests`, et capturer des PNG dans `$VERIFY_ARTIFACTS_DIR`.
   - Pendant `/implement` ou `/verify-fix`, `playwright test --debug=cli` + `attach` et le code TypeScript émis par chaque action CLI permettent de **transformer une sonde exploratoire en test `e2e/*.spec.ts` permanent**, qui devient alors compatible `just prove` et CI.
   - **Garde-fou worktree indispensable** : exécuter `playwright cli` avec `cwd="$VERIFY_ARTIFACTS_DIR"` (ou `--filename="$VERIFY_ARTIFACTS_DIR/..."`) pour empêcher la création d'un dossier `.playwright-cli/` dans le worktree (sinon `core.checkProof` / `restoreIfTouched` invalide la preuve).

3. **Point clé `#150` — Captures et publication visuelle dans les PR : ce que changent `gstack`, `agent-browser` et `playwright-cli`.**
   - **État actuel du harness** : `harness/core.ts` (`prBody` l. 925-928, `openPullRequest` l. 994-1008) ne téléverse **aucune capture** — seuls les chemins locaux de la machine du run apparaissent dans `<details>Artefacts (machine du run)</details>`. `shots.publish` (`"none" | "orphan-branch" | "pr-comment"`, `harness/capabilities.ts:24`) est un schéma mort sans implémentation, et `agent-guard.sh` règle 10 interdit de commiter des captures dans `.github/pr-assets/` ou `.gitlab/pr-assets/`.
   - **Ce que change `gstack` (`browse`/`design-review`)** : **rien pour la publication PR.** `design-review` écrit localement ; `ship/sections/pr-body.md` indique explicitement qu'aucun `/design-review` rendu ne tourne dans `/gstack-ship` ; et `gstack-pr-shots` dépend de l'outil d'upload propriétaire de Capy (`tools.pr.uploadAsset`, `ship/sections/capy-pr.md`), pas de `gh`/`glab`. On ne lui emprunte que la discipline de robustesse (repli texte si upload KO, opt-in privé).
   - **Ce que change `agent-browser`** : **rien pour la publication PR** (fichiers locaux uniquement).
   - **Ce que change `playwright-cli`** : sa documentation (`skills/playwright-cli/references/pr-attachments.md`) met en lumière la capacité native **`gh` ≥ 2.99 `--attach '<fichier>#<alt>'`** sur `gh pr create` / `gh pr comment` / `gh pr edit` — **déjà disponible sur l'hôte (`gh 2.106.1`)**. Concrètement :
     - **Capture (dans la cage ADR 0019)** : la recette déterministe `just shots` du projet (ex. `maisonnee/justfile:65-70`, Playwright hors réseau) produit les PNG et les sort de la cage comme fichiers réguliers (contrat ADR 0019). Aucun LLM n'est payé pour prendre les captures.
     - **Publication (sur l'hôte, dans `harness/core.ts` `openPullRequest`)** :
       - **GitHub** : `gh pr create --body-file ... --attach '<png>#<alt>'` (jusqu'à 50 fichiers, ≤ 10 Mo/image) réécrit automatiquement `![alt](./fichier.png)` dans le corps de PR. **La stratégie `orphan-branch` devient obsolète sur GitHub** et aucun fichier binaire n'est jamais commité dans git (règle 10 d'`agent-guard.sh` préservée).
       - **GitLab (ADR 0008)** : `openPullRequest` téléverse chaque PNG via `glab api projects/:id/uploads` (`multipart/form-data`) et injecte le lien Markdown retourné dans `description`.
       - **Sécurité & résilience** : publication opt-in via `shots.publish` dans `harness.json` ; en cas d'échec d'upload, la PR est tout de même créée avec mention explicite en repli texte (rappel : `gh pr create` retourne non-0 si une pièce jointe échoue tout en imprimant l'URL de la PR créée — à gérer proprement dans `openPullRequest`).

---

### Q3 — Evals : à rattacher au banc A/B (`#61`) plutôt qu'en skill séparé ?

**Oui, intégralement.** Créer un skill d'eval séparé dans `.agents/skills/` serait contre-productif :
- Les skills globaux chargent leur description dans toutes les sessions (coût de contexte permanent, en tension avec `prune-context`).
- Les evals du kit servent à **arbitrer des versions du kit (`vN` vs `vN+1`) et `models.json`** sur un instrument externe neutre (`bench`, spec `docs/specs/2026-12-02-banc-qualite-harnais-design.md`), jamais depuis un worktree de projet produit.
- Parmi les trois skills `gstack` étudiés, seul **`eval-plan`** apporte une valeur forte — et ses 6 mécanismes s'intègrent directement dans la spec `#61` et ses sous-issues (`#69`, `#70`, `#71`, `#73`) :
  1. **Pré-enregistrement vérifiable (`campaign.json` + règle de décision)** : exiger au moins deux branches `if <résultat>: <action>` avant tout run payant (répond concrètement à Q-2 de la spec `#61`).
  2. **Ledger de dépense atomique + `--seat-metered`** (`#70`) : suivre `spent + reserved + unknown <= cap`, distinguer les modèles sur forfait/quota (`opencode-go/*`, Claude seat) des appels API facturés au token, et arrêter immédiatement sur premier quota/429.
  3. **Blinding côté candidat** (`#68`/`#70`) : proscrire tout mot `bench`, `eval`, `fixture`, `arm-a` dans les chemins, branches et variables visibles par l'agent (la spec `#61` propose actuellement la branche `bench/<campaign>/<task>/<rep>` — à renommer en nom de branche produit réaliste, ex. `feat/...` ou `agent/...`).
  4. **Grader hostile-repo** (`#70`/`#73`) : exécuter les oracles sur une copie sanitizée de `.git` (sans hooks, `.gitattributes`, `core.fsmonitor`, `gpg.program`, ni clés API dans l'env du grader) — complète directement le besoin d'isolation `#73` et ADR 0019.
  5. **Bras témoin « sans skill / sans kit »** (`#72`, `#104`) : confirmer l'arm d'ablation déjà esquissée en Q-5/Q-13 de `#61` comme prérequis avant d'affirmer qu'un skill (`#146`) bat le modèle nu.
  6. **Diagnostics plantés** (`#69`/`#71`) : pour tout compteur de sécurité/qualité pouvant valoir `0` (`contaminated`, `protected_touched`), exiger un cas synthétique piégé dans la suite de validation du banc prouvant que le compteur passe à `≥ 1`.

---

## 4. Propositions de verdict par question (arbitrage humain requis)

| Question `#103` | Proposition de verdict | Alternatives écartées et motif |
| :--- | :--- | :--- |
| **Q1 — Garde-fous destructifs (`careful`/`freeze`/`guard`)** | **Écarter le vendoring `gstack`.** S'appuyer sur ADR 0002 + cage Sandcastle (ADR 0019) en autonome. En option pour l'interactif Claude Code : ajouter 3–4 règles `permissions.deny` (`git reset --hard *`, `git clean -f*`, `docker system prune*`) dans `templates/project-base/.claude/settings.json` ; différer tout hook regex tant qu'aucune 2e occurrence n'est observée (`#92`). | Vendoriser `careful`/`freeze`/`guard` : couplage `gstack`, inactif (`advisory`) sous OpenCode, redondant avec la cage ADR 0019 et contournable en Bash. |
| **Q2 — Outillage navigateur `/verify` & articulation `just prove` (`#88`)** | **Retenir `npx --no-install playwright cli`** (déjà embarqué dans `@playwright/test@1.65.1` de `ts-web`) pour les sondes boîte noire `/verify` (lancé depuis `$VERIFY_ARTIFACTS_DIR`) et le debug (`--debug=cli`). **Conserver `@playwright/test`** pour `just integration`, `just verify` et `just prove` (`#88`). Ne pas vendoriser les 16 Ko de `SKILL.md` globalement : documenter un aide-mémoire court côté stack `ts-web` (format aligné sur le verdict `#102`). | `vercel-labs/agent-browser` : duplique Chromium (~684 Mo) + binaire Rust dans l'image Docker, sans intégration `@playwright/test`. `gstack browse` : dépendant d'Aside (macOS) ou d'un binaire Bun de 58 Mo. |
| **Q2 bis — Publication des captures en PR (`#150`)** | **Adopter `shots.publish: "pr-attach"`** dans `harness/capabilities.ts` et `harness/core.ts` : `gh pr create --attach` sur GitHub (`gh >= 2.99`, `2.106.1` déjà sur l'hôte) et `glab api projects/:id/uploads` sur GitLab (ADR 0008), avec repli texte non bloquant. Déprécier/ne pas implémenter `orphan-branch` sur GitHub. | `orphan-branch` : complexité git inutile depuis `gh 2.99+`. `gstack-pr-shots` / Capy : outil propriétaire Capy. Commit dans `.github/pr-assets/` : interdit par `agent-guard.sh` règle 10. |
| **Q3 — Evals (`benchmark`/`benchmark-models`/`eval-plan`)** | **Rattacher au banc A/B `#61` uniquement** (aucun skill séparé). Intégrer les 6 apports méthodologiques de `gstack/eval-plan` dans `docs/specs/2026-12-02-banc-qualite-harnais-design.md` et `#68`–`#73`. Écarter `benchmark` (perf web → note informative éventuelle pour `#145`) et `benchmark-models`. | Skill d'eval séparé : alourdit le contexte des sessions produit et duplique l'instrument externe `#61`. |

---

## 5. Conséquences concrètes sur `#146`, `#147` et `#150`

### 5.1 Impact sur `#146` (*skill UI/UX — règles non respectées par défaut, chacune avec sa preuve*)

- **Déblocage** : dépendance `#103` levée dès validation humaine du verdict Q2 (reste bloqué par `#102` sur la forme skill global vs fichier de règles `ts-web`).
- **Ajustements recommandés dans les AC** :
  - **AC-1** : confirmer qu'aucun contenu de `gstack/design-review` (77,7 Ko) n'est vendorisé ici ; les sources primaires listées (W3C WCAG 2.2/APG, Apple HIG/WWDC, Vercel, Rauno, Kowalski, NN/g) restent les références.
  - **AC-3 (preuves e2e / navigateur)** : distinguer explicitement :
    1. **Preuve pérenne (CI / `just prove`)** : test `@playwright/test` (`e2e/*.spec.ts`, patterns `maisonnee/e2e/catalogue.spec.ts`), jamais `agent-browser` ni `gstack browse` ;
    2. **Sonde boîte noire `/verify`** : autoriser et référencer `npx --no-install playwright cli` (déjà fourni par `@playwright/test` ≥ 1.59) pour les règles WCAG/interaction non vues par axe (`press Tab`, `set-forced-colors active`, `set-reduced-motion reduce`, `set-color-scheme dark`), avec exécution dans `$VERIFY_ARTIFACTS_DIR` pour préserver la propreté du worktree.
  - **Preuve `/verify` attendue** : lors de la comparaison témoin avec/sans règles, appliquer la règle de blinding (`eval-plan` Step 1c : ne pas nommer `eval`/`bench`/`with-skill` dans le prompt ou les chemins vus par l'agent).

### 5.2 Impact sur `#147` (*squelette `DESIGN.md` et grille de revue de design dans `ts-web`*)

- **Déblocage** : dépendance `#103` levée dès validation humaine (reste bloqué par `#102` et `#150`).
- **Ajustements recommandés dans les AC** :
  - **AC-1 & AC-2 bis** : confirmer le budget strict (squelette `DESIGN.md` ≤ 150 lignes, grille ≤ 60 lignes) contre l'approche encyclopédique de `gstack/design-review` (77,7 Ko). Ajouter dans le squelette `DESIGN.md` une ligne de **classification de surface** (`OPERATE` / `READ` / `PERSUADE`, idée retenue de `gstack/design-review`) pour calibrer la grille et éviter les faux positifs marketing sur une app outil. En coordination avec `#102` (`pbakaus/impeccable`), trancher avant implémentation si les tokens restent en Markdown libre (comme `maisonnee`) ou portent un mini front-matter structuré (inspiré de `gstack-design-md.ts`, sans dépendance Bun).
  - **AC-3 (`design-review.md`)** : conserver la grille bloquant / mineur à identifiants citables `DR-n` (alignée `#150` AC-5) et y prévoir l'examen des captures clair/sombre (+ mention de `prefers-reduced-motion` / `forced-colors` si pertinent au projet).
  - **Hors périmètre** : inchangé — le diff de pixels (`agent-browser diff screenshot`) reste explicitement écarté (ADR 0004 `ts-web`).

### 5.3 Impact sur `#150` (*passe de revue de design sur captures dans `ticket-to-pr`*)

- **Déblocage** : dépendance `#103` levée dès validation humaine (reste bloqué par `#143` / Exécuteur Sandcastle ADR 0019).
- **Ajustements majeurs recommandés dans les AC** :
  - **AC-2 (capture dans la cage)** : confirmer que la capture reste la **recette déterministe `shots`** (Playwright) exécutée dans la cage ADR 0019 hors réseau — pas d'agent `gstack browse`/`design-review` ni `agent-browser` pour générer les PNG. Préciser que l'Exécuteur remonte les PNG comme **fichiers réguliers** sur l'hôte (conforme ADR 0019) pour alimenter à la fois le relecteur multimodal et la publication PR.
  - **AC-4 / AC-5 (séparation auteur / relecteur)** : maintenir explicitement le relecteur design en **lecture seule** (findings `DR-n` sur l'axe `design`, corrections faites par l'auteur dans `review-fix` puis re-capture `shots`), à l'opposé de `gstack/design-review` qui édite et commite lui-même.
  - **Nouvel AC-8 à ajouter — Publication visuelle des captures dans la PR** (comble le manque actuel du harness) :
    - Étendre `SHOTS_PUBLISH` dans `harness/capabilities.ts` avec `"pr-attach"` (tout en gardant `"orphan-branch"` et `"pr-comment"` reconnus pour la rétrocompatibilité de `maisonnee/harness.json`, AC-1).
    - Dans `harness/core.ts` (`prBody` + `openPullRequest`), quand `shots.publish === "pr-attach"` et que des PNG existent pour le commit livré :
      - **GitHub** : passer `--attach '<chemin>#<légende>'` à `gh pr create` (vérifier `gh >= 2.99`, `2.106.1` déjà sur l'hôte) et référencer `![<légende>](./<fichier>)` dans une section `## Captures` de `prBody` ;
      - **GitLab** (ADR 0008) : téléverser chaque PNG via `glab api projects/:id/uploads` et insérer le lien Markdown retourné ;
      - **Résilience & garde-fous** : jamais de commit dans `.github/pr-assets/` (règle 10 d'`agent-guard.sh`), repli texte explicite sans jamais bloquer l'ouverture de la PR si l'upload échoue (y compris gestion du code de sortie non-0 de `gh pr create` en échec partiel d'attachement), et aucune publication quand `shots.publish === "none"`.
  - **Suivi hors `#150`** : migrer `maisonnee/harness.json` de `"publish": "orphan-branch"` vers `"publish": "pr-attach"` une fois `#150` livré.
