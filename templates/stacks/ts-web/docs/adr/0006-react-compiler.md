# React Compiler dans le build, Vitest hors compilateur

Le profil active React Compiler 1.0 dans `vite.config.ts` par l'option `compiler: true` de
`@vitejs/plugin-react` 6.3.0, qui fait passer `oxc-transform-react` (port Rust du compilateur,
même passe que le transform JSX, Fast Refresh conservé en dev) sur le code client qui ressemble
à un composant ou un hook. Une seule dépendance ajoutée, épinglée `oxc-transform-react` 0.156.0
(MIT, Oxc) : la plage peer du plugin 6.3.0 est étroite (`>=0.152.0 <0.157.0`) et 0.156.0 est la
dernière version de cette plage, celle des devDependencies propres du plugin — à réexaminer à
chaque bump du plugin (justification STD-043 : le peer est requis par l'option, pas un ajout
gratuit). Sur l'exemple, la sortie compilée est celle du compilateur de référence (caches
`c(3)`/`c(4)`, `react/compiler-runtime`) et le build ne montre aucun surcoût observé.

Pourquoi pas le preset Babel (`reactCompilerPreset()` + `@rolldown/plugin-babel` +
`babel-plugin-react-compiler`, trio `@babel/core` 7.29.13 / `0.3.1` / `1.0.0` déjà prouvé chez
maisonnee sur les mêmes versions) : trois dépendances et une passe Babel en plus (mesurée :
build de l'exemple ~1,2–1,8 s contre ~0,2–0,3 s en natif sur la machine du run). Le natif est
déclaré expérimental par le plugin : c'est le risque assumé de cette ADR, borné par l'épingle
peer et par la preuve e2e ci-dessous ; le preset Babel reste le repli documenté si le port Rust
faiblit.

Écart assumé : Vitest (jsdom) exécute le même code **sans** compilateur — `vitest.config.ts` ne
charge pas les plugins de `vite.config.ts` (vérifié : le composant enfant se re-rend quand son
parent change d'état sans lien avec ses props). Câbler Vitest demanderait d'y recopier
l'option : la config de test est protégée par `just guard`, la couverture v8 et les mutants
Stryker liraient alors des branches injectées par le compilateur, et la boucle unitaire
ralentirait pour un gain nul — pour du code conforme aux Rules of React (déjà lintées, canary
`rules-of-hooks`), le compilateur est une optimisation transparente. Le chemin compilé est prouvé
là où il est livré : `e2e/react-compiler.spec.ts` lit le bundle de production construit avant
`vite preview` et y observe les caches d'`App` et `Greeting` (le sentinel seul ne suffit pas, les
internes de React le définissent déjà), et les parcours Playwright jouent le build compilé.

Mémoïsation manuelle (`useMemo`/`useCallback`/`memo`) : voir la ligne du 2026-12-11 dans
`docs/lint-opt-outs.md` — pas d'ajout pour la performance, pas de règle de lint sans récurrence.
Le linter du compilateur (`react-compiler/react-compiler`) reste hors profil tant qu'oxlint ne
l'offre pas.
