#!/usr/bin/env bash
# Preuve du modèle kit / instance : une instance adoptée (`just adopt`) suit les évolutions du kit
# (`just kit-update`) sans jamais perdre son INSTANCE.md ni ses skills locaux, et sans conflit.
set -euo pipefail

repo="$(cd "$(dirname "$0")/.." && pwd)"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
failures=0
check() { if eval "$2"; then printf 'ok   kit : %s\n' "$1"; else printf 'FAIL kit : %s\n' "$1"; failures=$((failures + 1)); fi; }
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@t GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@t
git() { command git "$@"; }

# Le kit : une copie du Home Repo tel qu'il est, publiée sur un remote nu.
git init -q --bare -b main "$work/kit.git"
git clone -q "$work/kit.git" "$work/kit" 2>/dev/null
(cd "$repo" && git ls-files -z --cached --others --exclude-standard | xargs -0 cp --parents -P -t "$work/kit")
cd "$work/kit" && git checkout -q -b main && git add -A && git commit -qm "chore: kit" && git push -q origin main

# Une instance « entreprise », adoptée depuis le kit, avec sa propre forge.
git init -q --bare -b main "$work/corp.git"
git clone -q "$work/kit.git" "$work/corp" && cd "$work/corp"
just adopt "$work/corp.git" corp-home >/dev/null 2>&1
check "adopt : upstream = kit, origin = forge de l'instance" '[ "$(git remote get-url upstream)" = "$work/kit.git" ] && [ "$(git remote get-url origin)" = "$work/corp.git" ]'
check "adopt : INSTANCE.md repart vierge, une seule ligne (l'instance)" '[ "$(grep -c "^| [a-z]" INSTANCE.md)" = 1 ] && grep -q "^| corp-home | \`.\` | $work/corp.git |" INSTANCE.md && ! grep -q Aubi0ne INSTANCE.md'
printf '| billing | `../billing` | https://git.corp/billing.git | main | actif |\n' >> INSTANCE.md
sed -i 's/^Aucune pour l.instant\..*/- Modèles autorisés : passerelle interne uniquement./' INSTANCE.md
mkdir -p .agents/skills/corp-deploy && printf -- '---\nname: corp-deploy\ndescription: Déploiement interne.\n---\n' > .agents/skills/corp-deploy/SKILL.md
git add -A && git commit -qm "chore: projets et règles de l'instance" && git push -q origin main

# Le kit évolue : un standard et sa propre table de projets.
cd "$work/kit"
printf '\n- **STD-099** — Règle ajoutée par le kit.\n' >> standards/CODING_STANDARDS.md
printf '| perso | `../perso` | — | main | actif |\n' >> INSTANCE.md
git commit -qam "feat(standards): STD-099" && git push -q origin main

cd "$work/corp"
if just kit-update >"$work/out" 2>&1; then check "kit-update : fusion sans conflit" true; else cat "$work/out"; check "kit-update : fusion sans conflit" false; fi
check "le standard du kit arrive dans l'instance" 'grep -q "STD-099" standards/CODING_STANDARDS.md'
check "INSTANCE.md garde les projets et règles de l'instance, pas ceux du kit" 'grep -q "^| billing |" INSTANCE.md && grep -q "passerelle interne" INSTANCE.md && ! grep -q "^| perso |" INSTANCE.md'
check "le skill propre à l'instance est intact" '[ -f .agents/skills/corp-deploy/SKILL.md ]'
check "historique : commit de fusion conventionnel" 'git log -1 --format=%s | grep -q "^chore: mise à jour du kit"'

[ "$failures" -eq 0 ] && echo "kit: tous les cas passent" || { echo "kit: $failures cas en échec" >&2; exit 1; }
