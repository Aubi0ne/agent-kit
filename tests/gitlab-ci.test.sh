#!/usr/bin/env bash
# Les pipelines GitLab (socle composé --forge gitlab pour chaque profil, et Home Repo) sont
# structurellement valides ; le contrôle rejette bien un pipeline cassé. Réseau : uvx (pyyaml).
set -euo pipefail

repo="$(cd "$(dirname "$0")/.." && pwd)"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
lint() { uvx --quiet --with pyyaml python "$repo/tests/gitlab-ci.check.py" "$@"; }

files=("$repo/.gitlab-ci.yml")
for stack in "$repo"/templates/stacks/*/; do
  name=$(basename "$stack")
  "$repo/scripts/compose.sh" --forge gitlab "$name" "$work/$name" >/dev/null
  [ ! -e "$work/$name/.github" ] || { echo "FAIL $name : .github/ posé malgré --forge gitlab"; exit 1; }
  [ -f "$work/$name/.gitlab/CODEOWNERS" ] && [ -f "$work/$name/.gitlab/merge_request_templates/Default.md" ] || { echo "FAIL $name : CODEOWNERS ou modèle de MR absents de .gitlab/"; exit 1; }
  files+=("$work/$name/.gitlab-ci.yml")
done
"$repo/scripts/compose.sh" --forge gitlab --delivery external python "$work/external" >/dev/null
files+=("$work/external/.gitlab-ci.yml")
lint "${files[@]}"

sed 's/needs: \[promote-staging\]/needs: [promote-qa]/' "$work/python/.gitlab-ci.yml" > "$work/broken.yml"
if lint "$work/broken.yml" >/dev/null; then echo "FAIL : un needs vers un job inexistant n'est pas détecté"; exit 1; fi
echo "ok   contrôle de structure : un needs cassé est détecté"
echo "gitlab-ci: tous les cas passent"
