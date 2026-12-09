# Règles UI/UX du template `ts-web`

## Ce que ça fait

Le profil `ts-web` pose `docs/agents/ui-rules.md` (13 règles `UI-nn` avec autorité, preuve et pièges)
et une ligne de pointeur dans `## Pointeurs` de l'`AGENTS.md` du projet. Les autres profils ne le
posent pas : le bloc conditionnel `ui-rules` de `scripts/compose.sh` le retire.

## Preuves

| Critère | Commande | Preuve attendue |
| --- | --- | --- |
| Fichier, pointeur unique et absence de marqueurs pour `ts-web` ; fichier et pointeur en retrofit ; ni fichier ni pointeur pour `ts` | `./tests/ui-rules.test.sh` | `ui-rules : tous les cas passent` |
| 13 règles `UI-01`…`UI-13`, sévérité (`jugement`/consensus jamais `blocker`) et budgets `ui-references/` | `just check-guardrails` | `pass` sur les tests `ui-rules` et `ui-references` |
| Le fichier n'est pas exclu du retrofit | `./tests/ui-rules.test.sh` | `ok   ui-rules : hors .example-files…` |
| Profil complet de bout en bout (réseau) | `./tests/stacks.test.sh ts-web` | `stack ts-web : tous les cas passent` |
| Retrofit de bout en bout (réseau) | `./tests/retrofit.test.sh ts-web` | `retrofit ts-web : tous les cas passent` |
| Le kit reste vert | `just check` | `RESULT: PASS` |

## Hors périmètre

Les choix esthétiques (`templates/stacks/ts-web/docs/design/DESIGN.md`, #147), les budgets de performance (#145) et les normes
déjà mécanisées par `axe`/`jsx-a11y` (#144).

## Risques connus

Les deux suites de bout en bout installent les dépendances et prennent plusieurs minutes. La preuve
`./tests/ui-rules.test.sh` couvre le contrat de composition sans réseau ; elle est appelée par
`./tests/profiles.test.sh`, donc par `just check`.
