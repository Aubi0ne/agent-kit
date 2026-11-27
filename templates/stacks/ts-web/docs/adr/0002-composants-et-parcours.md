# Composants comme entrées de module, parcours réels dans un navigateur

Un composant qu'un autre module ou l'app utilise est une entrée publique de son module
(`src/modules/<domaine>/Greeting.tsx`), comme `index.ts` (ADR 0001) ; la logique reste en TypeScript
pur, testée sans DOM. Les composants se testent avec Vitest + jsdom + Testing Library (`just unit`), les
parcours réels avec Playwright sur le build de production (`e2e/`, `just integration` et `just verify`,
hors de `just check` pour garder la boucle courte). Pourquoi : un test par le rôle et le texte visibles
survit aux refactorings, et seul un vrai navigateur prouve que la page marche.
