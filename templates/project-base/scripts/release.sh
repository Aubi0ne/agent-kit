#!/usr/bin/env bash
# Release indépendante de la forge : version SemVer et notes calculées par git-cliff (cliff.toml)
# depuis les Conventional Commits, tag annoté sur le commit publié, CHANGELOG commité sur la branche
# de base, poussés sur origin. La forge n'ajoute que sa page de release (gh, API GitLab, Forgejo…).
# Usage : release.sh [sha]   (défaut : la tête de la branche courante, qui doit être la base).
# Écrit la version sur stdout et les notes dans $RELEASE_NOTES (défaut : .release-notes.md) ;
# rien sur stdout s'il n'y a rien à publier (aucun commit visible depuis la dernière version).
set -euo pipefail

branch=$(git branch --show-current)
[ -n "$branch" ] || { echo "release: lancer depuis la branche de base, pas en HEAD détaché" >&2; exit 2; }
sha=$(git rev-parse --verify "${1:-HEAD}^{commit}")
notes=${RELEASE_NOTES:-.release-notes.md}
if command -v git-cliff >/dev/null; then cliff=(git-cliff)
elif command -v uvx >/dev/null; then cliff=(uvx --quiet git-cliff==2.14.2)
else cliff=(npx --yes git-cliff@2.14.2); fi
tmp=$(mktemp -d)
trap 'git checkout --quiet "$branch" 2>/dev/null || true; rm -rf "$tmp"' EXIT

git checkout --quiet --detach "$sha"
version=$("${cliff[@]}" --bumped-version)
if git rev-parse -q --verify "refs/tags/$version" >/dev/null; then
  echo "release: $version existe déjà, rien à publier" >&2
  exit 0
fi
"${cliff[@]}" --bump --output "$tmp/CHANGELOG.md"
"${cliff[@]}" --bump --unreleased --strip all >"$notes"
git tag -a "$version" -m "$version" "$sha"
git checkout --quiet "$branch"
cp "$tmp/CHANGELOG.md" CHANGELOG.md
git add CHANGELOG.md
git commit --quiet -m "chore(release): $version"
if git remote get-url origin >/dev/null 2>&1; then git push --quiet origin "refs/tags/$version" "HEAD:$branch"; fi
echo "release: $version sur ${sha:0:8}, notes dans $notes" >&2
echo "$version"
