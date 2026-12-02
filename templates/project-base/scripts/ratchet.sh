#!/usr/bin/env bash
# Ratchet : une dette peut baisser, jamais monter ; une couverture peut monter, jamais baisser.
# La référence est le fichier TEL QU'IL EST SUR LA BRANCHE DE BASE (AGENT_GUARD_BASE, défaut main) :
# le relâcher dans une branche ne sert à rien, et le check signale la tentative. Seul un humain
# (ALLOW_GUARD_CHANGES=1) peut introduire une dette ou baisser un plancher.
#
#   ratchet.sh debt  check  <baseline.tsv>   stdin : « fichier<TAB>règle », une ligne par violation
#   ratchet.sh debt  update <baseline.tsv>   abaisse la baseline au niveau courant (jamais de hausse)
#   ratchet.sh debt  init   <baseline.tsv>   enregistre la dette existante (retrofit, humain)
#   ratchet.sh floor check        <floor.tsv>  stdin : « métrique<TAB>pourcentage »
#   ratchet.sh floor raise        <floor.tsv>  monte le plancher au niveau courant (jamais de baisse)
#   ratchet.sh floor check-subset <floor.tsv>  vérifie les seules clés présentes dans stdin (incrémental)
#   ratchet.sh floor raise-subset <floor.tsv>  monte/ajoute les clés de stdin en gardant les autres
set -euo pipefail

kind=${1:?debt|floor} action=${2:?action} file=${3:?fichier}
allow=${ALLOW_GUARD_CHANGES:-}
say() { printf 'ratchet: %s\n' "$*" >&2; }
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

base=${AGENT_GUARD_BASE:-main} ref=''
for c in "origin/$base" "$base"; do
  if git rev-parse -q --verify "$c^{commit}" >/dev/null 2>&1; then ref=$c; break; fi
done
has_base=0
if [ -n "$ref" ] && git cat-file -e "$ref:$file" 2>/dev/null; then git show "$ref:$file" >"$tmp/base"; has_base=1; else : >"$tmp/base"; fi
if [ -f "$file" ]; then cp "$file" "$tmp/work"; else : >"$tmp/work"; fi

if [ "$kind" = debt ]; then
  awk -F '\t' 'NF >= 2 { c[$1 FS $2]++ } END { for (k in c) print k FS c[k] }' | sort >"$tmp/cur"
  if [ "$action" = init ]; then
    cp "$tmp/cur" "$file"
    say "$file : $(wc -l <"$file") couple(s) fichier/règle enregistrés. Commit avec levée humaine (ALLOW_GUARD_CHANGES=1)."
    exit 0
  fi
  # Référence effective : min(base, branche) par clé ; la branche telle quelle avec levée humaine.
  if [ "$allow" = 1 ]; then
    cp "$tmp/work" "$tmp/eff"
    raised=''
  elif [ "$has_base" = 1 ]; then
    awk -F '\t' -v OFS='\t' 'FILENAME == ARGV[1] { b[$1 FS $2] = $3; next } { w[$1 FS $2] = $3 }
      END { for (k in b) if ((k in w) && w[k] + 0 > 0) print k, (w[k] < b[k] ? w[k] : b[k]) }' "$tmp/base" "$tmp/work" | sort >"$tmp/eff"
    raised=$(awk -F '\t' 'FILENAME == ARGV[1] { b[$1 FS $2] = $3; next } (!($1 FS $2 in b)) || $3 + 0 > b[$1 FS $2] + 0 { print $1 "\t" $2 }' "$tmp/base" "$tmp/work")
  elif [ -s "$tmp/work" ]; then
    : >"$tmp/eff"
    raised="$file introduit sans levée humaine"
  else
    : >"$tmp/eff"
    raised=''
  fi
  if [ -n "$raised" ] && [ "$allow" != 1 ]; then
    say "baseline relâchée dans la branche (ignorée ; levée humaine requise) :"
    printf '%s\n' "$raised" >&2
    [ "$action" = check ] && exit 1
  fi
  if [ "$action" = update ]; then
    awk -F '\t' -v OFS='\t' 'FILENAME == ARGV[1] { e[$1 FS $2] = $3; next } ($1 FS $2 in e) { n = $3 < e[$1 FS $2] ? $3 : e[$1 FS $2]; if (n > 0) print $1, $2, n }' \
      "$tmp/eff" "$tmp/cur" | sort >"$file"
    say "$file abaissée : $(wc -l <"$file") couple(s) restant(s)."
    exit 0
  fi
  worse=$(awk -F '\t' 'FILENAME == ARGV[1] { e[$1 FS $2] = $3; next } $3 + 0 > e[$1 FS $2] + 0 { print $1 "\t" $2 "\t" $3 " (autorisé : " e[$1 FS $2] + 0 ")" }' "$tmp/eff" "$tmp/cur")
  if [ -n "$worse" ]; then
    say "violations au-delà de la dette enregistrée ($file) :"
    printf '%s\n' "$worse" >&2
    exit 1
  fi
  better=$(awk -F '\t' 'FILENAME == ARGV[1] { c[$1 FS $2] = $3; next } c[$1 FS $2] + 0 < $3 + 0 { n++ } END { print n + 0 }' "$tmp/cur" "$tmp/eff")
  [ "$better" = 0 ] || say "$better couple(s) en baisse : abaisser la baseline avec « just debt-update »."
  exit 0
fi

if [ "$kind" = floor ]; then
  case $action in
    check|raise|check-subset|raise-subset) ;;
    *) say "usage : ratchet.sh floor check|raise|check-subset|raise-subset <fichier>"; exit 2 ;;
  esac
  cat >"$tmp/cur"
  if [ "$allow" = 1 ]; then
    cp "$tmp/work" "$tmp/eff"
    lowered=''
  elif [ "$has_base" = 1 ]; then
    awk -F '\t' -v OFS='\t' 'FILENAME == ARGV[1] { b[$1] = $2; next } { w[$1] = $2 } END { for (k in b) print k, ((k in w) && w[k] + 0 > b[k] + 0 ? w[k] : b[k]); for (k in w) if (!(k in b)) print k, w[k] }' \
      "$tmp/base" "$tmp/work" | sort >"$tmp/eff"
    lowered=$(awk -F '\t' 'FILENAME == ARGV[1] { w[$1] = $2; next } !($1 in w) || w[$1] + 0 < $2 + 0 { print $1 "\t" $2 }' "$tmp/work" "$tmp/base")
  else
    cp "$tmp/work" "$tmp/eff"
    lowered=''
  fi
  if [ -n "$lowered" ] && [ "$allow" != 1 ]; then
    say "plancher abaissé dans la branche (ignoré ; levée humaine requise) :"
    printf '%s\n' "$lowered" >&2
    case $action in check|check-subset) exit 1 ;; esac
  fi
  if [ "$action" = raise ]; then
    awk -F '\t' -v OFS='\t' 'FILENAME == ARGV[1] { e[$1] = $2; next } { v = int($2 * 10) / 10; print $1, ((($1 in e) && e[$1] + 0 > v) ? e[$1] : v) }' "$tmp/eff" "$tmp/cur" | sort >"$file"
    say "$file : $(tr '\t\n' '= ' <"$file")"
    exit 0
  fi
  if [ "$action" = raise-subset ]; then
    awk -F '\t' -v OFS='\t' 'FILENAME == ARGV[1] { if (NF >= 2) out[$1] = $2; next } NF >= 2 { v = int($2 * 10) / 10; if (!($1 in out) || v > out[$1] + 0) out[$1] = v } END { for (k in out) print k, out[k] }' "$tmp/eff" "$tmp/cur" | sort >"$file"
    say "$file : $(wc -l <"$file") entrée(s)"
    exit 0
  fi
  if [ "$action" = check-subset ]; then
    below=$(awk -F '\t' 'FILENAME == ARGV[1] { e[$1] = $2; next } NF >= 2 && ($1 in e) && $2 + 0 < e[$1] + 0 { print $1 " : " $2 " % < plancher " e[$1] " %" }' "$tmp/eff" "$tmp/cur")
    if [ -n "$below" ]; then
      say "score sous le plancher ($file) :"
      printf '%s\n' "$below" >&2
      exit 1
    fi
    higher=$(awk -F '\t' 'FILENAME == ARGV[1] { e[$1] = $2; next } NF >= 2 && (!($1 in e) || int($2 * 10) / 10 > e[$1] + 0) { n++ } END { print n + 0 }' "$tmp/eff" "$tmp/cur")
    [ "$higher" = 0 ] || say "$higher score(s) au-dessus du plancher : le monter avec « just mutate-raise »."
    exit 0
  fi
  below=$(awk -F '\t' 'FILENAME == ARGV[1] { c[$1] = $2; next } !($1 in c) || c[$1] + 0 < $2 + 0 { print $1 " : " (($1 in c) ? c[$1] : "absent") " % < plancher " $2 " %" }' "$tmp/cur" "$tmp/eff")
  if [ -n "$below" ]; then
    say "couverture sous le plancher ($file) :"
    printf '%s\n' "$below" >&2
    exit 1
  fi
  higher=$(awk -F '\t' 'FILENAME == ARGV[1] { e[$1] = $2; next } ($1 in e) && int($2 * 10) / 10 > e[$1] + 0 { n++ } END { print n + 0 }' "$tmp/eff" "$tmp/cur")
  [ "$higher" = 0 ] || say "couverture au-dessus du plancher : le monter avec « just coverage-raise »."
  exit 0
fi

say "usage : ratchet.sh debt|floor <action> <fichier>"
exit 2
