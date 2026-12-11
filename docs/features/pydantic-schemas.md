# Schémas pydantic aux frontières du profil `python`

## Ce que ça fait

Le profil `python` dépend de pydantic 2.14.4 (ADR 0031 du kit) : toute entrée externe est parsée
une fois à la frontière par un modèle, le type vient du modèle (`_http.py` lit la réponse de
l'annuaire en `strict`/`frozen`, champs inconnus ignorés ; le domaine `config` parse
l'environnement depuis un `Mapping` injecté, au démarrage de `__main__`). Un `UserId` marqué
(`NewType`) n'est produit que par `parse_user_id`, dans l'adaptateur ; le port public garde
`str`, comme le `port.ts` de zod. Une réponse malformée lève `DirectoryError` nommant les champs
fautifs, un identifiant vide lève `InvalidUserIdError`, un environnement invalide lève
`InvalidEnvError` nommant les variables fautives.

## Preuves

| Critère | Commande | Preuve attendue |
| --- | --- | --- |
| `_http.py` au schéma, réponse malformée → erreur nommée, contrat du fake inchangé et vert | `./tests/stacks.test.sh python` | `stack python : tous les cas passent` |
| `UserId` marqué produit par le parse seul (canary `user-id-brand`) ; `config` unique testé | `./tests/stacks.test.sh python` | `stack python : tous les cas passent` |
| Retrofit `python` : la dépendance runtime n'est pas exigée du legacy | `./tests/retrofit.test.sh python` | `retrofit python : tous les cas passent` |
| ADR du kit indexée, navigation des docs à jour | `just check-docs` | sortie sans erreur |
| Le kit reste vert | `just check` | `RESULT: PASS` |

## Hors périmètre

`pydantic-settings` par défaut (ADR 0031 : le seam `config` l'accueille quand un besoin
`.env`/secrets/CLI est prouvé), `msgspec` (besoin de performance non prouvé), un `UserId` de
domaine porté par le contrat des trois stacks à la fois.

## Risques connus

Poids runtime d'une dépendance Rust dans un profil jusque-là sans dépendance : sur l'exemple
composé, `just typecheck` (pyright strict) passe d'une médiane de 3,0 s à 3,9 s (2026-12-11,
machine du run), lint (ruff) vert sans dette ajoutée. La suite de bout en bout installe les
dépendances et prend plusieurs minutes.
