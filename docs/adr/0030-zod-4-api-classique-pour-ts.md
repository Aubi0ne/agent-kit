# zod 4 (API classique) pour les profils `ts` et `ts-web`

**Date :** 2026-12-10

Le profil `ts` montrait, dans `src/modules/directory/http.ts`, une validation manuelle de la réponse
HTTP propriété par propriété (`typeof`, `in`) : le modèle que les agents recopient. maisonnee avait
dérivé en ajoutant `zod` 4.6.7 hors template, et aucun exemple ne montrait le module `env` unique
demandé par STD-025 (`import.meta.env` lu sans parse dans un projet `ts-web`). Or STD-011 exige une
entrée externe validée « par un schéma » au point d'entrée, et pstack (lu le 2026-12-09) pose
« Schemas before guards », « External data is untyped until parsed » (JSON, config, variables
d'environnement), types dérivés du schéma et types marqués produits par un garde qui vérifie, jamais
par `as`.

Décision humaine du 2026-12-10, avec l'accord de Claude Opus et d'Orchestrator (Neon) : les profils
`ts` et `ts-web` du kit dépendent de **zod 4.6.7, API classique (`zod`)**, épinglé dans leur
`package.json` en dépendance runtime. `ts-effect` garde `effect/Schema` et ne reçoit pas zod : comme
il étend `ts`, sa couche masque l'exemple de l'annuaire (`http.ts`, `user-id.ts` et leurs tests)
avec la même API publique en `effect/Schema`, pour que l'exemple hérité compile sans zod.

Sources vérifiées le 2026-12-10 : zod 4.6.7 (2026-10-12) affiche environ 475 M de téléchargements
npm par semaine, contre 39 M pour valibot 1.6.0 et 3 M pour arktype 3.0.6 ; Standard Schema 1.1.0
et Standard JSON Schema sont natifs depuis zod 4.2.0 ; licence MIT (vérifiée dans le
`package.json` de zod 4.6.7). La dépendance est justifiée au sens de STD-043 par ce besoin (parser
chaque entrée externe une fois, avec le type inféré), cette adoption et cette maintenance, et la
licence MIT.

Forme imposée aux exemples des profils :

- la réponse HTTP de l'annuaire est lue par un schéma zod dans `http.ts` ; le type manipulé est
  `z.infer` du schéma, jamais recopié à la main ; une réponse malformée lève une erreur nommée
  (`DirectoryResponseError`, code stable) ;
- un `UserId` marqué (`.brand()`) n'est produit que par le parse à la frontière
  (`userIdSchema`/`parseUserId`) ; les exemples utilisent `.exactOptional()` plutôt que `.optional()`
  quand un `undefined` explicite doit être refusé (`exactOptionalPropertyTypes`) ;
- `ts-web` pose un module `env` unique (`src/config/env.ts`) qui parse `import.meta.env` au
  démarrage et lève une erreur nommée listant les variables invalides.

Vérification empirique (AC-3 bis) : avec TypeScript 7.0.2 (tsgo) et `oxlint-tsgolint` 7.0.2009,
`just typecheck` et `just lint` restent verts sans dette ajoutée sur les exemples composés `ts` et
`ts-web` ; le temps médian de `just typecheck` sur l'exemple `ts` passe de 0,27 s à 0,45 s
(2026-12-10, machine du run). zod épingle encore TypeScript 5.5 en interne et aucune source ne
couvre tsgo : c'est un risque consigné, la preuve locale fait foi tant qu'elle reste verte.

Conséquences : un projet frais `ts` ou `ts-web` reçoit zod et ces exemples ; en retrofit, le code
d'exemple n'est pas posé (`.example-files` de `ts`) et la dépendance runtime est à ajouter avec la
spécialisation du projet. La preuve qu'une `string` brute n'est pas un `UserId` est portée par des
assertions de type (`expectTypeOf`) dans les tests d'exemple : si la marque disparaît, le typecheck
échoue. Une suppression inline du type la prouverait aussi, mais `just guard` du kit refuse toute
suppression inline ajoutée (règle 4) — l'exemple ne doit pas apprendre un geste que le guard punit.

Status: accepted

Considered Options:
- **`zod/mini` par défaut** : écarté. Deux API entre les profils (et dans la tête des agents) pour
  un gain de bundle non mesuré ici ; `mini` ne se réexamine que sur une contrainte de bundle prouvée.
- **valibot ou arktype** : écartés le 2026-12-10 sur les téléchargements (39 M et 3 M par semaine
  contre 475 M), l'écosystème d'exemples (pstack montre zod) et la présence déjà adoptée chez
  maisonnee.
- **Rester au garde manuel dans `http.ts`** : écarté. C'est le modèle recopié par les agents, il
  recopie les types à la main et il a déjà dérivé (zod ajouté hors template chez maisonnee).
- **zod aussi dans `ts-effect`, pour l'exemple hérité de `ts`** : écarté. Le profil vit sur
  `effect/Schema` et ses diagnostics ; deux systèmes de validation dans le même profil se
  contrediraient, et la décision borne zod à `ts`/`ts-web`. La couche `ts-effect` masque donc
  l'exemple de l'annuaire en `effect/Schema` (même API publique, mêmes erreurs nommées), ce que la
  suite `ts-effect` de bout en bout vérifie.
- **Prouver le type marqué par une suppression de type dans le test d'exemple** : écarté, voir
  ci-dessus — le guard refuse la suppression inline, `expectTypeOf` prouve la même chose au
  typecheck sans rien couper.
