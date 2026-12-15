# Revue de design sur captures (`DR-n`)

La passe de design de `ticket-to-pr` (`shots.kind: "recipe"`, `shots.uiPaths`) capture les écrans
touchés dans la Cage, puis un relecteur **distinct** et en lecture seule ouvre les PNG et les compare
à `docs/design/DESIGN.md`, aux tokens de `docs/design/` et à cette grille. Ses findings entrent dans le
registre (axe `design`) ; un blocker empêche la PR. Il ne reçoit pas les findings de la review de code.

**Captures exigées** : chaque écran touché, en **clair et en sombre**, au viewport déclaré par
la recette `just shots` (`e2e/shots.spec.ts`, PNG dans `$SHOTS_DIR`), avec des données de
démonstration. Une capture manquante ou illisible est une preuve insuffisante, pas un `DR-n` :
le relecteur le dit et la passe est relancée.

## Bloquant (`DR-n`)

Un `DR-n` n'est bloquant que s'il est **objectif et observable sur la capture** : le relecteur cite
l'identifiant et décrit ce qu'il voit. Aucun goût personnel, aucune règle absente de cette liste.

- `DR-1` — Rendu cassé : texte tronqué, chevauchement, débordement horizontal, élément coupé par une
  barre fixe, l'encoche ou une safe-area.
- `DR-2` — Thème sombre cassé ou absent : fond clair ou texte noir codé en dur, contraste perdu,
  composant qui ne suit pas le thème.
- `DR-3` — État manquant pour un écran touché : vide, chargement ou erreur non conçu.
- `DR-4` — Composant du design system réinventé alors que `DESIGN.md` ou les tokens en définissent un.
- `DR-5` — Violation d'une règle **nommée** de `DESIGN.md` (`## Règles nommées / À faire, à éviter`).

## Mineur (`warning` / `nit`)

Écarts d'alignement ou de rythme vertical par rapport à `DESIGN.md`, hiérarchie typographique
discutable, style d'icône incohérent, mouvement prévu par `DESIGN.md` mais absent. Au plus `warning`
si la règle est explicite, sinon `nit`.

## Angles de jugement (`warning` / `nit` au plus)

Ces angles aident à formuler une remarque, jamais à bloquer :

- **Hiérarchie et perception** : Visual hierarchy, Visual weight, Figure-ground relationship, Gestalt,
  Proximity / grouping, Salience effect, Von Restorff effect, Attentional capture, Change blindness,
  Inattentional blindness, Squint test.
- **Interaction humain-machine** : Direct manipulation, Natural mapping, Affordances / signifiers, Gulf
  of execution, Gulf of evaluation, Mode errors, Mental models, Recognition over recall, Cognitive
  load, Cognitive offloading, Cognitive stickiness, Premature commitment.
- **Lois et effets** : Hick's law, Jakob's law, Miller's law, Tesler's law, Doherty threshold, Peak-end
  rule, Aesthetic-usability effect, Goal gradient effect, Zeigarnik effect.
- **Architecture de l'information** : Information architecture, Wayfinding, Information scent,
  Information foraging, Faceted navigation, Semantic distance, F-pattern / Z-pattern scanning, Above
  the fold, Onboarding (FTUE), Contextual help.
- **Contexte d'usage** : situationally induced impairments (une main, plein soleil, en mouvement).
- **Fonctions IA du produit** (si présentes) : Mixed-initiative interaction, Adjustable autonomy, Trust
  calibration.
- **Pratiques de revue** : Heuristic evaluation, Design QA, Reference matching.
- **Hors agents** : Usability testing (vrais utilisateurs, humain uniquement).

## Ce que la revue n'est pas

Pas de score chiffré, pas de persona, pas de diff de pixels (ADR 0004 du template), pas de goût
personnel : un écart n'est un finding que s'il contredit `DESIGN.md`, les tokens, la grille ou
l'accessibilité. Les points mécanisables gardent leur preuve et ne deviennent pas des `DR-n` : `axe`
et les règles `UI-nn` (#144), les budgets de performance (#145), les contrôles de tokens, cibles 44 px
et `prefers-reduced-motion` (modèle `maisonnee#70` à `#72`).
