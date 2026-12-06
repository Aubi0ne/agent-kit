# Règles UI/UX de la stack `ts-web` (`UI-01`…`UI-20`)

Contrat UI/UX des projets `ts-web`, pointé par `AGENTS.md#pointeurs`. Il ne remplace pas ce que
`axe`/`jsx-a11y` vérifient déjà (#144), les choix de design (`docs/design/DESIGN.md`, #147, quand il est
posé) ni les budgets de performance (#145). Il garde les **normes WCAG 2.2 qu'axe ne voit pas** et les
**consensus de métier** qu'un modèle rate sans consigne. Chaque règle a une autorité, une preuve
rejouable et ses pièges. Aucun texte des sources n'est recopié (pas de vendoring).

## Sévérité (rôle `review`)

- `blocker` : violation démontrée d'une règle d'autorité **norme hors axe** ou **mesure navigateur** ;
  le finding cite `UI-nn` et la preuve.
- `warning` au plus : règle d'autorité **consensus de métier**, preuve `jugement`, ou écart non
  démontrable. Une règle à preuve `jugement` ne bloque jamais.
- Un `UI-nn` absent de ce fichier, ou sans preuve rejouable, n'est jamais bloquant.

## Deux niveaux de preuve

1. **Durable** : test `@playwright/test` dans `e2e/` (CI, `just integration` / `just prove`) — la preuve
   qui reste ; un correctif de bug suit `just prove` (rouge sur la base, vert sur HEAD).
2. **Sonde `/verify`** : `npx --no-install playwright cli` (fourni par `@playwright/test` ≥ 1.59, aucune
   dépendance), lancé depuis `$VERIFY_ARTIFACTS_DIR` pour ne pas créer `.playwright-cli/` dans le
   worktree (`press Tab`, `resize`, et `run-code` pour l'émulation média : `page.emulateMedia({ forcedColors: 'active' })`,
   `page.emulateMedia({ reducedMotion: 'reduce' })` ; la CLI n'a pas de commande `set-forced-colors`).

Motifs de référence : `maisonnee/e2e/catalogue.spec.ts:25-40` (focus trap et restitution), `:134`
(`aria-live`), `:156-181` (roving `tabindex`). Comparaison témoin avec / sans règles :
`docs/agents/ui-references/ab-witness.md` (budget 120 lignes).

## Sources primaires

| Id | Source | Version / commit | Usage |
| :--- | :--- | :--- | :--- |
| S1 | [W3C WCAG 2.2](https://www.w3.org/TR/WCAG22/) | Recommendation 2023-10-05 | Norme ; SC cités par règle |
| S2 | [W3C WAI-ARIA APG](https://www.w3.org/WAI/ARIA/apg/patterns/) | édition 2026-12-06 | Dialog, Menu, Tabs, Combobox, Grid |
| S3 | [Apple WWDC 2018 — Designing Fluid Interfaces](https://developer.apple.com/videos/play/wwdc2018/803/) | session 803 | Ressorts, interruptibilité, vélocité |
| S4 | [Vercel Web Interface Guidelines](https://github.com/vercel-labs/web-interface-guidelines/blob/434b7f91/command.md) | `434b7f91`, MIT | Focus, formulaires, motion, navigation ; filtré (ni Title Case, `&`, APCA, `maximum-scale=1`, Next.js, `nuqs`) |
| S5 | [Rauno Freiberg — Invisible Details of Interaction Design](https://rauno.me/craft/interaction-design) | 2023 | Tolérance, interruption, mouvement |
| S6 | [Emil Kowalski — Great Animations](https://emilkowal.ski/ui/great-animations) et [The Easing Blueprint](https://animations.dev/learn/animation-theory/the-easing-blueprint) | 2024 | `ease-out`, durées courtes, courbes |
| S7 | [NN/g — 10 Usability Heuristics](https://www.nngroup.com/articles/ten-usability-heuristics/), [Error-Message Guidelines](https://www.nngroup.com/articles/error-message-guidelines/), [Infinite Scrolling](https://www.nngroup.com/articles/infinite-scrolling-tips/) | 1994–2023 | H1, H3, H5, H9 ; erreurs ; scroll infini |
| S8 | [W3C CSS Color Adjust 1 — `forced-colors`](https://drafts.csswg.org/css-color-adjust-1/#forced-colors-mode) | Working Draft | Contraste forcé |

## Écarts observés

| Écart | Preuve | Règles |
| :--- | :--- | :--- |
| `axe` ne voit ni le focus trap, ni la restitution, ni `aria-live`, ni le roving `tabindex` ; maisonmee les a vérifiés par des assertions dédiées. | `maisonnee/e2e/catalogue.spec.ts:25-40,134,156-181` ; #144 | UI-01 à UI-04, UI-15 |
| Revue de #38 (maisonnee) : tâche absente rendue en squelette, erreur de chargement sans « Réessayer », refus serveur générique. | `maisonnee` `f80b962` (`e2e/task-form.spec.ts:154,164,176`) | UI-13, UI-14, UI-20 |
| Aucune règle par défaut pour le rollback optimiste, l'undo, le retour navigateur et le scroll infini. | Témoin `docs/agents/ui-references/ab-witness.md` ; S5, S6, S7 | UI-11, UI-12, UI-18, UI-19 |
| `axe` ne voit pas la couleur seule (1.4.1), le reflow (1.4.4, 1.4.10), le label vs placeholder (3.3.2), le collage (3.3.8), `forced-colors`. | #144 ; S1 ; S8 | UI-05 à UI-07, UI-16, UI-17 |

## Règles

### UI-01 — Focus visible et jamais masqué
**Autorité** : norme hors axe — WCAG 2.2 SC 2.4.7, 2.4.11. **Sévérité max** : `blocker`.
**Preuve** : e2e — `Tab` sur chaque contrôle, `:focus-visible` visible, aucun `sticky`/overlay ne
recouvre le rectangle du focus ; sonde `/verify` `press Tab` puis capture.
**Règle** : jamais `outline: none` sans remplacement `:focus-visible` ; le focus reste visible au scroll.
**Pièges** : `:focus` au lieu de `:focus-visible`, `overflow: hidden` qui rogne l'anneau, offset négatif.
**Écart** : axe ne teste pas 2.4.11 ; maisonmee `catalogue.spec.ts:25-40`. **Sources** : S1, S4 §Focus States.

### UI-02 — Dialogue modal : focus trap, restitution, Échap
**Autorité** : norme hors axe — WCAG 2.2 SC 2.1.2, 2.4.3 ; APG Dialog. **Sévérité max** : `blocker`.
**Preuve** : e2e — `Tab`/`Shift+Tab` restent dedans, `Échap` ferme, focus rendu au déclencheur, nom
accessible et `aria-modal="true"` ; sonde `/verify` `press Tab` puis `press Escape`.
**Règle** : piège et restitue le focus, focus initial utile, arrière-plan ni tabbable ni cliquable.
**Pièges** : focus dans la barre du navigateur, fermeture par fond qui perd le focus, dialogues empilés.
**Écart** : axe ne teste ni piège ni restitution ; maisonmee `catalogue.spec.ts:25-40`. **Sources** : S1, S2.

### UI-03 — Widgets composites : modèle clavier APG
**Autorité** : norme hors axe — WCAG 2.2 SC 2.1.1 ; APG Tabs, Menu, Combobox, Grid. **Sévérité max** : `blocker`.
**Preuve** : e2e — flèches, `Home`/`End`, typeahead, un seul arrêt de tabulation, `aria-selected` à jour ;
sonde `/verify` `press ArrowRight`, `press Home`, `press End`.
**Règle** : suivre le modèle du pattern choisi, sans hybride inventé ; un seul arrêt de tabulation.
**Pièges** : tous les éléments tabbables, flèches qui font défiler la page, `aria-activedescendant` absent.
**Écart** : axe ne teste pas le modèle ; maisonmee `catalogue.spec.ts:156-181`. **Sources** : S1, S2.

### UI-04 — Lien d'évitement et ordre des landmarks
**Autorité** : norme hors axe — WCAG 2.2 SC 2.4.1. **Sévérité max** : `blocker`.
**Preuve** : e2e — premier `Tab` révèle le lien, `Entrée` déplace le focus sur `<main>`, le `Tab` suivant
entre dans le contenu ; sonde `/verify` `press Tab`, `press Enter`.
**Règle** : lien d'évitement premier focusable, visible au focus, cible `main` avec `tabindex="-1"` si besoin.
**Pièges** : axe `bypass` passe avec un `<main>` seul ; lien en `display: none` ; cible sans `tabindex`.
**Écart** : faux positif connu de `bypass`. **Sources** : S1 §2.4.1 ; S4 §Accessibility.

### UI-05 — La couleur n'est jamais le seul signal
**Autorité** : norme hors axe — WCAG 2.2 SC 1.4.1 (A). **Sévérité max** : `blocker`.
**Preuve** : e2e + statique — tout état (erreur, succès, retard, sélection) porte un texte, une icône
libellée, une forme ou un soulignement ; test en gris et `forced-colors` ; sonde `/verify` `run-code "async page => { await page.emulateMedia({ forcedColors: 'active' }); }"`.
**Règle** : chaque information colorée est doublée d'un signal non coloré.
**Pièges** : rouge/vert seuls, icône `aria-hidden` sans texte, variante sombre qui change le sens.
**Écart** : axe ne teste pas 1.4.1 ; maisonmee `Badge.tsx:11` « jamais une couleur seule ». **Sources** : S1.

### UI-06 — Texte redimensionnable et reflow
**Autorité** : norme hors axe — WCAG 2.2 SC 1.4.4, 1.4.10. **Sévérité max** : `blocker`.
**Preuve** : e2e — à 200 % de texte et 320 px de large, aucun contenu ni fonction perdu, pas de scroll
horizontal hors tableau ; sonde `/verify` `resize 320 800` puis zoom 200 %.
**Règle** : unités relatives, retour à la ligne, pas de hauteur fixe sur du texte, pas de `maximum-scale=1`.
**Pièges** : `overflow: hidden` sur `body`, cartes à largeur fixe, `white-space: nowrap`, test desktop seul.
**Écart** : #144 couvre viewport et cibles, pas le reflow. **Sources** : S1 ; S4 §Content Handling.

### UI-07 — Contraste forcé : aucune information perdue
**Autorité** : mesure navigateur — CSS `forced-colors`. **Sévérité max** : `blocker`.
**Preuve** : e2e — sous `forced-colors: active`, contrôles distinguables, bordures/fonds non perdus,
icônes visibles, focus visible ; sonde `/verify` `run-code "async page => { await page.emulateMedia({ forcedColors: 'active' }); }"`.
**Règle** : ne pas dépendre d'un fond ou dégradé seul ; `border`, `outline`, `currentColor` ; pas de
`forced-color-adjust: none` sans remplacement.
**Pièges** : dégradés disparus, `box-shadow` supprimé, case maison sans coche, `fill` SVG en dur.
**Écart** : axe ne teste pas le mode contraste forcé. **Sources** : S8.

### UI-08 — Mouvement réduit
**Autorité** : norme hors axe — WCAG 2.2 SC 2.3.3, 2.2.2. **Sévérité max** : `blocker`.
**Preuve** : e2e — sous `prefers-reduced-motion: reduce`, `getAnimations()` vide ou opacité seule, pas de
boucle, pas de translation au scroll ; sonde `/verify` `run-code "async page => { await page.emulateMedia({ reducedMotion: 'reduce' }); }"`.
**Règle** : remplacer les translations par un fondu ou un état instantané ; arrêter les boucles ; garder
les changements d'état essentiels.
**Pièges** : `motion-reduce` sur quelques éléments seulement, animations JS non couvertes, vidéo > 5 s sans contrôle.
**Écart** : axe ne teste pas 2.3.3. **Sources** : S1 ; S3 ; S6.

### UI-09 — Animation interruptible, easing et durée
**Autorité** : consensus — Apple, Rauno, Emil. **Sévérité max** : `warning`.
**Preuve** : e2e + statique — une nouvelle entrée au milieu reprend depuis la valeur courante, sans saut ;
`transition-property` jamais `all` ; micro-interaction < 300 ms, entrée en `ease-out` ; grep `transition: all`.
**Règle** : animation interruptible, pas de file d'attente, `transform`/`opacity`, `ease-out` pour les
entrées et réactions, valeurs du `DESIGN.md` s'il existe (sinon le défaut ci-dessus).
**Pièges** : `transition: all`, `ease-in` en entrée, > 1 s sans raison, propriétés de layout, `transform-origin` faux.
**Écart** : S4 §Animation ; S5 ; S6 ; témoin. **Sources** : S3, S5, S6, S4.

### UI-10 — Tolérance tactile, capture et annulation du pointeur
**Autorité** : consensus — Apple, Rauno. **Sévérité max** : `warning`.
**Preuve** : e2e — tap sous le seuil, drag au-delà sans saut, `pointercancel`/`lostpointercapture`
propre, sélection désactivée pendant le drag ; sonde `/verify` geste lent puis interrompu.
**Règle** : seuil et hystérésis, buffer d'entrée, capture du pointeur, annulation ; 24 px minimum CI
(#144), 44 px choix du `DESIGN.md` s'il existe.
**Pièges** : drag à chaque mouvement, perte de capture au scroll, rubber-band sans annulation, deux pointeurs.
**Écart** : S4 §Touch & Interaction ; S5 ; S3. **Sources** : S3, S5, S4.

### UI-11 — Optimistic update : rollback visible, jamais silencieux
**Autorité** : consensus — NN/g H1, H9. **Sévérité max** : `warning`.
**Preuve** : e2e — mutation reflétée immédiatement, réponse 500 : retour à l'état initial **et** erreur
visible ; deux mutations rapides ne perdent pas la dernière ; sonde `/verify` réponse 500 simulée.
**Règle** : mise à jour immédiate, retour arrière seulement avec message visible, mutation en vol mise en
file ou fusionnée.
**Pièges** : rollback qui écrase une édition récente, toast disparu avant lecture, liste qui saute, 409.
**Écart** : exemple du ticket ; témoin. **Sources** : S7 ; S4 §Navigation & State.

### UI-12 — Undo plutôt que confirmation
**Autorité** : consensus — NN/g H3, H5. **Sévérité max** : `warning`.
**Preuve** : e2e — action réversible appliquée puis « Annuler » restaure ; action irréversible (suppression
définitive, révocation) confirmée avec sa conséquence ; sonde `/verify` clic, annulation.
**Règle** : `Undo` pour le réversible, confirmation seulement pour l'irréversible.
**Pièges** : undo après navigation, cascade déjà propagée, bouton destructif par défaut, fenêtre trop courte.
**Écart** : S7 ; S4 ; témoin. **Sources** : S7, S4.

### UI-13 — États explicites : chargement, vide, erreur, succès
**Autorité** : consensus — NN/g H1. **Sévérité max** : `warning`.
**Preuve** : e2e — chaque écran asynchrone a un chargement (squelette ou `role="status"`), un vide
(explication + action), une erreur (cause + « Réessayer ») et un succès ; une requête échouée ne laisse
pas un squelette éternel ; sonde `/verify` requête interrompue.
**Règle** : machine à états finis, chaque état visible, erreur avec reprise, vide avec suite.
**Pièges** : booléen `isLoading` seul, squelette sur erreur, vide indistinguable du chargement, données périmées.
**Écart** : revue #38 (maisonnee), `f80b962`. **Sources** : S7 ; S4 ; maisonmee `f80b962`.

### UI-14 — Messages d'erreur : cause, action, focus sur la première erreur
**Autorité** : consensus — NN/g H9, Error-Message Guidelines. **Sévérité max** : `warning`.
**Preuve** : e2e + jugement — message inline près du champ, cause + action, focus sur la première erreur,
saisie conservée, pas de validation à chaque frappe ; serveur : message ciblé, pas « Une erreur est
survenue ». La qualité de la copie est `jugement` ; sonde `/verify` soumission vide puis refus serveur.
**Règle** : visible, proche, langage clair, cause + action, focus sur la première, formulaire conservé.
**Pièges** : bordure rouge seule, message générique, formulaire vidé, résumé non lié, validation à la frappe.
**Écart** : revue #38 `task-form.spec.ts:176`. **Sources** : S7 ; S4.

### UI-15 — Annonces asynchrones : `aria-live` présent avant le message
**Autorité** : norme hors axe — WCAG 2.2 SC 4.1.3. **Sévérité max** : `blocker`.
**Preuve** : e2e — `role="status"` ou `aria-live="polite"` existe avant la mise à jour et contient le
message après ; toasts dans une région persistante ; sonde `/verify` toast puis DOM.
**Règle** : région live avant le message, polie par défaut, pas de focus déplacé, pas de doublon.
**Pièges** : région créée avec le message, `aria-live` sur un élément caché, `assertive` partout.
**Écart** : axe ne teste pas 4.1.3 ; maisonmee `catalogue.spec.ts:134`. **Sources** : S1 ; S4.

### UI-16 — Label visible, placeholder jamais label
**Autorité** : norme hors axe — WCAG 2.2 SC 3.3.2. **Sévérité max** : `blocker`.
**Preuve** : e2e + statique — `<label>` visible (ou `aria-label` pour une recherche icône seule),
placeholder seulement exemple, clic label → focus, `autocomplete`/`name`/`type`/`inputmode` renseignés.
**Règle** : label visible et persistant ; placeholder jamais seul label.
**Pièges** : placeholder qui disparaît, `aria-label` dupliqué, label non associé, requis par la couleur seule.
**Écart** : axe ne teste pas la persistance. **Sources** : S1 ; S4 §Forms.

### UI-17 — Collage et authentification non bloqués
**Autorité** : norme hors axe — WCAG 2.2 SC 3.3.8. **Sévérité max** : `blocker`.
**Preuve** : e2e + statique — aucun `onPaste` + `preventDefault`, collage OTP et mot de passe, gestionnaires
de mots de passe autorisés, pas de test cognitif seul ; sonde `/verify` collage OTP.
**Règle** : ne jamais bloquer le collage ; autoriser les gestionnaires ; authentification accessible.
**Pièges** : champs OTP qui bloquent le collage, `autocomplete="off"` au login, CAPTCHA sans alternative.
**Écart** : S4 §Forms ; S1 §3.3.8. **Sources** : S1, S4.

### UI-18 — Liens pour naviguer, état dans l'URL, retour qui restaure
**Autorité** : consensus — S4, NN/g H1/H3. **Sévérité max** : `warning`.
**Preuve** : e2e — `<a href>` (Cmd/Ctrl+clic, clic-milieu), filtres/onglets/pagination dans l'URL, Retour
restaure vue et position ; sonde `/verify` clic-milieu puis Retour.
**Règle** : lien pour naviguer, bouton pour agir ; URL reflète l'état ; retour restaure.
**Pièges** : `useState` seul, `router.push` sans URL, modale hors URL, Retour qui ferme l'app.
**Écart** : S4 §Navigation & State ; témoin. **Sources** : S4, S7.

### UI-19 — Infinite scroll : jamais par défaut sur une vue orientée tâche
**Autorité** : consensus — NN/g Infinite Scrolling. **Sévérité max** : `warning`.
**Preuve** : e2e + jugement — si utilisé : pied de page atteignable, compteur/fin visibles, Retour
restaure la position, clavier peut atteindre la fin, « Charger plus » possible ; sonde `/verify` pied de page puis Retour.
**Règle** : préférer pagination ou « Charger plus » pour une liste orientée tâche ; sinon préserver la
position, afficher compteur et fin, laisser le pied de page et le clavier accessibles.
**Pièges** : pas de fin (illusion de complétude), pied de page inaccessible, Retour en haut, scrollbar qui ment.
**Écart** : S7 ; S4 ; témoin. **Sources** : S7, S4.

### UI-20 — Soumission : pas de double envoi, pas de bouton pré-désactivé
**Autorité** : consensus — S4 Forms, NN/g H5. **Sévérité max** : `warning`.
**Preuve** : e2e — bouton actif avant la requête, état occupé pendant, double clic = une requête, après
erreur bouton actif et saisie conservée ; sonde `/verify` double clic puis 500.
**Règle** : actif jusqu'au départ, puis occupé ; jamais pré-désactivé parce que le formulaire est invalide.
**Pièges** : `disabled` tant qu'invalide, aucun état occupé, bouton mort après erreur, spinner sans libellé.
**Écart** : S4 ; S7 ; symptôme « double clic sur Valider ». **Sources** : S4, S7.

## Ce que ce fichier ne fait pas

- Pas de définition de composant, de pattern ou de propriété CSS : le modèle les connaît.
- Pas de choix esthétique (couleurs, rayons, typographie, valeurs d'easing) : `docs/design/DESIGN.md` (#147).
- Pas de seuil de performance (LCP, bundle, virtualisation) : #145.
- Pas de règle déjà mécanisée par `axe`/`jsx-a11y` : #144.
- Pas de skill global : `scripts/link-skills.sh` chargerait sa description dans toutes les sessions.
