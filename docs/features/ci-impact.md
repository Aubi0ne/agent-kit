# CI par impact

## Ce que ça fait

La CI du kit est coupée en deux workflows indépendants :

- `pr-meta.yml` porte les contrôles légers (`guard`, `actionlint`, `pr-title`) et se déclenche sur
  `pull_request` `opened`, `edited`, `synchronize`, `reopened`, `labeled`, `unlabeled`, ainsi que
  sur `push` vers `main`. Éditer le corps d'une PR ou poser un label ne relance que ce workflow.
- `check.yml` porte les jobs lourds (`check`, `stacks`, `forges`) et se déclenche sur `opened`,
  `synchronize`, `reopened` et `push` vers `main`, avec son propre groupe `concurrency`. Ajouter un
  label n'annule donc plus des jobs `stacks` en cours.

Les deux workflows répondent aussi à `merge_group` (ADR 0027) : la file exige `check`, `guard` et
`pr-title`, donc les contrôles légers rapportent eux aussi un check sur le groupe, et la levée du
guard relit le label `allow-guard-changes` de la PR dont la ref de file porte le numéro.

Le job `plan` de `check.yml` calcule l'impact d'une PR avec `git diff --name-only`, sans action
tierce : `scripts/ci-plan.mjs` associe les chemins aux profils `python`, `ts`, `ts-web` et
`ts-effect`, et décide si `forges` doit tourner. Les dépendances partagées
(`templates/project-base/**`, `templates/forges/**`, `scripts/compose.sh`, `tests/stacks.test.sh`,
`tests/retrofit.test.sh`, `justfile`, `.github/workflows/**`, `.github/actions/**`) réveillent tous
les stacks et la forge : le retrofit compose chaque stack avec `--forge gitlab`. Seules les
dépendances de test propres à la forge (`tests/gitlab-ci.*`, `tests/release.test.sh`,
`.gitlab-ci.yml`) ne réveillent aucun stack. Une modification de `ts` rejoue `ts`, `ts-web` et
`ts-effect` (héritage, ADR 0011). Sur `push` vers `main`, tout tourne. Source unique du périmètre,
ce fichier est aussi celui que rejoue `/verify` : hors Cage, sur l'hôte, il lance
`just check-stacks <stack>` pour chaque stack impacté par le diff — et rien quand la liste est
vide (#275). `just check-stacks` sans argument (ou `all`) prouve les quatre profils ; un nom
inconnu est refusé avant tout lancement. Ces preuves réseau ne rejoignent ni `just check` ni la Cage.

Le filtrage est fait par les `if:` des quatre jobs `stacks (<profil>)`
(`contains(fromJSON(needs.plan.outputs.stacks), '<profil>')`) et du job `forges`, jamais par
`paths:` au niveau du workflow : les checks requis de `main` gardent leur nom, et un job sauté vaut
succès. `actionlint` tourne une seule fois dans `pr-meta`, plus quatre fois dans les jobs
`stacks`. Pour `ts-web`, `sudo apt-get update` est retenté trois fois avant
`playwright install-deps chromium` afin d'absorber les indisponibilités transitoires des miroirs apt
(#263).

## Preuves

| Critère | Commande | Preuve attendue |
| --- | --- | --- |
| Routage : docs-only → 0 stack, `ts-web` seul → `ts-web`, `project-base` ou `forges` → 4 stacks + forge, héritage `ts` | `just check-ci-plan` | 12 lignes `✔`, `ℹ pass 12` |
| `check-stacks` : stack inconnu refusé, un stack et `all` dispatchés vers `stacks` + `retrofit` (stubs), stacks impactés sur fixtures de diffs, consigne `/verify` hors Cage, absent de `just check` | `just check-stacks-unit` | `check-stacks : tous les cas passent` |
| Workflows valides (expressions, shells, schéma) | `uvx --from actionlint-py actionlint .github/workflows/*.yml` | aucune sortie, code 0 |
| Le kit reste vert | `just check` | `RESULT: PASS` |

## Hors périmètre

Le label `allow-protected-changes` et l'exception Dependabot (ticket séparé). La levée de guard sur les fichiers protégés de ce
changement (CI, `justfile`, `scripts/`, `tests/`) suit le circuit humain habituel.

## Risques connus

- Le guard ne vit plus dans le job `check` : la protection de `main` doit exiger le check `guard`
  (ainsi que `actionlint` et `pr-title` s'ils ne l'étaient pas déjà), sinon une PR peut les
  contourner tout en gardant `check` vert.
- Un job sauté vaut succès pour un check requis : une erreur de routage peut verdir une PR sans
  rejouer un stack. Les tests de `scripts/ci-plan.mjs` couvrent les chemins partagés, mais un
  nouveau répertoire de dépendance doit être ajouté à `SHARED` / `FORGE_ONLY` dans le même
  changement.
- Le plan lit le diff de la PR via `github.event.pull_request.base.sha` (ou
  `github.event.merge_group.base_sha` en file de merge) ; un checkout sans l'objet de base ferait
  échouer le job `plan` (les jobs lourds sont alors sautés), pas passer la CI.
