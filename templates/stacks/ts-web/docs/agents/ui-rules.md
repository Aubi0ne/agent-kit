# Règles UI/UX de la stack `ts-web` (`UI-01`…`UI-13`)

Contrat UI/UX des projets `ts-web`, pointé par `AGENTS.md#pointeurs`. Il ne remplace pas ce que
`axe`/`jsx-a11y` vérifient déjà (#144), les choix de design (`docs/design/DESIGN.md`, #147, quand il est
posé) ni les budgets de performance (#145). Il garde les **normes WCAG 2.2 qu'axe ne voit pas** et les
**écarts observés** qui justifient une règle. Chaque règle a une autorité, une preuve rejouable et ses
pièges. Un thème de consensus sans écart observé n'entre pas ici : il va dans
`docs/agents/ui-references/consensus-interaction.md` (budget 120 lignes), sans ID `UI-nn`, et ne peut
pas produire de `blocker`. Aucun texte des sources n'est recopié (pas de vendoring).

## Sévérité (rôle `review`)

- `blocker` : violation démontrée d'une règle d'autorité **norme hors axe** ou **mesure navigateur** ;
  le finding cite `UI-nn` et la preuve.
- `warning` au plus : règle d'autorité **consensus de métier**, preuve `jugement`, ou écart non
  démontrable. Une règle à preuve `jugement` ne bloque jamais.
- Un `UI-nn` absent de ce fichier, ou sans preuve rejouable, n'est jamais bloquant.

## Deux niveaux de preuve

1. **Durable** : test `@playwright/test` dans `e2e/` (CI, `just integration` / `just prove`) — la preuve
   qui reste ; un correctif de bug suit `just prove` (rouge sur la base, vert sur HEAD).
2. **Sonde `/verify`** : `npx --no-install playwright cli` (fourni par `@playwright/test` ≥ 1.59,
   épinglé en `1.65.1` dans `ts-web`, aucune dépendance), lancé depuis `$VERIFY_ARTIFACTS_DIR` pour
   ne pas créer `.playwright-cli/` dans le worktree : navigation (`press Tab`, `press Escape`,
   `press ArrowRight`), viewport (`resize`), réseau (`route`, `unroute`, `network-state-set offline`),
   émulation média native (`set-forced-colors active`, `set-reduced-motion reduce`,
   `set-color-scheme dark`, et `clear-*` pour restaurer), et `run-code` / `eval` en secours pour le
   reste (zoom texte 200 %, inspection `getAnimations()` ou `scrollWidth`).

Motifs de référence : `maisonnee/e2e/catalogue.spec.ts:25-40,51-58` (focus trap, Échap et restitution),
`:134` (`aria-live`), `:156-181` (roving `tabindex`). Le protocole A/B non exécuté, hors périmètre #146,
est dans `docs/agents/ui-references/ab-witness.md` : il ne justifie aucune règle de ce fichier.

## Sources primaires

| Id | Source | Version / commit | Usage |
| :--- | :--- | :--- | :--- |
| S1 | [W3C WCAG 2.2](https://www.w3.org/TR/WCAG22/) | Recommendation 2023-10-05 | Norme ; SC cités par règle |
| S2 | [W3C WAI-ARIA APG](https://www.w3.org/WAI/ARIA/apg/patterns/) | édition 2026-12-06 | Dialog, Menu, Tabs, Combobox, Grid, Radio Group |
| S3 | [Apple WWDC 2018 — Designing Fluid Interfaces](https://developer.apple.com/videos/play/wwdc2018/803/) | session 803 | Réduire le mouvement ; référence pour l'interaction |
| S4 | [Vercel Web Interface Guidelines](https://github.com/vercel-labs/web-interface-guidelines/blob/434b7f91/command.md) | `434b7f91`, MIT | Focus, formulaires, motion, navigation ; filtré (ni Title Case, `&`, APCA, `maximum-scale=1`, Next.js, `nuqs`) |
| S5 | [Rauno Freiberg — Invisible Details of Interaction Design](https://rauno.me/craft/interaction-design) | 2023 | Référence pour `consensus-interaction.md` |
| S6 | [Emil Kowalski — Great Animations](https://emilkowal.ski/ui/great-animations) et [The Easing Blueprint](https://animations.dev/learn/animation-theory/the-easing-blueprint) | 2024 | Durées et courbes ; référence pour `consensus-interaction.md` |
| S7 | [NN/g — 10 Usability Heuristics](https://www.nngroup.com/articles/ten-usability-heuristics/), [Error-Message Guidelines](https://www.nngroup.com/articles/error-message-guidelines/), [Infinite Scrolling](https://www.nngroup.com/articles/infinite-scrolling-tips/) | 1994–2023 | H1, H3, H5, H9 ; erreurs ; scroll infini |
| S8 | [W3C CSS Color Adjust 1 — `forced-colors`](https://www.w3.org/TR/css-color-adjust-1/#forced-colors-mode) | Candidate Recommendation | Contraste forcé |

## Écarts observés

| Écart | Preuve | Règles |
| :--- | :--- | :--- |
| Focus clavier potentiellement masqué par `LargeTitle` collant (`pointer-events-none`) et `TabBar` fixe ; hors axe (`ADR 0005`). | `maisonnee#74` (`LargeTitle.tsx:48-54`) | UI-01 |
| Focus trap, restitution du focus, `Échap` sur sélecteur imbriqué, `aria-live` et roving `tabindex` prouvés par assertions E2E dédiées hors axe. | `maisonnee/e2e/catalogue.spec.ts:25-40,51-58,134,156-181`, `e2e/task-form.spec.ts:200-239` ; #144 | UI-02, UI-03, UI-11 |
| Angle mort documenté sur `bypass` (passe avec `<main>` seul), `1.4.1` (seul `link-in-text-block` est vérifié) et placeholders en `--label-3` (2,78:1) + persistance du label. | `maisonnee#69` (`Badge.tsx:10-11,19-28`, `TextField.tsx:55,69-76`, `TimeZonePicker.tsx:108,124`, `TaskFormSheet.tsx:273`) | UI-04, UI-05, UI-12 |
| Débordement horizontal et écrasement du champ titre sur `EmojiPicker` en mobile étroit ; `ADR 0005` (#144) ne bloque que `meta-viewport`. | `maisonnee/e2e/task-form.spec.ts:200-215`, `e2e/catalogue.spec.ts:228-237` | UI-06 |
| Composants `maisonnee` fondés sur `bg-*` et `ring-*` (`box-shadow`) sans `border` ni règle `forced-colors` dans `app.css`. | `maisonnee` `Switch.tsx:24-25`, `TextField.tsx:55`, `Button.tsx:9-14` ; S8 | UI-07 |
| Translation conservée sur `Switch` sous `reduce`, animations JS de Motion invisibles à `getAnimations()`, et shimmer `infinite` ; ni 2.2.2 ni 2.3.3 couverts par axe. | `maisonnee#72` (`Switch.tsx:24-25`, `app.css:110-131`) | UI-08 |
| Reviews `maisonnee` : tâche absente en squelette, erreur sans « Réessayer », refus serveur générique, `fetch` rejeté bloquant le bouton, sheet fermée perdant la saisie. | `maisonnee` `f80b962` (`e2e/task-form.spec.ts:154,164,176`), `18b7330`, `245a12f`, `427a984` | UI-09, UI-10 |
| Passage d'une `Sheet` au cran `large` uniquement au glisser (`<div onPointerDown>`), sans bouton ni clavier ; hors axe (`ADR 0005`). | `maisonnee#73` (`Sheet.tsx:71,83-89,130-157`) | UI-13 |
| Thèmes de consensus sans écart observé (rollback optimiste, animation/easing, touch, undo, collage/auth SC 3.3.8, liens/URL/retour, infinite scroll, double envoi) : déplacés en référence, sans ID `UI-nn`. | `docs/agents/ui-references/consensus-interaction.md` ; #92 ; #104 | — |

## Règles

### UI-01 — Focus visible et jamais masqué
**Autorité** : norme hors axe — WCAG 2.2 SC 2.4.7 (AA), 2.4.11 (AA). **Sévérité max** : `blocker`.
**Preuve** : e2e — `Tab` sur chaque contrôle, anneau `:focus-visible` visible, et comparaison
géométrique (`getBoundingClientRect()`) de l'élément focalisé aux barres `sticky`/`fixed` et overlays :
jamais **entièrement** recouvert (SC 2.4.11 AA ; zéro recouvrement partiel = SC 2.4.12 AAA, hors cible) ;
sonde `/verify` `press Tab` puis `screenshot` / `eval`.
**Règle** : jamais `outline: none` sans remplacement `:focus-visible` ; dégager le focus au scroll
(`scroll-padding-*` / `scroll-margin-*`).
**Pièges** : `:focus` au lieu de `:focus-visible`, `overflow: hidden` qui rogne l'anneau, en-tête
collant en `pointer-events: none` qui trompe `document.elementFromPoint` (`maisonnee#74`).
**Écart** : `maisonnee#74` (`LargeTitle.tsx:48-54` collant + `TabBar` fixe peuvent masquer le focus ; hors axe, `ADR 0005`). **Sources** : S1, S4 §Focus States.

### UI-02 — Dialogue modal : focus trap, restitution, Échap
**Autorité** : norme hors axe — WCAG 2.2 SC 2.1.2 (A), 2.4.3 (A) ; APG Dialog. **Sévérité max** : `blocker`.
**Preuve** : e2e — `Tab`/`Shift+Tab` restent dans le dialogue, `Échap` ferme (un seul niveau si empilé),
focus rendu au déclencheur, nom accessible et modalité (`aria-modal="true"` ou `<dialog>` via
`showModal()`) ; sonde `/verify` `press Tab` puis `press Escape`.
**Règle** : piège et restitue le focus, focus initial utile, arrière-plan ni tabbable ni cliquable (`inert` ou équivalent).
**Pièges** : focus qui s'échappe dans la page, fermeture par fond qui perd le focus, `Échap` dans un
popover imbriqué qui ferme aussi la modale parente.
**Écart** : `maisonnee/e2e/catalogue.spec.ts:25-40,51-58` et `e2e/task-form.spec.ts:200-239` (focus trap, restitution et `Échap` sur sélecteur imbriqué ; hors axe, #144). **Sources** : S1, S2.

### UI-03 — Widgets composites : modèle clavier APG
**Autorité** : norme hors axe — WCAG 2.2 SC 2.1.1 (A) ; APG Tabs, Menu, Combobox, Grid, Radio Group. **Sévérité max** : `blocker`.
**Preuve** : e2e — flèches, `Home`/`End` (et typeahead pour Menu/Listbox), un seul arrêt de tabulation
(roving `tabindex` ou `aria-activedescendant`), état actif à jour (`aria-selected` ou `aria-checked` selon
le pattern) ; sonde `/verify` `press ArrowRight`, `press Home`, `press End`.
**Règle** : suivre le modèle clavier du pattern APG choisi sans hybride inventé ; un seul arrêt de tabulation par groupe.
**Pièges** : tous les éléments tabbables, flèches qui font défiler la page, `aria-activedescendant` absent ou figé, `aria-selected` utilisé sur un `radiogroup` au lieu d'`aria-checked`.
**Écart** : `maisonnee/e2e/catalogue.spec.ts:156-181` (`SegmentedControl` en `radiogroup` testé aux flèches et roving `tabindex` ; hors axe, #144). **Sources** : S1, S2.

### UI-04 — Lien d'évitement et ordre des landmarks
**Autorité** : norme hors axe — WCAG 2.2 SC 2.4.1 (A). **Sévérité max** : `blocker` lorsqu'un bloc de navigation ou d'en-tête répété précède `<main>`.
**Preuve** : e2e — si un bloc répété précède `<main>`, le premier `Tab` révèle le lien d'évitement,
`Entrée` déplace le focus sur `<main>`, le `Tab` suivant entre dans le contenu (sinon vérifier que `<main>`
est déjà la première région focusable) ; sonde `/verify` `press Tab`, `press Enter`.
**Règle** : soit `<main>` précède la navigation répétée dans le DOM (ex. barre d'onglets en bas), soit un lien d'évitement visible au focus est premier focusable et cible `main` (`tabindex="-1"` si besoin).
**Pièges** : la règle axe `bypass` passe avec un `<main>` seul sans évitement clavier pour les utilisateurs voyants ; lien en `display: none` (jamais focalisable) ; cible sans `tabindex="-1"`.
**Écart** : angle mort documenté dans `maisonnee#69` et #146 (`bypass` passe dès qu'un `<main>` existe, même derrière une navigation répétée). **Sources** : S1 §2.4.1 ; S4 §Accessibility.

### UI-05 — La couleur n'est jamais le seul signal
**Autorité** : norme hors axe — WCAG 2.2 SC 1.4.1 (A). **Sévérité max** : `blocker`.
**Preuve** : e2e + statique — tout état (erreur, succès, retard, sélection) porte un texte, une icône
libellée, une forme ou un soulignement ; vérifier sous contraste forcé ou niveaux de gris ; sonde `/verify`
`set-forced-colors active` puis `screenshot` (`clear-forced-colors` pour restaurer ; `run-code` en secours).
**Règle** : chaque information portée par la couleur est doublée d'un signal non coloré (texte, forme, motif ou icône accessible).
**Pièges** : rouge/vert seuls, bordure colorée sans message ni icône, icône `aria-hidden` sans texte voisin, variante sombre qui change ou efface le sens.
**Écart** : `maisonnee#69` (axe ne vérifie que `link-in-text-block`, pas les pastilles ni les états) ; `maisonnee` `Badge.tsx:10-11,19-28` « jamais une couleur seule », `TextField.tsx:69-76`. **Sources** : S1.

### UI-06 — Texte redimensionnable et reflow
**Autorité** : norme hors axe — WCAG 2.2 SC 1.4.4 (AA), 1.4.10 (AA). **Sévérité max** : `blocker`.
**Preuve** : e2e — deux vérifications **séparées** : (1) reflow à 320 px de large (`scrollWidth <= innerWidth`,
aucun contenu ni fonction perdu, hors contenu bidimensionnel essentiel : tableau de données, carte,
diagramme, barre d'outils — SC 1.4.10) ; (2) texte agrandi à 200 % en largeur standard sans perte ni
rognage (SC 1.4.4). Sonde `/verify` : `resize 320 800` puis `eval "() => document.documentElement.scrollWidth <= window.innerWidth"`, et `resize 1280 800` puis `run-code "async page => { await page.addStyleTag({ content: 'html { font-size: 200% !important; }' }); return page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth); }"`.
**Règle** : unités relatives (`rem`/`em`), retour à la ligne (`min-width: 0` en flex/grid), pas de hauteur fixe sur du texte ; ne pas bloquer le zoom (`maximum-scale=1`, déjà bloqué par `meta-viewport` en CI, #144).
**Pièges** : cumuler 320 px et `font-size: 200%` (équivaut à 800 % de zoom, hors norme), `overflow: hidden` qui masque le texte rogné, cartes/popovers à largeur fixe, `white-space: nowrap`, test desktop seul.
**Écart** : débordement horizontal et écrasement du champ titre observés sur `EmojiPicker` en mobile étroit (`maisonnee/e2e/task-form.spec.ts:200-215`, `e2e/catalogue.spec.ts:228-237`) ; #144 (`ADR 0005`) ne couvre que `meta-viewport`. **Sources** : S1 ; S4 §Content Handling.

### UI-07 — Contraste forcé : aucune information perdue
**Autorité** : mesure navigateur — CSS `forced-colors` (S8). **Sévérité max** : `blocker`.
**Preuve** : e2e — sous `forced-colors: active`, contrôles distinguables, bordures/états actifs et erreur
lisibles, icônes visibles, focus visible ; sonde `/verify` `set-forced-colors active` puis `screenshot`
(`clear-forced-colors` pour restaurer ; `run-code` en secours).
**Règle** : ne pas dépendre d'un fond, d'un dégradé ou d'un `box-shadow`/`ring-*` seul (`border` — y compris `border-transparent` — `outline`, `currentColor`) ; pas de `forced-color-adjust: none` sans remplacement contrasté.
**Pièges** : dégradés disparus, `box-shadow` et `ring-*` Tailwind supprimés, bouton ou switch sans `border`, case maison sans coche, `fill` SVG en dur.
**Écart** : dans `maisonnee`, `Switch.tsx:24-25`, `TextField.tsx:55` (`bg-surface-2`, `aria-invalid:ring-2`) et `Button.tsx:9-14` reposent sur fond/`box-shadow` sans `border` ni règle `forced-colors` dans `app.css`. **Sources** : S8.

### UI-08 — Mouvement auto > 5 s et mouvement réduit
**Autorité** : norme hors axe — WCAG 2.2 SC 2.2.2 (niveau A) ; SC 2.3.3 (niveau AAA, référence non bloquante). **Sévérité max** : `blocker` pour un contenu animé, défilant ou clignotant démarré automatiquement, de plus de 5 s (ou en boucle) et affiché en parallèle d'autre contenu sans contrôle pause/stop/masquer (SC 2.2.2) ; `warning` pour le mouvement déclenché par interaction sous `prefers-reduced-motion: reduce` (SC 2.3.3, niveau AAA, hors cible AA du template).
**Preuve** : e2e — (1) **SC 2.2.2 (mode normal, sans `reduce`)** : recenser les vidéos (`autoplay`), carrousels et animations auto-démarrées en boucle (`iterations === Infinity`) ou > 5 000 ms affichés en parallèle d'autre contenu et vérifier la présence d'un contrôle fonctionnel pause/stop/masquer ; (2) **SC 2.3.3 (sous `prefers-reduced-motion: reduce`)** : `getAnimations()` sans `transform` (opacité/couleur seule), et échantillonnage `getBoundingClientRect()` sur `requestAnimationFrame` pour les animations JS. Sonde `/verify` : `eval "() => document.getAnimations().map(a => a.effect?.getTiming())"` en mode normal (2.2.2), puis `set-reduced-motion reduce` (`clear-reduced-motion` pour restaurer ; `run-code` en secours).
**Règle** : tout mouvement ou mise à jour auto > 5 s en parallèle d'autre contenu offre pause/stop/masquer (sauf essentiel) ; sous `prefers-reduced-motion: reduce`, remplacer les translations par un fondu ou un état instantané et arrêter les boucles.
**Pièges** : animations JS (`requestAnimationFrame` / `style.transform`, ex. Motion) invisibles à `document.getAnimations()`, `motion-reduce` qui réduit la durée sans couper la translation, `@keyframes … infinite` sans fin ni contrôle, vidéo `autoplay` > 5 s sans pause.
**Écart** : défaut observé dans `maisonnee#72` (`Switch.tsx:24-25` conserve une translation sous `reduce`, animations JS de `SegmentedControl` invisibles à `getAnimations()`) et `skeleton-shimmer` infini (`app.css:110-131`). **Sources** : S1 ; S3 ; S6.

### UI-09 — États explicites : chargement, vide, erreur, succès
**Autorité** : consensus — NN/g H1. **Sévérité max** : `warning`.
**Preuve** : e2e — chaque écran asynchrone a un chargement (squelette ou `role="status"`), un vide
(explication + action), une erreur (cause + « Réessayer ») et un succès ; une requête échouée ne laisse ni
squelette éternel ni bouton bloqué en chargement ; sonde `/verify` `network-state-set offline` ou
`route "**/api/*" --status 500` puis `unroute`.
**Règle** : machine à états finis, chaque état visible, erreur avec reprise, vide avec suite, brouillon conservé en cas d'échec.
**Pièges** : booléen `isLoading` seul, squelette sur erreur ou ressource absente, bouton bloqué après rejet réseau, vide indistinguable du chargement, données périmées.
**Écart** : reviews `maisonnee` #38 (`f80b962`, `e2e/task-form.spec.ts:154,164` : tâche absente en squelette, erreur sans « Réessayer »), #19 (`18b7330` R1-3 : `fetch` rejeté laissant le bouton en chargement) et #23 (`245a12f`). **Sources** : S7 ; S4.

### UI-10 — Messages d'erreur : cause, action, focus sur la première erreur
**Autorité** : consensus — NN/g H9, Error-Message Guidelines. **Sévérité max** : `warning`.
**Preuve** : e2e + jugement — message inline près du champ (`aria-describedby`), cause + action, focus sur
la première erreur, saisie conservée, pas de validation à chaque frappe ; serveur : message ciblé par code,
pas « Une erreur est survenue ». La qualité de la copie est `jugement` ; sonde `/verify` soumission vide
puis `route "**/api/*" --status 400 --body '{"error":"invalid_input"}'`.
**Règle** : visible, proche, langage clair, cause + action, focus sur la première erreur, saisie conservée.
**Pièges** : bordure rouge seule, message générique qui masque le code serveur, formulaire vidé ou fermé avant la réponse, résumé non lié au champ, validation à la frappe.
**Écart** : reviews `maisonnee` #38 (`f80b962`, `e2e/task-form.spec.ts:176` : refus serveur traduit en message générique) et #54 (`427a984` : sheet fermée avant réponse perdant la saisie). **Sources** : S7 ; S4.

### UI-11 — Annonces asynchrones : `aria-live` présent avant le message
**Autorité** : norme hors axe — WCAG 2.2 SC 4.1.3 (AA). **Sévérité max** : `blocker`.
**Preuve** : e2e — `role="status"` ou `aria-live="polite"` existe dans le DOM **avant** la mise à jour et
contient le message après, sans voler le focus ; toasts dans une région persistante ; sonde `/verify`
`snapshot` avant puis après l'action.
**Règle** : région live montée avant le message, polie par défaut (`role="status"` / `aria-live="polite"` ; `role="alert"` réservé aux erreurs bloquantes), pas de focus déplacé, pas de doublon.
**Pièges** : région créée avec le message (non annoncée), `aria-live` sur un élément caché (`display: none`), `assertive` partout.
**Écart** : assertion E2E dédiée dans `maisonnee` (`e2e/catalogue.spec.ts:134`, `Toast.tsx:52-64` : région montée en permanence dans `AppShell`) ; hors axe (#144). **Sources** : S1 ; S4.

### UI-12 — Label visible, placeholder jamais label
**Autorité** : norme hors axe — WCAG 2.2 SC 3.3.2 (A) ; SC 1.3.5 (AA) pour `autocomplete` sur données personnelles. **Sévérité max** : `blocker` pour l'absence de label visible persistant (3.3.2) ou d'`autocomplete` requis (1.3.5) ; `warning` pour `inputmode` (consensus S4).
**Preuve** : e2e + statique — `<label>` visible et persistant lié au champ (exception : recherche icône
seule avec `aria-label`), placeholder limité à un exemple, clic label → focus, `name`/`type` (et
`autocomplete` si données personnelles) renseignés ; sonde `/verify` `snapshot` puis saisie pour vérifier
la persistance du label.
**Règle** : label visible et persistant ; placeholder jamais seul label (et contraste lisible, hors contrôle axe `::placeholder`).
**Pièges** : placeholder qui disparaît à la saisie, règle axe `label` qui passe avec `placeholder` ou `aria-label` seul sans label visible, `::placeholder` sous 4,5:1 (ignoré par axe), `aria-label` dupliqué, requis par la couleur seule.
**Écart** : `maisonnee#69` (placeholders en `--label-3` à 2,78:1 non analysés par axe : `TextField.tsx:55`, `TimeZonePicker.tsx:108,124`, `TaskFormSheet.tsx:273` ; limite documentée de la règle `label` d'axe). **Sources** : S1 ; S4 §Forms.

### UI-13 — Mouvement de glisser : alternative en un seul pointeur et au clavier
**Autorité** : norme hors axe — WCAG 2.2 SC 2.5.7 (AA) et SC 2.1.1 (A). **Sévérité max** : `blocker`.
**Preuve** : e2e — toute action actionnable par glisser ou balayage (agrandir une feuille, réordonner une
liste, curseur) possède une alternative en un clic/tap et au clavier (bouton nommé, `Entrée`/`Espace`/flèches)
testée sans mouvement de pointeur ; sonde `/verify` `press Tab` puis `press Enter` ou `click` sur le contrôle alternatif.
**Règle** : aucun contrôle ne dépend uniquement d'un glisser ou d'un balayage (sauf si le mouvement est essentiel) ; fournir une alternative un-clic et clavier.
**Pièges** : poignée de sheet `<div onPointerDown>` sans `<button>` (inaccessible au clavier), réordonnancement par drag-and-drop sans boutons Monter/Descendre, swipe de ligne sans action visible.
**Écart** : défaut observé dans `maisonnee#73` (`Sheet.tsx:71,83-89,130-157` : passage au cran `large` uniquement au glisser ; hors axe, `ADR 0005`). **Sources** : S1 §2.5.7 ; S4 §Touch & Interaction.

## Ce que ce fichier ne fait pas

- Pas de définition de composant, de pattern ou de propriété CSS : le modèle les connaît.
- Pas de choix esthétique (couleurs, rayons, typographie, valeurs d'easing) : `docs/design/DESIGN.md` (#147).
- Pas de seuil de performance (LCP, bundle, virtualisation) : #145.
- Pas de règle déjà mécanisée par `axe`/`jsx-a11y` : #144.
- Pas de règle de consensus sans écart observé : `docs/agents/ui-references/consensus-interaction.md`.
- Pas de skill global : `scripts/link-skills.sh` chargerait sa description dans toutes les sessions.
