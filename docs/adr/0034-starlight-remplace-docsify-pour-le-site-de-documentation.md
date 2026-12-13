# Starlight remplace docsify pour le site de documentation

**Date :** 2026-12-12
**Statut :** accepted
**Supersedes :** la décision docsify prise dans `#200` (aucun ADR ne l'avait formalisée ; il n'y a donc pas de numéro d'ADR supersédé à citer)
**Spike :** [Comparatif Blume vs Starlight](../spikes/2026-12-12-blume-starlight.md)

Le site de documentation (`docs.fabertools.app`, privé tailnet-only) migre de docsify v5
chargé depuis le CDN `jsDelivr` vers **Astro + Starlight** (`@astrojs/starlight@0.43.3`,
`astro@7.5.1`), avec `starlight-links-validator@0.27.2` au build, la recherche Pagefind hors
ligne et deux endpoints statiques Astro maison générant `/llms.txt` et `/llms-full.txt` depuis
`docs/nav.json` en excluant les archives. L'outil a été validé par le mainteneur le 2026-12-12
sur la base du spike #254 (AC-0), qui comparait Blume et Starlight sur le corpus réel du dépôt
(97 pages dont 19 archives), deux prototypes jetables, des captures desktop et mobile
(390 px) et deux builds Docker multi-stage.

Les dépendances npm du site vivent isolées dans `site/` (`package.json`, `package-lock.json`,
`astro.config.mjs`, `src/`) ; le cœur du Kit reste sans `package.json` et `just check-docs`
reste 100 % hors réseau dans la Cage : la validation npm (`npm ci`, `astro build`) vit dans le
build Docker et sur l'hôte. Un script de staging sans dépendance npm
(`scripts/docs-site.mjs`, Node `>= 22.23.4` requis par `astro@7.5.1`) prépare le site au build
sans jamais modifier les sources : il copie les pages publiées filtrées par `.gitignore`
(`git ls-files --cached --others --exclude-standard`, contexte racine du dépôt) dans l'app
Astro sous `site/` (`README` → `index`, liens hors périmètre réécrits vers GitHub, ancres
normalisées `github-slugger` y compris dans les liens et code-spans multi-lignes, métadonnée
`archive: true` injectée au staging sur `docs/specs/`, `docs/spikes/` et `docs/research/`), et
génère la barre latérale explicite depuis `docs/nav.json` (cinq sections, archives hors barre
latérale mais joignables par URL et déclassées en recherche). Les archives sont déclassées
dans Pagefind par `data-pagefind-weight="0.3"` (overrides `PageTitle` et `MarkdownContent`) et
exclues des deux endpoints `llms*.txt`. Le contrat d'URL est conservé : `site/urls.txt`
régénéré pour les ancres `github-slugger`, `site/redirects.json` pour les pages déplacées ou
retirées — y compris les 329 ancres docsify disparues à la migration, déclarées en redirection
vers la même page sous leur slug `github-slugger` (l'ancre du H1, devenu titre de page, pointe
en haut de page ; `AGENTS.md` retire vers `README.md`, sa redirection effective restant GitHub
côté nginx et script hash) — redirections serveur des anciennes routes au niveau nginx et script
client sur la page d'accueil redirigeant les anciens liens hash docsify `#/docs/...` (formes
`#frag` et `?id=frag`) vers `/docs/...`.
`editLink` et `lastUpdated` sont désactivés tant que le staging pointe des chemins non suivis.

Considered Options :
- **Blume (`2.3.0`)** : écarté. Embarque 909 paquets (546 Mo), +227,5 Ko de JS React au scroll
  sur le moindre island, tronque les titres longs en barre latérale mobile à 390 px, supprime
  les préfixes numériques des ADR sans contournement `slug:`, repose sur un mainteneur unique à
  forte vélocité (74 releases en ~5,5 mois), et `blume eject` conserve la dépendance à `blume`
  dans le projet éjecté.
- **Rester sur docsify (`5.1.0`)** : écarté pour la suite. Dépend d'un CDN externe au moment du
  rendu, et ne permet ni la validation complète au build, ni `llms.txt`, ni la recherche
  déclassée des archives, ni les islands prévus par `#325` et `#326`.

Consequences : porte à sens unique (dépendances npm isolées dans `site/`, build Docker
multi-stage `node:24-alpine` → `nginx:alpine`, contexte racine inchangé pour Dokploy). Les
tickets `#325` et `#326` pourront livrer les schémas archify en composants Astro natifs ou Web
Components sans embarquer de framework UI. La dette de sortie est faible : l'app Starlight est
une application Astro standard et les sources de `docs/` restent du Markdown pur via le staging.
