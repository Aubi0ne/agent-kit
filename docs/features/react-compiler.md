# React Compiler dans le profil `ts-web`

## Ce que ça fait

Le profil `ts-web` active React Compiler 1.0 dans `vite.config.ts` par l'option `compiler: true`
de `@vitejs/plugin-react` 6.3.0 (transform `oxc-transform-react` 0.156.0, épinglé dans la plage
peer du plugin ; le preset Babel de maisonnee reste le repli documenté dans l'ADR 0006 du
template). Le compilateur mémoïse composants et hooks dans le build de production sans passe
supplémentaire ; `e2e/react-compiler.spec.ts` prouve que les caches d'`App` et `Greeting` sont
dans le bundle servi par `vite preview` (rouge sans compilateur), et les parcours Playwright
existants jouent ce build compilé. Vitest (jsdom) exécute volontairement le code non compilé :
l'écart et ses raisons sont dans l'ADR 0006 du template, et les
`useMemo`/`useCallback`/`memo` manuels ont leur ligne dans `docs/lint-opt-outs.md` du template
(pas d'ajout pour la performance, pas de règle de lint sans récurrence).

## Preuves

| Critère | Commande | Preuve attendue |
| --- | --- | --- |
| Build de production compilé (caches observés dans le bundle) et parcours `vite preview` verts, sur le profil composé | `./tests/stacks.test.sh ts-web` | `stack ts-web : tous les cas passent` |
| Retrofit `ts-web` vert avec la dépendance du compilateur (fusion des devDependencies, aucun exemple e2e posé) | `./tests/retrofit.test.sh ts-web` | `retrofit ts-web : tous les cas passent` |
| Composition des profils et alignement enfant/parent inchangés | `./tests/profiles.test.sh` | `profils : tous les cas passent` |
| Le kit reste vert | `just check` | `RESULT: PASS` |

## Hors périmètre

Le linter du compilateur (`react-compiler/react-compiler`, oxlint ne l'offre pas), le preset
Babel du compilateur (repli documenté, ADR 0006 du template), Vitest compilé (écart documenté,
même ADR), et la suppression des mémoïsations manuelles déjà présentes dans les projets
existants.

## Risques connus

Le support natif du compilateur dans `@vitejs/plugin-react` est déclaré expérimental par le
plugin, et sa plage peer pour `oxc-transform-react` est étroite (`>=0.152.0 <0.157.0` pour la
6.3.0) : l'épingle 0.156.0 borne le risque, et chaque bump du plugin impose de revérifier le
spec e2e. Les marqueurs de ce spec (`memo_cache_sentinel` en double occurrence, `.c)(N)` des
caches d'`App` et `Greeting`) sont en outre couplés aux versions épinglées de React et à
l'exemple ; le spec est rouge sans compilateur (sentinel en une seule occurrence, celle des
internes React). Le transform ne compile que le code client ressemblant à un composant ou un
hook (filtre du plugin) : un composant atypique peut échapper à la compilation par défaut de
React. La chaîne d'approvisionnement pnpm (`minimumReleaseAge: 1440`, profil `ts` hérité)
retarde l'adoption des versions du compilateur publiées depuis moins de 24 h.

Temps mesurés sur la machine du run (2026-12-11, projet composé en spike, un échantillon
chacun) : `just test` avant 56 s (check 49 s, integration 8 s), après 58 s (check 50 s,
integration 7 s) — écart dans le bruit de `check` (canaries) ; le build de l'exemple fait
~0,5–0,9 s avant et ~0,2–0,3 s après sur deux échantillons, aucun surcoût observé (passes
restées distinctes : le preset Babel mesuré en spike ajoutait ~1 s au build de l'exemple).
L'intégration ajoute un spec de lecture du bundle déjà construit par le webServer Playwright.
