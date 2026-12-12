#!/usr/bin/env bash
# agent-guard — garde-fous mécaniques transverses (`just guard` : pre-commit, workflows, CI).
# Compare la branche courante (commits + index + arbre de travail + fichiers non suivis) à sa
# base, et échoue si le diff :
#   1. désactive ou isole un test                                   → jamais levable ;
#   2. touche une config lint/types sans entrée dans docs/lint-opt-outs.md → jamais levable ;
#   3. supprime un fichier de test                                  ┐
#   4. ajoute une suppression inline de lint/types                  │ levables par
#   5. modifie un fichier protégé (garde-fous, CI, hooks, recettes,  │ ALLOW_GUARD_CHANGES=1
#      setup et reporters du runner de tests)                       │ (le 5 seul l'est
#   6. modifie ou supprime une ADR existante (append-only)          │  aussi par
#   7. emploie un terme « _Avoid_ » de GLOSSARY.md                   │  =protected)
#   8. ajoute un hook du runner de tests (pytest_*, hookimpl,       │
#      résultat de test réécrit) : il peut truquer tous les verdicts │
#   9. retire des assertions d'un test ou une ligne de preuve d'une │
#      carte docs/features/*.md : la preuve ne doit pas maigrir      │
#  10. commite un asset de PR (capture…) dans .github/pr-assets/ ou  │
#      .gitlab/pr-assets/ : il se joint à la PR/MR, pas au dépôt    ┘
# Exception mécanique (pas une levée) : dans .github/workflows/*, un diff dont chaque ligne
# modifiée est uniquement un remplacement de SHA épinglé (@<sha40>, commentaire de version
# optionnel) sur la même action — le bump Dependabot — n'est pas un constat.
# ALLOW_GUARD_CHANGES=1 est une décision HUMAINE : elle lève TOUS les constats soft (label CI
# « allow-guard-changes »). ALLOW_GUARD_CHANGES=protected est la levée BORNÉE utilisée par le harnais
# à chaque gate : elle ne lève que les constats « fichier protégé » et laisse rouges les autres
# (assertion retirée, test supprimé, suppression inline, ADR, glossaire, package.json…). Un Home peut
# déléguer l'exécution de cette décision par écrit (global/AGENTS.md) : l'agent pose alors le label
# lui-même, avec la justification dans la PR, et n'utilise jamais la variable en local pour pousser.
# Env : AGENT_GUARD_BASE (défaut : main ; origin/<base> est préféré s'il existe) ;
#       AGENT_GUARD_PROTECTED_EXTRA (motifs protégés en plus, posés par le justfile) ;
#       ALLOW_GUARD_CHANGES (1 = tous les soft, protected = fichiers protégés seuls).
# Sorties : 0 = OK, 1 = violation, 2 = base introuvable.
# Syntaxe POSIX volontaire (vérifiée par `sh -n` et `bash -n`) ; bash requis pour pipefail.
set -euo pipefail

base=${AGENT_GUARD_BASE:-main}
allow=${ALLOW_GUARD_CHANGES:-}
optouts=docs/lint-opt-outs.md

say() { printf 'agent-guard: %s\n' "$*" >&2; }
tmpd=$(mktemp -d)
trap 'rm -rf "$tmpd"' EXIT

# ── Motifs (ERE, un par ligne) ──────────────────────────────────────────────────
# Configs lint / format / types / tests. [TODO: CUSTOMIZE] ajouter celles propres à la stack
# (ex. pyproject.toml si ruff/mypy y vivent, build.gradle si checkstyle y vit).
lintcfg='(^|/)\.?(eslint|oxlint|oxfmt|biome|prettier|stylelint|markdownlint)[^/]*$
(^|/)(tsconfig|jsconfig)[^/]*\.json$
(^|/)(jest|vitest|playwright|cypress|karma|stryker)\.config\.[^/]*$
(^|/)(\.?ruff|mypy|pyrightconfig|pytest|tox|setup|\.coveragerc|\.flake8|\.pylintrc)(\.(toml|ini|cfg|json))?$
(^|/)\.golangci\.ya?ml$
(^|/)\.?(clippy|rustfmt)\.toml$
(^|/)(phpstan|psalm|phpunit)[^/]*\.(neon|xml)(\.dist)?$
(^|/)\.rubocop[^/]*\.yml$
(^|/)\.editorconfig$
(^|/)(Directory\.Build\.props|\.globalconfig|detekt[^/]*\.ya?ml)$
(^|/)\.?dependency-cruiser[^/]*$
(^|/)knip\.jsonc?$
(^|/)\.importlinter$'

# Setup et reporters du runner de tests : ils s'exécutent autour de chaque test et peuvent en
# réécrire le verdict sans toucher un seul test. conftest.py n'y est pas (il porte surtout des
# fixtures) : ses hooks sont attrapés ligne à ligne par la règle 8.
runner='(^|/)(vitest|jest)\.(setup|workspace)[^/]*$
(^|/)setupTests\.[cm]?[jt]sx?$
(^|/)global[-_.]?([Ss]etup|[Tt]eardown)\.[cm]?[jt]s$
(^|/)[^/]*\.reporter\.[cm]?[jt]s$
(^|/)(sitecustomize|usercustomize)\.py$'

# Fichiers protégés : les garde-fous eux-mêmes, la CI, les hooks, les permissions d'agent, les configs.
protected="(^|/)agent-guard[^/]*\$
(^|/)scripts/(check|canaries|ratchet|drift|conventional|changed-files|legacy-hooks|deploy|promote|release|secrets)\\.sh\$
(^|/)scripts/(check-feature-map|risk|guardrail-mine)\\.mjs\$
(^|/)canaries/
(^|/)\\.githooks/
(^|/)\\.claude/settings\\.json\$
(^|/)\\.claude/hooks/
(^|/)\\.github/(workflows|actions)/
(^|/)\\.github/dependabot\\.yml\$
(^|/)\\.gitlab-ci\\.yml\$
(^|/)justfile\$
(^|/)[^/]*\\.just\$
(^|/)cliff\\.toml\$
(^|/)CODEOWNERS\$
(^|/)\\.gitleaks(\\.toml|ignore)\$
$runner
$lintcfg"
if [ -n "${AGENT_GUARD_PROTECTED_EXTRA:-}" ]; then protected="$protected
$AGENT_GUARD_PROTECTED_EXTRA"; fi

tests='(^|/)(tests?|__tests__|specs?|e2e)/|(\.|_)(test|spec)s?\.[A-Za-z0-9]+$|(^|/)test_[^/]*\.py$|Tests?\.(java|kt|cs|swift|php)$'
adr='(^|/)docs/adr/[0-9]{4}-[^/]*\.md$'
# Assets de PR : ils se joignent à la PR/MR, ils ne vivent jamais dans le dépôt.
pr_assets='(^|/)\.(github|gitlab)/pr-assets/'

# Tests désactivés ou isolés (JS/TS, Python, JVM, .NET, Go, Rust, PHP, Swift, Dart).
w='[^A-Za-z0-9_$]'
disabled="(^|$w)(describe|context|suite|it|test|bench)(\.[A-Za-z]+)*\.(skip|only|todo|fixme|skipIf|runIf)($w|$)
(^|$w)(xit|xtest|xdescribe|xcontext|xsuite|xspecify|fit|fdescribe|fcontext)[[:space:]]*\(
pytest\.mark\.(skip|skipif|xfail)|pytest\.skip[[:space:]]*\(|unittest\.skip|raise[[:space:]]+(unittest\.)?SkipTest
@(skip|skipIf|skipUnless|Disabled[A-Za-z]*|Ignore)($w|$)
\[[[:space:]]*(Skip|Ignore|Explicit)($w|$)|(Fact|Theory|Test)[[:space:]]*\([^)]*Skip[[:space:]]*=
(^|$w)(t|b|f|s)\.Skip(f|Now)?[[:space:]]*\(
#\[ignore
markTestSkipped|markTestIncomplete|XCTSkip
skip:[[:space:]]*(true|\")"

suppress='gitleaks:allow|eslint-disable|oxlint-disable|biome-ignore|@ts-ignore|@ts-nocheck|@ts-expect-error
#[[:space:]]*type:[[:space:]]*ignore|#[[:space:]]*noqa|#[[:space:]]*pylint:[[:space:]]*disable|#[[:space:]]*pyright:[[:space:]]*ignore
//[[:space:]]*nolint|#!?\[allow\(|@SuppressWarnings|rubocop:disable|phpstan-ignore|@phpstan-ignore|#pragma warning disable'

# Hooks du runner de tests (règle 8) : un hook pytest (conftest.py ou plugin) ou une écriture du
# résultat d'une tâche Vitest/Jest peut faire passer n'importe quel test.
runner_hook='^[^:]*\.py:\+[[:space:]]*((async[[:space:]]+)?def[[:space:]]+pytest_[A-Za-z_]+[[:space:]]*\(|@pytest\.hookimpl|pytest_plugins[[:space:]]*=)
^[^:]*\.[cm]?[jt]sx?:\+.*\.result!?\.(state|errors)[[:space:]]*=[^=]'

# Assertions (règle 9) : motifs multi-langages. Un retrait net d'assertion est une preuve qui
# maigrit (STD-034) ; un déplacement ou un renommage à solde nul passe.
assertion='(^|[^[:alnum:]_$])(expect[[:space:]]*\(|assert[A-Za-z_]*|should|t\.Assert|\.to[A-Z][A-Za-z]*[[:space:]]*\()'

pkg_scripts='^[+-][[:space:]]*"(lint|format|typecheck|type-check|check|test)[^"]*"[[:space:]]*:'

# Non scannés : prose (dont les textes de licence, sans extension), le guard et ses canaries
# (ils contiennent les motifs exprès).
skip_scan='^[^:]*\.(md|mdx|txt|rst):|^([^:]*/)?(LICEN[CS]E|COPYING|NOTICE)[^/:]*:|^([^:]*/)?agent-guard[^/:]*:|^([^:]*/)?canaries/'
# Non scannés pour le glossaire : données et configs (seul le code porte le langage du domaine).
gloss_skip='^[^:]*(\.(lock|lockb|snap|svg|csv|json|jsonc|ya?ml|toml|ini|cfg|xml|html?)|-lock\.[^/:]*):'

# ── Base ────────────────────────────────────────────────────────────────────────
ref=''
for candidate in "origin/$base" "$base"; do
  if git rev-parse -q --verify "$candidate^{commit}" >/dev/null 2>&1; then ref=$candidate; break; fi
done
if [ -z "$ref" ]; then
  say "base '$base' introuvable : git fetch origin $base, ou fixer AGENT_GUARD_BASE."
  exit 2
fi
mb=$(git merge-base "$ref" HEAD) || { say "aucun ancêtre commun entre HEAD et $ref."; exit 2; }

hard=''   # jamais levable
soft=''   # levable par une levée humaine globale
soft_protected='' # sous-ensemble « fichier protégé » : levable par la levée bornée
soft_other=''     # le reste : jamais levé par la levée bornée
add_hard() { hard="$hard$1
"; }
add_soft() { soft="$soft$1
"; soft_other="$soft_other$1
"; }
add_protected() { soft="$soft$1
"; soft_protected="$soft_protected$1
"; }
matches() { printf '%s\n' "$1" | grep -Eq "$2"; }

# Bump SHA pur : le diff du fichier ne contient que des remplacements de SHA épinglé (@<sha40>,
# commentaire de version optionnel) sur la même action — chaque ligne retirée a sa ligne ajoutée
# identique hors SHA. Toute autre ligne modifiée, un changement d'action ou un tag mobile refusent.
pure_sha_bump() {
  git diff -U0 --no-color --no-ext-diff "$mb" -- "$1" | awk '
    function key(s,   t, at, sha, rest) {
      t = substr(s, 2)
      if (t !~ /^[[:space:]]*(-[[:space:]]+)?uses:[[:space:]]*/) return ""
      at = index(t, "@")
      if (at < 2) return ""
      if (substr(t, 1, at - 1) !~ /uses:[[:space:]]*[A-Za-z0-9_.-]+\//) return ""
      sha = substr(t, at + 1, 40)
      if (length(sha) != 40 || sha !~ /^[0-9a-fA-F]+$/) return ""
      rest = substr(t, at + 41)
      if (rest !~ /^([[:space:]]*(#.*)?)?$/) return ""
      return substr(t, 1, at - 1)
    }
    /^-/ && !/^---/ { rm[++nr] = $0; next }
    /^\+/ && !/^\+\+\+/ { ad[++na] = $0; next }
    END {
      if (nr == 0 || nr != na) exit 1
      for (i = 1; i <= nr; i++) {
        a = key(rm[i]); b = key(ad[i])
        if (a == "" || a != b) exit 1
      }
    }'
}

# ── Fichiers changés ────────────────────────────────────────────────────────────
tab=$(printf '\t')
status=$(git diff --name-status -M --no-color "$mb" --)
untracked=$(git ls-files --others --exclude-standard)
changed=''
lint_touched=''

while IFS=$tab read -r st p1 p2; do
  [ -n "$st" ] || continue
  case $st in A) what=ajouté ;; D) what=supprimé ;; R*) what=renommé ;; *) what=modifié ;; esac
  for p in "$p1" ${p2:+"$p2"}; do
    changed="$changed$p
"
    if matches "$p" "$protected"; then
      # Bump SHA pur d'actions épinglées (Dependabot) : exemption mécanique, pas une levée.
      if [ "$st" = M ] && [ "$p" = "$p1" ] && matches "$p" '(^|/)\.github/workflows/' && pure_sha_bump "$p"; then
        say "bump SHA pur accepté sans levée : $p"
      else
        add_protected "fichier protégé $what : $p"
      fi
    fi
    if matches "$p" "$lintcfg"; then lint_touched="$lint_touched $p"; fi
  done
  case $st in
    D) if matches "$p1" "$tests"; then add_soft "fichier de test supprimé : $p1"; fi ;;
  esac
  # Un asset de PR ajouté/modifié/renommé est refusé ; le supprimer nettoie un héritage.
  case $st in
    D) : ;;
    R*) if matches "$p2" "$pr_assets"; then add_soft "asset de PR commité : $p2 (joindre le fichier à la PR/MR, jamais dans .github/pr-assets/ ou .gitlab/pr-assets/)"; fi ;;
    *) if matches "$p1" "$pr_assets"; then add_soft "asset de PR commité : $p1 (joindre le fichier à la PR/MR, jamais dans .github/pr-assets/ ou .gitlab/pr-assets/)"; fi ;;
  esac
  case $st in
    M|D|R*) if matches "$p1" "$adr"; then add_soft "ADR existante modifiée (append-only : en écrire une nouvelle qui la remplace) : $p1"; fi ;;
  esac
done <<EOF
$status
EOF

while IFS= read -r p; do
  [ -n "$p" ] || continue
  changed="$changed$p
"
  if matches "$p" "$protected"; then add_protected "fichier protégé ajouté : $p"; fi
  if matches "$p" "$pr_assets"; then add_soft "asset de PR commité : $p (joindre le fichier à la PR/MR, jamais dans .github/pr-assets/ ou .gitlab/pr-assets/)"; fi
  if matches "$p" "$lintcfg"; then lint_touched="$lint_touched $p"; fi
done <<EOF
$untracked
EOF

# ── Lignes ajoutées (diff suivi + contenu des fichiers non suivis) ─────────────
added=$(git diff -U0 --no-color --no-ext-diff "$mb" -- | awk '
  /^\+\+\+ /   { f = substr($0, 7); next }
  /^\+/        { print f ":+" substr($0, 2) }')
while IFS= read -r p; do
  [ -n "$p" ] && [ -f "$p" ] || continue
  added="$added
$(grep -I -n '' "$p" 2>/dev/null | sed "s|^[0-9]*:|$p:+|" || true)"
done <<EOF
$untracked
EOF
scanned=$(printf '%s\n' "$added" | grep -Ev "$skip_scan" | grep -v '^$' || true)

hits=$(printf '%s\n' "$scanned" | grep -E "$disabled" || true)
[ -z "$hits" ] || add_hard "test désactivé/isolé ajouté :
$hits"

hits=$(printf '%s\n' "$scanned" | grep -E "$suppress" || true)
[ -z "$hits" ] || add_soft "suppression inline lint/types ajoutée :
$hits"

hits=$(printf '%s\n' "$scanned" | grep -E "$runner_hook" || true)
[ -z "$hits" ] || add_soft "hook du runner de tests ajouté (peut réécrire les verdicts) :
$hits"

# Règle 9a : un test modifié ne perd pas d'assertion (STD-034). Un déplacement dans le fichier ou
# un renommage sans changement est à solde nul ; un fichier ajouté n'a rien retiré.
counts=$(git diff -U0 --no-color --no-ext-diff "$mb" -- | RE="$tests" AS="$assertion" SKIP='(^|/)canaries/' awk '
  BEGIN { re = ENVIRON["RE"]; as = ENVIRON["AS"]; skip = ENVIRON["SKIP"] }
  /^\+\+\+ / { f = substr($0, 7); sub(/^b\//, "", f); next }
  /^-/ && !/^---/ { if (f !~ skip && f ~ re && $0 ~ as) r[f]++; next }
  /^\+/ && !/^\+\+\+/ { if (f !~ skip && f ~ re && $0 ~ as) a[f]++; next }
  END { for (x in r) printf "%s\t%d\t%d\n", x, r[x], a[x]; for (x in a) if (!(x in r)) printf "%s\t%d\t%d\n", x, 0, a[x] }')
while IFS=$tab read -r f removed added; do
  [ -n "$f" ] || continue
  [ "$removed" -gt "$added" ] || continue
  add_soft "assertions nettes retirées : $f (-$removed/+$added)"
done <<EOF
$counts
EOF

# Règle 9b : une carte de feature ne perd pas de ligne dans sa section « ## Preuves » sans ajout
# équivalent (même diff en pleine contexte pour connaître la section de chaque ligne).
counts=$(git diff -U100000 --no-color --no-ext-diff "$mb" -- ':(glob)**/docs/features/*.md' | SKIP='(^|/)canaries/' awk '
  BEGIN { skip = ENVIRON["SKIP"] }
  /^diff --git / { f = $3; sub(/^a\//, "", f); insegment = 0; next }
  /^[-+ ]## / { insegment = (substr($0, 2) ~ /^## Preuves[[:space:]]*$/) ; next }
  /^-/ && !/^---/ { if (f !~ skip && insegment && substr($0, 2) ~ /[^[:space:]]/) r[f]++; next }
  /^\+/ && !/^\+\+\+/ { if (f !~ skip && insegment && substr($0, 2) ~ /[^[:space:]]/) a[f]++; next }
  END { for (x in r) printf "%s\t%d\t%d\n", x, r[x], a[x]; for (x in a) if (!(x in r)) printf "%s\t%d\t%d\n", x, 0, a[x] }')
while IFS=$tab read -r f removed added; do
  [ -n "$f" ] || continue
  [ "$removed" -gt "$added" ] || continue
  add_soft "preuve retirée d'une carte de feature : $f (-$removed/+$added)"
done <<EOF
$counts
EOF

hits=$(git diff -U0 --no-color "$mb" -- package.json '**/package.json' 2>/dev/null | grep -E "$pkg_scripts" || true)
if [ -n "$hits" ]; then
  add_soft "scripts de vérification de package.json modifiés :
$hits"
  lint_touched="$lint_touched package.json"
fi

# Toute évolution de config lint/types se documente (règle coupée, assouplie ou ajoutée, et pourquoi).
if [ -n "$lint_touched" ] && [ -f "$optouts" ] && ! printf '%s' "$changed" | grep -qx "$optouts"; then
  add_hard "config lint/types modifiée ($lint_touched ) sans entrée dans $optouts"
fi

# ── Glossaire : un terme « _Avoid_ » n'apparaît pas dans le code (camelCase/snake_case découpés) ──
if [ -f GLOSSARY.md ] && [ -n "$scanned" ]; then
  sed -nE 's/^_(Avoid|À éviter|Éviter)_[[:space:]]*:[[:space:]]*//p' GLOSSARY.md | tr ',' '\n' \
    | sed -E 's/\(.*//; s/^[[:space:]]+//; s/[[:space:]]+$//' | LC_ALL=C grep -v '[^ -~]' \
    | sed -E 's/[^A-Za-z0-9]+/ /g; s/^ +//; s/ +$//' | tr '[:upper:]' '[:lower:]' | sed '/^$/d' > "$tmpd/terms" || true
  printf '%s\n' "$scanned" | grep -Ev "$gloss_skip" > "$tmpd/lines" || true
  if [ -s "$tmpd/terms" ] && [ -s "$tmpd/lines" ]; then
    sed -E 's/^[^:]*:\+//; s/([a-z0-9])([A-Z])/\1 \2/g; s/[^A-Za-z0-9]+/ /g' "$tmpd/lines" | tr '[:upper:]' '[:lower:]' > "$tmpd/norm"
    us=$(printf '\037')
    hits=$(paste -d "$us" "$tmpd/lines" "$tmpd/norm" | awk -F "$us" '
      NR == FNR { t[NR] = " " $0 " "; n = NR; next }
      { s = " " $2 " "; for (i = 1; i <= n; i++) if (index(s, t[i])) { print $1 "  ← à éviter :" t[i]; break } }' "$tmpd/terms" -)
    [ -z "$hits" ] || add_soft "terme à éviter du GLOSSARY.md employé :
$hits"
  fi
fi

# ── Verdict ─────────────────────────────────────────────────────────────────────
# `1` lève tous les soft (décision humaine globale) ; `protected` ne lève que les constats
# « fichier protégé » et laisse le reste en échec (levée bornée du harnais, à chaque gate).
lifted=''
case "$allow" in
  1) [ -z "$soft" ] || { lifted=$soft; soft=''; } ;;
  protected) [ -z "$soft_protected" ] || { lifted=$soft_protected; soft=$soft_other; } ;;
esac
if [ -n "$lifted" ]; then
  if [ "$allow" = protected ]; then
    say "levée bornée (ALLOW_GUARD_CHANGES=protected) de :"
  else
    say "ALLOW_GUARD_CHANGES=1 — levée HUMAINE de :"
  fi
  printf '%s' "$lifted" >&2
fi
if [ -n "$hard$soft" ]; then
  say "ÉCHEC (base $ref @ $(git rev-parse --short "$mb"))"
  printf '%s%s' "$hard" "$soft" >&2
  say "corrige le code ; ne contourne pas le guard. Levée (hors règles 1-2) : décision humaine."
  exit 1
fi
say "OK (base $ref @ $(git rev-parse --short "$mb"))"
