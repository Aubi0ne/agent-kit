# Syntaxe TypeScript effaçable uniquement (`erasableSyntaxOnly`) dans les profils TS

**Date :** 2026-12-12

**Statut :** accepted

Les profils `ts`, `ts-web` et `ts-effect` imposent `erasableSyntaxOnly: true` : le code des
projets générés ne contient que du TypeScript dont les types peuvent être simplement effacés pour
donner du JavaScript valide. Sont donc refusés les `enum` TypeScript (qui fabriquent un objet à
l'exécution), les propriétés-paramètres (`constructor(private x: T)`, qui inventent une affectation)
et les namespaces à code runtime. Les anciens décorateurs expérimentaux (`experimentalDecorators`,
`emitDecoratorMetadata` — le modèle de NestJS/Angular) sont de même refusés ; les décorateurs
standard TC39 passent le typecheck mais Node les rejette encore à l'exécution directe.

Pourquoi : Node exécute les fichiers `.ts` directement, sans étape de build, précisément sous
cette condition — le type stripping est stable depuis Node 24.12/25.2 avec `erasableSyntaxOnly`
recommandé par la doc TypeScript 5.8+. La même syntaxe tourne telle quelle sous Bun et Deno, et
sous les transpileurs qui se contentent d'effacer les types (Oxc, SWC, esbuild) : c'est le plus
petit dénominateur commun portable. Les équivalents effaçables couvrent les besoins : types union
et objets `as const` ou schémas (`z.enum([...])`, `z.infer`) au lieu d'enums, champs déclarés
explicitement au lieu de propriétés-paramètres, fabriques explicites ou `Layer` d'Effect au lieu
de décorateurs d'injection — sans magie invisible pour les outils statiques du kit
(dependency-cruiser, knip lisent les imports, pas un conteneur runtime).

La sortie existe et elle est au niveau du profil, jamais fichier par fichier : un projet dont le
framework exige décorateurs ou enums (NestJS, Angular, code généré à enums) choisit un profil avec
étape de build et assume la sortie, consignée dans `docs/lint-opt-outs.md` du projet (le guard
impose une entrée motivée pour toute modification de `tsconfig`) ou comme profil enfant privé du
Home (#350). La parité entre profils est vérifiée par `tests/profiles.test.sh` : un profil enfant
ne peut pas assouplir le flag sans casser l'héritage documenté.

Considérations écartées : lever l'interdiction au cas par cas — casserait l'exécution Node sans
build et réintroduirait des constructions invisibles aux vérificateurs statiques ; ajouter une
règle `STD-xxx` — la contrainte est déjà mécanique (`tsc` + parité des profils), une règle de
review serait un doublon sans preuve supplémentaire.

Sources vérifiées le 2026-12-12 : doc Node « Modules: TypeScript » (type stripping stable
v24.12.0/v25.2.0, erreurs sur enums/namespaces à code/propriétés-paramètres, décorateurs en erreur
de parse), doc TypeScript 5.8+ (`erasableSyntaxOnly`), synthèse complète dans
`docs/research/stacks-comparaisons-2026-12-12.md`.
