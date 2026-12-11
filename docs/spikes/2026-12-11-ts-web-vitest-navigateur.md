# Spike #282 — `ts-web` : Vitest mode navigateur vs jsdom, et projet Playwright mobile

**Statut :** proposition, arbitrage humain requis. Aucune implémentation dans le template avant décision (consigne du ticket).
**Date :** 2026-12-11 · **Issue :** #282
**Verdict proposé :** **GO hybride, NO-GO migration complète.** Garder jsdom pour la logique et les tests Node ;
ajouter un projet Vitest *browser* (Chromium via Playwright) pour les tests de composants qui ont besoin de mise en
page et de focus réel, joué dans le palier `integration` (où Chromium est déjà payé en CI) ; ajouter un projet
Playwright mobile borné aux parcours sensibles au viewport. Proposition d'ADR en §9, découpage en tickets en §10 —
à créer **après** arbitrage.

---

## 0. Correction de prémisse (constat mesuré, pas une opinion)

Le ticket écrit « jsdom vs mode navigateur sur une application réelle (maisonnee) ». Or **maisonnee n'utilise ni
Vitest ni jsdom** : vérifié le 2026-12-11 sur `~/workspace/maisonnee` — `package.json` n'a aucune dépendance Vitest/
Testing Library/jsdom, ses 23 fichiers `src/**/*.test.ts` tournent sous `bun test` (319 tests, 33 fichiers, cf. §2),
zéro test de composant `.tsx`, et son ADR maisonnee 0009 (« Stratégie de test ») fige ce choix. Son Playwright joue
**déjà** un projet mobile unique (`devices["iPhone 15"]` forcé en Chromium, `playwright.config.ts`).

Conséquence : les mesures sont scindées en deux volets honnêtes, et tout le rapport doit se lire ainsi :

1. **maisonnee = application réelle de référence** pour les temps de référence (unitaire local, CI GitHub Actions,
   coût d'un projet mobile déjà en production) ;
2. **le template `ts-web` composé** (`scripts/compose.sh ts-web` dans un bac à sable jetable) = banc d'essai du mode
   navigateur Vitest, puisque c'est lui que l'ADR 0003 du template gouverne et qu'aucun projet réel n'applique
   encore ce template avec des composants testés. C'est aussi la limite principale du spike (§11) : la suite du
   template est petite (24 tests), les ratios mesurés ne prouvent pas le comportement à l'échelle d'une vraie app.

L'ADR 0003 du template dit : composants en Vitest + jsdom + Testing Library (`just unit`), parcours réels en
Playwright sur le build de production (hors `just check`). Ce spike teste ce que le mode navigateur changerait à
cette frontière.

## 1. Méthode et environnement

- **Banc à sable** : `/tmp/opencode/spike282/tsweb`, composé par `scripts/compose.sh ts-web` depuis ce dépôt, jamais
  commité ni poussé. Ajouts jetables : un composant sonde `ProbePanel` (label + champ + bouton, CSS with
  `:focus-visible`, cible 44 px), 4 tests « double passe » qui doivent passer des deux côtés, 4 sondes
  mise en page/focus réel, deux configs Vitest miroirs (jsdom / navigateur) et le paquet
  `@vitest/browser-playwright@5.1.2` (recommandé par la doc Vitest, vérifiée via Context7 : `test.browser =
  { enabled, headless, provider: playwright(), instances: [{ browser: "chromium" }] }`). Le nœud de comparaison
  exclut `ProbeLayout.test.tsx` des deux côtés (import `vitest/browser` impossible hors Browser Mode, cf. §6) et
  `http.test.ts` des deux côtés (import `node:http`, cf. §6) : **7 fichiers, 20 tests des deux côtés**.
- **Machine** : VPS Linux x86_64, 4 cœurs, 7 Go RAM, Node 24.17.0, pnpm 11.8.0, Playwright 1.65.1 (Chromium
  préinstallé : `chromium-1255`, 412 Mo). Charge moyenne ≈ 8 pendant les relevés (machine partagée) : les temps
  bruts sont publiés tels quels, les médianes priment sur les moyennes.
- **Protocole** : runs locaux entrelacés jsdom/navigateur (5 + 5, avec et sans couverture), aucun relance
  « jusqu'à vert ». Temps muraux Python (`time.perf_counter`) autour de la commande complète, plus la ligne
  `Duration` de Vitest quand elle est capturée.

## 2. AC-1 — Temps de `just unit`, mesures brutes

### 2.1 Template `ts-web` composé (20 tests, 7 fichiers)

Avec couverture (équivalent `just unit` du template : `vitest run --project unit --coverage`) :

| Run | jsdom (s) | navigateur (s) |
| :--- | ---: | ---: |
| 1 | 8,94 | 9,59 |
| 2 | 7,81 | 6,69 |
| 3 | 7,29 | 9,27 |
| 4 | 9,12 | 7,50 |
| 5 | 6,41 | 7,12 |
| **Médiane** | **7,81** | **7,50** |
| Moyenne | 7,91 | 8,03 |
| Étendue | 6,41 – 9,12 | 6,69 – 9,59 |

Sans couverture (équivalent `just check-changed`, qui lance `vitest run --changed` sans couverture) :

| Run | jsdom mur (s) | jsdom Vitest (s) | navigateur mur (s) | navigateur Vitest (s) |
| :--- | ---: | ---: | ---: | ---: |
| 1 | 5,86 | 5,04 | 6,71 | 4,76 |
| 2 | 7,24 | 6,58 | 8,26 | 6,63 |
| 3 | 7,45 | 6,65 | 8,40 | 5,95 |
| 4 | 7,05 | 6,28 | 6,77 | 4,69 |
| 5 | 5,23 | 4,63 | 4,26 | 2,85 |
| **Médiane** | **7,05** | **6,28** | **6,77** | **5,95** |

Lecture : à cette échelle (20 tests très légers), **aucun écart mesurable** entre jsdom et navigateur — démarrage
Node/Vite et instrumentation de couverture dominent, le lancement Chromium headless est absorbé. Ce résultat ne
prouve **pas** la parité à grande échelle : le coût du mode navigateur croît avec le nombre de fichiers (pages
navigateur, sérialisation), celui de jsdom avec le nombre de workers. Les deux médianes se recouvrent largement
(étendues quasi identiques), la machine étant en outre chargée pendant les relevés.

### 2.2 Application réelle : `maisonnee`, `bun test` (319 tests, 33 fichiers, local)

| Run | Mur (s) |
| :--- | ---: |
| 1 | 16,98 |
| 2 | 14,85 |
| 3 | 13,69 |
| 4 | 13,07 |
| 5 | 15,31 |
| **Médiane** | **14,85** |

`maisonnee` n'a pas de recette `just unit` équivalente au template : son `bun run check` inclut ces 319 tests.
C'est le temps de référence « application réelle » du ticket, pas une mesure jsdom.

### 2.3 GitHub Actions (≥ 5 runs) : jobs `check` et `e2e` de `maisonnee`

Durée de job (installations comprises), 8 derniers runs CI terminés avec succès, relevés via l'API GitHub
(`repos/Aubi0ne/maisonnee/actions/runs/<id>/jobs`) :

| Run id | Job `check` (s) | Job `e2e` (s) |
| :--- | ---: | ---: |
| 47706045555 | 22 | 119 |
| 47705762298 | 17 | 124 |
| 47586091178 | 18 | 123 |
| 47585496669 | 18 | 83 |
| 47446661177 | 27 | 144 |
| 47446118758 | 19 | 151 |
| 47445706915 | 24 | 143 |
| 47445425216 | 23 | 149 |
| **Médiane** | **20,5** | **133,5** |

**Limite assumée (AC-1 partiellement non satisfaisable sans push)** : aucun run GitHub Actions *en mode navigateur*
n'a pu être mesuré, car le banc à sable n'existe sur aucune forge et le ticket interdit de pousser. Le coût CI du
mode navigateur se déduit alors de deux faits mesurés ailleurs : (1) le job `e2e` de maisonnee paie déjà un
Chromium mis en cache (`actions/cache` sur `~/.cache/ms-playwright`, installation `--with-deps` au cache-miss) ;
(2) le template `ts-web` paie déjà la même installation dans `just ci-setup`
(`playwright install --with-deps chromium` dès que `e2e/` existe). **En CI, le navigateur du mode Vitest est donc
un coût déjà payé par Playwright** — à condition de le jouer dans le palier qui l'installe déjà (§9). Le coût
nouveau est **local** : `just unit`/`just check` exigeraient un Chromium installé sur la machine de développement
(≈ 412 Mo pour `chromium-1255`), là où jsdom n'en demande aucun. C'est la contrainte DX réelle du mode navigateur,
et la raison du montage hybride proposé.

### 2.4 Stabilité

- Mode navigateur : 5/5 runs avec couverture + 5/5 sans couverture verts (20/20 tests à chaque fois), 4/4 sondes
  mise en page vertes au premier essai, plus ~17 exécutions de suite pilotées par Stryker (§4), zéro échec, zéro
  retry (`retry: 0` du template respecté). Aucun flaky observé sur cet échantillon (petit).
- jsdom : 5/5 + 5/5 verts sur la suite comparable ; les 3 sondes équivalentes jsdom échouent de façon
  **déterministe** (§3), ce qui est le comportement attendu, pas une instabilité.

## 3. Ce que jsdom ne peut pas prouver, ce que le navigateur prouve (sondes)

Même composant (`ProbePanel`), mêmes intentions. Côté jsdom, un fichier équivalent sans import `vitest/browser`
(Tab simulé par événement clavier, focus programmatique) — **3 échecs déterministes** :

```text
FAIL ProbeLayoutJsdom > Tab (événement simulé) atteint le champ puis le bouton
  AssertionError: expected document.activeElement to be the input (Tab n'a rien déplacé)
FAIL ProbeLayoutJsdom > le bouton a une boîte de mise en page non nulle (≥ 44 px de haut)
  AssertionError: expected 0 to be greater than 0   (getBoundingClientRect().width === 0 en jsdom)
FAIL ProbeLayoutJsdom > :focus-visible dessine un contour après focus()
  AssertionError: expected 'auto' to be 'solid'     (outlineStyle calculé 'auto', CSS non appliquée)
```

Côté navigateur (Chromium headless, `@vitest/browser-playwright`) — **4/4 verts** :

| Sonde | Assertion | Règle visée |
| :--- | :--- | :--- |
| `userEvent.tab()` ×2 | `document.activeElement` = champ, puis bouton | UI-02/UI-03 (ordre de tabulation), UI-11 |
| `getBoundingClientRect()` | largeur > 0, hauteur ≥ 44 px | SC 2.5.8 cible minimale (ADR 0005 du template), UI-13 |
| Tab clavier puis `getComputedStyle` | `outlineStyle === "solid"`, largeur > 0 | **UI-01 focus visible** (`:focus-visible` réel, pas `:focus`) |
| `page.viewport(320, 600)` | `documentElement.scrollWidth ≤ 320` | **UI-06 reflow** à 320 px sans build de production |

Tests qui deviennent possibles en composant (aujourd'hui uniquement prouvables en e2e sur build, donc lents et
tardifs) : piège de focus d'un dialogue et restitution au déclencheur (UI-02), ordre de tabulation et roving
`tabindex` (UI-03), boîte de mise en page des cibles avant axe (SC 2.5.8), débordement horizontal à 320 px
(UI-06), visibilité d'un élément dans le viewport (`expect.element(...).toBeInViewport()` de l'API navigateur
Vitest), tap réel via `userEvent` du provider. **Non vérifié dans ce spike** : `forced-colors` (UI-07) en mode
navigateur Vitest — l'émulation devrait passer par la page Playwright du provider, non exposée proprement par
l'API testée ; UI-07 reste prouvé en e2e Playwright (`emulateMedia`), comme aujourd'hui. À trancher dans le
ticket d'implémentation (§10, T2).

## 4. AC-1 (suite) — Couverture et mutation (Stryker)

### 4.1 Couverture (v8, mêmes exclusions des deux côtés, 5 runs)

| | jsdom | navigateur | Δ |
| :--- | ---: | ---: | ---: |
| Lignes | 69,76 % | 69,56 % | −0,20 pt |
| Branches | 57,14 % | 57,14 % | 0 |
| Fonctions | 72,22 % | 72,22 % | 0 |
| Instructions | 67,30 % | 66,66 % | −0,64 pt |

Identique à chaque run des deux côtés. Le mode navigateur produit bien un rapport v8 exploitable par le ratchet
(`coverage-floor.tsv`), avec un léger écart d'instrumentation (−0,2 pt lignes). Implication mécanique : un projet
composé dont le plancher de couverture a été levé sous jsdom (`just coverage-raise`) peut passer **sous** son
plancher après bascule navigateur sans qu'aucun test ait disparu. Le ticket de migration doit donc prévoir un
relevé de plancher explicite (jamais d'abaissement silencieux : le ratchet refuse la baisse, c'est voulu).

### 4.2 Mutation Stryker (sous-ensemble : `greeting/index.ts`, `lib/format.ts`, `Greeting.tsx`, `ProbePanel.tsx`)

| | jsdom | navigateur |
| :--- | ---: | ---: |
| Score | 94,12 % (16 tués, 1 survivant, 0 erreur) | 94,12 % (16 tués, 1 survivant, 0 erreur) |
| Temps mur | 17,5 s | 19,8 s (+13 %) |
| Tests/mutant (moy.) | 2,59 | 2,18 |

Même survivant des deux côtés (littéral `useState("")` de la sonde, que les deux suites laissent passer). Stryker
fonctionne en mode navigateur avec l'analyse de couverture `perTest` : le runner Vitest du provider sait piloter
Chromium par mutant à coût quasi égal sur ce périmètre. Réserve : le périmètre muté ne contient aucun mutant
« mise en page » — le gain de mutation propre au navigateur (tuer des mutants sur des styles/boîtes) n'est pas
mesuré ici, faute de mutateurs CSS dans StrykerJS ; il passerait par les sondes du §3, pas par le score.

## 5. Frictions mesurées (le coût caché du mode navigateur)

1. **`node:http` inimportable en navigateur.** Le premier run navigateur complet a échoué :
   `Module "node:http" has been externalized for browser compatibility` (`src/modules/directory/tests/http.test.ts`
   du template crée un vrai serveur). Conséquence d'architecture : **la suite ne peut pas migrer en bloc** — les
   tests qui touchent Node (serveurs, `fs`, crypto… hors périmètre DOM) doivent rester en jsdom/node. Le mode
   navigateur est nécessairement un projet **parmi** les projets Vitest, pas un remplacement de `environment`.
2. **`vitest/browser` est importable uniquement en Browser Mode** (erreur explicite en jsdom). Un fichier sonde
   de mise en page ne peut pas cohabiter dans le projet jsdom : le découpage par projet (`*.browser.test.tsx` ou
   `include` dédié) est obligatoire, pas optionnel.
3. **Dépendance nouvelle** : `@vitest/browser-playwright@5.1.2` (même version que Vitest 5.1.2 du template), dont
   le peer `playwright` est résolu via `@playwright/test` déjà présent — à épingler explicitement dans le ticket
   pour ne pas dépendre d'un transitoire. Aucun second navigateur : même Chromium que Playwright e2e.
4. **CSS** : en jsdom avec la config par défaut du template, `probe.css` n'est pas appliquée (d'où
   `outlineStyle: 'auto'`) ; en navigateur, la CSS du composant est celle servie par Vite — réelle, mais pas
   celle du build de production (purge Tailwind, CSS critique). Les sondes navigateur prouvent le composant,
   pas le bundle : l'e2e sur build garde son rôle.

## 6. AC-2 — Projet Playwright mobile : coût et gain mesurés

Contexte corrigé par le §0 : le template ne joue qu'un projet desktop (`devices["Desktop Chrome"]`,
`playwright.config.ts:14`) ; maisonnee ne joue déjà qu'un projet mobile (iPhone 15 → Chromium). Le spike ajoute
au template, dans le bac à sable, un second projet `devices["Pixel 7"]` (descripteur vérifié localement :
Chromium, viewport 412 × 839, `isMobile: true`, `hasTouch: true`) et joue les deux specs du template
(`greeting.spec.ts` + `a11y.spec.ts`, soit 4 tests desktop) dans les deux configurations :

| Run | Desktop seul (s) | Desktop + Pixel 7 (s) |
| :--- | ---: | ---: |
| 1 | 7,0 | 8,5 |
| 2 | 6,5 | 10,0 |
| 3 | 6,3 | 9,7 |
| **Médiane** | **6,5** | **9,7** |
| Tests joués | 4 | 8 |

**+49 % de temps mur pour ×2 tests** : le build Vite du `webServer` est partagé entre projets et les workers
exécutent les projets en parallèle. À l'échelle maisonnee (job `e2e` médian 133,5 s pour 13 specs sur **un**
projet), ajouter un second projet mobile ou desktop se modélise en **×1,5 environ** sur le job (estimation, pas
mesure : le nombre de workers du runner plafonne le parallélisme) — soit ≈ 200 s contre 133,5 s.

Gain, en réalité mesuré sur la mécanique plutôt qu'en promesses : à 412 px CSS, les media queries `max-width`,
le reflow UI-06 et la taille des cibles (SC 2.5.8, déjà bloquante via axe, ADR 0005) sont exercés tels que sur
un téléphone réel, là où le viewport desktop 1280 px ne les déclenche jamais ; le tactile (`hasTouch`) et
l'absence de survol changent les chemins d'interaction. Ce que le projet mobile ne prouve toujours pas : le
rendu iOS/Safari (WebKit non installé, coût d'image non évalué ici) et les performances réelles d'un mobile.

**Proposition bornée** (à arbitrer, §10 T4) : ne pas rejouer les 13 specs maisonnee ×2 projets, mais réserver le
projet mobile aux specs sensibles au viewport — `a11y` (axe + cible), reflow 320 px (UI-06), smoke parcours —
et laisser les parcours fonctionnels complets au desktop. Sur le template, la borne est triviale (2 specs) ; sur
un projet réel, elle fait la différence entre +50 % et +15 % de job e2e.

## 7. Synthèse jsdom vs navigateur

| Dimension | jsdom (aujourd'hui) | Mode navigateur (mesuré) |
| :--- | :--- | :--- |
| Temps `just unit` (20 tests) | médiane 7,81 s avec couverture | médiane 7,50 s — parité sur ce périmètre |
| Focus réel (Tab, `:focus-visible`) | impossible (3/3 sondes rouges en déterministe) | prouvé en composant, sans build ni serveur |
| Mise en page (boîtes, reflow 320 px) | impossible (`width` 0) | prouvé (`page.viewport`, `getBoundingClientRect`) |
| Tests Node (`node:http`…) | oui | **non** — projet jsdom/node à conserver |
| Couverture v8 + ratchet | référence | −0,2 pt lignes (relevé de plancher à prévoir) |
| Stryker | 94,12 %, 17,5 s | 94,12 %, 19,8 s (+13 %) sur le même périmètre |
| CI | aucun navigateur | Chromium déjà installé par `ci-setup` (e2e) : coût marginal nul si joué en `integration` |
| Local | `just check` sans navigateur | Chromium ≈ 412 Mo requis **si** le projet navigateur entre dans `just check`/`just unit` |

## 8. Ce que ce spike ne prouve pas

- Aucun run GitHub Actions en mode navigateur (interdit de pousser depuis le spike) : le coût CI est modélisé
  (§2.3), pas mesuré en forge.
- Suite template de 24 tests : les ratios de temps (§2.1) ne sont pas extrapolables à une suite de composants
  réelle de plusieurs centaines de tests. Le premier projet `ts-web` réel devra re-mesurer avant de figer la
  frontière (voir T5).
- `forced-colors` (UI-07) en mode navigateur Vitest : non vérifié (§3).
- WebKit/Firefox : hors périmètre, Chromium seul (cohérent avec l'existant).
- Le canal « nouveau headless Chrome » (`launchOptions.channel: "chromium"`, doc Vitest) n'a pas été testé ;
  le headless shell par défaut a suffi à toutes les sondes.

## 9. AC-3 — Proposition d'ADR (brouillon, à valider — ne rien appliquer avant arbitrage)

Cible : `templates/stacks/ts-web/docs/adr/0006-tests-composants-navigateur.md`, qui **complète** l'ADR 0003 sans
le superséder (append-only, comme l'ADR 0005 complète la 0004). Texte proposé :

> # Tests de composants : jsdom par défaut, navigateur pour la mise en page et le focus
>
> Complète l'ADR 0003. Les tests de logique pure et les tests touchant Node restent en jsdom/node
> (`just unit`, `just check-changed` inchangés : aucun navigateur requis pour la boucle rapide). Les tests de
> composants qui affirment une propriété de mise en page ou de focus réel — boîte non nulle et taille de cible,
> ordre de tabulation et anneau `:focus-visible`, absence de débordement horizontal à 320 px — vivent dans un
> projet Vitest `browser` distinct (fichiers `*.browser.test.tsx`, provider Playwright/Chromium), joué par
> `just integration` avec les parcours Playwright : la CI y installe déjà Chromium. Les parcours réels restent
> sur le build de production (seul à prouver le bundle). Pourquoi : jsdom ne calcule ni boîte, ni tabulation,
> ni `:focus-visible` (mesuré, spike #282 : 3/3 sondes rouges en jsdom, vertes en navigateur) ; un test Node
> (`node:http`) ne peut pas tourner en navigateur, donc la migration en bloc est impossible ; et exiger
> Chromium dès `just check` casserait la boucle courte locale pour un bénéfice que le palier `integration`
> capture déjà.
>
> Le projet Playwright mobile (`devices["Pixel 7"]`) est borné aux specs sensibles au viewport (a11y, reflow,
> smoke) ; les parcours fonctionnels complets restent sur le projet desktop. Pourquoi : ×2 projets coûte
> ≈ +50 % de temps e2e mesuré, et seul le viewport mobile exerce les media queries et le reflow (UI-06).

Points d'arbitrage ouverts pour l'humain (le spike ne tranche pas) :

- **D1** — le projet `browser` joue-t-il aussi dans `just unit` quand Chromium est présent (bénéfice :
  feedback plus tôt ; coût : `just check` exige un navigateur installé) ou seulement dans `just integration`
  (proposition ci-dessus) ?
- **D2** — périmètre du projet mobile : sous-ensemble viewport (proposition) ou toutes les specs ?
- **D3** — relevé des planchers de couverture après bascule (baisse mesurée −0,20 pt lignes) : procédure
  explicite dans le ticket de migration, jamais d'abaissement du ratchet par la bande.

## 10. AC-3 (suite) — Découpage en tickets proposé (à créer après arbitrage)

| # | Ticket proposé | Périmètre | Dépend de |
| :--- | :--- | :--- | :--- |
| T1 | ADR 0006 du template `ts-web` (§9) + note de renvoi dans l'ADR 0003 | `templates/stacks/ts-web/docs/adr/` | arbitrage D1–D3 |
| T2 | Projet Vitest `browser` dans le template : dépendance `@vitest/browser-playwright` épinglée, config par projet (`*.browser.test.tsx` exclus du projet jsdom), recette `just integration` étendue, canary prouvant qu'une sonde `:focus-visible` rouge échoue, `just check-stacks ts-web` vert | `templates/stacks/ts-web/{package.json,vitest.config.ts,stack.just}`, canaries | T1 |
| T3 | Sondes composants de référence livrées dans le template : tabulation + `:focus-visible` (UI-01), boîte ≥ 44 px (SC 2.5.8), reflow 320 px (UI-06) sur le composant d'exemple ; trancher `forced-colors` (UI-07) en navigateur ou renvoyer explicitement à l'e2e | `templates/stacks/ts-web/src/modules/greeting/tests/`, `docs/agents/ui-rules.md` | T2 |
| T4 | Projet Playwright mobile borné dans le template (`devices["Pixel 7"]`, specs viewport/a11y/smoke), mesure du job avant/après sur un projet réel | `templates/stacks/ts-web/playwright.config.ts`, `e2e/` | T1 (D2) |
| T5 | Re-mesure sur le premier projet réel composé depuis le template (temps `just unit`/`integration`, couverture, Stryker à échelle réelle) ; ajuster D1 si le coût local est confirmé négligeable | projet cible (hors kit) | T2, T3 |
| T6 | Relevé des planchers de couverture des projets composés existants après bascule navigateur (−0,20 pt mesuré), procédure ratchet sans abaissement silencieux | projets composés | T2 |

Hors périmètre confirmé : comparaison d'images pixel par pixel (écartée par l'ADR 0004 du template) ; WebKit ;
migration de maisonnee (qui relève de son ADR 0009 propre, pas de ce template).

## 11. Reproduction (bac à sable jetable, rien de tout ceci n'est livré)

```bash
scripts/compose.sh ts-web /tmp/opencode/spike282/tsweb
cd /tmp/opencode/spike282/tsweb && pnpm install && pnpm add -D @vitest/browser-playwright
# sondes : src/modules/probe/{ProbePanel.tsx,probe.css,tests/{ProbePanel,ProbeLayout}.test.tsx}
node_modules/.bin/vitest run --config vitest.browser-layout.config.ts   # 4/4 verts (navigateur)
node_modules/.bin/vitest run --project unit src/modules/probe/tests/ProbeLayoutJsdom.test.tsx  # 3/3 rouges (jsdom, fichier supprimé après relevé)
node_modules/.bin/vitest run --config vitest.browser.config.ts --coverage  # couverture §4.1
node_modules/.bin/stryker run stryker.spike-browser.config.mjs --mutate src/modules/greeting/index.ts,src/modules/greeting/lib/format.ts,src/modules/greeting/Greeting.tsx,src/modules/probe/ProbePanel.tsx  # §4.2
node_modules/.bin/playwright test --config playwright.mobile.config.ts  # §6 (desktop + Pixel 7)
```

**Preuve /verify attendue par le ticket : ce rapport et ses mesures brutes** — présentes en §2, §3, §4 et §6.
Aucun fichier du template n'a été modifié par ce spike ; `maisonnee` a été lue et ses tests joués en local
(319 tests verts à chaque run, aucun fichier touché).
