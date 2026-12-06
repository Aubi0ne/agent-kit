#!/usr/bin/env bash
# prove — preuve rouge → vert d'un correctif de bug (jamais exigée d'une feature).
# La commande doit échouer sur une base jetable puis réussir sur HEAD. N'importe quelle commande
# exécutable convient (test unitaire, script CLI, curl HTTP, scénario Playwright) : elle est lancée
# par `bash -c` dans un worktree git jetable de la base, puis dans le checkout courant (HEAD).
# Usage :
#   scripts/prove.sh <cmd> [base]                  base par défaut : $AGENT_GUARD_BASE, sinon main
#   scripts/prove.sh --repro-commit <sha> <cmd>    commit 1 = repro rouge ; HEAD = commit 2, fix vert
# La sortie préfixée « prove: » distingue un échec COMPORTEMENTAL d'un échec COMPILATION/IMPORT
# (le test ajouté par le correctif n'existe pas encore sur la base, par exemple).
# Codes : 0 preuve valide ; 1 preuve invalide ou non concluante ; 2 usage ou dépôt inutilisable.
set -uo pipefail

say() { printf 'prove: %s\n' "$*" >&2; }
die() { say "$*"; exit 2; }
usage() {
  cat >&2 <<'EOF'
prove — preuve rouge → vert d'un correctif de bug.
usage : scripts/prove.sh <cmd> [base]
        scripts/prove.sh --repro-commit <sha> <cmd>
<cmd> est une commande exécutable (test unitaire, CLI, curl, Playwright…), lancée par bash -c.
Elle doit échouer sur <base> (défaut : $AGENT_GUARD_BASE, sinon main) puis réussir sur HEAD.
--repro-commit : pattern commit 1 = repro rouge, commit 2 = fix vert (HEAD).
EOF
}

repro=''
while [ $# -gt 0 ]; do
  case $1 in
    --repro-commit)
      [ $# -ge 2 ] || die "--repro-commit attend un sha"
      repro=$2
      shift 2
      ;;
    --repro-commit=*) repro=${1#*=}; shift ;;
    -h|--help) usage; exit 0 ;;
    --) shift; break ;;
    -*) die "option inconnue : $1 (utiliser -- avant une commande qui commence par -)" ;;
    *) break ;;
  esac
done
if [ $# -lt 1 ]; then usage; exit 2; fi
cmd=$1
shift
[ -n "$cmd" ] || die "commande vide"
[ $# -le 1 ] || die "un seul <base> attendu après <cmd>"
if [ -n "$repro" ] && [ $# -eq 1 ]; then die "--repro-commit et <base> sont exclusifs"; fi
base=${1:-${AGENT_GUARD_BASE:-main}}

root=$(git rev-parse --show-toplevel 2>/dev/null) || die "hors d'un dépôt git"
cd "$root" || die "impossible d'entrer dans $root"
head=$(git rev-parse --short HEAD) || die "HEAD introuvable"
say "commande : $cmd"

# La preuve porte sur HEAD : un arbre sale prouverait l'arbre de travail, pas le commit livré.
dirty=$(git status --porcelain) || die "git status a échoué"
if [ -n "$dirty" ]; then
  say "arbre non propre : la preuve porte sur HEAD, commite d'abord"
  printf '%s\n' "$dirty" | sed 's/^/  /' >&2
  exit 2
fi

if [ -n "$repro" ]; then
  base_ref=$(git rev-parse --verify --quiet "${repro}^{commit}") || die "--repro-commit '$repro' introuvable"
  base_label="repro $repro"
  git merge-base --is-ancestor "$base_ref" HEAD \
    || die "--repro-commit '$repro' n'est pas un ancêtre de HEAD : attendu commit 1 = repro, commit 2 (HEAD) = fix"
else
  base_ref=$(git rev-parse --verify --quiet "${base}^{commit}") || die "base '$base' introuvable (git fetch ?)"
  base_label=$base
fi
base_short=$(git rev-parse --short "$base_ref")
[ "$base_ref" != "$(git rev-parse HEAD)" ] || die "base et HEAD sont le même commit ($base_label) : aucune régression à prouver"

tmp=$(mktemp -d "${TMPDIR:-/tmp}/prove.XXXXXX") || die "mktemp a échoué"
base_wt="$tmp/base"
cleanup() {
  git -C "$root" worktree remove --force "$base_wt" >/dev/null 2>&1 || true
  rm -rf "$tmp"
  git -C "$root" worktree prune >/dev/null 2>&1 || true
}
trap cleanup EXIT
if ! out=$(git -C "$root" worktree add --detach --quiet "$base_wt" "$base_ref" 2>&1); then
  say "worktree jetable impossible pour $base_label : $out"
  exit 2
fi

run_into() { ( cd "$1" && bash -c "$cmd" ) >"$2" 2>&1; }
show_log() { say "── sortie sur $1 ──"; sed 's/^/  /' "$2" >&2; }
classify() {
  if [ "$2" -eq 126 ] || [ "$2" -eq 127 ]; then
    printf 'COMPILATION/IMPORT'
    return
  fi
  if grep -Eiq 'syntaxerror|importerror|modulenotfounderror|cannot find module|cannot find package|err_module_not_found|module_not_found|failed to resolve import|error ts[0-9]+|error\[e[0-9]+\]|compilation (failed|failure|error)|module build failed|cannot find symbol|no such file or directory|command not found' "$1"; then
    printf 'COMPILATION/IMPORT'
  else
    printf 'COMPORTEMENTAL'
  fi
}

base_log="$tmp/base.log"
run_into "$base_wt" "$base_log"
base_code=$?
show_log "$base_label @ $base_short" "$base_log"
if [ "$base_code" -eq 0 ]; then
  say "FAIL — la commande passe déjà sur la base ($base_label @ $base_short) : aucune régression à prouver"
  exit 1
fi
base_kind=$(classify "$base_log" "$base_code")
say "base : échec attendu (code $base_code), type $base_kind"
if [ "$base_kind" = 'COMPILATION/IMPORT' ]; then
  say "attention : échec de COMPILATION/IMPORT sur la base, preuve fragile (le test n'existe peut-être pas encore) ; utiliser --repro-commit <sha> pour commit 1 = repro rouge, commit 2 = fix vert"
fi

head_log="$tmp/head.log"
run_into "$root" "$head_log"
head_code=$?
show_log "HEAD @ $head" "$head_log"
if [ "$head_code" -ne 0 ]; then
  head_kind=$(classify "$head_log" "$head_code")
  say "FAIL — la commande échoue encore sur HEAD @ $head (code $head_code), type $head_kind : le correctif n'est pas prouvé"
  exit 1
fi
say "HEAD : succès (code 0)"
say "PASS — rouge sur $base_label @ $base_short ($base_kind), vert sur HEAD @ $head"
exit 0
