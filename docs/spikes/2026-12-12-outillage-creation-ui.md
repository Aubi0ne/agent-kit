# Spike #302 — Outillage de création UI (`ts-web` : composants accessibles, maquette Opus, skill de création)

- **Ticket** : `Aubi0ne/agent-kit#302` (bloquant pour `#296`, `#300` ; consommé par `#298`, `#299`)
- **Date d'investigation** : 2026-12-12
- **Statut** : proposition — **verdict humain requis avant toute implémentation** (hors périmètre du ticket : aucune installation, vendorisation ni modification de template).

## 1. Résumé

- **Composants accessibles (`ts-web`)** : les quatre candidats couvrent `UI-02` (dialogue modal) sans recodage du focus trap ; `UI-03` (widgets composites au clavier) est couvert pour les patterns standards (Tabs, RadioGroup, Menu, Combobox), pas pour les widgets sur mesure (pastille animée, sheet à crans). Mesure sur build Vite de production (Dialogue + Tabs minimaux, gzip, §2.5) : Radix `+12,5 ko`, Base UI `+25,1 ko`, React Aria Components `+41,7 ko` au-dessus d'un socle React nu ; le plafond actuel du template (98 775 o gzip, §2.5) impose de relever le budget sur mesure pour Base UI ou React Aria.
- **Proposition** : épingler **Base UI** (`@base-ui/react`, MIT) dans `ts-web`, consommé uniquement par des wrappers projet dans `src/ui/` — seul candidat déjà prouvé en production dans `maisonnee` sous React Compiler 1.0.0 (preset Babel, §2.4) et dont le modèle non stylé (attributs `data-*`, prop `render`) épouse les tokens du projet sans CSS imposée. Compatibilité sous le chemin **oxc** du template (`compiler: true`, ADR 0006 du template) non prouvée : ticket de suite obligatoire (§7). Proposition d'ADR rédigée en §6, à créer dans le template (`docs/adr/0008-…`) seulement après verdict.
- **Maquette Opus (#299, #300)** : la voie retenue est la **route jetable dans l'app** (`prototype/UI.md`, déjà vendorisé) — capture de la variante gagnante au viewport déclaré, commitée comme référence dans le dossier des maquettes du projet (`mockups/` sous `docs/design/`), déclarée par la carte de fonctionnalité (ligne `référence visuelle :` lue par `featureCardVisual`) et comparée par `verify-ui` (#298) sans diff de pixels (§3.4). Les artifacts de design de Claude sont écartés comme source de vérité (export non reproductible hors dépôt) ; Figma MCP est écarté pour l'instant (serveur distant beta, limites d'usage, egress incompatible Cage, §3.3) ; Penpot MCP (officiel, MPL-2.0, auto-hébergeable) est différé à un besoin design-to-code hors code (§3.3).
- **Skill de création** : le skill `frontend-design` d'Anthropic (Apache-2.0, `LICENSE.txt` dans le dossier du skill, 9 390 o) est **vendorisable au sens d'ADR 0003 mais à écarter comme skill global** : coût de contexte permanent sur les dépôts sans interface (`scripts/link-skills.sh`) et conflit frontal avec « `DESIGN.md` prime sur le goût du modèle » (§4). À adapter : en extraire quelques principes anti-défauts dans `ui-references/consensus-interaction.md`, sans ID `UI-nn`, jamais bloquants.
- **Cage et harnais natif (AC-5)** : les bibliothèques npm épinglées sont compatibles (build seul, aucune télémétrie ni hook runtime ; installation par `ci-setup` dans l'image) ; la maquette Opus en session interactive Claude Code sur l'hôte est hors Cage par construction ; Figma MCP distant est le seul candidat incompatible avec l'egress de la Cage (§5).

---

## 2. Bibliothèque de composants accessibles pour `ts-web` (AC-2)

Référentiel : `UI-02` (focus trap, restitution, Échap — norme WCAG 2.2 hors axe) et `UI-03` (modèle clavier APG : flèches, `Home`/`End`, un seul arrêt de tabulation) de `templates/stacks/ts-web/docs/agents/ui-rules.md`. Le template ne pose aujourd'hui **aucune** dépendance de composants (`react`, `react-dom`, `web-vitals`, `zod` seuls) : ajouter une bibliothèque est une porte à sens unique (dépendance = `STD-043`, rayon `high`).

### 2.1 React Aria Components (`adobe/react-spectrum`)

- **Source primaire** : `https://github.com/adobe/react-spectrum` · **Apache-2.0** · package `react-aria-components@1.23.0` (release `2026-12-02`) · dépôt poussé le `2026-12-12` · 16 133 ★.
- **Couverture UI-02/UI-03 sans recodage** : la plus complète des quatre. `Dialog`/`Modal` (focus trap, restitution, Échap, `aria-modal`) et patterns APG `Tabs`, `ListBox`/`ComboBox`, `Menu`, `RadioGroup`, `Grid` avec roving `tabindex` / `aria-activedescendant`, typeahead et états `aria-selected`/`aria-checked` gérés par la bibliothèque. Aucun recodage du clavier pour les widgets standards.
- **Poids mesuré** : `+41,7 ko` gzip sur Dialogue + Tabs (§2.5) — le plus lourd ; package complet non élagué : 1 476 fichiers, 7,4 Mo déballés.
- **React Compiler (#281)** : signal le plus faible. Issues ouvertes dans le dépôt sur l'incompatibilité du plugin ESLint du compilateur (`RouterProvider` / `useHref`) et des re-rendus en table ; aucune preuve de production mesurée ici, et l'API riche en render props multiplie les surfaces que le compilateur doit analyser.
- **Tokens CSS** : stylable par `className`/`render` props ; les tokens Spectrum sont optionnels. S(intègre aux tokens projet, mais surface d'API la plus large à discipliner.
- **Maintenance** : Adobe Spectrum, actif et très suivi ; mais orienté design system Spectrum + i18n lourde, dont `ts-web` n'a pas le besoin.
- **À reprendre** : rien dans le template par défaut. **À adapter** : seulement si un projet `ts-web` exige i18n/RTL ou des widgets de données complexes (Table, Grid) — décision projet, pas socle. **À écarter comme dépendance par défaut du template** : poids incompatible avec le plafond de bundle (§2.5) sauf relèvement majeur, et écart de besoin (i18n Spectrum) non observé dans les retours `just guardrail-mine`.

### 2.2 Radix UI Primitives (`radix-ui/primitives`, WorkOS)

- **Source primaire** : `https://github.com/radix-ui/primitives` · **MIT** · `@radix-ui/react-dialog@1.1.15`, `@radix-ui/react-tabs@1.1.13` (versions mesurées §2.5) · dépôt poussé le `2026-12-11` (commit `a45c1dfa` : flèches des radio-groups) · 19 778 ★.
- **Couverture UI-02/UI-03 sans recodage** : `Dialog` (Portail, focus trap via `FocusScope`, Échap, `DismissableLayer`) et `Tabs` (roving `tabindex`, flèches, `Home`/`End`, activation auto/manuelle) couvrent les deux règles pour les patterns standards. `AlertDialog`, `Select`, `RadioGroup`, `Menu` suivent le même modèle.
- **Poids mesuré** : `+12,5 ko` gzip sur Dialogue + Tabs — le plus léger, mais au prix d'environ 15 packages par widget pair (`react-dialog` tire `react-portal`, `react-presence`, `react-focus-scope`, `react-dismissable-layer`, etc.) : surface de dépendances la plus fragmentée des quatre.
- **React Compiler (#281)** : aucune incompatibilité documentée relevée (recherche d'issues `react compiler` : que des sujets fermés sans rapport) ; pas de preuve de production sous compilateur dans les dépôts consultés.
- **Tokens CSS** : non stylé (props `asChild`, attributs `data-state`) : classes projet et tokens libres, comme Base UI.
- **Maintenance** : maintenu par WorkOS ; actif (`2026-12-11`) mais cadence plus lente que Base UI sur les sujets récents ; c'est le prédécesseur direct de Base UI (même lignée d'auteurs : Radix → MUI Base UI), ce qui rend le choix entre les deux surtout un choix de continuité et de preuve locale (§2.4).
- **À reprendre** : le modèle d'API (primitives non stylées + wrappers projet) est déjà celui de `maisonnee`, mais avec Base UI. **À écarter comme choix du template** : aucun avantage décisif sur Base UI une fois le précédent `maisonnee` compté, et fragmentation en packages pour un gain de poids (§2.5) qui ne survit pas à une bibliothèque de widgets complète. Alternative crédible si le budget de bundle devient la contrainte dominante (§6).

### 2.3 Base UI (`mui/base-ui`)

- **Source primaire** : `https://github.com/mui/base-ui` · **MIT** · `@base-ui/react@1.9.0` (tag `v1.9.0`, `2026-10-09`) · dépôt poussé le `2026-12-12` · 11 624 ★.
- **Couverture UI-02/UI-03 sans recodage** : `Dialog`/`AlertDialog` (Portail, `initialFocus`/`finalFocus`, Échap, backdrop), `Tabs`, `RadioGroup`, `Menu`, `Select`, `Combobox`, `Switch`, `Checkbox` — les patterns APG requis par UI-02/UI-03 sont présents dans le package (`dialog/`, `alert-dialog/`, `tabs/`, `radio-group/`, `menu/`, `select/` vérifiés dans l'installation `maisonnee@1.9.0`). Le trap et la restitution du focus sont fournis par la bibliothèque ; le geste (glisser, crans) reste du code projet (§2.4).
- **Poids mesuré** : `+25,1 ko` gzip sur Dialogue + Tabs (§2.5) ; package unique tree-shaké par entrée (`@base-ui/react/dialog`, `/tabs`, …) : 3 451 fichiers déballés mais imports à la entrée, contrairement à Radix où chaque widget est un package séparé à épingler.
- **React Compiler (#281)** : preuve de production sous le preset **Babel** (`babel-plugin-react-compiler 1.0.0`) chez `maisonnee` (§2.4) ; issue ouverte `[internal] Adopt react compiler?` dans le dépôt amont — adoption interne non tranchée, d'où l'exigence de preuve sous **oxc** avant adoption dans le template (§6, §7).
- **Tokens CSS** : non stylé (`render` prop, attributs `data-*`) : les classes projet portent les tokens (`bg-*`, `shadow-*`, `duration-(--dur-base)` chez `maisonnee`) ; aucun CSS de bibliothèque à policer au titre du contrôle hors-tokens (#296 AC-2).
- **Maintenance** : MUI (créateurs de Radix, Floating UI, Material UI) ; le plus actif des quatre sur la fenêtre mesurée (push `2026-12-12`, releases rapprochées `v1.7.0` → `v1.9.0`).
- **À reprendre** : la dépendance épinglée consommée par wrappers projet (§6). **À adapter** : les wrappers `Sheet`/`ConfirmDialog` de `maisonnee` comme modèles (pas comme code copié dans le template : le template pose l'index `src/ui/`, #296 AC-3). **À écarter** : l'import direct de la bibliothèque hors `src/ui/` — la règle de frontière appartient au ticket de suite (§7).

### 2.4 Mesure sur application réelle : `maisonnee` (Dialogue modal + widget composite)

`maisonnee` (`~/workspace/maisonnee`, mesuré le 2026-12-12) est l'application réelle du périmètre : React `19.3.1`, `@base-ui/react@1.9.0` (MIT), `babel-plugin-react-compiler@1.0.0` via `reactCompilerPreset()` + `@rolldown/plugin-babel` (`vite.config.ts`), Tailwind 4. La bibliothèque est consommée par **cinq wrappers seulement** dans `src/web/components/ui/` (`Sheet`, `ConfirmDialog`, `Button`, `Switch`, `Avatar`) ; aucun import `@base-ui` hors de ce dossier.

- **UI-02 prouvée sans recoder le trap** : `Sheet.tsx` monte `Dialog.Root/Portal/Backdrop/Popup` (`@base-ui/react/dialog`) avec `keepMounted`, `initialFocus` et fermeture par Échap/fond/« Annuler » ; `e2e/catalogue.spec.ts:25-40` prouve focus piégé (`Tab` reste dans le dialogue), restitution au déclencheur et Échap — **aucun code de trap écrit dans le projet**. `ConfirmDialog.tsx` (`AlertDialog`, focus initial sur « Annuler ») est prouvé de même (`catalogue.spec.ts`, test « le dialogue de confirmation… »). Ce que la bibliothèque ne donne pas : le glisser vers le bas (30 % ou lancer), le cran `medium` → `large` au glisser vers le haut, l'animation ressort — code projet (`motion`, `useDragControls`), et l'alternative clavier du glisser reste à la charge du projet (`UI-13`, défaut observé `maisonnee#73`).
- **UI-03 : limite honnête** : le widget composite de référence, `SegmentedControl.tsx`, est un `radiogroup` **fait main** (roving `tabindex`, flèches avec bouclage, `Home`/`End`, pastille animée `layoutId`), prouvé par `catalogue.spec.ts:156-181`. Base UI fournit `Tabs` et `RadioGroup`, mais la pastille glissante est un choix de design projet qu'aucune bibliothèque ne remplace : UI-03 est couverte « sans recodage » pour les patterns standards, pas pour les widgets signature. La proposition (§6) ne promet donc que la couverture des patterns standards ; les widgets sur mesure gardent leur preuve E2E `UI-nn`.
- **React Compiler** : le chemin Babel est prouvé en production chez `maisonnee` (build + parcours Playwright verts sur le bundle compilé, même exigence que `e2e/react-compiler.spec.ts` du template). Le template `ts-web` compile par oxc (`compiler: true`, ADR 0006) : chemin différent, **non mesuré** pour Base UI — c'est le risque principal de la proposition, borné par un ticket de suite qui rejoue le canari compilateur et l'E2E avant tout relevé de budget.
- **Tokens** : les wrappers n'apportent que des classes du projet sur ses tokens CSS (OKLCH clair/sombre) ; la bibliothèque ne force aucune valeur. Le contrôle hors-tokens (#296 AC-2) n'a donc rien à exempter côté bibliothèque.
- **Tailles installées** (indicatif, non tree-shaké) : `dialog/` 480 ko, `alert-dialog/` 108 ko, `switch/` 148 ko, `avatar/` 168 ko, `button/` 52 ko dans `node_modules/@base-ui/react/` — le poids retenu pour décider est la mesure tree-shakée §2.5, pas ces tailles de package.

### 2.5 Poids : mesure reproductible et budget du template

Mesure du 2026-12-12, projet jetable Vite `8.3.8` + React `19.3.1` en `/tmp`, build de production (`vite build`), un seul widget de chaque sorte (Dialogue modal + Tabs, markup minimal, tree-shaking par entrée). Commandes en annexe.

| Candidat | JS gzip total | Δ vs socle React nu |
| :--- | :--- | :--- |
| Socle nu (React + `<dialog>`/onglets main) | 67,7 ko | — |
| Radix (`dialog@1.1.15` + `tabs@1.1.13`) | 80,2 ko | **+12,5 ko** |
| Base UI (`@1.9.0`) | 92,8 ko | **+25,1 ko** |
| React Aria Components (`@1.23.0`) | 109,4 ko | **+41,7 ko** |

Le template plafonne le JS à **98 775 o gzip** (`templates/stacks/ts-web/scripts/bundle-budget.mjs`, mesuré 96 725 o avec observabilité sur l'exemple, plafond = mesure + 8 ko, « ajusté par une mesure, jamais au jugé »). Conséquence directe : Radix Dialogue+Tabs passe dans le plafond actuel ; Base UI l'exige relevé d'environ 25 ko **sur mesure du projet composé** au ticket d'adoption (la mesure ci-dessus borne l'ordre de grandeur, pas le chiffre du template) ; React Aria l'exige d'environ 42 ko. Le relevé suit la règle existante du script (mesure jointe), il n'est pas un passe-droit.

### 2.6 Le modèle shadcn (code copié dans le projet)

- **Source primaire** : `https://github.com/shadcn-ui/ui` · **MIT** · CLI `shadcn@4.24.1` (`2026-12-04`) · poussé le `2026-12-10` · 130 491 ★. Il n'y a pas de dépendance runtime : la CLI copie des composants source (construits sur Radix) dans le projet ; le projet en devient le mainteneur.
- **Couverture** : celle de Radix (§2.2) **plus** le CSS Tailwind copié avec. Le code copié est du code projet : il entre dans `just check`, le contrôle hors-tokens (#296 AC-2) et les revues — c'est précisément ce que `maisonnee` fait déjà à la main pour ses cinq wrappers, sans registre ni CLI.
- **À reprendre** : le principe « le code des composants vit dans le projet, la bibliothèque ne fournit que les primitives » — déjà incarné par `src/ui/` (#296 AC-3). **À adapter** : rien à brancher dans le template (pas de CLI, pas de registre versionné dans le kit). **À écarter** : l'adoption du registre shadcn comme mécanisme du template — copie massive non épinglée par commit (chaque `add` fige un instantané Tailwind/Radix que le kit devrait maintenir), en tension avec le contrôle hors-tokens et avec l'épingle stricte des dépendances du socle. Le modèle « copié » est gardé comme discipline de wrappers, pas comme outil.

---

## 3. Outil de maquette d'Opus (#299, #300) (AC-3)

Décision humaine du 2026-12-10 : maquettes et prototypes sont faits par Claude Opus, dans son harnais natif (Claude Code). Trois voies comparées sur le critère décisif : **comment la maquette validée devient la référence visuelle d'une carte `docs/features/` lue par `verify-ui` (#298)**, sans capture commitée hors règle.

### 3.1 Route jetable dans l'app (`prototype/UI.md`) — voie retenue

- **Source primaire** : skill `prototype` vendorisé (mattpocock/skills, **MIT**, commit `9169c92c` du `2026-12-08`, `.agents/vendored-skills.json`) ; branche UI : 2–5 variantes structurellement différentes sur la route existante (sous-forme A préférée) ou une route jetable `/prototype/<nom>` (sous-forme B), bascule `?variant=`, barre de contrôle masquée en production, code gagnant fondu dans la vraie page, variantes écartées sur branche jetable avec pointeur dans le ticket/spec.
- **Chaîne vers la référence** : la variante validée est capturée (recette `shots` du projet) aux deux thèmes et au viewport déclaré ; **une seule** capture gagnante est promue sous `docs/design/mockups/<écran>-<thème>.png` (précédent `maisonnee` : `today-light.png`, `task-sheet-light.png`, …) et la carte déclare la ligne lue par le harness (`- référence visuelle : \`docs/design/mockups/…png\`, viewport 390x844` dans `## Pilotage et pièges`, `harness/core.ts:1700-1799`). `verify-ui` (#298) capture le rendu réel au même viewport et compare explicitement à cette référence (`visualProof`, `harness/briefs.ts:260-270`) ; un build vert ne vaut jamais preuve visuelle, et il n'y a pas de diff de pixels (ADR 0004 du template : la capture comparée ne dit pas quelle règle est violée). Les captures `shots` ordinaires restent **non commitées** (attachées à la PR si `shots.publish: "pr-attach"`) : seule la référence gagnante, asset de contrat choisi par un humain, est versionnée — exactement comme un token. La règle « aucune capture commitée » vise les artefacts de run, pas les références de carte, qui sont par construction des fichiers versionnés (`featureCardVisuals` les lit au commit via `git show`).
- **Coût** : 0 dépendance, 0 service ; tourne dans l'app existante du projet neuf (après composition, `/init-project` — #300) ; Opus en Claude Code sur l'hôte voit le navigateur, DeepSeek (texte seul) n'a rien à lancer.

### 3.2 Artifacts de design de Claude et leurs design systems — écartés comme source de vérité

Les artifacts Claude (pages autonomes + design systems exportables, écosystème tiers visible sur GitHub : exports de design systems en dossiers/zips) produisent une maquette convaincante hors dépôt. **À écarter comme référence** : l'export n'est ni reproductible ni épinglé dans le dépôt (pas de commit, pas de licence claire côté export tiers), la capture gagnante ne peut pas être rejouée par la recette `shots`, et le lien carte → référence exigerait de committer un PNG sans source. **À adapter** : usage interactif humain ponctuel (montrer une direction en session), jamais maillon de la chaîne `verify-ui`.

### 3.3 Outils de design par MCP (Figma, Penpot)

- **Figma MCP** — source primaire : guide officiel `figma/mcp-server-guide` (poussé le `2026-12-11`, **sans `LICENSE`** au sens dépôt ; conditions : Figma Developer Terms). Serveur **distant** `https://mcp.figma.com/mcp` (HTTP), **beta** : lecture de designs sous limites (Starter/View : 6 appels/mois ; sièges Dev/Full : limites par minute façon REST Tier 1), écriture sur le canvas annoncée « bientôt payante à l'usage ». **À écarter pour l'instant** : (1) egress HTTPS vers un tiers dans un workflow dont les preuves doivent être rejouables hors ligne dans la Cage (§5) ; (2) la source de vérité sort du dépôt (fichier Figma propriétaire) — la référence de carte devrait être un export PNG figé dont la provenance n'est pas vérifiable ; (3) les limites rendent la passe non déterministe (une maquette peut devenir inaccessible en cours de ticket). Réversible : si l'équipe adopte Figma pour d'autres raisons, le MCP devient un outil interactif de session, toujours hors chaîne de preuve.
- **Penpot MCP** — source primaire : `penpot/penpot-mcp` (MPL-2.0, archivé le `2026-02-03`, intégré au dépôt principal `penpot/penpot` sous `mcp/` ; dépôt principal poussé le `2026-12-12`). Serveur MCP officiel + plugin Penpot connecté par WebSocket ; Penpot est auto-hébergeable (open source), donc pas d'egress tiers obligatoire. **À adapter plus tard, à écarter aujourd'hui** : c'est un service supplémentaire à opérer (hébergement Penpot + plugin navigateur) pour un bénéfice que la route jetable (§3.1) donne déjà dans le dépôt ; il ne devient pertinent que si un besoin design-to-code hors code apparaît (designers externes sur Penpot). Si ce jour vient : MPL-2.0 est compatible avec un usage interne non redistribué, et le serveur peut tourner sur la machine de session (hôte), jamais dans la Cage.
- **Storybook / comparaison au pixel** (hors périmètre, mentionné seulement s'ils changent une conclusion) : ni l'un ni l'autre ne change les verdicts — Storybook ajouterait un runtime de catalogue là où les captures `shots` + référence de carte suffisent, et le diff de pixels est déjà écarté (ADR 0004 du template).

### 3.4 Critère décisif : de la maquette à la référence de carte

La chaîne retenue, sans capture commitée hors règle :

1. Opus (Claude Code, hôte) génère 2–3 variantes jetables (`prototype/UI.md`, branche jetable, pointeur dans le ticket).
2. L'humain choisit ; la recette `shots` du projet capture la variante gagnante fondue dans la vraie page, clair + sombre, au viewport de la carte.
3. Ces captures deviennent des **références versionnées** (`docs/design/mockups/…`), sur le précédent `maisonnee` ; la carte `docs/features/<capacité>.md` les déclare (`référence visuelle :`, `## Pilotage et pièges`) et `just features` les exige présentes (carte sans preuve exécutable refusée).
4. Au run, `verify-ui` (#298) produit une capture fraîche au même viewport dans le dossier de preuves et la compare **explicitement** à la référence ; écart inexpliqué ⇒ « Non prouvé ». Aucune capture de run n'est committée ; seule la référence de contrat l'est, par PR ordinaire relue.

C'est le seul des trois outils qui boucle la chaîne avec des artefacts versionnés et rejouables dans le dépôt.

---

## 4. Skill de création pour Opus (AC-4)

- **Source primaire** : `anthropics/skills`, skill `skills/frontend-design/SKILL.md` (9 390 o mesurés via l'API GitHub le 2026-12-12 ; dépôt poussé le `2026-12-04`, 207 404 ★). **Licence** : pas de `LICENSE` à la racine du dépôt (`licenseInfo: null`) ; le skill porte `license: Complete terms in LICENSE.txt` et son dossier contient un `LICENSE.txt` **Apache-2.0** complet. **Vendorisable au sens d'ADR 0003 ?** Techniquement oui (licence présente dans le dossier, commit épinglable, diff relu) ; pratiquement non comme skill global, pour deux raisons ci-dessous. À noter : le `README.md` amont qualifie ces skills de « demonstration and educational purposes only » — un vendeur ne devrait pas en faire une dépendance du socle sans relecture complète, ce qu'ADR 0003 exige de toute façon.
- **Contenu** : directives de goût (« design lead… distinctive point of view », plan de tokens en 4–6 hex, anti-défauts IA listés — fond crème `#F4F1EA`, eyebrow en capitales, cartes SaaS identiques, etc.), deux passes plan/revue, puis code. La clause clé : *« Where the brief pins down a visual direction, follow it exactly — the brief's own words always win »*.
- **Conflit avec « `DESIGN.md` prime sur le goût du modèle »** : le skill est écrit pour un brief libre ; chez nous le brief visuel **est** `DESIGN.md` + tokens. Appliqué tel quel en « design lead » autonome, il pousse l'inverse de la règle `DR-5` (violation d'une règle nommée de `DESIGN.md`) et de la passe #102 (« ne jamais substituer le goût du modèle au contrat projet »). Le conflit se résout hiérarchiquement si le skill est un jour utilisé en interactif (`DESIGN.md` > brief de session > skill), mais un skill global `model-invoked` ne porte pas cette hiérarchie dans son déclenchement.
- **Coût en contexte** : `scripts/link-skills.sh` lie **tous** les skills de `.agents/skills/` dans toutes les sessions (backend et CLI inclus) : 9,4 ko de description + corps chargés sur des dépôts sans interface — exactement le coût permanent écarté par le spike #102 pour les skills UI. Même « vendorisé mais désactivé », il n'apporte rien en autonome (`disable-model-invocation` = humain seul).
- **À reprendre** : la liste des défauts IA reconnaissables. **À adapter** : 3–4 items concrets vers `docs/agents/ui-references/consensus-interaction.md` (déjà la destination des thèmes de consensus sans écart, sans ID `UI-nn`, jamais bloquants) — ticket de suite §7, sans vendoriser le skill. **À écarter** : le vendoring du skill `frontend-design` dans `.agents/skills/` comme skill global du kit, et toute invocation autonome en Cage (Opus y vérifie, il n'y crée pas : la création se fait en session interactive sur l'hôte, §5).

---

## 5. Compatibilité Cage et harnais natif (AC-5)

Rappel du cadre : Cage sans privilèges, **réseau `none`** + proxy d'egress allowlist coupé pendant le gate, aucun hook ni télémétrie hors approbation (ADR 0019) ; chaque modèle tourne dans son harnais natif (Claude → Claude Code, #293 fermé ; egress Claude en Cage = #294 ouvert). Opus crée et vérifie ; DeepSeek implémente (texte seul).

| Candidat retenu | Cage (ADR 0019) | Harnais natif |
| :--- | :--- | :--- |
| **Base UI épinglé** (§6) | Installation dev par `ci-setup`/pnpm dans l'image (pas de réseau au run) ; aucun appel réseau, hook ni télémétrie au runtime ; le build `vite build` est local. Compatible. | Aucun lien harnais : DeepSeek comme Opus consomment les wrappers `src/ui/` en texte. |
| **Route jetable `prototype/UI.md`** | La recette `shots` qui capture la variante tourne en Cage comme aujourd'hui (déterministe) ; la génération des variantes se fait en session interactive sur l'hôte, hors Cage. Compatible. | Opus en Claude Code (natif) pilote le prototype ; rien à installer côté Cage. |
| `frontend-design` adapté en référence (§4) | Fichier texte inerte ; aucun réseau. Compatible, mais **non invoqué en autonome** (pas de skill global). | Usage interactif Claude Code seulement, subordonné à `DESIGN.md`. |
| Figma MCP distant (§3.3) | **Incompatible** : egress HTTPS `mcp.figma.com` hors allowlist, beta et limites non déterministes ; source de vérité hors dépôt. Écarté aussi pour cette raison. | Plugin Claude Code existant, mais hors chaîne de preuve. |
| Penpot MCP (§3.3) | Serveur sur hôte/LAN seulement ; jamais dans la Cage. Différé. | Session hôte uniquement. |

---

## 6. Proposition d'ADR de stack `ts-web` (à créer après verdict)

Texte proposé pour `templates/stacks/ts-web/docs/adr/0008-composants-accessibles-base-ui.md` — **non créé** dans ce spike (hors périmètre : aucune modification de template avant verdict humain ; le numéro 0008 est le prochain libre après 0007 observabilité).

> # Composants accessibles : Base UI épinglé, wrappers projet dans `src/ui/`
>
> Le profil épingle `@base-ui/react` (MIT, version exacte) en dépendance. La bibliothèque fournit les primitives accessibles (Dialogue, Tabs, RadioGroup, Menu, Select, Switch…) avec focus trap, restitution du focus, Échap et clavier APG ; elle n'impose ni CSS ni valeurs : le style vient des classes du projet sur ses tokens. Consommation uniquement par des wrappers dans `src/ui/` (index nom → rôle, #296) ; les modules n'importent pas la bibliothèque directement. Les widgets signature (pastille animée, sheet à crans) restent du code projet prouvé par les `UI-nn`, la bibliothèque ne couvre que les patterns standards.
>
> Pourquoi Base UI et pas Radix, React Aria ou shadcn : mesuré le 2026-12-12 (Dialogue + Tabs tree-shakés, gzip) — Radix +12,5 ko en ~15 packages, Base UI +25,1 ko en un package, React Aria +41,7 ko ; Base UI est le seul déjà prouvé en production dans `maisonnee` sous React Compiler 1.0.0 (preset Babel), avec les cinq wrappers du design system. Le modèle shadcn (code copié) est déjà notre discipline de wrappers, sans son registre.
>
> Risque assumé : compatibilité sous React Compiler **oxc** du template (`compiler: true`, ADR 0006) non prouvée à la date de cette ADR — l'adoption est conditionnée à la preuve du ticket de suite (canari compilateur + E2E verts sur le bundle oxc) ; le preset Babel reste le repli documenté. Le plafond de bundle (`scripts/bundle-budget.mjs`) est relevé sur la mesure du projet composé, jamais au jugé.
>
> Conséquences : dépendance épinglée à réexaminer à chaque bump (majeurs lus dans les changelogs, un commit par major) ; `just check-stacks ts-web` et le retrofit rejoués ; la règle de frontière (imports bibliothèque réservés à `src/ui/`) est portée par dependency-cruiser avec canari.

---

## 7. Conséquences sur #296, #299, #300 et tickets de suite (AC-6)

### 7.1 #296 — recette `shots`, tokens exécutables, index `src/ui/` (bloqué par #302)

- **AC-2** : préciser que le contrôle hors-tokens ne police **que les classes du projet** — la bibliothèque retenue (§2.3) est non stylée, il n'y a donc aucune exemption à écrire ; si le verdict retenait React Aria ou shadcn, l'AC devrait lister leurs classes internes exemptées (raison de plus de trancher avant #296).
- **AC-3** : l'index `src/ui/` liste des **wrappers** (nom → rôle → primitive sous-jacente) ; ajouter à l'AC la règle « la bibliothèque de composants n'est importée que depuis `src/ui/` », portée par dependency-cruiser (même ticket, canari dans `just check`).

### 7.2 #299 — écrans et états dans les specs, maquette en référence visuelle

- **AC-2** : écrire la convention de chemin §3.4 (`docs/design/mockups/<écran>-<thème>.png` + ligne `- référence visuelle : \`…\`, viewport …` dans `## Pilotage et pièges`) comme format exigé de la variante retenue capturée ; sans ce format, `verify-ui` (#298) ne peut pas lire la référence (`featureCardVisual`).
- **AC-4** : la carte fixture doit inclure la ligne de référence et le fichier présent (c'est le format déjà lu) — test à nommer dans l'AC, pas seulement `just features` vert.

### 7.3 #300 — direction visuelle sur prototypes avant `DESIGN.md` (bloqué par #296 et #302)

- **AC-1** : les 2–3 directions sont construites **avec les wrappers `src/ui/`** du projet neuf (sinon `DR-4` bloque dès la première passe) ; le ticket dépend de #296 pour l'existence de `src/ui/` et de la bibliothèque (§6).
- **AC-2** : la direction choisie remplit `DESIGN.md` + `tokens.css` **et** sa capture devient la référence `mockups/` de la carte concernée (§3.4) ; les variantes écartées partent sur la branche jetable avec pointeur (déjà dans l'AC).

### 7.4 Tickets de suite proposés (non créés)

1. `feat(ts-web): ADR 0008 — Base UI épinglé, wrappers src/ui/ et preuve React Compiler oxc` : créer le fichier ADR §6, épingler la dépendance, relever le budget sur mesure du projet composé, prouver le bundle compilé (canari type `e2e/react-compiler.spec.ts`) ; `just check-stacks ts-web` + retrofit verts.
2. `feat(ts-web): wrappers UI-02/UI-03 dans src/ui/ (Dialogue, Tabs/RadioGroup)` : wrappers minimaux sur la bibliothèque, règle de frontière dependency-cruiser (imports réservés à `src/ui/`), E2E focus trap/flèches rejouant les motifs `maisonnee/e2e/catalogue.spec.ts`.
3. `docs(specs): convention capture de référence → carte docs/features/ (mockups/)` : graver §3.4 dans `docs/agents/specs.md` (kit + `project-base`) et le gabarit de carte ; requis par #299/#300.
4. `docs(ts-web): défauts IA de frontend-design vers consensus-interaction` : adapter 3–4 principes (§4) sans vendoriser le skill ; aucun ID `UI-nn`, `just check-guardrails` vert.
5. (Gelée, conditionnelle) `spike: Penpot MCP auto-hébergé si besoin design-to-code hors code` : à n'ouvrir que si un projet impose des designers externes sur Penpot ; Figma MCP non rouvert sans changement des conditions §3.3.

---

## Annexe — mesures reproductibles (2026-12-12)

Poids (§2.5), projet jetable hors dépôt (React `19.3.1`, Vite `8.3.8`, plugin React `6.3.0`) :

```bash
npm install react@19.3.1 react-dom@19.3.1 vite@8.3.8 @vitejs/plugin-react@6.3.0
npm install @base-ui/react@1.9.0        # ou @radix-ui/react-dialog@1.1.15 @radix-ui/react-tabs@1.1.13
                                          # ou react-aria-components@1.23.0
npx vite build   # entrée unique : Dialogue modal + Tabs minimaux
# dist/assets/*.js : gzip mesuré — 92,8 ko (Base UI) / 80,2 ko (Radix) / 109,4 ko (React Aria)
# socle nu (<dialog> + onglets main) : 67,7 ko gzip
```

Tailles `node_modules` et versions vérifiées par `npm view <pkg> dist.unpackedSize version license`. Preuves `maisonnee` : `src/web/components/ui/Sheet.tsx`, `ConfirmDialog.tsx`, `SegmentedControl.tsx` ; `e2e/catalogue.spec.ts:25-40,156-181` ; `vite.config.ts` (`reactCompilerPreset()`) ; `package.json` (`@base-ui/react 1.9.0`, `babel-plugin-react-compiler 1.0.0`). Sources datées : API GitHub (`gh repo view`, `gh api …/releases`, `…/tags`, `…/contents`) consultée le 2026-12-12 pour chaque dépôt cité.
