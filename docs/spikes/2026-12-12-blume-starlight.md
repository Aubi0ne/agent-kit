# Spike #254 (AC-0) — Comparatif Blume vs Starlight pour le site de documentation d'agent-kit

**Statut :** proposition — arbitrage humain requis (phase 1 / AC-0 de `#254`, aucune migration appliquée).
**Date :** 2026-12-12 · **Issue :** [#254](https://github.com/Aubi0ne/agent-kit/issues/254) · **Spec :** [Refonte de la documentation](../specs/2026-12-09-refonte-doc-design.md)
**Verdict proposé :** **Starlight (`@astrojs/starlight@0.43.3`)** à la place de Blume et de docsify, sous réserve de validation du mainteneur (projet d'ADR en §4).

---

## 0. Contexte et périmètre

Le site privé actuel ([docs.fabertools.app](../ops/docs-site.md), tailnet-only via Traefik + Dokploy) repose sur [site/index.html](https://github.com/Aubi0ne/agent-kit/commits/main/site/index.html) et [scripts/docs-site.mjs](../../scripts/docs-site.mjs) avec `docsify@5.1.0` chargé depuis `cdn.jsdelivr.net`. L'amendement du 2026-12-10 de la [spec de refonte](../specs/2026-12-09-refonte-doc-design.md#amendement-du-2026-12-10) et la recherche [doc humaine, état de l'art](../research/doc-humaine-sota.md) demandent de comparer **Blume** et **Starlight** sur notre cas précis — **un mainteneur unique, accès tailnet privé, lecture fréquente sur téléphone (390 px)** — avant de figer le choix par un ADR remplaçant la décision docsify de `#200`.

Toutes les mesures ci-dessous ont été relevées le **2026-12-12** sur les registres GitHub/npm, deux prototypes jetables complets sous `/tmp/opencode/spike254/` rendant le corpus réel du dépôt (**97 pages** dont **19 archives** et les **3 pages Learn**), des vérifications Chromium/Playwright à `1280×800` et `390×844`, et deux builds Docker multi-stage complets.

---

## 1. Comparatif critère par critère (sources primaires et mesures du 2026-12-12)

| Critère | Blume (`haydenbleasel/blume`) | Starlight (`withastro/starlight`) | docsify (actuel) |
| :--- | :--- | :--- | :--- |
| **Version épinglée consultée** | `blume@2.3.0` (`2026-12-10`) | `@astrojs/starlight@0.43.3` (`2026-12-11`) + `astro@7.5.1` | `docsify@5.1.0` (`2026-10-30`, CDN jsDelivr) |
| **Plugins requis mesurés** | Aucun (tout intégré dans `blume`) | `starlight-links-validator@0.27.2` (`2026-12-09`) ; `starlight-llms-txt@0.12.0` testé puis remplacé (§3.2) | Plugin `search.min.js` CDN |
| **Licence** | MIT | MIT (cœur + plugins MIT) | MIT |
| **Création / adoption (GitHub)** | Créé `2026-06-21` (~5,5 mois), **1 871 ★**, 127 forks, 20 issues ouvertes | Créé `2023-03-16` (~3,7 ans), **9 738 ★**, 1 116 forks, 23 issues ouvertes | Mature, v5.1.0 |
| **Mainteneurs / bus factor** | **1 auteur ultra-dominant** (`haydenbleasel` : 1 296 commits ; 2e humain `b0dea` : 15) | **Équipe officielle Astro** (`delucis` 784, `HiDeoo` 651, `jsparkdev` 331, `trueberryless` 242…) | Communauté docsify |
| **Rythme de releases** | Très rapide : **74 tags** en ~5,5 mois (`2.0.0` `2026-09-24` → `2.3.0` `2026-12-10`) | Régulier et incrémental (`0.42.0` → `0.43.3` sur sept.–déc. 2026) | Lent (v5) |
| **Dépendances directes (`package.json`)** | **86** deps directes (embarque React 19, Tailwind 4, AI SDK, MCP SDK, Scalar OpenAPI, GraphQL, KaTeX, EPUB, Sharp, Twoslash, Orama, Pagefind…) | **26** deps directes pour `@astrojs/starlight` (zéro React/Tailwind/AI/MCP/OpenAPI/KaTeX/EPUB) | **0** dépendance npm locale |
| **Paquets lockfile / taille `node_modules`** | **909 paquets** / **546 Mo** (install `52,1 s`) | **409 paquets** / **191 Mo** avec endpoints `llms.txt` maison (`444 paquets` / `190 Mo` / `24,9 s` avec `starlight-llms-txt`) | 0 Mo (script Node pur + CDN) |
| **Node requis (`engines.node`)** | Déclare `>=22.19.0`, mais résout `astro@7.5.1` (**`>=22.23.4`**) | `astro@7.5.1` (**`>=22.23.4`**) | Node 22 |
| **Build froid / build chaud (98 pages)** | **21,7 s** froid / **22,2 s** chaud (inclut 95 OG cards) | **8,7 s** froid / **7,4 s** chaud (inclut Pagefind + validation liens) | < 1 s (copie `git archive`) |
| **Taille `dist/` produite** | **14 Mo** (98 HTML + `.md`/`.mdx` + OG PNG + `/api/docs/` + `blume-search.json` `648 Ko`) | **7,8 Mo** (98 HTML + `pagefind/` `1,6 Mo` + `llms*.txt` + sitemap) | ~0,7 Mo (sources Markdown brutes) |
| **JS client page Learn prose (`390 px`)** | `66,0 Ko` JS initial + `146,5 Ko` CSS (`341,9 Ko` total page) | `105,7 Ko` JS initial (dont `97,2 Ko` `@pagefind/default-ui`) + `68,3 Ko` CSS (`221,5 Ko` total) | JS docsify depuis jsDelivr |
| **JS additionnel island boucle (scroll)** | **+227,5 Ko** (hydrate React 19 + `TicketLoop.tsx`) | **0 octet** (Web Component `<ticket-loop>` natif déjà dans le chunk page de `2,5 Ko`) | Non supporté |
| **Recherche hors ligne + archives** | Orama par défaut (`648 Ko` JSON chargé à la 1re ouverture) ou Pagefind ; `search.boost: 0.3` déclasse les archives | Pagefind intégré (`47,2 Ko` + worker `42,9 Ko` + shards à la demande) ; `data-pagefind-weight="0.3"` sur `PageTitle` et `MarkdownContent` déclasse les archives | Client-side CDN, pas de déclassement |
| **`llms.txt` et exclusion archives** | Natif : `/llms.txt` (`9,8 Ko`, 5 sections) + `/llms-full.txt` (`320 Ko`) ; `ai.exclude: true` exclut 100 % des archives | `starlight-llms-txt@0.12.0` **n'exclut pas** les archives de `llms-full.txt` (`948 Ko`) ; **2 endpoints Astro maison (~69 lignes)** produisent `/llms.txt` (`4,5 Ko`) et `/llms-full.txt` (`320 Ko`) sans aucune archive | Absent |
| **Islands & futur `archify` (#325, #326)** | Dossier `islands/`, React 19 auto-activé (Vue/Svelte en option) | Composants `.astro` natifs sans framework (Web Components) ou React/Preact/Svelte à la carte | Absent |
| **Validation liens et ancres au build** | `blume validate --strict` (`3,1 s`, canari rouge→vert OK) | `starlight-links-validator@0.27.2` intégré au build (canari rouge→vert OK) | `scripts/docs-site.mjs --check` |
| **UI française intégrée** | Pack `fr` intégré (`i18n.defaultLocale: "fr"`) | Traduction officielle `fr.json` (`defaultLocale: "root"`, `lang: "fr"`) | Partielle (placeholder manuel) |
| **Build Docker (`node:24-alpine` → `nginx`)** | **61,9 s** (étape build `38,2 s`), image **120 Mo** | **24,8 s** (étape build `9,5 s`), image **112 Mo** | `108 Mo` (`app-reboot-solid-state-card-2mwlko:latest`) |
| **Rendu téléphone (`390 px`)** | 0 débordement, mais **tronque les libellés longs** de Guides (`…`) et déploie tout par défaut | 0 débordement, **5 sections visibles d'un coup** (`Référence` repliée), aucune troncature | Mobile sommaire |
| **Dette de sortie** | `blume eject --yes` génère 32 fichiers **mais garde `blume` dans `package.json`**, `astro.config.mjs` et Tailwind `@source` | Déjà une app Astro standard ; zéro `eject` ; `docs/` reste du Markdown pur via staging | 2 fichiers à retirer |

**Sources primaires consultées le 2026-12-12 :**
- Dépôt et code source Blume : [haydenbleasel/blume](https://github.com/haydenbleasel/blume), `npm view blume`, `packages/blume/src/core/ordering-prefix.ts`, `packages/blume/src/core/sources/normalize.ts`, `packages/blume/src/cli/commands/eject.ts`, `packages/blume/src/registry/eject.ts`, `packages/blume/src/core/i18n-ui.ts`.
- Documentation Blume : `apps/docs/content/docs/{content/navigation,content/frontmatter,content/islands,configuration/search,discoverability/llms-txt,cli/validate,cli/index,02-deployment}.mdx`.
- Dépôt et code source Starlight : [withastro/starlight](https://github.com/withastro/starlight), `npm view @astrojs/starlight`, `npm view astro`, `packages/starlight/package.json`, `packages/starlight/src/components/Page.astro`, `packages/starlight/src/translations/fr.json`.
- Plugins Starlight : [HiDeoo/starlight-links-validator](https://github.com/HiDeoo/starlight-links-validator) (`0.27.2`), [delucis/starlight-llms-txt](https://github.com/delucis/starlight-llms-txt) (`0.12.0`, `packages/starlight-llms-txt/{generator.ts,llms.txt.ts,llms-full.txt.ts,llms-small.txt.ts}`).

---

## 2. Prototypes jetables hors dépôt (desktop `1280×800` et mobile `390×844`)

### 2.1 Protocole et mock d'island « La boucle d'un ticket »

- **Banc d'essai :** `/tmp/opencode/spike254/` (zéro `package.json` ajouté au dépôt). Un script commun `stage.mjs` prépare depuis le worktree les **97 pages `.md` publiées** (dont les 3 pages `docs/learn/`, `README.md`, `GLOSSARY.md`, `standards/CODING_STANDARDS.md`, les 32 ADR et les **19 archives** `docs/specs/`, `docs/spikes/`, `docs/research/`), convertit `README` → `index`, réécrit les liens hors périmètre vers GitHub et ne transforme en `.mdx` que `docs/learn/la-boucle-d-un-ticket.md` au moment du staging.
- **Mock d'island (6 étapes) :** un composant interactif `<TicketLoop />` a été implémenté dans chaque outil sur une table typée de 6 étapes reprenant les bornes exactes du code du kit (`MAX_GATE_FIXES = 3` et `MAX_REVIEW_ROUNDS = 3` dans [.t3/workflows/ticket-to-pr.ts](../../.t3/workflows/ticket-to-pr.ts) ; `MAX_VERIFY_SENDS = 2` dans [harness/core.ts](../../harness/core.ts)) :
  - *Note factuelle :* la [spec de refonte](../specs/2026-12-09-refonte-doc-design.md#user-stories) mentionne « 1 de verify » (critère 23), alors que `harness/core.ts` et [la page Learn](../learn/la-boucle-d-un-ticket.md#3-la-preuve-un-agent-frais-juge) fixent bien **2 renvois**.
  - Dispositions CSS : 6 colonnes au-dessus de `520 px`, 1 colonne verticale en dessous de `520 px`, cibles tactiles `≥ 44 px` de haut, jetons couleur compatibles clair/sombre (`--sl-color-*` côté Starlight, `--blume-*`/Tailwind côté Blume).
  - Côté Blume : `islands/TicketLoop.tsx` (React 19, `client:visible`). Côté Starlight : `src/components/TicketLoop.astro` (HTML + Web Component `<ticket-loop>`, **zéro framework UI**).
- **Serveurs temporaires et captures :** servis uniquement sur `100.67.135.98` (ports `43210` et `43211`) pendant les tests Playwright puis immédiatement arrêtés (`ss -tln` vérifié vide après coup). Les 16 captures PNG sont conservées hors dépôt sous `/tmp/opencode/spike254/screenshots/` :
  - Blume : `blume-desktop-home.png`, `blume-desktop-loop.png`, `blume-search-ratchet.png`, `blume-390-drawer.png`, `blume-390-les-3-couches.png`, `blume-390-la-boucle-d-un-ticket.png`, `blume-390-island-step3.png`, `blume-390-garde-fous-et-preuves.png`.
  - Starlight : `starlight-desktop-home.png`, `starlight-desktop-loop.png`, `starlight-search-ratchet.png`, `starlight-390-drawer.png`, `starlight-390-les-3-couches.png`, `starlight-390-la-boucle-d-un-ticket.png`, `starlight-390-island-step3.png`, `starlight-390-garde-fous-et-preuves.png`.

### 2.2 Constats mesurés et inspection visuelle sur les 3 pages Learn

| Mesure à `390×844` (Chromium headless) | Blume `2.3.0` | Starlight `0.43.3` |
| :--- | :--- | :--- |
| Débordement horizontal (`scrollWidth / innerWidth`) sur les 3 pages Learn | `390 / 390` (`false` × 3) | `390 / 390` (`false` × 3) |
| Liens `Edit on GitHub` / date git | Absents (`false`) | Absents (`false`) |
| Ouverture `<details>` (`les-3-couches`) | OK (style natif brut) | OK (liseré vertical accentué) |
| Interactivité island (clic étape 3 `Preuve /verify`) | `Étape 1` → `Étape 3`, borne `Max 2 renvois (MAX_VERIFY_SENDS)`, bouton `44 × 308 px` | `Étape 1` → `Étape 3`, borne `Max 2 renvois (MAX_VERIFY_SENDS)`, bouton `44 × 324 px` |
| Payload initial / après scroll (`la-boucle-d-un-ticket`) | `348,0 Ko` (`66,0 Ko` JS) + **`+227,5 Ko` JS au scroll** (React 19) | `237,7 Ko` (`105,7 Ko` JS) + **`0 octet` au scroll** |

**Lecture directe des captures (téléphone `390 px` et desktop `1280 px`) :**
- **Navigation mobile (`390 px`) :** Starlight replie `Référence` par défaut (`collapsed: true`), affiche les **5 sections** d'un coup sans scroller et garde les titres longs lisibles sur deux lignes ; Blume en mode `flat` par défaut déplie `Référence > Contrats agents` (poussant `Décisions` hors écran) et **tronque avec `…`** les titres de Guides (`Lever le guard sur une PR ...`, `Débloquer un run depuis s...`), même sur desktop (`1280 px`).
- **Prose et apartés Learn (`390 px`) :** les deux outils offrent une excellente lisibilité. Starlight met en valeur les `<details>` avec un liseré latéral et garde la barre `Sur cette page` repliée en pilule compacte ; Blume déplie ou encadre `Sur cette page` avec les actions `Copier en Markdown` / `Ouvrir dans le chat` dans une boîte dédiée au-dessus du titre, et son style Tailwind `prose` ajoute une indentation visible aux `<dd>` dans l'island (`blume-390-island-step3.png`).

---

## 3. Comportement vérifié sur les exigences d'`agent-kit` (`#254`)

### 3.1 Sidebar explicite générée depuis `docs/nav.json`

Les deux outils consomment directement une structure générée depuis [docs/nav.json](../nav.json) (5 sections, sous-groupes imbriqués `Contrats agents` / `Features` / `Ops`, liens externes `AGENTS.md` et `Skills du kit`, et exclusion des 19 archives de la barre latérale tout en les laissant accessibles par URL).
- **Starlight** accepte `{ label, collapsed, items }` + `{ label, link, attrs: { target: "_blank" } }` nativement sans tronquer les libellés.
- **Blume** accepte `navigation.sidebar` (`{ label, collapsed, items }` + `{ label, href }`), mais ignore `collapsed: true` en mode `flat` (il faudrait configurer `display: "group"` pour replier `Référence`) et applique une troncature CSS sur une seule ligne.

### 3.2 Sort des archives (recherche, déclassement, `llms.txt`, Edit link / git)

- **URL et accessibilité :** les 19 archives sont compilées en HTML dans les deux prototypes et exclues de la barre latérale (sans recourir à `sidebar.hidden` sur Blume, qui les retirerait aussi de la recherche).
- **Recherche et déclassement prouvés (Chromium) :**
  - Requête `"sandcastle"` : **#1** `/docs/agents/executors`, **#2** `ADR 0019`, avant `/docs/spikes/2026-12-05-sandcastle` (**#3**) sur **Blume** (`search.boost: 0.3`) **et** sur **Starlight** (`data-pagefind-weight="0.3"` sur `PageTitle.astro` et `MarkdownContent.astro`).
  - Requête `"observabilité"` : **#1** `/docs/features/observabilite-navigateur` devant les specs et la fiche `research` sur **Blume** et **Starlight**.
  - Requête `"Grilling"` (terme présent uniquement dans une spec archivée) : remonte `/docs/specs/2026-12-09-refonte-doc-design` sur les deux outils.
- **`llms.txt` et piège `starlight-llms-txt` :**
  - **Blume** génère nativement `/llms.txt` (`9,8 Ko`, structuré selon la sidebar) et `/llms-full.txt` (`320 Ko`), et `ai.exclude: true` retire proprement les 19 archives des deux fichiers.
  - **Starlight + `starlight-llms-txt@0.12.0` :** l'inspection du source (`generator.ts`) et le build prototype prouvent que l'option `exclude` **ne filtre que `llms-small.txt`** (`336 Ko`) : `dist/llms-full.txt` (`948 Ko`) contenait toujours toutes les archives, et `dist/llms.txt` (`523 octets`) ne listait pas les pages vivantes par section.
  - **Contournement Starlight prouvé :** remplacer le plugin par deux endpoints statiques Astro maison (`src/pages/llms.txt.ts` et `src/pages/llms-full.txt.ts`, **69 lignes au total**, lisant `nav.json` + `getCollection("docs", e => !e.data.archive)`) a supprimé 35 paquets (`444 → 409`) et produit `/llms.txt` (`4,5 Ko`, 5 sections) et `/llms-full.txt` (`320 Ko`) avec **0 archive**.
- **Edit link & date git :** désactivés par défaut des deux côtés (aucun `github` / `lastModified` dans Blume ; aucun `editLink` / `lastUpdated` dans Starlight).

### 3.3 Validation des liens/ancres au build et pièges de migration découverts

1. **Canaris rouge→vert validés :** `blume validate --strict` (`3,1 s`) et `starlight-links-validator@0.27.2` (intégré à `astro build`) bloquent tous deux sur un lien cassé ou une ancre absente (exit `1`).
2. **Piège Blume sur les ADR numérotés :** par défaut, `ordering-prefix.ts` supprime tout préfixe `\d+[-_.]` qui n'est pas une date ISO ; au premier essai, Blume a publié `0001-harness-independant-du-moteur.md` sous `/docs/adr/harness-independant-du-moteur`, cassant **69 liens internes** (`blume validate` rouge). L'injection forcée de `slug:` en frontmatter pendant le staging résout ce point, mais constitue un couplage spécifique à Blume (Starlight conserve `0001-...` nativement).
3. **Divergence d'ancres `github-slugger` (commune aux deux outils Astro) :** sur un titre contenant ` : ` comme `## Tâches de suivi : rework, refresh et after-merge` dans `docs/agents/runs.md`, [scripts/docs-site.mjs](../../scripts/docs-site.mjs) génère `#tâches-de-suivi-rework-refresh-et-after-merge` (1 tiret), alors que `github-slugger` (utilisé par **Starlight et Blume**) conserve deux tirets (`#tâches-de-suivi--rework-refresh-et-after-merge`). Le script de staging de la future migration devra normaliser les fragments vers `github-slugger` (ce que `stage.mjs` a prouvé en corrigeant 2 ancres sur les 97 pages) **et** parser les liens/code-spans multi-lignes (2 cas réels révélés dans `changer-le-modele-dun-role.md` et `2026-12-02-banc-qualite-harnais-design.md`).
4. **Piège critique des anciennes URL hash docsify (`/#/docs/...`) :** docsify utilise un routage par fragment `#` que nginx et les redirections HTTP statiques (`redirects` Astro/Blume) ne voient jamais côté serveur. Quel que soit l'outil retenu (Blume ou Starlight), conserver la compatibilité des liens partagés exige un court script client sur la page d'accueil `/` qui redirige `location.hash` (`#/docs/...` → `/docs/...`).
5. **Contrat d'URL ([site/urls.txt](../../site/urls.txt)) :** la proposition ajoutée en commentaire sur `#254` (remplacer le fichier global commité par un diff dynamique `merge-base` vs `HEAD`, dans l'esprit d'ADR 0004) s'applique indifféremment à Blume ou Starlight au moment d'AC-6.

### 3.4 Build Docker et version Node requise

- `astro@7.5.1` (résolu par Starlight `0.43.3` comme par Blume `2.3.0`) exige **`node >= 22.23.4`**, au-dessus de la mention `>= 22.19` de la spec initiale. Sur Docker Hub, `node:22-alpine` sert actuellement **`v22.24.0`** (conforme de justesse) et `node:24-alpine` sert **`v24.24.0`** (aligné avec l'hôte `v24.17.0`).
- **Mesures Docker multi-stage (`node:24-alpine` → `nginx:alpine`, contexte sans `node_modules`) :**
  - **Starlight :** **24,8 s** au total (`9,5 s` pour `astro build`), image finale **112 Mo** (`+4 Mo` vs docsify `108 Mo`), page d'accueil vérifiée dans le conteneur (`STARLIGHT_NGINX_OK`).
  - **Blume :** **61,9 s** au total (`38,2 s` pour `blume validate + build`), image finale **120 Mo** (`+12 Mo` vs docsify), page d'accueil vérifiée (`BLUME_NGINX_OK`). À noter que la config par défaut de Blume déclare les polices Google Fonts (`Inter`, `IBM Plex Mono`) téléchargées et copiées dans `dist/` au build, ajoutant une dépendance réseau sortante au moment du build Docker si l'on ne surcharge pas la config de polices.

### 3.5 Compatibilité avec `just check-docs` hors réseau en Cage

- Sur les **deux** options, le cœur du Kit reste **sans `package.json`**, et les dépendances npm du site restent isolées dans `site/` (`package.json` + `package-lock.json`), comme `executors/sandcastle/`.
- `just check-docs` (`docs-nav --check`, `check-docs-index.mjs`, `check-doc-links.mjs`) reste 100 % hors réseau et sans dépendance npm dans la Cage ; la validation du build final (`astro build` + `starlight-links-validator` ou `blume validate --strict` + `blume build`) tourne côté hôte / image Docker avec `npm ci`.

### 3.6 Dette de sortie (`blume eject` vs Starlight)

- **`blume eject --yes` testé empiriquement :** génère 32 fichiers (`astro.config.mjs`, `src/pages/[...slug].astro`, `src/generated/*`), mais **laisse `"blume": "2.3.0"` dans `package.json`**, importe `blume/markdown` et `blume/astro` dans `astro.config.mjs`, et lie Tailwind à `../../node_modules/blume/src/**` dans `src/generated/app.css`. C'est une porte de personnalisation interne à Blume, **pas** une sortie vers un projet sans Blume. En prime, Blume embarque une large surface de dépendances (86 deps directes, 909 paquets, MCP, AI SDK, Scalar, EPUB, Sharp) sujette à une forte vélocité de versions (74 tags en ~5,5 mois par un seul auteur).
- **Starlight :** l'application dans `site/` **est déjà** une configuration Astro minimale standard (`astro.config.mjs` + `src/content.config.ts` + 2 micro-overrides + 2 endpoints `llms*.txt`). Le seul composant interactif (`TicketLoop`) peut être écrit en Web Component natif sans aucune dépendance React/Tailwind. Les sources dans `docs/` restent du Markdown pur ; changer de thème Astro ou quitter Starlight ne touche que `site/`.

---

## 4. Recommandation argumentée, risques, « Non prouvé » et projet d'ADR

### 4.1 Comparaison des trois options

1. **Starlight (`@astrojs/starlight@0.43.3`) — Option recommandée :** répond à tous les besoins réels de ce cas (tailnet privé, lecture téléphone 390 px, un seul mainteneur) avec **2,2× moins de paquets** (`409` vs `909`), **2,9× moins de `node_modules`** (`191 Mo` vs `546 Mo`), un **build Docker 2,5× plus rapide** (`24,8 s` vs `61,9 s`), **0 octet de runtime React** pour l'island boucle, une **navigation mobile supérieure** (5 sections visibles sans défilement ni troncature), une **maintenance pérenne** par l'équipe Astro, et aucune surprise sur les routes `00xx-` des ADR. Son seul manque natif (`llms.txt` filtrant les archives) est couvert proprement en ~69 lignes de TypeScript Astro sans plugin tiers.
2. **Blume (`2.3.0`) — Option écartée :** offre un très beau rendu visuel et `llms.txt` / Orama clés en main, mais impose 909 paquets (546 Mo), +227,5 Ko de JS React pour le moindre island, une troncature des titres longs sur mobile/desktop, des routes ADR réécrites sans contournement `slug:`, un `eject` qui ne retire pas `blume`, et un risque de maintenance élevé (1 créateur principal, 74 releases en 5,5 mois) pour des fonctions superflues sur un site tailnet privé (MCP serveur, assistant IA, OG cards, API playground, EPUB).
3. **Rester sur docsify (`5.1.0`) — Option conservée en statu quo possible si l'effort de migration n'est pas jugé prioritaire :** coût nul, mais maintient la dépendance runtime au CDN `cdn.jsdelivr.net`, n'offre ni validation HTML/CSS au build, ni `llms.txt`, ni recherche fragmentée/déclassée, ni islands natifs pour `#325` / `#326`.

| Option | Risque principal | Mitigation |
| :--- | :--- | :--- |
| **Starlight** | Divergence d'ancres `github-slugger` (`--`) et redirection des anciens liens hash docsify `/#/...` | Normaliser les fragments vers `github-slugger` au staging ; ajouter un script client de redirection `#/...` dans la page d'accueil |
| **Starlight** | Maintenance des 2 endpoints `llms.txt` maison (~69 lignes) et des 2 overrides Pagefind | Code pur Astro/Content Collections couvert par un test dans `just check-docs` / build |
| **Blume** | Rupture d'API ou abandon par l'auteur unique ; alourdissement continu des 909 paquets | Aucune mitigation complète (`blume eject` conserve la dépendance à `blume`) |
| **docsify** | Dépendance CDN externe et absence d'islands pour `#325` / `#326` | Auto-héberger docsify (ne résout ni les islands ni `llms.txt`) |

### 4.2 Ce que ce spike ne prouve pas

- **Rendu sur téléphone physique réel :** vérifié uniquement sous Chromium headless à `390×844` (comportement tactile iOS Safari/Chrome Android réel non mesuré).
- **Déploiement Dokploy / Traefik / `docs.fabertools.app` :** seul un build Docker multi-stage local et son `nginx` ont été vérifiés ; les règles nginx de redirection 301/404 et la bascule Traefik relèvent d'AC-7.
- **Intégration réelle d'`archify` (`#325`, `#326`) :** seul un prototype d'island 6 étapes fidèle aux bornes du dépôt a été construit ; le pipeline `archify` complet reste hors périmètre.
- **Passerelle vers un éventuel refus de `npm install` hors ligne en build :** le build Docker de Starlight (`npm ci`) et celui de Blume (`npm ci` + polices Google) supposent l'accès réseau au moment du `docker build` (hors Cage).

### 4.3 Projet d'ADR (brouillon pour validation — aucun fichier créé dans `docs/adr/`)

> # Starlight remplace docsify pour le site de documentation
>
> **Date :** AAAA-MM-JJ · **Statut :** proposed · **Supersedes :** décision docsify de `#200` · **Spike :** [Comparatif Blume vs Starlight](../spikes/2026-12-12-blume-starlight.md)
>
> Le site de documentation (`docs.fabertools.app`, privé tailnet-only) migre de docsify v5 (`cdn.jsdelivr.net`) vers **Astro + Starlight** (`@astrojs/starlight`), avec `starlight-links-validator` au build, Pagefind hors ligne (déclassement des archives par `data-pagefind-weight="0.3"`), et deux endpoints statiques Astro générant `/llms.txt` et `/llms-full.txt` depuis `docs/nav.json` en excluant les archives.
>
> Les dépendances npm du site et sa configuration vivent isolées dans `site/` (`package.json`, `package-lock.json`, `astro.config.mjs`) ; le cœur du Kit reste sans `package.json` et `just check-docs` reste 100 % hors réseau dans la Cage. Un script de staging au build (`Dockerfile`, Node `>= 22.23.4`) copie les sources publiées sans modifier le dépôt (`README` → `index`, réécriture des liens hors site vers GitHub, normalisation des ancres `github-slugger`, métadonnée `archive: true` sur `specs/`/`spikes/`/`research/`), conserve la compatibilité des anciennes URL docsify (redirections serveur + script client pour `#/...`), et désactive `editLink` / `lastUpdated` tant que le staging pointe des fichiers non suivis.
>
> **Considered Options :**
> - **Blume (`2.3.0`)** : écarté. Embarque 909 paquets (`546 Mo`), +227,5 Ko de JS React au scroll sur un island, tronque les titres longs en sidebar mobile à 390 px, supprime les préfixes numériques des ADR sans contournement `slug:`, repose sur un mainteneur unique à forte vélocité, et `blume eject` conserve la dépendance à `blume`.
> - **Rester sur docsify (`5.1.0`)** : écarté pour la suite. Dépend d'un CDN externe et ne permet ni la validation statique complète au build, ni `llms.txt`, ni les islands prévus par `#325` et `#326`.
>
> **Consequences :** porte à sens unique (dépendances npm isolées dans `site/`, build Docker multi-stage sous Node `>= 22.23.4` → `nginx:alpine` ~112 Mo) ; les prochains tickets `#325` et `#326` pourront livrer les schémas `archify` en composants Astro/Web Components sans embarquer React.

---

## 5. Question de décision pour le mainteneur

**Validez-vous le choix de Starlight (`@astrojs/starlight`, avec endpoints `llms*.txt` maison et Pagefind pondéré à `0.3` sur les archives) plutôt que Blume (ou le statu quo docsify) pour rédiger l'ADR (AC-1) et lancer la migration du site (`#254`, AC-2 à AC-8) ?**
