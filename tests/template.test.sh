#!/usr/bin/env bash
# Preuve comportementale des scripts du socle (check.sh, canaries.sh, ratchet.sh, drift.sh,
# conventional.sh, hooks) sur un projet jetable issu de templates/project-base, sans profil de stack :
# les recettes [TODO: CUSTOMIZE] de stack.just sont remplacées par des commandes shell simples.
set -euo pipefail
# Les variables du guard héritées (ex. posées par la CI pour le dépôt réel) faussent les dépôts jetables.
unset AGENT_GUARD_BASE ALLOW_GUARD_CHANGES AGENT_GUARD_PROTECTED_EXTRA CHANGED_FILES CHANGED_BASE

tpl="$(cd "$(dirname "$0")/.." && pwd)/templates/project-base"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
failures=0
ok() { printf 'ok   %s\n' "$1"; }
ko() { printf 'FAIL %s\n' "$1"; sed 's/^/     /' "$work/out" 2>/dev/null || true; failures=$((failures + 1)); }
expect() { # expect <0|1> <libellé> <commande…> : code de sortie attendu (0 = succès, 1 = échec)
  want=$1 label=$2; shift 2
  if "$@" >"$work/out" 2>&1; then got=0; else got=1; fi
  if [ "$got" = "$want" ]; then ok "$label"; else ko "$label (attendu $want, obtenu $got)"; fi
}
git() { command git -c user.email=t@t -c user.name=t "$@"; }
merge_to_main() { git checkout -q main && git merge -q --no-edit work && git checkout -q work; }

# ── modèles de PR / MR : alignés, compacts, risque + preuve 1→5 + non prouvé ──
models="$tpl/.github/pull_request_template.md $(dirname "$tpl")/forges/gitlab/.gitlab/merge_request_templates/Default.md"
for model in $models; do
  label=${model#"$(dirname "$tpl")/"}
  [ "$(wc -l < "$model")" -lt 40 ] && ok "modèle $label : $(wc -l < "$model") lignes (< 40)" || ko "modèle $label : 40 lignes ou plus"
  for section in Ticket Risque Changement Preuves "Assistance IA"; do
    grep -qx "## $section" "$model" && ok "modèle $label : section $section" || ko "modèle $label : section $section absente"
  done
  for needle in "just risk" "porte" "Avant" "Après" "Non prouvé" "Niveau de preuve"; do
    grep -qi -- "$needle" "$model" && ok "modèle $label : $needle" || ko "modèle $label : $needle absent"
  done
done

p="$work/app"
cp -a "$tpl/." "$p" && cd "$p"
# Stack minimale : lint = pas de « FIXME » dans src/ (ou CHANGED_FILES), fix = espaces de fin retirés.
mkdir -p src && printf 'export const a = 1;\n' > src/a.js
sed -i -E 's#^( +)@echo "just (typecheck|unit|integration|verify) : .*#\1true#' stack.just
sed -i 's|^\(\s*\)@echo "just lint : .*|\1! grep -n FIXME ${CHANGED_FILES:-src/*} >\&2|' stack.just
sed -i 's|^\(\s*\)@echo "just fix : .*|\1sed -i "s/[[:space:]]*$//" {{ files }}|' stack.just
# Livraison factice : deploy-to note le commit déployé, smoke échoue si .smoke-fail-<env> existe.
printf 'build:\n    true\n\ndeploy-to env sha:\n    printf "%%s\\n" {{ sha }} > .deployed-{{ env }}\n\nsmoke env:\n    test ! -f .smoke-fail-{{ env }}\n' > deploy.just
printf '.deployed-*\n.smoke-fail-*\n' > .gitignore
git init -q -b main && git add -A && git commit -qm "chore: socle" && just setup >/dev/null && git checkout -q -b work

# ── check.sh ──
expect 0 "check : vert" just check
grep -qx 'RESULT: PASS' "$work/out" && ok "check : ligne RESULT: PASS" || ko "check : ligne RESULT"
printf '// FIXME\n' >> src/a.js
expect 1 "check : rouge" just check
grep -qx 'RESULT: FAIL (lint)' "$work/out" && ok "check : RESULT: FAIL (lint)" || ko "check : RESULT: FAIL (lint)"
expect 1 "check-changed : le fichier modifié rouge est vu" just check-changed
git checkout -q src/a.js
printf 'export const b = 2;\n' > src/b.js
expect 0 "check-changed : seuls les fichiers modifiés comptent" just check-changed
grep -q '1 fichier(s) modifié' "$work/out" && ok "check-changed : CHANGED_FILES = 1 fichier" || ko "check-changed : CHANGED_FILES"
rm src/b.js
expect 0 "étape optionnelle (?contract) absente : ignorée" ./scripts/check.sh ?contract
printf '\ncontract:\n    exit 1\n' >> stack.just
expect 1 "étape optionnelle définie : exécutée" ./scripts/check.sh ?contract
git checkout -q stack.just

# ── canaries ──
expect 0 "canaries : les 5 garde-fous du socle mordent" just canaries
[ "$(grep -c '^ok   canary' "$work/out")" = 5 ] && ok "canaries : 5 rejets" || ko "canaries : 5 rejets"
cp scripts/agent-guard.sh "$work/guard.bak" && printf '#!/usr/bin/env bash\nexit 0\n' > scripts/agent-guard.sh
git add -A && git commit -qm "chore: neutralise le guard" --no-verify
expect 1 "canaries : un guard neutralisé est détecté" just canaries
grep -q 'garde-fou cassé' "$work/out" && ok "canaries : « garde-fou cassé »" || ko "canaries : message"
git reset -q --hard HEAD~1
mkdir -p canaries/lint-red/files/src && echo lint > canaries/lint-red/expect && printf 'x\n' > canaries/lint-red/files/src/x.js
printf '// FIXME\n' >> src/a.js && git add -A && git commit -qm "chore: lint rouge" --no-verify
expect 1 "canaries : baseline déjà rouge = non concluant (pas de faux vert)" just canaries
grep -q 'non concluant' "$work/out" && ok "canaries : « non concluant »" || ko "canaries : message"
git reset -q --hard HEAD~1

# ── ratchet : dette ──
debt() { printf "$1" | ./scripts/ratchet.sh debt "$2" debt.tsv; }
expect 0 "dette : rien d'enregistré, rien de neuf" debt '' check
expect 1 "dette : violation nouvelle refusée" debt 'src/a.js\tE1\n' check
expect 1 "dette : baseline introduite par un agent refusée" sh -c "printf 'src/a.js\tE1\t1\n' > debt.tsv; printf 'src/a.js\tE1\n' | ./scripts/ratchet.sh debt check debt.tsv"
expect 0 "dette : baseline introduite avec levée humaine" sh -c "printf 'src/a.js\tE1\n' | ALLOW_GUARD_CHANGES=1 ./scripts/ratchet.sh debt check debt.tsv"
printf 'src/a.js\tE1\nsrc/a.js\tE1\nsrc/b.js\tE2\n' | ./scripts/ratchet.sh debt init debt.tsv 2>/dev/null
git add -A && git commit -qm "chore: dette initiale" --no-verify && merge_to_main
expect 0 "dette : niveau enregistré toléré" debt 'src/a.js\tE1\nsrc/a.js\tE1\nsrc/b.js\tE2\n' check
expect 1 "dette : une violation de plus refusée" debt 'src/a.js\tE1\nsrc/a.js\tE1\nsrc/a.js\tE1\nsrc/b.js\tE2\n' check
printf 'src/a.js\tE1\t5\nsrc/b.js\tE2\t1\n' > debt.tsv
expect 1 "dette : baseline relâchée dans la branche refusée" debt 'src/a.js\tE1\nsrc/a.js\tE1\nsrc/a.js\tE1\nsrc/b.js\tE2\n' check
git checkout -q debt.tsv
debt 'src/a.js\tE1\n' update >/dev/null 2>&1
[ "$(cat debt.tsv)" = "$(printf 'src/a.js\tE1\t1')" ] && ok "dette : update ne fait que baisser (E2 soldée, E1 à 1)" || { cp debt.tsv "$work/out"; ko "dette : update"; }
git add -A && git commit -qm "chore: dette en baisse" --no-verify && merge_to_main
expect 1 "dette : après baisse, l'ancien niveau est refusé" debt 'src/a.js\tE1\nsrc/a.js\tE1\n' check

# ── ratchet : plancher de couverture ──
floor() { printf "$1" | ./scripts/ratchet.sh floor "$2" floor.tsv; }
floor 'lines\t82.37\n' raise >/dev/null 2>&1
[ "$(cat floor.tsv)" = "$(printf 'lines\t82.3')" ] && ok "plancher : raise arrondit vers le bas (82.3)" || { cp floor.tsv "$work/out"; ko "plancher : raise"; }
git add -A && git commit -qm "chore: plancher" --no-verify && merge_to_main
expect 0 "plancher : couverture égale acceptée" floor 'lines\t82.3\n' check
expect 1 "plancher : couverture en baisse refusée" floor 'lines\t80\n' check
printf 'lines\t50\n' > floor.tsv
expect 1 "plancher : abaissé dans la branche, refusé" floor 'lines\t60\n' check
expect 0 "plancher : abaissé avec levée humaine" sh -c "printf 'lines\t60\n' | ALLOW_GUARD_CHANGES=1 ./scripts/ratchet.sh floor check floor.tsv"
git checkout -q floor.tsv
floor 'lines\t70\n' raise >/dev/null 2>&1
[ "$(cut -f2 floor.tsv)" = 82.3 ] && ok "plancher : raise ne baisse jamais" || { cp floor.tsv "$work/out"; ko "plancher : raise ne baisse jamais"; }
git checkout -q floor.tsv

# ── ratchet : plancher de mutation (sous-ensemble) ──
mfloor() { printf "$1" | ./scripts/ratchet.sh floor "$2" mutation-floor.tsv; }
mfloor 'src/a.ts\t100\nsrc/b.ts\t50\n' raise-subset >/dev/null 2>&1
[ "$(cat mutation-floor.tsv)" = "$(printf 'src/a.ts\t100\nsrc/b.ts\t50')" ] && ok "mutation : raise-subset écrit les clés du run" || { cp mutation-floor.tsv "$work/out"; ko "mutation : raise-subset"; }
git add -A && git commit -qm "chore: plancher de mutation" --no-verify && merge_to_main
expect 0 "mutation : clé du plancher absente du run ignorée" mfloor 'src/a.ts\t100\n' check-subset
expect 1 "mutation : score sous le plancher refusé" mfloor 'src/a.ts\t90\n' check-subset
expect 0 "mutation : score au plancher accepté" mfloor 'src/a.ts\t100\n' check-subset
mfloor 'src/a.ts\t100\nsrc/c.ts\t80\n' raise-subset >/dev/null 2>&1
grep -qx 'src/b.ts	50' mutation-floor.tsv && grep -qx 'src/c.ts	80' mutation-floor.tsv \
  && ok "mutation : raise-subset ajoute sans perdre les autres clés" || { cp mutation-floor.tsv "$work/out"; ko "mutation : raise-subset conserve"; }
git checkout -q mutation-floor.tsv

# ── dérive des artefacts générés ──
mkdir -p gen && printf 'v1\n' > gen/client.ts && git add -A && git commit -qm "chore: client généré" --no-verify
expect 0 "drift : générateur stable, à jour" ./scripts/drift.sh sh -c 'printf "v1\n" > gen/client.ts'
expect 1 "drift : artefact désynchronisé refusé" ./scripts/drift.sh sh -c 'printf "v2\n" > gen/client.ts'
grep -q 'gen/client.ts' "$work/out" && ok "drift : nomme le fichier" || ko "drift : nomme le fichier"
git checkout -q gen/client.ts
expect 1 "drift : nouvel artefact non commité refusé" ./scripts/drift.sh sh -c 'printf "x\n" > gen/new.ts'
rm -f gen/new.ts

# ── Conventional Commits ──
for msg in "feat: ajoute X" "fix(api)!: corrige Y" "chore(release): v1.2.0" "Merge branch 'x'"; do
  expect 0 "conventional : « $msg » accepté" sh -c "printf '%s\n' \"$msg\" | ./scripts/conventional.sh"
done
for msg in "ajoute X" "feat:sans espace" "Feat: majuscule" "feature: type inconnu"; do
  expect 1 "conventional : « $msg » refusé" sh -c "printf '%s\n' \"$msg\" | ./scripts/conventional.sh"
done

# ── livraison : déploiement vérifié, rollback, promotion du même artefact ──
c1=$(git rev-parse HEAD)
expect 0 "deploy : dev déployé et vérifié" just deploy dev
[ "$(cat .deployed-dev)" = "$c1" ] && [ "$(git rev-parse "deployed/dev^{commit}")" = "$c1" ] && git rev-parse -q --verify "refs/tags/deploy/dev/${c1:0:8}" >/dev/null \
  && ok "deploy : tags deploy/dev/<sha> et deployed/dev posés" || ko "deploy : tags"
git commit -q --allow-empty -m "feat: c2"
c2=$(git rev-parse HEAD)
touch .smoke-fail-dev
expect 1 "deploy : vérification en échec ⇒ échec" just deploy dev
[ "$(cat .deployed-dev)" = "$c1" ] && [ "$(git rev-parse "deployed/dev^{commit}")" = "$c1" ] && ! git rev-parse -q --verify "refs/tags/deploy/dev/${c2:0:8}" >/dev/null \
  && ok "deploy : retour automatique au précédent, aucun tag pour l'échec" || ko "deploy : rollback"
rm .smoke-fail-dev
expect 0 "deploy : la version suivante passe en dev" just deploy dev
git commit -q --allow-empty -m "feat: c3"
c3=$(git rev-parse HEAD)
expect 1 "promote : un commit jamais vérifié en dev est refusé" just promote dev staging "$c3"
expect 0 "promote : dev → staging" just promote dev staging
[ "$(cat .deployed-staging)" = "$c2" ] && ok "promote : staging reçoit l'artefact vérifié en dev (pas la tête de branche)" || ko "promote : staging"
expect 0 "promote : staging → prod" just promote staging prod
[ "$(git rev-parse "deployed/prod^{commit}")" = "$c2" ] && ok "promote : prod = le même artefact, tag deployed/prod" || ko "promote : prod"
expect 1 "promote : rien ne tourne dans l'environnement source" just promote qa prod

# ── hooks ──
printf 'export const c = 3;   \n' > src/c.js && git add src/c.js
expect 0 "pre-commit : corrige et réindexe à la place de l'agent" git commit -qm "feat: c"
! grep -q ' $' src/c.js && [ -z "$(git status --porcelain)" ] && ok "pre-commit : fichier corrigé, arbre propre" || ko "pre-commit : fichier corrigé"
printf 'export const d = 4;\n' > src/d.js && git add src/d.js && printf '// encore\n' >> src/d.js
expect 1 "pre-commit : indexation partielle refusée" git commit -qm "feat: d"
git add src/d.js && printf '// FIXME\n' >> src/d.js && git add src/d.js
expect 1 "pre-commit : n'affiche que ce qui reste (lint des fichiers indexés)" git commit -qm "feat: d"
grep -q 'reste à corriger (just lint)' "$work/out" && ok "pre-commit : « reste à corriger »" || ko "pre-commit : message"
git reset -q --hard
expect 1 "commit-msg : message non conventionnel refusé" git commit -q --allow-empty -m "un message libre"

# ── prove : rouge sur la base, vert sur HEAD (ticket bug) ──
printf '#!/usr/bin/env bash\ntest -f fixed.txt\n' > bug.sh && chmod +x bug.sh
git add bug.sh && git commit -qm "test: reproduit le bug"
repro=$(git rev-parse HEAD)
printf 'corrigé\n' > fixed.txt && git add fixed.txt && git commit -qm "fix: corrige le bug"
expect 0 "prove : échoue sur la base puis passe sur HEAD (rouge → vert)" just prove './bug.sh' "$repro"
grep -q '^prove: PASS' "$work/out" && ok "prove : ligne PASS" || ko "prove : ligne PASS"
grep -q 'COMPORTEMENTAL' "$work/out" && ok "prove : échec de la base classé comportemental" || ko "prove : classification comportementale"
expect 0 "prove : commande avec arguments transmise telle quelle" just prove 'bash bug.sh' "$repro"
expect 0 "prove : --repro-commit (commit 1 = repro rouge, HEAD = fix vert)" just prove --repro-commit "$repro" './bug.sh'
expect 1 "prove : commande déjà verte sur la base refusée" just prove 'true' "$repro"
grep -q 'passe déjà sur' "$work/out" && ok "prove : refuse une preuve déjà verte sur la base" || ko "prove : refus déjà vert"
expect 1 "prove : commande toujours rouge sur HEAD refusée" just prove 'false' "$repro"
grep -q 'échoue encore sur HEAD' "$work/out" && ok "prove : refuse une preuve toujours rouge sur HEAD" || ko "prove : refus toujours rouge"
expect 1 "prove : échec de compilation/import distingué du comportemental" just prove '. ./absent.sh' "$repro"
grep -q 'COMPILATION/IMPORT' "$work/out" && ok "prove : label COMPILATION/IMPORT" || ko "prove : label compilation/import"
[ "$(git worktree list | wc -l)" = 1 ] && ok "prove : worktree jetable nettoyé" || { git worktree list >"$work/out"; ko "prove : worktree nettoyé"; }
printf 'sale\n' > sale.txt
expect 1 "prove : arbre non propre refusé (la preuve porte sur HEAD)" just prove './bug.sh' "$repro"
rm sale.txt
[ -z "$(git status --porcelain)" ] && ok "prove : aucun artefact laissé dans le dépôt" || { git status --porcelain >"$work/out"; ko "prove : arbre propre"; }

[ "$failures" -eq 0 ] && echo "template: tous les cas passent" || { echo "template: $failures cas en échec" >&2; exit 1; }
