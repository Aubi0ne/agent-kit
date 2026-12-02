# Accessibilité vérifiée par axe dans les parcours Playwright

Chaque parcours E2E appelle `assertNoA11yViolations` (`e2e/a11y.ts`), qui lance axe-core sur la page
courante avec les tags WCAG 2.1 A/AA et échoue sur toute violation `serious` ou `critical` en nommant
la règle et la cible. Un test dédié prouve que ce contrôle mord sur une page avec un bouton sans nom
accessible, sans test désactivé (le guard refuse `.skip`/`.fixme`/`.fail`) ; pas de diff visuel par
capture, trop instable entre machines. Pourquoi : les règles jsx-a11y du lint voient le JSX source, pas
le DOM rendu (rôles calculés, composants tiers, contenu dynamique), et une capture comparée ne dit pas
quelle règle est violée.
