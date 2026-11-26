#!/usr/bin/env bash
# Preuve de scripts/release.sh (indépendant de la forge) avec le vrai git-cliff et le cliff.toml du
# socle : version SemVer depuis les Conventional Commits, tag sur le commit publié (même derrière la
# tête de branche), notes, CHANGELOG commité et poussé. Réseau au premier lancement : uvx (git-cliff).
set -euo pipefail
unset AGENT_GUARD_BASE ALLOW_GUARD_CHANGES

repo="$(cd "$(dirname "$0")/.." && pwd)"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
failures=0
check() { if eval "$2"; then printf 'ok   release : %s\n' "$1"; else printf 'FAIL release : %s\n' "$1"; failures=$((failures + 1)); fi; }
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@t GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@t
commit() { git commit -q --allow-empty -m "$1"; git rev-parse HEAD; }

git init -q --bare -b main "$work/origin.git"
git clone -q "$work/origin.git" "$work/app" 2>/dev/null && cd "$work/app"
mkdir -p scripts && cp "$repo/templates/project-base/scripts/release.sh" scripts/ && cp "$repo/templates/project-base/cliff.toml" .
git add -A && git commit -qm "chore: socle" && git push -q origin main
commit "feat: première fonctionnalité" >/dev/null
commit "fix: première correction" >/dev/null

v1=$(RELEASE_NOTES="$work/notes1.md" ./scripts/release.sh 2>/dev/null)
check "première version calculée : v0.1.0" '[ "$v1" = v0.1.0 ]'
check "notes : sections Added et Fixed" 'grep -q "### Added" "$work/notes1.md" && grep -q "### Fixed" "$work/notes1.md"'
check "CHANGELOG commité « chore(release): v0.1.0 », tag et branche poussés" '[ "$(git log -1 --format=%s)" = "chore(release): v0.1.0" ] && git -C "$work/origin.git" rev-parse -q --verify refs/tags/v0.1.0 >/dev/null && [ "$(git -C "$work/origin.git" rev-parse main)" = "$(git rev-parse HEAD)" ]'
check "rien de nouveau : rien publié" '[ -z "$(./scripts/release.sh 2>/dev/null)" ]'

promoted=$(commit "feat: fonctionnalité promue en prod")
commit "feat: pas encore promue" >/dev/null
v2=$(RELEASE_NOTES="$work/notes2.md" ./scripts/release.sh "$promoted" 2>/dev/null)
check "release du commit promu (derrière la tête) : v0.2.0 posé sur ce commit" '[ "$v2" = v0.2.0 ] && [ "$(git rev-parse "v0.2.0^{commit}")" = "$promoted" ]'
check "les notes ne contiennent que ce qui est livré" 'grep -q "promue en prod" "$work/notes2.md" && ! grep -q "pas encore promue" "$work/notes2.md"'
check "on revient sur la branche de base" '[ "$(git branch --show-current)" = main ]'
git checkout -q --detach HEAD
check "refus en HEAD détaché" '! ./scripts/release.sh >/dev/null 2>&1'

[ "$failures" -eq 0 ] && echo "release: tous les cas passent" || { echo "release: $failures cas en échec" >&2; exit 1; }
