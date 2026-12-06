# WCAG 2.2 AA vérifié par axe : cible minimale et zoom bloquant

Complète l'ADR 0004 (append-only : celui-ci ne la réécrit pas). `assertNoA11yViolations` ajoute le tag
`wcag22aa` à ses tags WCAG 2.1 A/AA. Dans axe-core 4.14.1 ce tag ne porte qu'une règle, `target-size`
(SC 2.5.8 *Target Size (Minimum)*, 24 × 24 px CSS, avec ses cinq exceptions : espacement, équivalent,
en ligne, agent utilisateur, essentiel) ; `wcag22a` n'en porte aucune. Le contrôle vérifie donc la
taille minimale des cibles, pas « tout WCAG 2.2 AA » : SC 2.4.11, 2.5.7 et 3.3.8 restent hors d'axe
(issue #146). Un canary à deux boutons de 10 × 10 px collés prouve que `target-size` mord.

`meta-viewport` (zoom bloqué, SC 1.4.4) est toujours bloquant, quel que soit son impact : axe 4.14.1
le classe `moderate`, donc le filtre `serious`/`critical` de l'ADR 0004 le laissait passer. Un canary
`user-scalable=no` prouve ce verrou. 44 px (SC 2.5.5, AAA ; Apple HIG 44 pt ; Material 48 dp) reste un
choix de projet, plus exigeant que le seuil AA de 24 px, pas une règle du socle.
