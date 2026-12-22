#!/usr/bin/env bash
# Preuve comportementale des scripts du socle (check.sh, canaries.sh, ratchet.sh, drift.sh,
# conventional.sh, hooks) sur un projet jetable issu de templates/project-base, sans profil de stack :
# les recettes [TODO: CUSTOMIZE] de stack.just sont remplacées par des commandes shell simples.
set -euo pipefail
# Les variables du guard héritées (ex. posées par la CI pour le dépôt réel) faussent les dépôts jetables.
unset AGENT_GUARD_BASE ALLOW_GUARD_CHANGES AGENT_GUARD_PROTECTED_EXTRA CHANGED_FILES CHANGED_BASE
export CHECK_QUEUE=0 # contrôles de projets jetables : jamais dans la file d'attente de la machine

repo="$(cd "$(dirname "$0")/.." && pwd)"
tpl="$repo/templates/project-base"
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

# ── supply chain GitHub : worktree T3, actions épinglées, Dependabot ──
t3="$tpl/t3.json"
if [ -f "$t3" ] && node -e '
const s = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
const script = (s.scripts ?? []).find((x) => x.name === "Setup Worktree");
if (script === undefined || script.command !== "just setup" || script.runOnWorktreeCreate !== true) process.exit(1);
' "$t3"; then ok "t3.json : Setup Worktree lance just setup à la création du worktree"; else ko "t3.json : Setup Worktree absent ou incomplet"; fi

for db in "$repo/.github/dependabot.yml" "$tpl/.github/dependabot.yml"; do
  label=${db#"$repo/"}
  if [ -f "$db" ] && node -e '
const text = require("fs").readFileSync(process.argv[1], "utf8");
const block = text.split(/\n[ \t]*-[ \t]+/).find((b) => /package-ecosystem:[ \t]*github-actions\b/.test(b));
// Cooldown 1 jour = les 1440 minutes de pnpm (#280) : Dependabot ne propose pas une version
// que `minimumReleaseAge` refuserait encore.
if (block === undefined || !/interval:[ \t]*weekly\b/.test(block)
  || !/cooldown:/.test(block) || !/default-days:[ \t]*1\b/.test(block)) process.exit(1);
' "$db"; then ok "dependabot $label : github-actions hebdomadaire, cooldown 1 jour aligné sur pnpm"; else ko "dependabot $label : github-actions hebdomadaire ou cooldown 1 jour absent"; fi
# Jamais de levée automatique sur les PR Dependabot (#276, AC-5) : le bump SHA pur passe le guard
# sans label ; poser « allow-guard-changes » ici leverait tous les soft à chaque bump.
if grep -q "allow-guard-changes" "$db"; then ko "dependabot $label : label allow-guard-changes interdit"; else ok "dependabot $label : aucun label allow-guard-changes"; fi
done

# Actions tierces : SHA de commit complet + version lisible en commentaire. Les actions locales (./…)
# suivent le dépôt et n'ont rien à épingler.
unpinned_uses() { # <fichier>… : affiche chaque `uses:` tiers non épinglé
  local f ref line
  for f in "$@"; do
    [ -f "$f" ] || continue
    while IFS= read -r line; do
      [[ $line =~ ^[[:space:]]*-?[[:space:]]*uses:[[:space:]]*(.+)$ ]] || continue
      ref=${BASH_REMATCH[1]}
      [[ $ref == ./* ]] && continue
      [[ $ref =~ ^[^[:space:]]+@[0-9a-f]{40}[[:space:]]+\#[[:space:]]*v[0-9]+\.[0-9]+\.[0-9]+[[:space:]]*$ ]] && continue
      printf '%s: %s\n' "$f" "$line"
    done <"$f"
  done
}
gh_files=("$repo"/.github/workflows/*.yml "$repo"/.github/actions/*/action.yml "$tpl"/.github/workflows/*.yml "$tpl"/.github/actions/*/action.yml "$repo"/templates/stacks/*/.github/actions/*/action.yml)
violations=$(unpinned_uses "${gh_files[@]}")
if [ -z "$violations" ]; then ok "workflows : actions tierces épinglées (SHA complet + # vX.Y.Z)"
else printf '%s\n' "$violations" >"$work/out"; ko "workflows : actions tierces non épinglées"; fi
# Le contrôle mord : tag mobile et SHA sans version refusés, action locale et SHA commenté admis.
canary="$work/uses-canary.yml"
printf '%s\n' \
  '- uses: actions/checkout@v7' \
  '- uses: actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce' \
  '- uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1' \
  '- uses: ./.github/actions/setup' >"$canary"
if [ "$(unpinned_uses "$canary" | wc -l)" = 2 ]; then ok "workflows : le contrôle mord (tag mobile, SHA sans version)"; else unpinned_uses "$canary" >"$work/out"; ko "workflows : contrôle mal calibré"; fi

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
expect 0 "setup : rejouable à la création d'un worktree (idempotent)" just setup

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
printf '.env\n' >> .gitignore
cp canaries/secret-token/files/src/canary-secret.txt .env
expect 0 "secrets : un .env gitignoré n'est pas scanné" just secrets
rm .env && git checkout -q .gitignore
cp canaries/secret-token/files/src/canary-secret.txt src/secret.txt
expect 1 "secrets : un jeton hors fixture est détecté" just secrets
grep -q 'retire le secret' "$work/out" && ok "secrets : message d'action affiché" || ko "secrets : message d'action"
grep -q 'ghp_X7k9' "$work/out" && ko "secrets : jeton en clair dans la sortie" || ok "secrets : jeton jamais en clair dans la sortie"
rm src/secret.txt
cp canaries/secret-token/files/src/canary-secret.txt src/secret.txt
git add src/secret.txt && git -c user.name=canary -c user.email=canary@localhost commit -qm "canary: secret commis" --no-verify
git rm -q src/secret.txt && git -c user.name=canary -c user.email=canary@localhost commit -qm "canary: secret retiré" --no-verify
expect 1 "secrets : un secret committé puis retiré dans la branche est vu" just secrets
grep -q 'réécris l.historique' "$work/out" && ok "secrets : message de réécriture d'historique" || ko "secrets : message de réécriture d'historique"
grep -q 'ghp_X7k9' "$work/out" && ko "secrets : jeton en clair dans la sortie (historique)" || ok "secrets : jeton jamais en clair dans la sortie (historique)"
git reset -q --hard HEAD~2
expect 0 "étape optionnelle (?contract) absente : ignorée" ./scripts/check.sh ?contract
printf '\ncontract:\n    exit 1\n' >> stack.just
expect 1 "étape optionnelle définie : exécutée" ./scripts/check.sh ?contract
git checkout -q stack.just

# ── check.sh : sortie silencieuse si vert, complète si rouge, VERBOSE=1 ──
printf '\nnoisy:\n    @echo "bruit vert"\n\nnoisy-fail:\n    @echo "bruit rouge 1"; echo "bruit rouge 2" >&2; exit 1\n' >> stack.just
mkdir -p "$work/tmp"
expect 0 "check : une recette verte est silencieuse" env TMPDIR="$work/tmp" ./scripts/check.sh noisy
grep -q '✓ noisy (' "$work/out" && ok "check : ligne concise ✓ <recette> (<took>s)" || ko "check : ligne concise ✓"
! grep -q 'bruit vert' "$work/out" && ok "check : la sortie d'une recette verte n'est pas affichée" || ko "check : sortie verte affichée"
grep -qx 'RESULT: PASS' "$work/out" && ok "check : RESULT: PASS après silence" || ko "check : RESULT: PASS"
[ -z "$(ls -A "$work/tmp")" ] && ok "check : fichier temporaire nettoyé (trap)" || { ls -A "$work/tmp" >"$work/out"; ko "check : fichier temporaire restant"; }
expect 0 "check : dépassement de budget averti sans bloquer" env CHECK_BUDGET_S=-1 ./scripts/check.sh noisy
grep -q 'budget' "$work/out" && ok "check : avertissement de budget affiché" || ko "check : avertissement de budget"
expect 1 "check : une recette rouge affiche toute sa sortie" ./scripts/check.sh noisy-fail
grep -q 'bruit rouge 1' "$work/out" && grep -q 'bruit rouge 2' "$work/out" && ok "check : stdout et stderr complets en échec" || ko "check : sortie d'échec tronquée"
grep -qx 'RESULT: FAIL (noisy-fail)' "$work/out" && ok "check : RESULT: FAIL (recette)" || ko "check : RESULT: FAIL (recette)"
expect 0 "check : VERBOSE=1 affiche la sortie en temps réel" env VERBOSE=1 ./scripts/check.sh noisy
grep -q 'bruit vert' "$work/out" && ok "check : VERBOSE=1 conserve la sortie" || ko "check : VERBOSE=1 sans sortie"
expect 1 "check : VERBOSE=1 n'affiche pas deux fois l'échec" env VERBOSE=1 ./scripts/check.sh noisy-fail
[ "$(grep -c 'bruit rouge 1' "$work/out")" = 1 ] && ok "check : sortie d'échec non dupliquée en VERBOSE=1" || ko "check : sortie d'échec dupliquée"

# ── hook PreToolUse : pas de filtrage de la sortie des vérifications ──
hook=./.claude/hooks/block-check-output-filtering.sh
[ -x "$hook" ] && ok "hook : exécutable" || ko "hook : non exécutable"
bash -n "$hook" && ok "hook : syntaxe bash" || ko "hook : syntaxe bash"
expect_hook() { # expect_hook <0|2> <libellé> <commande>
  want=$1 label=$2 cmd=$3
  if printf '{"tool_name":"Bash","tool_input":{"command":"%s"}}' "$cmd" | "$hook" >"$work/out" 2>&1; then got=0; else got=$?; fi
  if [ "$got" = "$want" ]; then ok "$label"; else ko "$label (attendu $want, obtenu $got)"; fi
}
settings_ok=$(node -e '
const s = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
const entries = s.hooks?.PreToolUse ?? [];
const wired = entries.some((e) => e.matcher === "Bash" && (e.hooks ?? []).some((h) => h.type === "command" && String(h.command).includes(".claude/hooks/block-check-output-filtering.sh")));
if (!wired) process.exit(1);
' .claude/settings.json && echo yes || echo no)
[ "$settings_ok" = yes ] && ok "hook : branché en PreToolUse (Bash)" || ko "hook : câblage PreToolUse (Bash) absent"
expect_hook 0 "hook : commande de vérification sans pipe acceptée" "just check"
expect_hook 0 "hook : filtrage d'un fichier de log accepté" "grep -n FAIL /tmp/just-check.log"
expect_hook 0 "hook : redirection vers un log puis filtre acceptée" "just check > /tmp/just-check.log 2>&1 && tail -n 20 /tmp/just-check.log"
expect_hook 0 "hook : just --list filtré reste accepté" "just --list | grep check"
expect_hook 0 "hook : commande sans rapport acceptée" "echo hi | tail -n 1"
expect_hook 0 "hook : pipe cité dans une chaîne accepté" "echo 'just check | tail'"
expect_hook 2 "hook : just check | tail refusé" "just check | tail -n 20"
expect_hook 2 "hook : just check 2>&1 | grep refusé" "just check 2>&1 | grep FAIL"
expect_hook 2 "hook : just check-changed | head refusé" "just check-changed | head"
expect_hook 2 "hook : just test | more refusé" "just test | more"
expect_hook 2 "hook : just unit | rg refusé" "just unit | rg fail"
expect_hook 2 "hook : just lint | sed refusé" "just lint | sed -n 1,5p"
expect_hook 2 "hook : just typecheck | awk refusé" "just typecheck | awk '{print}'"
expect_hook 2 "hook : just mutate | less refusé" "just mutate | less"
expect_hook 2 "hook : just guard | fgrep refusé" "just guard | fgrep agent"
expect_hook 2 "hook : vitest | head refusé" "vitest run | head"
expect_hook 2 "hook : pytest | tail refusé" "pytest -q | tail"
expect_hook 2 "hook : oxlint | grep refusé" "oxlint src | grep error"
expect_hook 2 "hook : tsc | egrep refusé" "tsc --noEmit | egrep error"
expect_hook 2 "hook : cd && just check | tail refusé" "cd app && just check | tail"
grep -q 'sans pipe' "$work/out" && ok "hook : le refus explique de relancer sans pipe" || ko "hook : message du refus"

# ── canaries ──
expect 0 "canaries : les 7 garde-fous du socle mordent" just canaries
[ "$(grep -c '^ok   canary' "$work/out")" = 7 ] && ok "canaries : 7 rejets" || ko "canaries : 7 rejets"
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

# ── manifeste de pose (.agent-kit.json) : chaque profil, forge gitlab, delivery external ──
manifest_fail=0
for spec in "python:python" "ts:ts" "ts-web:ts-web ts" "ts-effect:ts-effect ts"; do
  prof=${spec%%:*} chain=${spec#*:}
  if "$repo/scripts/compose.sh" --forge gitlab --delivery external "$prof" "$work/manifest-$prof" >"$work/out" 2>&1 \
    && node -e '
const fs = require("node:fs");
const [file, chain] = process.argv.slice(1);
const m = JSON.parse(fs.readFileSync(file, "utf8"));
if (typeof m.kit_ref !== "string" || m.kit_ref.trim() === "") process.exit(1);
if (JSON.stringify(m.stack) !== JSON.stringify(chain.split(" "))) process.exit(1);
if (m.forge !== "gitlab" || m.delivery !== "external") process.exit(1);
' "$work/manifest-$prof/.agent-kit.json" "$chain" >/dev/null 2>&1; then :; else manifest_fail=1; fi
done
if [ "$manifest_fail" = 0 ]; then ok "manifeste : .agent-kit.json valide pour chaque profil (chaîne .extends, forge gitlab, delivery external)"; else ko "manifeste .agent-kit.json"; fi

[ "$failures" -eq 0 ] && echo "template: tous les cas passent" || { echo "template: $failures cas en échec" >&2; exit 1; }
