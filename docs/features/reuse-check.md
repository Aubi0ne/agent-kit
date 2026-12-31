---
globs:
  - harness/core.ts
  - harness/cage.ts
  - tests/core.test.ts
---

# Réutilisation d'un `just check` vert dans un run

## Ce que ça fait

Le Harness ne rejoue pas `just check` pour un résultat déjà vert dans le même run :

- un gate refusé pour des fichiers protégés seulement, puis levé, rejoue seulement `just guard` ;
- `just verify` tourne toujours ; seul son appel interne à `just check` est court-circuité quand le
  check vert du gate couvre le même commit et un arbre propre, et `verify.log` cite le journal
  d'origine (`journal d'origine : …`). L'étape propre à `verify` (e2e, captures, guard du template)
  s'exécute et peut encore échouer.

La clé de réutilisation est calculée par le Harness depuis le commit et la propreté de l'arbre
(`git rev-parse HEAD`, `git status --porcelain`) ; le cache et les journaux vivent dans les
artefacts du run, hors du worktree. Le signal qui court-circuite `just check` est porté par
l'environnement et une enveloppe `just` fournis par le Harness hors du worktree : un fichier écrit
par l'agent dans son worktree ne peut donc pas simuler un check vert. Un commit différent, un arbre
sale, une lecture git en échec ou un check rouge ne réutilisent rien et relancent le contrôle. Le
même comportement vaut sur
l'hôte (`runGate`, `runVerify`) et en Cage (`cageGate`, `cageVerifyMachine`), sans partage entre
deux runs ni avec la CI.

## Preuves

| Critère | Commande | Preuve attendue |
| --- | --- | --- |
| Levée bornée en auto : seul `just guard` rejoué si `just check` vert | `just check-core` | vert sur « réutilisation : levée bornée en auto rejoue seul le guard si check vert sur ce commit (AC-1) » |
| `just verify` tourne toujours ; seul l'appel interne à `just check` est réutilisé et `verify.log` cite le journal d'origine | `just check-core` | vert sur « réutilisation : un just check vert au gate est réutilisé par just verify et cité dans verify.log (AC-2) » et « réutilisation : just verify s'exécute toujours, même quand le check du gate est vert (AC-2) » |
| Commit différent, arbre sale ou check rouge : rien n'est réutilisé | `just check-core` | vert sur « réutilisation : commit différent, arbre sale ou check rouge ne réutilisent rien (AC-3) » |
| Lecture git en échec : le check n'est pas réutilisé | `just check-core` | vert sur « réutilisation : une lecture git en échec ne réutilise pas le check vert (STD-010, AC-3) » |
| Clé calculée par le Harness ; un fichier du worktree ne simule pas un check vert | `just check-core` | vert sur « réutilisation : clé calculée par le Harness, un fichier du worktree ne simule pas un check vert (AC-4) » |
| Même comportement hôte et Cage avec faux Exécuteur | `just check-core` | vert sur « réutilisation : même comportement en mode hôte et en mode Cage avec un faux Exécuteur (AC-5) » |
| Le kit reste vert | `just check` | `RESULT: PASS` |

## Hors périmètre

- Paralléliser `just check` (#402).
- Réutiliser un résultat entre deux runs ou entre l'hôte et la CI.

## Risques connus

- La réutilisation suppose un arbre git propre : un fichier non suivi ou modifié relance le contrôle.
- Le cache est local au dossier d'artefacts du run ; il disparaît avec lui et n'est pas relu par un
  autre run.
