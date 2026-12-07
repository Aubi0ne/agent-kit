# Références UI/UX non retenues comme règles — budget 120 lignes

Ces thèmes viennent de sources primaires (S1, S3–S7 de `ui-rules.md`), mais **aucun écart observé** dans le
périmètre #146 ne les justifie comme règles citables. Ils ne portent pas d'ID `UI-nn`, ne sont pas
pointés par `AGENTS.md` et ne peuvent pas produire de `blocker`. À promouvoir via la règle de la 2e
occurrence (#92) ou une démonstration outillée (#104), pas par anticipation.

## Animation interruptible, easing et durée

**Règle candidate** : une animation répond à l'entrée utilisateur et reprend depuis la valeur courante ;
pas de `transition: all` ; `ease-out` pour les entrées et réactions, `ease-in-out` pour un élément déjà
à l'écran, micro-interaction < 300 ms ; valeurs du `DESIGN.md`.
**Preuve** : e2e — interrompre une entrée au milieu, vérifier la continuité ; statique — grep
`transition: all` ; e2e — durée et courbe calculées.
**Pièges** : file d'attente des gestes, `ease-in` en entrée, animation de propriétés de layout,
`transform-origin` faux.
**Pourquoi non retenue** : S3, S5, S6 et S4 §Animation la documentent, mais aucun écart observé dans
#146 ne la distingue d'un choix esthétique (#147).

## Tolérance tactile, capture et annulation du pointeur

**Règle candidate** : seuil et hystérésis, buffer d'entrée, capture du pointeur, annulation propre ;
un tap sous le seuil ne devient pas un drag ; `pointercancel` / `lostpointercapture` terminent proprement ;
24 px minimum CI (#144), 44 px choix du `DESIGN.md`.
**Preuve** : e2e — pointer down/move/up sous et au-delà du seuil, puis annulation.
**Pièges** : drag à chaque mouvement, perte de capture au scroll, rubber-band sans annulation, deux pointeurs.
**Pourquoi non retenue** : S3, S5 et S4 §Touch & Interaction la documentent ; aucun écart observé dans #146.

## Undo plutôt que confirmation

**Règle candidate** : `Undo` pour une action réversible, confirmation explicite seulement pour une action
irréversible (suppression définitive, révocation).
**Preuve** : e2e — action appliquée puis « Annuler » restaure ; l'irréversible demande confirmation.
**Pièges** : undo après navigation, cascade déjà propagée, bouton destructif par défaut, fenêtre trop courte.
**Pourquoi non retenue** : S7 H3/H5 et S4 §Navigation & State la documentent ; maisonnee l'implémente
(toast d'annulation) sans écart de revue dans #146.

## Collage et authentification non bloqués

**Règle candidate** : aucun `onPaste` + `preventDefault` ; collage OTP et mot de passe ; gestionnaires de
mots de passe autorisés ; pas de test cognitif seul.
**Preuve** : e2e — coller un code OTP ; statique — aucun blocage de collage.
**Pièges** : champs OTP qui bloquent le collage, `autocomplete="off"` au login, CAPTCHA sans alternative.
**Pourquoi non retenue** : S1 §3.3.8 et S4 §Forms la documentent ; aucun écart observé dans #146 (norme hors axe selon ADR 0005, à vérifier par e2e/review si un formulaire mot de passe/OTP arrive ; maisonnee utilise des passkeys, conformes par construction).

## Liens, URL et retour

**Règle candidate** : lien pour naviguer, bouton pour agir ; filtres, onglets, pagination et sélection
dans l'URL ; Retour restaure la vue et la position.
**Preuve** : e2e — Cmd/Ctrl+clic, clic-milieu, Retour.
**Pièges** : `useState` seul, `router.push` sans URL, modale hors URL, Retour qui ferme l'app.
**Pourquoi non retenue** : S4 §Navigation & State et S7 H1/H3 la documentent ; maisonnee l'utilise
(`?tache=`) sans écart de revue dans #146.

## Infinite scroll

**Règle candidate** : jamais par défaut sur une vue orientée tâche ; si utilisé, pied de page
atteignable, compteur/fin visibles, Retour restaure la position, clavier non piégé.
**Preuve** : e2e — pied de page puis Retour ; jugement — pertinence pour la tâche.
**Pièges** : pas de fin (illusion de complétude), pied de page inaccessible, Retour en haut, scrollbar qui ment.
**Pourquoi non retenue** : S7 Infinite Scrolling la documente ; aucun écran de #146 ne l'utilise.

## Soumission et double envoi

**Règle candidate** : bouton actif avant la requête, état occupé pendant, double clic = une requête,
après erreur bouton actif et saisie conservée ; jamais pré-désactivé parce que le formulaire est invalide.
**Preuve** : e2e — double clic puis réponse 500.
**Pièges** : `disabled` tant qu'invalide, aucun état occupé, bouton mort après erreur, spinner sans libellé.
**Pourquoi non retenue** : S4 §Forms et S7 H5 la documentent ; le symptôme est cité par le ticket, mais
aucun écart de revue ou de `just guardrail-mine` ne l'a encore constaté.

## Optimistic update : rollback visible, jamais silencieux

**Règle candidate** : une mutation se reflète immédiatement ; si le serveur refuse, l'état revient en
arrière **et** une erreur visible le signale (jamais de retour en arrière silencieux) ; les mutations
concurrentes sur un même élément sont mises en file ou fusionnées.
**Preuve** : e2e — simuler une réponse 500, vérifier le retour à l'état initial et le message ; deux
mutations rapides ne perdent pas la dernière.
**Pièges** : rollback qui écrase une édition récente, toast disparu avant lecture, liste qui saute, 409.
**Pourquoi non retenue** : S7 (H1, H9) et S4 la documentent et le ticket #146 la donne en exemple de
format, mais aucun écart observé (`guardrail-mine` ou review `maisonnee`) ne l'a encore constatée.

## Sources

S1 (WCAG 2.2), S3 (Apple WWDC 2018), S4 (Vercel Web Interface Guidelines), S5 (Rauno Freiberg), S6 (Emil Kowalski), S7 (NN/g). Les identifiants
S1–S8 sont définis dans `docs/agents/ui-rules.md` §Sources primaires.
