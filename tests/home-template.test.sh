#!/usr/bin/env bash
# Preuve bout en bout du modèle kit + home séparé (ADR 0010) sur dépôts jetables, sans réseau ni
# écriture dans $HOME : templates/home/, just setup sur kit taggé, montée de tag, garde-fou kit sale.
set -euo pipefail

repo="$(cd "$(dirname "$0")/.." && pwd)"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
failures=0
check() { if eval "$2"; then printf 'ok   home-template : %s\n' "$1"; else printf 'FAIL home-template : %s\n' "$1"; failures=$((failures + 1)); fi; }
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@t GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@t

# 1. Kit distant nu + clone local voisin `agent-kit`, taggé v0.1.0 puis avancé sur main.
git init -q --bare -b main "$work/kit.git"
git clone -q "$work/kit.git" "$work/kit-seed" 2>/dev/null
(cd "$repo" && git ls-files -z --cached --others --exclude-standard | while IFS= read -r -d '' file; do [ -e "$file" ] && printf '%s\0' "$file" || true; done | xargs -0 cp --parents -P -t "$work/kit-seed")
cd "$work/kit-seed"
git checkout -q -b main && git add -A && git commit -qm "chore: kit v0.1.0"
git tag v0.1.0
printf '\n# Évolution sur main après v0.1.0\n' >> README.md
git commit -qam "docs: post v0.1.0"
git push -q origin main --tags
git clone -q "$work/kit.git" "$work/agent-kit"

# 2. Home instancié depuis templates/home/ avec 1 projet, 1 skill local et 1 règle globale.
home="$work/home-perso"
cp -a "$repo/templates/home/." "$home"
sed -i 's/<nom>/perso/' "$home/AGENTS.md"
sed -i '/^| :--- | :--- | :--- | :--- | :--- |$/a\| app | `../app` | — | main | actif |' "$home/AGENTS.md"
mkdir -p "$home/.agents/skills/perso-note"
printf -- '---\nname: perso-note\ndescription: Note personnelle.\n---\n' > "$home/.agents/skills/perso-note/SKILL.md"
printf '\n- Règle globale perso\n' >> "$home/global/AGENTS.md"
git -C "$home" init -q -b main
git -C "$home" add -A && git -C "$home" commit -qm "chore: init home-perso"

# 3. Cibles utilisateur isolées dans $work (avec un service.env pré-rempli) et un faux `t3`.
mkdir -p "$work/t3/workflows" "$work/skills/claude" "$work/skills/agents" "$work/bin"
printf 'T3CODE_LAN=1\n' > "$work/t3/service.env"
# Faux npm : `sync-workflows` installe Sandcastle dans le snapshot ; la Cage n'a pas de réseau (#223).
# L'installation elle-même est prouvée par tests/sync-workflows.test.sh.
cat > "$work/bin/npm" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
[ "$*" = "ci --ignore-scripts --prefer-offline" ] || { echo "faux npm : commande inattendue : $*" >&2; exit 1; }
[ -f package-lock.json ] || { echo "faux npm : package-lock.json absent de $PWD" >&2; exit 1; }
mkdir -p node_modules/@ai-hero/sandcastle
printf '{ "name": "@ai-hero/sandcastle", "version": "0.0.0-fixture" }\n' > node_modules/@ai-hero/sandcastle/package.json
EOF
chmod +x "$work/bin/npm"
cat > "$work/bin/t3" <<'EOF'
#!/usr/bin/env bash
case "${1:-} ${2:-}" in
  "workflow list") printf '[]\n' ;;
  "workflow questions") printf '[]\n' ;;
  *) echo "faux t3 : commande inattendue : $*" >&2; exit 1 ;;
esac
EOF
chmod +x "$work/bin/t3"
export PATH="$work/bin:$PATH"

unset AGENT_HOME
export AGENT_KIT_DIR="$work/agent-kit"
export T3CODE_WORKFLOWS="$work/t3/workflows"
export T3CODE_SERVICE_ENV="$work/t3/service.env"
export SKILL_DIRS="$work/skills/claude $work/skills/agents"
export GLOBAL_RULE_TARGETS="$work/rules/claude/CLAUDE.md $work/rules/codex/AGENTS.md"

cd "$home"
if just setup >"$work/setup1.out" 2>&1; then check "just setup initial passe" true; else cat "$work/setup1.out"; check "just setup initial passe" false; fi
check "kit checkouté sur le tag v0.1.0" '[ "$(git -C "$work/agent-kit" rev-parse HEAD)" = "$(git -C "$work/agent-kit" rev-parse "v0.1.0^{commit}")" ]'
check "skill du home et skills du kit liés" '[ -L "$work/skills/claude/perso-note" ] && [ -L "$work/skills/claude/init-project" ]'
check "règles globales liées" '[ "$(readlink "$work/rules/claude/CLAUDE.md")" = "$(realpath "$home/global/AGENTS.md")" ] && [ -L "$work/rules/codex/AGENTS.md" ]'
check "workflows T3 liés vers un snapshot immuable du kit" '[ "$(readlink -f "$work/t3/workflows/ticket-to-pr.ts")" = "$work/t3/workflow-releases/$(git -C "$work/agent-kit" rev-parse HEAD)/.t3/workflows/ticket-to-pr.ts" ]'
check "service.env préserve T3CODE_LAN et fixe AGENT_HOME" 'grep -qx "T3CODE_LAN=1" "$T3CODE_SERVICE_ENV" && grep -qx "AGENT_HOME=$home" "$T3CODE_SERVICE_ENV"'

# 4. Montée de tag du kit : v0.2.0 sans fusion git, contenu du home intact.
cd "$work/kit-seed"
printf '\n- **STD-099** — Standard v0.2.0.\n' >> standards/CODING_STANDARDS.md
git commit -qam "feat(standards): STD-099"
git tag v0.2.0
git push -q origin main --tags

cd "$home"
sed -i 's/kit_ref := "v0.1.0"/kit_ref := "v0.2.0"/' justfile
git commit -qam "chore: passe au kit v0.2.0"
if just setup >"$work/setup2.out" 2>&1; then check "just setup v0.2.0 passe" true; else cat "$work/setup2.out"; check "just setup v0.2.0 passe" false; fi
check "kit avancé sur v0.2.0 avec STD-099" 'grep -q "STD-099" "$work/agent-kit/standards/CODING_STANDARDS.md" && [ "$(git -C "$work/agent-kit" rev-parse HEAD)" = "$(git -C "$work/agent-kit" rev-parse "v0.2.0^{commit}")" ]'
check "home intact sans commit de fusion" '[ "$(git -C "$home" rev-list --merges --count HEAD)" = 0 ] && grep -q "^| app |" "$home/AGENTS.md" && grep -q "Règle globale perso" "$home/global/AGENTS.md"'
check "AGENT_HOME idempotent dans service.env" '[ "$(grep -c "^AGENT_HOME=" "$T3CODE_SERVICE_ENV")" = 1 ] && grep -qx "T3CODE_LAN=1" "$T3CODE_SERVICE_ENV"'

# 5. Validation de ## Dispatch : projet absent refusé, dossier absent averti, dossier présent sans dispatch refusé, avec dispatch vert.
printf '| fantome |\n' >> "$home/AGENTS.md"
check "## Dispatch : projet absent de ## Projets refusé" '! just check >"$work/dispatch1.out" 2>&1 && grep -q "fantome" "$work/dispatch1.out"'
sed -i 's/^| fantome |$/| app |/' "$home/AGENTS.md"
git -C "$home" commit -qam "chore: dispatch app"
check "## Dispatch : dossier local absent avertit sans bloquer" 'just check >"$work/dispatch2.out" 2>&1 && grep -q "WARN home :.*app" "$work/dispatch2.out"'
mkdir -p "$work/app"
check "## Dispatch : dossier local sans harness.json ni dispatch refusé" '! just check >"$work/dispatch3.out" 2>&1 && grep -q "app" "$work/dispatch3.out" && grep -q "dispatch" "$work/dispatch3.out"'
printf '{"version":1,"dispatch":{"every":"2 minutes","wip":1}}\n' > "$work/app/harness.json"
check "## Dispatch : dossier local avec dispatch valide passe sans warning" 'just check >"$work/dispatch4.out" 2>&1 && ! grep -q "WARN home :" "$work/dispatch4.out"'

# 5b. Plafond machine : absent = aucun plafond, entier >= 1 accepté, non entier ou < 1 refusé.
rm -f "$home/machine.json"
check "machine.json absent : pas de plafond, check vert" 'just check >"$work/machine1.out" 2>&1'
printf '{"version":1,"maxRuns":2}\n' > "$home/machine.json"
check "machine.json maxRuns 2 : check vert et plafond affiché" 'just check >"$work/machine2.out" 2>&1 && grep -q "plafond machine 2" "$work/machine2.out"'
printf '{"version":1,"maxRuns":0}\n' > "$home/machine.json"
check "machine.json maxRuns 0 : refusé avec message actionnable" '! just check >"$work/machine3.out" 2>&1 && grep -q "maxRuns doit être un entier ≥ 1" "$work/machine3.out" && grep -q "machine.json" "$work/machine3.out"'
printf '{"version":1,"maxRuns":1.5}\n' > "$home/machine.json"
check "machine.json maxRuns non entier : refusé" '! just check >"$work/machine4.out" 2>&1 && grep -q "maxRuns doit être un entier ≥ 1" "$work/machine4.out"'
rm -f "$home/machine.json"

# 5c. Branche et arbre du Home servi : checkout dérivé et sale signalés sans bloquer (AC-1, AC-3).
git -C "$home" checkout -q -b feat/derivee
printf '\n# dérive\n' >> "$home/README.md"
git -C "$home" commit -qam "chore: dérive"
mkdir -p "$home/radar"
printf 'note non commitée\n' > "$home/radar/note.md"
if just --justfile "$work/agent-kit/justfile" --working-directory "$work/agent-kit" check-home "$home" >"$work/home-state.out" 2>&1; then home_state_code=0; else home_state_code=$?; fi
check "home-template : branche dérivée et arbre sale signalés sans bloquer par check-home" '[ "$home_state_code" = 0 ] && grep -q "WARN home :.*branche servie.*feat/derivee" "$work/home-state.out" && grep -q "WARN home :.*arbre sale.*radar/note.md" "$work/home-state.out"'
git -C "$home" checkout -q main
git -C "$home" branch -q -D feat/derivee
rm -rf "$home/radar"

# 6. just project-status depuis le Home Repo instancié : progression jusqu'au vert sans réseau.
sed -i '/^| :--- | :--- | :--- | :--- | :--- |$/a\| onboard | `../onboard` | — | main | actif |' "$home/AGENTS.md"
check "project-status : projet absent échoue (exit 1) et indique repo" '! just project-status onboard >"$work/ps1.out" 2>&1 && grep -q "Prochaine action (repo)" "$work/ps1.out"'

onboard="$work/onboard"
mkdir -p "$onboard/docs/specs" "$onboard/docs/tickets" "$onboard/.agents/skills/verify" "$onboard/scripts"
printf '# Spec\n\nContenu.\n' > "$onboard/docs/specs/01-init.md"
printf '# Domaine\n\n**Alpha**: Un.\n\n**Beta**: Deux.\n\n**Gamma**: Trois.\n' > "$onboard/GLOSSARY.md"
printf -- '---\nname: verify\ndescription: Preuve.\n---\n' > "$onboard/.agents/skills/verify/SKILL.md"
sed 's/\[TODO: CUSTOMIZE\]//g' "$repo/templates/project-base/scripts/agent-guard.sh" > "$onboard/scripts/agent-guard.sh"
chmod +x "$onboard/scripts/agent-guard.sh"
printf 'guard:\n    ./scripts/agent-guard.sh\ncheck:\n    true\n' > "$onboard/justfile"
printf '{"version":1,"tickets":{"kind":"files"}}\n' > "$onboard/harness.json"
printf '# feat: premier ticket\n\n**Status:** ready-for-agent\n' > "$onboard/docs/tickets/01-init.md"
git -C "$onboard" init -q -b main
git -C "$onboard" add -A
git -C "$onboard" commit -qm "chore: init onboard"

check "project-status --fast : sort 1 et socle = skipped (jamais pass)" '! just project-status onboard --fast >"$work/ps2.out" 2>&1 && grep -qE "skipped[[:space:]]+socle" "$work/ps2.out" && ! grep -qE "pass[[:space:]]+socle" "$work/ps2.out"'
check "project-status complet sans dispatche : sort 0 même si dispatche est fail" 'just project-status onboard >"$work/ps3.out" 2>&1 && grep -q "Statut : prêt" "$work/ps3.out"'
check "project-status --json : structure valide, prouve=na, dispatche non bloquant" 'just project-status onboard --json >"$work/ps3.json" && node -e "const fs=require(\"fs\"); const d=JSON.parse(fs.readFileSync(process.argv[1],\"utf8\")); if(!d.ok || d.steps.length!==8) process.exit(1); const s=Object.fromEntries(d.steps.map(x=>[x.id,x])); if(s.prouve.status!==\"na\" || s.dispatche.blocking!==false || s.dispatche.status!==\"fail\") process.exit(1);" "$work/ps3.json"'

printf '{"version":1,"tickets":{"kind":"files"},"dispatch":{"every":"2 minutes","wip":1}}\n' > "$onboard/harness.json"
printf '| onboard |\n' >> "$home/AGENTS.md"
check "project-status --json : avec ## Dispatch et bloc dispatch, dispatche=pass et just check vert" 'just check >/dev/null 2>&1 && just project-status onboard --json >"$work/ps4.json" && node -e "const fs=require(\"fs\"); const d=JSON.parse(fs.readFileSync(process.argv[1],\"utf8\")); if(!d.ok || d.steps.find(x=>x.id===\"dispatche\")?.status!==\"pass\") process.exit(1);" "$work/ps4.json"'

# 6b. Validation de models.json : valide passe, rôle inconnu, projet hors table, modèle inconnu du
#     catalogue T3 ou modèle de delegation.avoid utilisé sont refusés.
printf '{"version":1,"default":{"provider":"opencode","model":"opencode-go/mimo-v2.6-flash"},"roles":{"review":{"provider":"claudeAgent","model":"claude-sonnet-5-5"}}}\n' > "$home/models.json"
check "models.json valide passe just check" 'just check >/dev/null 2>&1'
printf '{"version":1,"roles":{"inconnu":{"provider":"opencode","model":"opencode-go/mimo-v2.6-flash"}}}\n' > "$home/models.json"
check "models.json avec rôle inconnu refusé" '! just check >"$work/models1.out" 2>&1 && grep -q "rôle inconnu" "$work/models1.out"'
printf '{"version":1,"projects":{"fantome":{"default":{"provider":"opencode","model":"opencode-go/mimo-v2.6-flash"}}}}\n' > "$home/models.json"
check "models.json avec projet absent de ## Projets refusé" '! just check >"$work/models2.out" 2>&1 && grep -q "fantome" "$work/models2.out"'
printf '{"version":2,"default":{"provider":"opencode","model":"opencode-go/modele-fantome"}}\n' > "$home/models.json"
check "models.json avec modèle inconnu du catalogue T3 refusé" '! just check >"$work/models3.out" 2>&1 && grep -q "absent du catalogue T3" "$work/models3.out"'
printf '{"version":2,"default":{"provider":"opencode","model":"opencode-go/mimo-v2.6-flash"},"delegation":{"categories":[{"id":"arch","label":"Architecture","primary":[{"provider":"opencode","model":"opencode-go/mimo-v2.6-flash"}]}],"avoid":[{"provider":"opencode","model":"opencode-go/mimo-v2.6-flash","reason":"piège à quota"}]}}\n' > "$home/models.json"
check "models.json avec modèle de delegation.avoid routé refusé" '! just check >"$work/models4.out" 2>&1 && grep -q "delegation.avoid" "$work/models4.out"'

# 6b bis. #349 : allowlist fail-closed par Home, politique régulée, catalogue T3 privé du Home.
printf '{"version":2,"policy":"regulated","allow":[{"provider":"opencode","model":"opencode-go/mimo-v2.6-flash"}],"default":{"provider":"opencode","model":"opencode-go/mimo-v2.6-flash","fallback":[{"provider":"opencode","model":"opencode-go/iceman-contributor-free"}]}}\n' > "$home/models.json"
check "models.json hors liste blanche refusé (canary non-ZDR)" '! just check >"$work/models5.out" 2>&1 && grep -q "absent de la liste blanche" "$work/models5.out" && grep -q "iceman-contributor-free" "$work/models5.out"'
check "just check-models refuse aussi un routage hors liste blanche" '! just check-models >"$work/models6.out" 2>&1 && grep -q "absent de la liste blanche" "$work/models6.out"'
printf '{"version":2,"policy":"regulated","allow":[{"provider":"opencode","model":"opencode-go/mimo-v2.6-flash"}],"default":{"provider":"opencode","model":"opencode-go/mimo-v2.6-flash"},"delegation":{"categories":[{"id":"arch","label":"Architecture","primary":[{"provider":"opencode","model":"opencode-go/mimo-v2.6-flash"}]}],"avoid":[{"provider":"opencode","model":"opencode-go/mimo-v2.6-flash","reason":"piège à quota"}]}}\n' > "$home/models.json"
check "models.json allow et delegation.avoid contradictoires refusés" '! just check >"$work/models7.out" 2>&1 && grep -q "contradiction" "$work/models7.out"'
printf '{"version":2,"policy":"regulated","allow":[{"provider":"opencode","model":"opencode-go/mimo-v2.6-flash"}],"default":{"provider":"opencode","model":"opencode-go/mimo-v2.6-flash"}}\n' > "$home/models.json"
check "models.json allowlist valide passe just check" 'just check >/dev/null 2>&1'
just models >/dev/null 2>&1
check "rendu global/AGENTS.md affiche la liste blanche et la politique régulée" 'grep -q "Politique régulée" "$home/global/AGENTS.md" && grep -q "Modèles autorisés (liste blanche)" "$home/global/AGENTS.md" && grep -q "opencode-go/mimo-v2.6-flash" "$home/global/AGENTS.md"'
check "just check-models vert après rendu de la liste blanche" 'just check-models >/dev/null 2>&1'
printf '{"version":1,"source":"t3-capabilities","providers":{"interne-zdr":["modele-zdr"]}}\n' > "$home/t3-catalogue.json"
printf '{"version":2,"policy":"regulated","allow":[{"provider":"interne-zdr","model":"modele-zdr"}],"default":{"provider":"interne-zdr","model":"modele-zdr"}}\n' > "$home/models.json"
check "catalogue T3 privé du Home valide un provider interne hors catalogue du kit" 'just check >/dev/null 2>&1'
printf '{"version":2,"policy":"regulated","allow":[{"provider":"opencode","model":"opencode-go/mimo-v2.6-flash"}],"default":{"provider":"opencode","model":"opencode-go/mimo-v2.6-flash"}}\n' > "$home/models.json"
check "catalogue T3 du Home remplace celui du kit sans fusion" '! just check >"$work/models8.out" 2>&1 && grep -q "absent du catalogue T3" "$work/models8.out" && grep -q "t3-catalogue.json" "$work/models8.out"'
rm -f "$home/models.json" "$home/t3-catalogue.json"
git -C "$home" checkout -- global/AGENTS.md

# 6c. #316 : `just check` relit models.json contre le snapshot déployé (T3CODE_WORKFLOWS) quand il
#     diffère du checkout ; écart refusé dans les deux sens, snapshot aligné accepté.
snap_old="$work/snap-old"
mkdir -p "$snap_old/.t3/workflows" "$snap_old/harness" "$work/wf-old"
sed 's/"design-review", //' "$repo/harness/models.ts" > "$snap_old/harness/models.ts"
printf 'export {};\n' > "$snap_old/.t3/workflows/ticket-to-pr.ts"
ln -s "$snap_old/.t3/workflows/ticket-to-pr.ts" "$work/wf-old/ticket-to-pr.ts"
printf '{"version":2,"roles":{"design-review":{"provider":"opencode","model":"opencode-go/mimo-v2.6-flash"}}}\n' > "$home/models.json"
check "#316 AC-1/AC-3 : rôle présent checkout absent snapshot déployé refusé" '! T3CODE_WORKFLOWS="$work/wf-old" just check >"$work/snap1.out" 2>&1 && grep -q "snapshot déployé" "$work/snap1.out" && grep -q "écart" "$work/snap1.out" && grep -q "design-review" "$work/snap1.out"'
check "#316 AC-1 : snapshot déployé aligné (setup) accepté" 'just check >"$work/snap2.out" 2>&1'

snap_new="$work/snap-new"
mkdir -p "$snap_new/.t3/workflows" "$snap_new/harness" "$work/wf-new"
sed 's/"analyse"]/"analyse", "nouveau-role"]/' "$repo/harness/models.ts" > "$snap_new/harness/models.ts"
printf 'export {};\n' > "$snap_new/.t3/workflows/ticket-to-pr.ts"
ln -s "$snap_new/.t3/workflows/ticket-to-pr.ts" "$work/wf-new/ticket-to-pr.ts"
printf '{"version":2,"roles":{"nouveau-role":{"provider":"opencode","model":"opencode-go/mimo-v2.6-flash"}}}\n' > "$home/models.json"
check "#316 AC-3 : rôle présent snapshot déployé absent checkout refusé" '! T3CODE_WORKFLOWS="$work/wf-new" just check >"$work/snap3.out" 2>&1 && grep -q "snapshot déployé" "$work/snap3.out" && grep -q "écart" "$work/snap3.out" && grep -q "nouveau-role" "$work/snap3.out"'
rm -f "$home/models.json"

# 7. Garde-fou : refuse si agent-kit a des modifications non commitées.
printf 'sale\n' > "$work/agent-kit/DIRTY"
check "just setup refuse un kit sale" '! just setup >/dev/null 2>&1'

[ "$failures" -eq 0 ] && echo "home-template: tous les cas passent" || { echo "home-template: $failures cas en échec" >&2; exit 1; }
