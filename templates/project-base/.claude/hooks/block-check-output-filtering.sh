#!/usr/bin/env bash
# PreToolUse (Bash) : refuse qu'une commande de vérification soit filtrée par un pipe
# (`just check | tail`, `vitest | grep`, …). Une sortie tronquée cache l'erreur et force une relance ;
# lancer la commande sans pipe, rediriger vers un log, puis filtrer le log.
# Entrée : JSON du hook Claude Code (`tool_input.command`) ; une commande brute est aussi acceptée.
# Sortie : 0 = laisser passer, 2 = bloquer avec un message sur stderr (relayé à l'agent).
set -uo pipefail

payload=$(cat 2>/dev/null || true)

# ── Commande visée ───────────────────────────────────────────────────────────────
extract() {
  case $payload in
    *'"tool_input"'*)
      if command -v jq >/dev/null 2>&1; then
        printf '%s' "$payload" | jq -r '.tool_input.command // empty' 2>/dev/null || true
      elif command -v python3 >/dev/null 2>&1; then
        printf '%s' "$payload" | python3 -c 'import json, sys
try:
    print(json.load(sys.stdin).get("tool_input", {}).get("command") or "")
except Exception:
    pass' 2>/dev/null || true
      else
        # Repli sans dépendance : premier champ "command", échappements JSON simples.
        printf '%s' "$payload" | sed -nE 's/.*"command"[[:space:]]*:[[:space:]]*"((\\.|[^"\\])*)".*/\1/p' | head -n 1 |
          sed -e 's/\\"/"/g' -e 's/\\n/\n/g' -e 's/\\\\/\\/g'
      fi
      ;;
    *) printf '%s' "$payload" ;;
  esac
}
cmd=$(extract)
[ -n "${cmd//[[:space:]]/}" ] || exit 0

# ── Détection : première commande d'un pipeline de vérification, puis un filtre ──
verification() {
  [[ $1 =~ ^(just[[:space:]]+(check-changed|check|test|unit|lint|typecheck|mutate|guard|secrets)([[:space:]]|$)|vitest([[:space:]]|$)|pytest([[:space:]]|$)|oxlint([[:space:]]|$)|tsc([[:space:]]|$)) ]]
}
filter_cmd() {
  [[ $1 =~ ^(head|tail|grep|egrep|fgrep|rg|sed|awk|less|more)([[:space:]]|$) ]]
}

trim() {
  local s=$1
  s=${s#"${s%%[![:space:]]*}"}
  s=${s%"${s##*[![:space:]]}"}
  printf '%s' "$s"
}

# Retire les préfixes qui ne changent pas la commande lancée (assignations, wrappers usuels, sous-shell).
normalize() {
  local s
  s=$(trim "$1")
  while :; do
    case $s in
      '('* | '{'* | '!'*) s=$(trim "${s:1}") ;;
      time[[:space:]]*) s=$(trim "${s#time}") ;;
      command[[:space:]]*) s=$(trim "${s#command}") ;;
      exec[[:space:]]*) s=$(trim "${s#exec}") ;;
      env[[:space:]]*)
        s=$(trim "${s#env}")
        while [[ $s =~ ^(-[^[:space:]]*|[A-Za-z_][A-Za-z0-9_]*=[^[:space:]]*)([[:space:]]+|$) ]]; do
          s=$(trim "${s#"${BASH_REMATCH[0]}"}")
        done
        ;;
      *) break ;;
    esac
  done
  while [[ $s =~ ^[A-Za-z_][A-Za-z0-9_]*=[^[:space:]]*[[:space:]]+(.*)$ ]]; do s=$(trim "${BASH_REMATCH[1]}"); done
  printf '%s' "$s"
}

blocked=0
group_started=0
group_verif=0
group_filter=0

finalize_group() {
  [ "$group_started" = 1 ] || return 0
  if [ "$group_verif" = 1 ] && [ "$group_filter" = 1 ]; then blocked=1; fi
  group_started=0
  group_verif=0
  group_filter=0
}

process() { # process <segment> <opérateur qui précède>
  local seg op=$2
  seg=$(normalize "$1")
  [ -n "$seg" ] || return 0
  if [ "$op" != '|' ]; then
    finalize_group
    group_started=1
    verification "$seg" && group_verif=1
  elif [ "$group_started" = 1 ]; then
    filter_cmd "$seg" && group_filter=1
  fi
}

i=0
n=${#cmd}
buf=''
quote=''
op='START'
while [ "$i" -lt "$n" ]; do
  c=${cmd:i:1}
  if [ -n "$quote" ]; then
    buf+=$c
    if [ "$quote" = "'" ]; then
      [ "$c" = "'" ] && quote=''
    elif [ "$c" = '\' ]; then
      i=$((i + 1))
      buf+=${cmd:i:1}
    elif [ "$c" = '"' ]; then
      quote=''
    fi
  else
    case $c in
      "'" | '"') quote=$c; buf+=$c ;;
      '\') buf+=$c; i=$((i + 1)); buf+=${cmd:i:1} ;;
      '|')
        case ${cmd:i+1:1} in
          '|') process "$buf" "$op"; op='||'; i=$((i + 1)) ;;
          '&') process "$buf" "$op"; op='|'; i=$((i + 1)) ;;
          *) process "$buf" "$op"; op='|' ;;
        esac
        buf=''
        ;;
      ';') process "$buf" "$op"; op=';'; buf='' ;;
      '&')
        prev=''
        [ "$i" -gt 0 ] && prev=${cmd:i-1:1}
        next=${cmd:i+1:1}
        if [ "$prev" = '>' ] || [ "$prev" = '<' ] || [ "$next" = '>' ]; then
          buf+=$c
        elif [ "$next" = '&' ]; then
          process "$buf" "$op"; op='&&'; i=$((i + 1)); buf=''
        else
          process "$buf" "$op"; op='&'; buf=''
        fi
        ;;
      $'\n') process "$buf" "$op"; op=';'; buf='' ;;
      *) buf+=$c ;;
    esac
  fi
  i=$((i + 1))
done
process "$buf" "$op"
finalize_group

[ "$blocked" = 1 ] || exit 0

printf 'block-check-output-filtering : commande de vérification filtrée par un pipe.\n' >&2
printf 'La sortie complète doit rester visible : une erreur tronquée force une relance.\n' >&2
printf 'Lance la commande sans pipe, puis filtre le log :\n' >&2
printf '  just check > /tmp/check.log 2>&1; tail -n 40 /tmp/check.log\n' >&2
printf 'Commande refusée : %s\n' "$cmd" >&2
exit 2
