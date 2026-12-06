---
name: verify
description: Preuve comportementale d'un changement du kit lui-même (guard du template, harness et adapters de workflows, standards, skills). Utiliser après `just guard && just check` sur le kit, et quand ticket-to-pr demande /verify sur agent-kit.
---

# /verify — Agent Kit

Preuves dans `VERIFY_ARTIFACTS_DIR` (défaut `/tmp/verify`), jamais dans le dépôt.

## Scénario
1. `just verify > "$VERIFY_ARTIFACTS_DIR/verify.log" 2>&1` — doit finir par `RESULT: PASS`.
   **Attends la fin de la commande avant de soumettre** : elle enchaîne `just check` (sortie bornée,
   journal complet dans `check-tests.log`), le guard du template (rouge puis levé,
   `scratch-guard-1.log`/`scratch-guard-2.log`), `just check-cage` (Docker requis, ADR 0019) et
   `just check-executor` (cages Docker, `executor.log` ; `npm ci` dans `executors/sandcastle/`).
2. Lis `check.log` et `check-tests.log` : `RESULT: PASS` et les tests des AC (par exemple
   `Canary : mode namespace`, le refus `<ip>.nip.io`, `proxy : connexions simultanées`, les tests
   `executor` de version épinglée et de récolte piégée). Lis `cage.log` : vert puis rouge avec
   `ssh: readable` (sentinelle montée) et le refus du proxy pour `<ip-publique>.nip.io:443`. Lis
   `executor.log` : chaque `✓` (gate rouge → vert, reprise, SSRF, SIGKILL, Canary), la ligne
   `boucle JSON` avec `attempts[].gate.exitCode` rouge puis vert, et `RESULT: PASS`.
3. Si un adapter de moteur a changé et que ce moteur est installé, charger les workflows dans le moteur
   réel (T3 Code : `just sync-workflows` puis `t3 workflow list > "$VERIFY_ARTIFACTS_DIR/engine-load.log" 2>&1`,
   sans « workflow definitions file was not loaded »). Si `harness/core.ts` ou un module importé par un
   workflow a changé, **redémarrer le serveur avant** (`systemctl --user restart t3code`) : le rechargement
   à chaud ne rafraîchit pas les imports du cœur ; un run qui échoue sur « `<fonction> is not a function` »
   le révèle. Moteur absent : le dire dans `proofSummary`.
4. Si un standard a changé : chaque règle citée par le ticket existe dans `standards/CODING_STANDARDS.md`
   (`grep -n "STD-0xx"`), sans numéro réattribué (`git diff` ne montre aucun ID supprimé).

## Après merge
Un ticket qui change le workflow qui l'exécute (gate PR, dispatch, questions de `ticket-to-pr`) ne peut
pas s'observer en direct : le moteur tourne sur `main` jusqu'au merge. Ces critères se marquent
« après merge » dans `plan.md` et se prouvent par leur test de rejeu (`node --test tests/core.test.ts`,
sortie capturée) ; ils vont dans « Non prouvé » sans faire échouer `passed`. Ne pas lancer de run réel
pour les observer.

## Budget
Le scénario ci-dessus passe d'abord. Pas de protocole long (A/B à sous-agents, installation de
navigateur) si le ticket ne le demande pas : un `just verify` coupé par le délai est un échec.

## Échec si
`verify.log` ne finit pas par `RESULT: PASS`, `engine-load.log` signale un fichier non chargé, un run
échoue sur « `<fonction> is not a function` », ou un artefact listé manque ou est vide.

## Preuves sans sortie
Un `rg` sans match, un `git diff` vide ou une commande silencieuse produisent une sortie vide :
un fichier vide n'est pas une preuve. Consigner la commande et son code de sortie, par exemple
`{ rg -n '"t3"' harness/; echo "exit=$?"; } > "$VERIFY_ARTIFACTS_DIR/rg-t3.log" 2>&1`.

## Rendre
`{ passed, proofSummary, artifacts }` : `proofSummary` cite les codes de sortie observés ; `artifacts` =
chemins absolus des `.log` non vides écrits. Un artefact vide n'est pas une preuve et invalide tout le
retour : capturer stdout et stderr (`2>&1`) ou ne pas lister le fichier.
