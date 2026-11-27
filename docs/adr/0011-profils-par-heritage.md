# Profils de stack par héritage : ts-web étend ts

Un profil peut en étendre un autre (`templates/stacks/<profil>/.extends`, un nom de profil) :
`compose.sh` pose le profil, puis ceux qu'il étend, chacun sans écraser ce qui est déjà posé ; en
retrofit, les `.example-files` de toute la chaîne s'appliquent. `ts-web` ne contient donc que ce qui
diffère de `ts` (React, Vite, Playwright, règles jsx-a11y, recettes `integration`, `verify`, `dev`) et
hérite du reste (modules, frontières, canaries, ADR 0001). Pourquoi : une amélioration de `ts` (ex. le
lint type-aware) profite au web sans copie à resynchroniser.
