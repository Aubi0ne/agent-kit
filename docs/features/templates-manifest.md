---
globs:
  - scripts/compose.sh
  - tests/template.test.sh
  - tests/delivery.test.sh
  - tests/retrofit.test.sh
  - tests/profiles.test.sh
  - templates/stacks/*/vitest.config.ts
---

# Manifeste de pose et diff des templates

## Ce que ça fait

`scripts/compose.sh` écrit `.agent-kit.json` à la racine du projet posé, sans jamais écraser un
manifeste existant : `kit_ref` (tag exact de `HEAD`, sinon SHA), `kit_sha`, `stack` (chaîne résolue
des profils, `.extends` inclus, vide pour `none`), `forge` et `delivery`. Le manifeste est stable et
sert de contrat de pose.

`scripts/compose.sh --diff <cible>` relit ce manifeste, recompose le socle d'origine dans un dossier
temporaire (sans les fichiers `.example-files`) et liste `DIFF <fichier>` pour chaque fichier du
socle différent ou absent côté projet ; un `.gitignore` ne compte que si une ligne du socle y manque. La cible n'est jamais modifiée. Codes de sortie : `0` aucune
dérive, `1` dérive listée, `2` erreur (manifeste absent ou invalide, option). Sans manifeste, `--diff`
échoue explicitement sans rien écrire.

L'alignement parent/enfant des profils TS couvre aussi les clés communes de `vitest.config.ts`
(dont `retry: 0`), `biome.json` et `stack.just`, en plus des versions, règles oxlint, options
`tsconfig`, `knip` et opt-outs ; `retry: 0` est présent dans `ts`, `ts-web` et `ts-effect`.

## Preuves

| Critère | Commande | Preuve attendue |
| --- | --- | --- |
| Manifeste dans chaque profil composé (gitlab, external) et chaque forge/delivery | `just check-templates` | `ok manifeste : .agent-kit.json valide pour chaque profil…`, `ok delivery : … manifeste…` |
| `--diff` liste une dérive seule, sans toucher l'arbre ; un `.gitignore` fusionné n'est pas une dérive ; sans manifeste, refus code 2 sans écriture | `just check-stacks <stack>` (réseau, hors `just check`) | `ok retrofit ts : --diff …` |
| Alignement parent/enfant étendu (biome, vitest, stack.just) et canary de retrait de `retry: 0` | `just check-templates` | `ok profils : enfants alignés…`, `ok profils : alignement : retrait de retry: 0 d'un enfant refusé` |
| Parcours retrofit de bout en bout (réseau) | `./tests/retrofit.test.sh ts` | `ok retrofit ts : --diff : fichier modifié signalé seul (DIFF GLOSSARY.md), code 1, arbre intact` |
| Le kit reste vert | `just check` | `RESULT: PASS` |

## Hors périmètre

Aucun `apply` automatique ni écrasement : `--diff` ne fait que lister. Pas d'adoption Copier/cruft,
pas de réécriture du contenu des templates hors ajout de `retry: 0` aligné, pas de changement du
`kit_ref` du Home, pas d'ajout `.devcontainer`/`.vscode`. Le banc sur un projet réel est rapporté
dans la PR qui introduit ce manifeste, pas rejoué par `just check`.

## Risques connus

`--diff` recompose avec les templates du checkout courant et exclut `.agent-kit.json` de la
comparaison (`kit_ref`/`kit_sha` suivent le HEAD du kit, pas les templates) : un commit du kit sans
changement de template laisse donc le code 0. Un fichier de `project-base` dont le chemin est masqué
par un `.example-files` de stack est écarté du périmètre pour ne pas signaler un exemple comme socle.
