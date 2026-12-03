#!/usr/bin/env bash
# Faits d'usage pour /prune-context, en lecture seule : charge permanente des skills (dépôt courant
# puis ~/.claude et ~/.agents) et usage réel dans les transcripts Claude Code. Sortie TSV, une section par bloc.
#   usage.sh [jours=30] [dossier des transcripts=~/.claude/projects]
set -euo pipefail
days="${1:-30}"
projects="${2:-$HOME/.claude/projects}"
repo=$(git rev-parse --show-toplevel 2>/dev/null || pwd)
skill_dirs=("$repo/.agents/skills" "$repo/.claude/skills" "$HOME/.claude/skills" "$HOME/.agents/skills")

[[ "$days" =~ ^[0-9]+$ ]] || { echo "usage.sh : jours attendu entier, reçu « $days »" >&2; exit 2; }

mapfile -d '' transcripts < <(find "$projects" -name '*.jsonl' -mtime "-$days" -print0 2>/dev/null)
uses=$(mktemp)
trap 'rm -f "$uses"' EXIT
if ((${#transcripts[@]} > 0)); then
  # Invocation par l'agent (outil Skill) ou par l'humain (/nom tapé).
  grep -ohE '"name":"Skill","input":\{"skill":"[^"]+"|<command-name>/[A-Za-z0-9:_-]+</command-name>' "${transcripts[@]}" \
    | sed -E 's/.*"skill":"([^"]+)"$/\1/; s#<command-name>/([^<]+)</command-name>#\1#' >"$uses" || true
fi

echo "# transcripts	${#transcripts[@]}	derniers ${days} jours	${projects}"

# Chaque skill installé : invocation, octets de description (charge permanente si modèle), usages.
echo "# skill	invocation	description_octets	usages	chemin"
declare -A seen=()
for root in "${skill_dirs[@]}"; do
  for md in "$root"/*/SKILL.md; do
    [[ -e "$md" ]] || continue
    name=$(basename "$(dirname "$md")")
    [[ -n "${seen[$name]:-}" ]] && continue
    seen[$name]=1
    front=$(awk 'NR==1 && /^---$/ {f=1; next} f && /^---$/ {exit} f' "$md")
    invocation=modèle
    grep -qx 'disable-model-invocation: true' <<<"$front" && invocation=humain
    bytes=$(grep -m1 '^description: ' <<<"$front" | sed 's/^description: //' | wc -c)
    count=$(grep -cx -- "$name" "$uses" || true)
    printf '%s\t%s\t%s\t%s\t%s\n' "$name" "$invocation" "$bytes" "$count" "$(readlink -f "$md")"
  done
done | sort -t$'\t' -k4,4n -k3,3nr

# Documents Markdown réellement ouverts (outil Read), les plus lus d'abord ; un chemin de worktree
# est ramené à son chemin dans le dépôt pour agréger les lectures d'un même document.
echo "# document_lu	lectures"
if ((${#transcripts[@]} > 0)); then
  grep -ohE '"name":"Read","input":\{"file_path":"[^"]+\.md"' "${transcripts[@]}" \
    | sed -E 's/.*"file_path":"([^"]+)"$/\1/; s#^.*/\.worktrees/([^/]+)/[^/]+/#\1/#; s#^.*/([^/]+)/worktrees/[^/]+/[^/]+/#\1/#; s#^'"$HOME"'/workspace/##' | sort | uniq -c | sort -rn \
    | sed -E 's/^ *([0-9]+) (.*)$/\2\t\1/' || true
fi
