# Schémas zod aux frontières des profils `ts`/`ts-web`

## Ce que ça fait

Les profils `ts` et `ts-web` dépendent de zod 4.6.7 (API classique, ADR 0030 du kit) : toute entrée
externe est parsée une fois à la frontière par un schéma, le type est inféré du schéma
(`http.ts` lit la réponse de l'annuaire, `src/config/env.ts` parse `import.meta.env` de `ts-web`
au démarrage). Un `UserId` marqué (`.brand()`) n'est produit que par le parse ; une réponse
malformée lève `DirectoryResponseError`, un environnement invalide lève `InvalidEnvError` nommant
les variables fautives. `ts-effect` garde `effect/Schema` et ne reçoit pas zod : sa couche masque
l'exemple de l'annuaire hérité de `ts` (`http.ts`, `user-id.ts`, leurs tests) en `effect/Schema`,
même API publique.

## Preuves

| Critère | Commande | Preuve attendue |
| --- | --- | --- |
| `http.ts` au schéma, réponse malformée → erreur nommée, contrat du fake inchangé et vert | `./tests/stacks.test.sh ts` | `stack ts : tous les cas passent` |
| `UserId` brandé produit par le parse seul ; `env` unique de `ts-web` testé | `./tests/stacks.test.sh ts-web` | `stack ts-web : tous les cas passent` |
| `ts-effect` sans zod : exemple annuaire masqué en `effect/Schema`, même API publique | `./tests/stacks.test.sh ts-effect` | `stack ts-effect : tous les cas passent` |
| Retrofit `ts` : la dépendance runtime n'est pas exigée du legacy | `./tests/retrofit.test.sh ts` | `retrofit ts : tous les cas passent` |
| ADR du kit indexée, navigation des docs à jour | `just check-docs` | sortie sans erreur |
| Le kit reste vert | `just check` | `RESULT: PASS` |

## Hors périmètre

La règle de lint custom contre les gardes manuelles (seulement sur récurrence repérée par
`just guardrail-mine`), `zod/mini` (ADR 0030), la migration de maisonnee, wishmark et voyages
(tickets de suivi).

## Risques connus

zod épingle encore TypeScript 5.5 en interne et aucune source ne couvre tsgo : la preuve est
locale — `just typecheck` et `just lint` verts sans dette ajoutée sur `ts`/`ts-web` composés, avec
un temps médian de `just typecheck` passé de 0,27 s à 0,45 s sur l'exemple `ts` (2026-12-10). Les
suites de bout en bout installent les dépendances et prennent plusieurs minutes.
