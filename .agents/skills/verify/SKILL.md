---
name: verify
description: Preuve comportementale d'un changement du kit lui-même (guard du template, harness et adapters de workflows, standards, skills). Utiliser après `just guard && just check` sur le kit, et quand ticket-to-pr demande /verify sur agent-kit.
---

# /verify — Agent Kit

Preuves dans `VERIFY_ARTIFACTS_DIR` (défaut `/tmp/verify`), jamais dans le dépôt.

## Scénario
1. `just verify` doit finir par `RESULT: PASS`. Dans la Cage, il enchaîne `just check` (sortie
   bornée, journal complet dans `check-tests.log`) et le guard du template (rouge puis levé,
   `scratch-guard-1.log`/`scratch-guard-2.log`) ; il ne lance aucun Docker (AC-1, ADR 0019).
   - **Dans `ticket-to-pr`, le harnais l'a déjà lancé dans la Cage** (`core.runVerify`, ADR 0021) :
     le journal est `$VERIFY_ARTIFACTS_DIR/verify.log`. Ne le relance pas : lis-le.
   - **Hors workflow, sur l'hôte**, lance `just verify-host` : il ajoute les contrôles d'hôte Docker
     `just check-cage` (Canary, `cage.log`) et `just check-executor` (cages Docker, `executor.log` ;
     `npm ci` dans `executors/sandcastle/`). Ces contrôles ne tournent jamais dans la Cage et ne se
     sautent selon aucune variable d'environnement ; prérequis absent = code 69, classé `env`.
     `just verify-host > "$VERIFY_ARTIFACTS_DIR/verify.log" 2>&1`, en attendant sa fin.
2. Lis `check.log` et `check-tests.log` : `RESULT: PASS` et les tests des AC (par exemple
   `Canary : mode namespace`, le refus `<ip>.nip.io`, `proxy : connexions simultanées`, les tests
   `executor` de version épinglée et de récolte piégée, le canary du hook piégé). Lis `cage.log` :
   vert puis rouge avec `ssh: readable` (sentinelle montée) et le refus du proxy pour
   `<ip-publique>.nip.io:443`. Lis `executor.log` : chaque `✓` (gate rouge → vert, reprise, SSRF,
   SIGKILL, Canary), la ligne `boucle JSON` avec `attempts[].gate.exitCode` rouge puis vert, et
   `RESULT: PASS`.
3. Si un adapter de moteur a changé et que ce moteur est installé, charger les workflows dans le moteur
   réel (T3 Code : `just deploy-workflows`, puis `t3 workflow list > "$VERIFY_ARTIFACTS_DIR/engine-load.log" 2>&1`,
   sans « workflow definitions file was not loaded »). `deploy-workflows` synchronise le snapshot
   immuable, redémarre T3 et vérifie que les `name@version` de `versions.json` sont enregistrés ; il
   refuse tant qu'un run non terminé dépend d'une version sortante. Si `harness/core.ts` ou un module
   importé par un workflow a changé, ce redémarrage est obligatoire : le rechargement à chaud ne
   rafraîchit pas les imports du cœur ; un run qui échoue sur « `<fonction> is not a function` » le
   révèle. Moteur absent : le dire dans `proofSummary`. Depuis un worktree de ticket,
   `sync-workflows` et `deploy-workflows` refusent : c'est un critère `[après merge]`.
4. Si un standard a changé : chaque règle citée par le ticket existe dans `standards/CODING_STANDARDS.md`
   (`grep -n "STD-0xx"`), sans numéro réattribué (`git diff` ne montre aucun ID supprimé).
5. **Stacks hors Cage, uniquement si le diff les impacte** : la source unique du périmètre est
   `scripts/ci-plan.mjs` (celle du job `plan` de la CI) — `templates/stacks/<stack>/**` (un diff
   `ts` réveille `ts`, `ts-web`, `ts-effect`), les dépendances partagées `templates/project-base/**`,
   `scripts/compose.sh`, `tests/stacks.test.sh`, `tests/retrofit.test.sh`, `justfile` (et les autres
   entrées `SHARED` du fichier). Calcule les stacks impactés sur l'hôte, sans recopier la liste :
   `git diff --name-only <base> HEAD | node scripts/ci-plan.mjs > "$VERIFY_ARTIFACTS_DIR/ci-plan.json"`.
   Pour chaque stack de `stacks`, lance **hors Cage** — `just verify` ne l'inclut jamais, réseau
   requis — `just check-stacks <stack> > "$VERIFY_ARTIFACTS_DIR/check-stacks-<stack>.log" 2>&1`,
   attends sa fin et lis le log (`stack <stack> : tous les cas passent` et le verdict `retrofit`).
   `stacks` vide (PR hors périmètre, docs-only…) : ne lance rien et dis-le dans `proofSummary`.
   Périmètre touché mais `check-stacks` non lancé : l'AC concerné est `incomplete`, jamais `pass`.
6. **Chaque test neuf mord (le kit n'a pas de `just mutate`, le step mutate est vert à vide)**. Pour
   chaque fichier de `tests/` ajouté ou modifié par le diff, crée un worktree jetable sur HEAD :
   `git worktree add "$VERIFY_ARTIFACTS_DIR/base-impl" HEAD`. Dans ce worktree, remets le code non-test à
   la base : `git -C "$VERIFY_ARTIFACTS_DIR/base-impl" checkout <base> -- harness .t3 scripts templates`.
   Garde les tests du diff. Lance chaque fichier de test touché :
   `{ node --test <fichier>; echo "exit=$?"; } > "$VERIFY_ARTIFACTS_DIR/bite-<fichier>.log" 2>&1`.
   Chaque test cité comme preuve d'un AC-n doit échouer à cet endroit. Un test d'AC qui passe sur
   l'implémentation de base ne prouve rien (STD-038) : verdict `defect` sur cet AC-n, avec le log
   en artefact. Un ticket purement test ou refactor sans changement de comportement est exempté :
   le dire dans `proofSummary`. Supprime le worktree à la fin (`git worktree remove --force`).

## Après merge
Un ticket qui change le workflow qui l'exécute (gate PR, dispatch, questions de `ticket-to-pr`) ne peut
pas s'observer en direct : le moteur tourne sur `main` jusqu'au merge. Le ticket marque ces critères
`[après merge]` sur leur ligne (`- [ ] AC-3 [après merge] : …`) ; `core.postMergeIds` les lit. Leur
preuve est leur test de rejeu, exécuté par `just verify`. Ils vont dans `unprovenIds` et « Non prouvé »
sans faire échouer la preuve. Ne pas lancer de run réel pour les observer.

## Budget
Le scénario ci-dessus passe d'abord. Pas de protocole long (A/B à sous-agents, installation de
navigateur) si le ticket ne le demande pas. Une sonde longue tourne avec sa sortie dans un fichier et
tu attends sa fin : ne jamais soumettre pendant qu'une commande tourne. Une sonde coupée n'est pas un
défaut : c'est un verdict `incomplete`.

## Verdict
- `pass` : tout le plan est observé (hors critères `[après merge]`).
- `defect` : un comportement **observé** contredit le ticket. `defects` donne l'AC-n, un artefact non
  vide qui le montre et ce qui a été vu. Exemples : `verify.log` sans `RESULT: PASS`, `engine-load.log`
  qui signale un fichier non chargé, un run qui échoue sur « `<fonction> is not a function` ».
- `incomplete` : rien de faux observé, mais des AC-n non observés (`unprovenIds`). Personne ne demande à
  l'auteur de corriger : le harnais re-vérifie une fois, puis ouvre la PR avec cette raison si
  `just verify` est vert.

## Preuves sans sortie
Un `rg` sans match, un `git diff` vide ou une commande silencieuse produisent une sortie vide :
un fichier vide n'est pas une preuve. Consigner la commande et son code de sortie, par exemple
`{ rg -n '"t3"' harness/; echo "exit=$?"; } > "$VERIFY_ARTIFACTS_DIR/rg-t3.log" 2>&1`.

## Rendre
`{ verdict, proofSummary, artifacts, defects?, unprovenIds? }` : `proofSummary` cite les codes de sortie
observés ; `artifacts` = chemins absolus des `.log` non vides écrits, `verify.log` compris.
Un artefact vide n'est pas une preuve et invalide tout le retour : capturer stdout et stderr (`2>&1`)
ou ne pas lister le fichier.
