---
name: verify
description: Prouve qu'un changement marche en conditions réelles — démarre l'app/service, joue le scénario utilisateur de bout en bout, produit des artefacts vérifiables. Utiliser après `just guard && just check`, avant toute review ou PR, et quand un workflow demande /verify.
---

# /verify — preuve comportementale

Les tests prouvent le code ; ce skill prouve le **comportement**. Un résultat sans artefact
vérifiable est un échec.

## Entrées
- Le ticket (critères d'acceptation + section « Preuve /verify attendue »).
- Les cartes de feature ciblées par le diff (injectées par le brief) ; à défaut, `docs/features/README.md`.
- `VERIFY_ARTIFACTS_DIR` : dossier des preuves, **hors du dépôt** (défaut `/tmp/verify`).
  N'écris rien dans le worktree : un arbre sale fait échouer le workflow.

## 0. Plan boîte noire (avant toute sonde)
Lire **uniquement** le ticket, les cartes de feature ciblées (à défaut `docs/features/README.md`) et
ce skill — pas `src/`, pas `git diff` : on prouve ce que l'utilisateur observe, pas ce que le code
dit faire. Écrire `$VERIFY_ARTIFACTS_DIR/plan.md` :
pour chaque critère `AC-n` (identifiant cité), le cas nominal, au moins un cas limite ou d'erreur, et
comment l'observer depuis l'extérieur. Le harnais refuse une preuve sans `plan.md` couvrant chaque
`AC-n` du ticket. Si démarrer l'app oblige à lire du code, le dire dans `proofSummary`.

Une carte ciblée qui déclare une `Référence visuelle` exige une capture (ou vidéo) du parcours au
viewport indiqué dans `$VERIFY_ARTIFACTS_DIR`, puis une comparaison explicite : écarts listés, ou
« Non prouvé » si la référence manque. Un build vert ne vaut jamais preuve visuelle.

## `just verify` et le harnais
Dans `ticket-to-pr`, le harnais lance lui-même `just verify` (s'il existe) avant le vérificateur, avec
le journal dans `$VERIFY_ARTIFACTS_DIR/verify.log` : le lire, ne pas le relancer. Rouge, il vaut défaut
sans vérificateur ; coupé par le délai, preuve incomplète. Les sondes ci-dessous complètent ce journal.
Une sonde longue tourne avec sa sortie dans un fichier et on attend sa fin : jamais de soumission
pendant qu'une commande tourne.

## 1. Démarrer
[TODO: CUSTOMIZE] Commande exacte, port, variables d'env, données de démo, signal de disponibilité.
Logs du service dans `$VERIFY_ARTIFACTS_DIR/`, démarrage en arrière-plan, attente active du signal (jamais un `sleep` fixe).

## 2. Jouer le scénario réel
[TODO: CUSTOMIZE] Le parcours utilisateur, par l'interface publique (HTTP, CLI, UI pilotée
par navigateur) — jamais en appelant le code interne. Couvrir chaque critère d'acceptation du ticket.

## 2 bis. `just prove` — rouge sur la base, vert sur HEAD (tickets bug)
Sur un ticket **bug**, prouver que le correctif change le comportement observé, et pas seulement
que `HEAD` est vert :

```bash
just prove "<commande>" <base>                 # échoue sur <base>, passe sur HEAD
just prove --repro-commit <sha> "<commande>"   # commit 1 = repro rouge, commit 2 (HEAD) = fix vert
```

`<commande>` est n'importe quelle commande exécutable : test unitaire, script CLI, `curl` HTTP,
scénario Playwright. `prove` la lance dans un worktree jetable de `<base>` (nettoyé dans tous les
cas) : elle doit y échouer, puis réussir sur HEAD. Il échoue si la commande passe déjà sur la base
(aucune régression à prouver) ou si elle échoue encore sur HEAD.

La sortie distingue un échec **COMPORTEMENTAL** d'un échec **COMPILATION/IMPORT** : un test ajouté
par le correctif n'existe pas encore sur la base, d'où le second cas. Le mode `--repro-commit <sha>`
vise le commit 1 du pattern à deux commits (repro rouge), HEAD étant le commit 2 (fix vert).

Optionnel : s'il n'existe pas de *seam* propre (commande non isolable, dépendance non versionnée
absente du worktree, service externe), ne pas forcer — le signaler dans `Non prouvé` du corps de
PR. Un changement non-bug n'a jamais besoin de `just prove`.

## 3. Preuve attendue
[TODO: CUSTOMIZE] Liste des artefacts, ex. :
- `$VERIFY_ARTIFACTS_DIR/scenario.log` : commandes jouées + réponses (codes, corps tronqués) ;
- captures `<écran>-<thème>.png` pour toute UI touchée.

## 4. Verdict
- `defect` : un comportement **observé** contredit le ticket — l'app ne démarre pas, un critère donne
  le mauvais résultat, erreur ou stack trace dans les logs pendant le scénario. `defects` donne
  l'`AC-n`, un artefact non vide qui le montre et ce qui a été vu : sans artefact, le harnais reclasse
  le verdict en `incomplete`.
- `incomplete` : rien de faux observé, mais des `AC-n` n'ont pas pu être observés (sonde coupée,
  environnement absent) : `unprovenIds`. L'auteur n'a rien à corriger ; le harnais re-vérifie.
- `pass` : tout le plan est observé, hors critères `[après merge]` du ticket (prouvés par leur rejeu,
  listés dans `unprovenIds` et « Non prouvé »).
- Un artefact listé au §3 manque ou est vide, ou `plan.md` ne couvre pas chaque `AC-n` : la preuve
  n'est pas `pass`. Une commande sans sortie attendue (ex. `rg` sans match) consigne sa commande et
  `exit=$?` : un fichier vide n'est pas une preuve.
- [TODO: CUSTOMIZE] critères propres au projet (perf, a11y…).

## 5. Arrêter et rendre compte
Arrêter tout ce qui a été démarré. Rendre :
`{ verdict: "pass" | "defect" | "incomplete", proofSummary, artifacts, defects?, unprovenIds? }` —
`proofSummary` cite ce qui a été observé (pas ce qui était attendu), avec une ligne « Non prouvé : … » ;
`artifacts` = chemins absolus existants, `plan.md` et `verify.log` compris.
