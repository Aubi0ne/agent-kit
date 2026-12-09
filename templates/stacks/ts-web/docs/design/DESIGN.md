# [TODO: CUSTOMIZE] Contrat de design

Ce document est le contrat visuel du projet. Il appartient au projet : le kit ne fournit que les
questions à trancher et les garde-fous. `[TODO: CUSTOMIZE]` marque chaque décision à prendre ; les
agents et la revue de design le lisent, la CI ne vérifie pas ces marqueurs.

La **seule source normative des valeurs** est le fichier de tokens exécutable du projet, dans
`docs/design/` (ex. `tokens.css`, importé par l'application). Ce document ne recopie aucune valeur et
n'a ni frontmatter YAML ni fichier annexe : il décrit les intentions, les tokens les exécutent. Un
écart entre les deux se corrige dans les tokens, puis ici si l'intention a changé.

## Avertissements de subjectivité

Ces listes mélangent principes, conventions et modes. Une mode ou une convention n'entre jamais dans
une règle générale ni dans la CI : elle n'entre ici que si le projet la choisit.

- **8pt spacing scale** : convention, pas une loi (le pas peut être 4 px). Ce qui compte : *une*
  échelle, appliquée via les tokens.
- **Bento grid, mesh gradients, glass / background blur, noise / grain, squircles, inset highlights,
  layered shadows, tinted neutrals** : tendances esthétiques actuelles, jamais des règles par défaut.
- **60-30-10** : heuristique de décoration d'intérieur, pas une norme.
- **Miller's law (7 ± 2)** : mémoire immédiate ; les estimations modernes tournent autour de 4 éléments
  (Cowan, 2001). Ne dit rien d'une liste **visible**, où l'on reconnaît au lieu de se souvenir.
- **Hick's law** : vaut pour des choix non structurés ; la détourner pour cacher des options dans des
  sous-menus profonds coûte plus cher.
- **Above the fold** : discuté ; viser un haut de page qui annonce ce qu'il y a dessous.
- **F-pattern / Z-pattern** : le F-pattern est le *symptôme* d'un texte mal structuré, pas une mise en
  page à viser ; le Z-pattern est encore moins étayé.
- **Zeigarnik effect** : réplication fragile, usage fréquent en dark pattern anxiogène.
- **Aesthetic-usability effect** : une belle interface fait pardonner des défauts mineurs, jamais un
  blocage.
- **Cognitive stickiness** : terme non standardisé, sans source HCI primaire solide.
- **Doherty threshold** : 400 ms (Doherty & Thadani, IBM 1982) mesure le temps de réponse du système
  complet ; ne pas le confondre avec l'INP (#145).
- **Touch targets 44 pt** : WCAG 2.5.5 est niveau **AAA** ; le niveau AA (2.5.8) exige 24 px. 44 est un
  choix projet légitime, pas une obligation AA.

## Aperçu

[TODO: CUSTOMIZE] Décrire la personnalité du produit, son public, l'émotion que l'interface doit
évoquer et ce qu'elle refuse (calme ou dense, sobre ou expressive, institutionnelle ou familière).
Ce paragraphe arbitre les cas que les sections suivantes ne couvrent pas.

## Couleur

[TODO: CUSTOMIZE] Trancher : Semantic colour tokens, Neutral ramp, Tinted neutrals, Accent colour /
60-30-10 rule, OKLCH / perceptual uniformity, Dark mode elevation, Dark mode parity, Colour-blind safe
palettes, Gradients / mesh gradients, Overlays / scrims, Saturation discipline. La couleur n'est jamais
le seul signal (WCAG 2.2 SC 1.4.1, norme) : ce contrat choisit seulement *comment* la doubler (icône,
libellé, motif).

## Typographie

[TODO: CUSTOMIZE] Trancher : Type scale, Line height / leading, Tracking / letter-spacing, Kerning,
Measure / line length, Font pairing, Weight contrast, Optical sizing, Variable fonts, Overline labels /
small caps, Glyph overshoot, Baseline alignment.

## Mise en page

[TODO: CUSTOMIZE] Trancher : Grid systems, Spacing scale, Whitespace / negative space, Alignment,
Optical alignment, Optical centering, Density, Gutters / margins, Bento grid, Visual rhythm, Vertical
rhythm, Content max-width (la valeur ; le reflow reste prouvé par `UI-06`).

## Profondeur et surfaces

[TODO: CUSTOMIZE] Trancher : Elevation scale, Layered shadows, Inset highlights, Border vs shadow
separation, Hairline borders, Corner radius scale, Concentric radii, Corner smoothing / squircles,
Background blur / glass, Noise / grain, Dividers vs spacing, Layering / z-index scale.

## Mouvement

[TODO: CUSTOMIZE] Trancher : Duration scale, valeurs des Easing curves, ce qui bouge et ce qui ne
bouge pas. `prefers-reduced-motion` et les seuils d'accessibilité sont traités en Accessibilité et
`docs/agents/ui-rules.md` (`UI-08`).

## Iconographie

[TODO: CUSTOMIZE] Trancher : Icon stroke weight / icon grid, jeu d'icônes, taille optique, icônes
seules (libellé accessible obligatoire).

## Écriture

[TODO: CUSTOMIZE] Trancher : Voice and tone, Sentence case (convention vérifiée en revue, pas en CI),
terminologie du produit, libellés d'action, textes des états vides / chargement / erreur, dates,
nombres et unités.

## Accessibilité

[TODO: CUSTOMIZE] Trancher le niveau visé (WCAG 2.2 AA par défaut) et les choix projet : contraste,
focus, cibles tactiles (24 px AA, 44 px choix fréquent), zoom 200 %, `prefers-reduced-motion`, safe
areas. Les points mécanisables sont prouvés par `axe` (#144) et les règles `UI-nn` ; ce document ne
les duplique pas.

## Tokens

[TODO: CUSTOMIZE] Trancher : nommage des tokens, thème clair / sombre, unités, artefacts générés et
exceptions de lint. Le fichier exécutable de `docs/design/` reste la source unique : ne jamais recopier
ses valeurs ici, ni en YAML, ni dans un fichier annexe.

## Vérification

[TODO: CUSTOMIZE] Trancher : écrans et états à capturer, viewports, données de démonstration, et
preuves mécanisables attendues. Chaque ticket UI joint des captures **claires et sombres** ; la passe
de design les compare à ce document, aux tokens et à `docs/agents/design-review.md`. Les contrôles
mécanisés (axe #144, perf #145, tokens et cibles `maisonnee#70` à `#72`) restent leurs preuves, pas
des `DR-n`.

## Règles nommées / À faire, à éviter

[TODO: CUSTOMIZE] Nommer les règles propres au projet, courtes et citables (ex. « une action principale
par écran »), puis lister les gestes à faire et à éviter. Une règle nommée est opposable en revue de
design (`DR-5`) ; une préférence non nommée reste un angle de jugement (`warning` / `nit`).
