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
(cd "$repo" && git ls-files -z --cached --others --exclude-standard | xargs -0 cp --parents -P -t "$work/kit-seed")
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

# 3. Cibles utilisateur isolées dans $work (avec un service.env pré-rempli).
mkdir -p "$work/t3/workflows" "$work/skills/claude" "$work/skills/agents"
printf 'T3CODE_LAN=1\n' > "$work/t3/service.env"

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
check "workflows T3 liés vers le kit" '[ "$(readlink "$work/t3/workflows/ticket-to-pr.ts")" = "$work/agent-kit/.t3/workflows/ticket-to-pr.ts" ]'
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
check "## Dispatch : dossier local absent avertit sans bloquer" 'just check >"$work/dispatch2.out" 2>&1 && grep -q "WARN home :.*app" "$work/dispatch2.out"'
mkdir -p "$work/app"
check "## Dispatch : dossier local sans harness.json ni dispatch refusé" '! just check >"$work/dispatch3.out" 2>&1 && grep -q "app" "$work/dispatch3.out" && grep -q "dispatch" "$work/dispatch3.out"'
printf '{"version":1,"dispatch":{"every":"2 minutes","wip":1}}\n' > "$work/app/harness.json"
check "## Dispatch : dossier local avec dispatch valide passe sans warning" 'just check >"$work/dispatch4.out" 2>&1 && ! grep -q "WARN home :" "$work/dispatch4.out"'

# 6. Garde-fou : refuse si agent-kit a des modifications non commitées.
printf 'sale\n' > "$work/agent-kit/DIRTY"
check "just setup refuse un kit sale" '! just setup >/dev/null 2>&1'

[ "$failures" -eq 0 ] && echo "home-template: tous les cas passent" || { echo "home-template: $failures cas en échec" >&2; exit 1; }
