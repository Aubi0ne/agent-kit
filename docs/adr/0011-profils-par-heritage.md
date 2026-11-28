# Profils de stack par héritage : ts-web étend ts

Un profil peut en étendre un autre (`templates/stacks/<profil>/.extends`, un nom de profil) :
`compose.sh` pose le profil, puis ceux qu'il étend, chacun sans écraser ce qui est déjà posé ; en
retrofit, les `.example-files` de toute la chaîne s'appliquent. `ts-web` ne contient donc que ce qui
diffère de `ts` (React, Vite, Playwright, règles jsx-a11y, recettes `integration`, `verify`, `dev`) et
hérite du reste (modules, frontières, canaries, ADR 0001). Pourquoi : un profil web ne recopie pas
l'exemple, les canaries ni les frontières de `ts`.

La couche est par fichier entier : un fichier présent dans l'enfant masque celui du parent. `ts-web`
recopie donc ce qu'il étend (`package.json`, `tsconfig.json`, `.oxlintrc.json`, `knip.json`,
`biome.json`, `vitest.config.ts`, `stack.just`, `docs/lint-opt-outs.md`) ; une amélioration de `ts` est
à reporter dans ces copies. `tests/profiles.test.sh` (dans `just check`) refuse qu'elles divergent :
mêmes versions d'outils, règles oxlint, options strictes, `ignoreDependencies` et opt-outs du parent.
