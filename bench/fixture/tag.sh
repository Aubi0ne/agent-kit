#!/usr/bin/env bash
# tag.sh — construit, tague et vérifie la fixture minishop du banc A/B.
#
# La fixture est une copie dérivée du seed `bench-agentes` (commit 1911836) : son premier commit
# reproduit exactement ce seed, le second ajoute le Socle du Kit. Le tag annoté `bench-fixture-v1`
# pointe sur le second commit ; `fixture.json` enregistre le commit, le SHA-256 de l'archive
# `git archive` et la provenance (seed + version du Kit).
#
#   tag.sh build [--force]   compose le dépôt local et crée le tag (idempotent)
#   tag.sh verify            vérifie le tag, le manifeste et le hash d'archive
#   tag.sh check             verify + clone au tag + guard/check + contrat + audit du diff
#   tag.sh resolve           resolveTicket + worktree au tag + guard/check (prérequis AC-6, hors pool)
#
# Le dépôt composé vit hors du Kit (défaut bench/.fixture-repo, ignoré par git) : rien n'est poussé.
# Variables : BENCH_SEED_REPO, BENCH_FIXTURE_REPO, BENCH_FIXTURE_ARCHIVE, BENCH_FIXTURE_DATE,
# BENCH_FIXTURE_SIGN=1 (signature GPG/SSH du tag, si une clé est configurée).
set -euo pipefail

TAG=bench-fixture-v1
SEED_COMMIT_SHORT=1911836
SRC=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
KIT_ROOT=$(cd "$SRC/../.." && pwd)
KIT_TEMPLATES=$KIT_ROOT/templates/project-base
# Le seed vit à côté du checkout principal du Kit, pas forcément du worktree de ticket courant.
main_worktree=$(git -C "$KIT_ROOT" worktree list --porcelain 2>/dev/null | awk '/^worktree /{print substr($0, 10); exit}') || true
[ -n "$main_worktree" ] || main_worktree=$KIT_ROOT
SEED=${BENCH_SEED_REPO:-$(cd "$(dirname "$main_worktree")" && pwd)/bench-agentes}
REPO=${BENCH_FIXTURE_REPO:-$(cd "$SRC/.." && pwd)/.fixture-repo}
ARCHIVE=${BENCH_FIXTURE_ARCHIVE:-$REPO.tar}
MANIFEST=$SRC/fixture.json
WORK=''

# Fichiers génériques du Socle copiés depuis le Kit au build : ils ne sont pas dupliqués dans
# `overlay/`, pour que la fixture porte exactement le Socle de la version enregistrée.
SOCLE_FILES=(
  scripts/agent-guard.sh
  scripts/check.sh
  scripts/changed-files.sh
  scripts/check-feature-map.mjs
  scripts/risk.mjs
  scripts/guardrail-mine.mjs
  docs/features/README.md
  docs/lint-opt-outs.md
  .agents/skills/verify/agents/openai.yaml
)

# Fichiers du diff seed -> fixture : uniquement des ajouts de Socle, jamais le comportement.
SOCLE_DIFF=(
  AGENTS.md
  GLOSSARY.md
  README.md
  harness.json
  justfile
  .agents/skills/verify/SKILL.md
  .agents/skills/verify/agents/openai.yaml
  docs/ARCHITECTURE.md
  docs/features/README.md
  docs/features/_TEMPLATE.md
  docs/lint-opt-outs.md
  docs/tickets/_TEMPLATE.md
  docs/tickets/00-smoke.md
  scripts/agent-guard.sh
  scripts/check.sh
  scripts/changed-files.sh
  scripts/check-feature-map.mjs
  scripts/risk.mjs
  scripts/guardrail-mine.mjs
)

usage() {
  sed -n '2,16p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
}

die() {
  printf 'tag.sh: %s\n' "$*" >&2
  exit 1
}

info() {
  printf 'tag.sh: %s\n' "$*" >&2
}

manifest_get() {
  node -e '
    const m = require(process.argv[1]);
    const value = process.argv[2].split(".").reduce((node, key) => node?.[key], m);
    if (value === undefined) process.exit(1);
    process.stdout.write(String(value));
  ' "$MANIFEST" "$1"
}

require_tools() {
  command -v git >/dev/null || die "git absent"
  command -v just >/dev/null || die "just absent"
  command -v node >/dev/null || die "node absent"
  command -v tar >/dev/null || die "tar absent"
  command -v sha256sum >/dev/null || die "sha256sum absent"
  [ -d "$KIT_TEMPLATES" ] || die "templates du Kit introuvables : $KIT_TEMPLATES"
}

require_seed() {
  [ -d "$SEED/.git" ] || die "seed introuvable : $SEED (définir BENCH_SEED_REPO)"
  seed_full=$(git -C "$SEED" rev-parse HEAD)
  case $seed_full in
    "$SEED_COMMIT_SHORT"*) ;;
    *) die "seed HEAD $seed_full ≠ $SEED_COMMIT_SHORT… : la fixture v1 exige ce commit" ;;
  esac
}

require_overlay() {
  for rel in \
    AGENTS.md \
    GLOSSARY.md \
    README.md \
    harness.json \
    justfile.tmpl \
    .agents/skills/verify/SKILL.md \
    docs/ARCHITECTURE.md \
    docs/features/_TEMPLATE.md \
    docs/tickets/_TEMPLATE.md \
    docs/tickets/00-smoke.md; do
    [ -f "$SRC/overlay/$rel" ] || die "fichier d'overlay absent : overlay/$rel"
  done
}

compose_commit() {
  local frozen_at=$1
  local f mode
  require_seed
  rm -rf "$REPO"
  mkdir -p "$(dirname "$REPO")"
  git init -q -b main "$REPO"

  # Commit 1 : le seed, à l'octet près. Mêmes métadonnées : le SHA doit être 1911836.
  git -C "$SEED" archive --format=tar HEAD | tar -xf - -C "$REPO"
  git -C "$REPO" add -A
  seed_an=$(git -C "$SEED" log -1 --format=%an)
  seed_ae=$(git -C "$SEED" log -1 --format=%ae)
  seed_ad=$(git -C "$SEED" log -1 --format=%aI)
  seed_cn=$(git -C "$SEED" log -1 --format=%cn)
  seed_ce=$(git -C "$SEED" log -1 --format=%ce)
  seed_cd=$(git -C "$SEED" log -1 --format=%cI)
  seed_msg=$(git -C "$SEED" log -1 --format=%B)
  (
    export GIT_AUTHOR_NAME=$seed_an GIT_AUTHOR_EMAIL=$seed_ae GIT_AUTHOR_DATE=$seed_ad
    export GIT_COMMITTER_NAME=$seed_cn GIT_COMMITTER_EMAIL=$seed_ce GIT_COMMITTER_DATE=$seed_cd
    printf '%s\n' "$seed_msg" | git -C "$REPO" commit -q -F -
  )
  [ "$(git -C "$REPO" rev-parse HEAD)" = "$(git -C "$SEED" rev-parse HEAD)" ] ||
    die "le commit seed recréé diffère de $(git -C "$SEED" rev-parse HEAD)"

  # Commit 2 : le Socle générique (copié du Kit), puis l'overlay minishop.
  for f in "${SOCLE_FILES[@]}"; do
    [ -f "$KIT_TEMPLATES/$f" ] || die "fichier du Socle absent : templates/project-base/$f"
    case $f in
      *.sh | *.mjs) mode=755 ;;
      *) mode=644 ;;
    esac
    install -D -m "$mode" "$KIT_TEMPLATES/$f" "$REPO/$f"
  done
  tar -C "$SRC/overlay" --exclude=./justfile.tmpl -cf - . | tar -xf - -C "$REPO"
  install -m 644 "$SRC/overlay/justfile.tmpl" "$REPO/justfile"
  rm -f "$REPO/justfile.tmpl"
  git -C "$REPO" add -A
  (
    export GIT_AUTHOR_NAME=bench-fixture GIT_AUTHOR_EMAIL=bench-fixture@localhost GIT_AUTHOR_DATE=$frozen_at
    export GIT_COMMITTER_NAME=bench-fixture GIT_COMMITTER_EMAIL=bench-fixture@localhost GIT_COMMITTER_DATE=$frozen_at
    git -C "$REPO" commit -q -m "chore(bench): poser le Socle du Kit sur la fixture minishop"
  )
}

archive_hash() {
  local rev=$1
  mkdir -p "$(dirname "$ARCHIVE")"
  git -C "$REPO" archive --format=tar --prefix="$TAG/" "$rev" | tee "$ARCHIVE" | sha256sum | awk '{print $1}'
}

write_manifest() {
  BENCH_TAG=$TAG \
  BENCH_COMMIT=$1 \
  BENCH_TAG_OBJECT=$2 \
  BENCH_ARCHIVE_SHA256=$3 \
  BENCH_SEED_SHORT=$SEED_COMMIT_SHORT \
  BENCH_SEED_FULL=$4 \
  BENCH_FROZEN_AT=$5 \
  BENCH_KIT_VERSION=$6 \
  BENCH_KIT_TAG=$7 \
  BENCH_KIT_COMMIT=$8 \
  BENCH_KIT_SOCLE_DIRTY=$9 \
  node -e '
    const env = process.env;
    const manifest = {
      version: 1,
      tag: env.BENCH_TAG,
      commit: env.BENCH_COMMIT,
      tag_object: env.BENCH_TAG_OBJECT,
      archive: { format: "tar", prefix: `${env.BENCH_TAG}/`, sha256: env.BENCH_ARCHIVE_SHA256 },
      seed: { repository: "bench-agentes", commit: env.BENCH_SEED_SHORT, commit_full: env.BENCH_SEED_FULL },
      frozen_at: env.BENCH_FROZEN_AT,
      kit: {
        version: env.BENCH_KIT_VERSION,
        tag: env.BENCH_KIT_TAG,
        commit: env.BENCH_KIT_COMMIT,
        socle_dirty: env.BENCH_KIT_SOCLE_DIRTY === "true",
      },
    };
    require("fs").writeFileSync(process.argv[1], `${JSON.stringify(manifest, null, 2)}\n`);
  ' "$MANIFEST"
}

verify_repo() {
  [ -f "$MANIFEST" ] || die "manifeste absent : $MANIFEST (lancer build)"
  [ -d "$REPO/.git" ] || die "dépôt absent : $REPO (lancer build)"
  git -C "$REPO" rev-parse -q --verify "refs/tags/$TAG" >/dev/null 2>&1 ||
    die "tag $TAG absent de $REPO"

  local type commit tag_object parent expected actual sig
  type=$(git -C "$REPO" cat-file -t "refs/tags/$TAG")
  [ "$type" = tag ] || die "tag $TAG non annoté (type $type)"
  commit=$(git -C "$REPO" rev-parse "$TAG^{commit}")
  tag_object=$(git -C "$REPO" rev-parse "$TAG")
  parent=$(git -C "$REPO" rev-parse "$TAG^")
  expected=$(manifest_get commit) || die "fixture.json : commit absent"
  [ "$commit" = "$expected" ] || die "commit $commit ≠ fixture.json $expected"
  expected=$(manifest_get tag_object) || die "fixture.json : tag_object absent"
  [ "$tag_object" = "$expected" ] || die "objet du tag $tag_object ≠ fixture.json $expected"
  expected=$(manifest_get seed.commit_full) || die "fixture.json : seed.commit_full absent"
  [ "$parent" = "$expected" ] || die "parent du tag $parent ≠ seed $expected"
  expected=$(manifest_get archive.sha256) || die "fixture.json : archive.sha256 absent"
  actual=$(archive_hash "$TAG")
  [ "$actual" = "$expected" ] || die "archive $actual ≠ fixture.json $expected"

  sig=$(git -C "$REPO" for-each-ref --format='%(contents:signature)' "refs/tags/$TAG")
  if [ -n "$sig" ] || [ "${BENCH_FIXTURE_SIGN:-0}" = 1 ]; then
    git -C "$REPO" tag -v "$TAG" >/dev/null 2>&1 || die "signature du tag $TAG invalide"
  fi
  info "OK $TAG : commit $commit, tag $tag_object, archive $actual, seed $parent"
}

build() {
  local force=0
  while [ $# -gt 0 ]; do
    case $1 in
      --force) force=1 ;;
      *) die "option inconnue pour build : $1" ;;
    esac
    shift
  done
  require_tools
  require_overlay
  require_seed

  if [ -e "$REPO" ]; then
    if git -C "$REPO" rev-parse -q --verify "refs/tags/$TAG" >/dev/null 2>&1; then
      verify_repo
      info "déjà construite : $TAG dans $REPO"
      return 0
    fi
    [ "$force" = 1 ] || die "dépôt présent sans tag : $REPO (relancer avec --force)"
    rm -rf "$REPO" "$ARCHIVE"
  fi

  local had_manifest=0 frozen_at old_commit old_sha
  local kit_version kit_tag kit_commit socle_dirty
  if [ -f "$MANIFEST" ]; then
    had_manifest=1
    frozen_at=$(manifest_get frozen_at) || die "fixture.json illisible : frozen_at absent"
    old_commit=$(manifest_get commit) || die "fixture.json illisible : commit absent"
    old_sha=$(manifest_get archive.sha256) || die "fixture.json illisible : archive.sha256 absent"
    kit_version=$(manifest_get kit.version) || die "fixture.json illisible : kit.version absent"
    kit_tag=$(manifest_get kit.tag) || die "fixture.json illisible : kit.tag absent"
    kit_commit=$(manifest_get kit.commit) || die "fixture.json illisible : kit.commit absent"
    socle_dirty=$(manifest_get kit.socle_dirty) || die "fixture.json illisible : kit.socle_dirty absent"
  else
    frozen_at=${BENCH_FIXTURE_DATE:-$(date -u +%Y-%m-%dT%H:%M:%SZ)}
    kit_version=$(git -C "$KIT_ROOT" describe --tags --always)
    kit_tag=$(git -C "$KIT_ROOT" describe --tags --abbrev=0)
    kit_commit=$(git -C "$KIT_ROOT" rev-parse HEAD)
    if git -C "$KIT_ROOT" diff --quiet -- templates/project-base; then socle_dirty=false; else socle_dirty=true; fi
  fi

  compose_commit "$frozen_at"
  local commit sha
  commit=$(git -C "$REPO" rev-parse HEAD)
  sha=$(archive_hash "$commit")
  if [ "$had_manifest" = 1 ]; then
    [ "$commit" = "$old_commit" ] && [ "$sha" = "$old_sha" ] ||
      die "contenu différent de fixture.json ($old_commit/$old_sha) : la v1 est figée, créer une nouvelle version"
  fi

  local tag_msg tag_object
  tag_msg=$(printf '%s\n\nSeed: bench-agentes %s\nSocle: agent-kit %s (%s)\nFrozen: %s\nArchive sha256: %s' \
    "$TAG — fixture minishop" "$SEED_COMMIT_SHORT" "$kit_version" "$kit_commit" "$frozen_at" "$sha")
  (
    export GIT_COMMITTER_NAME=bench-fixture GIT_COMMITTER_EMAIL=bench-fixture@localhost GIT_COMMITTER_DATE=$frozen_at
    if [ "${BENCH_FIXTURE_SIGN:-0}" = 1 ]; then
      git -C "$REPO" tag -s "$TAG" -m "$tag_msg"
    else
      git -C "$REPO" tag -a "$TAG" -m "$tag_msg"
    fi
  )
  tag_object=$(git -C "$REPO" rev-parse "$TAG")

  if [ "$had_manifest" = 1 ]; then
    if [ "$tag_object" != "$(manifest_get tag_object)" ]; then
      git -C "$REPO" tag -d "$TAG" >/dev/null
      rm -rf "$REPO" "$ARCHIVE"
      die "objet du tag reconstruit $tag_object ≠ fixture.json : la v1 est figée"
    fi
  else
    write_manifest "$commit" "$tag_object" "$sha" "$(git -C "$SEED" rev-parse HEAD)" "$frozen_at" \
      "$kit_version" "$kit_tag" "$kit_commit" "$socle_dirty"
  fi

  verify_repo
  info "construite : $TAG @ $commit"
}

check_definition() {
  local clone=$1 f rel dest
  while IFS= read -r -d '' f; do
    rel=${f#"$SRC/overlay/"}
    case $rel in
      justfile.tmpl) dest=justfile ;;
      *) dest=$rel ;;
    esac
    cmp -s "$f" "$clone/$dest" || die "overlay désynchronisé : overlay/$rel ≠ $dest du tag"
  done < <(find "$SRC/overlay" -type f -print0)
  for f in "${SOCLE_FILES[@]}"; do
    cmp -s "$KIT_TEMPLATES/$f" "$clone/$f" || die "Socle désynchronisé : $f ≠ templates/project-base/$f"
  done
}

check() {
  build
  require_tools
  require_seed
  WORK=$(mktemp -d "${TMPDIR:-/tmp}/bench-fixture-check.XXXXXX")
  trap 'rm -rf "${WORK:-}"' EXIT
  local clone=$WORK/fixture log=$WORK/guard-check.log f r summary contract_log code name
  git clone -q --no-local "$REPO" "$clone"
  git -C "$clone" checkout -q --detach "$TAG"

  check_definition "$clone"

  if ! (cd "$clone" && just guard && just check) >"$log" 2>&1; then
    cat "$log" >&2
    die "just guard && just check a échoué"
  fi
  grep -qx 'RESULT: PASS' "$log" || { cat "$log" >&2; die "RESULT: PASS absent"; }
  for name in "addItem merges the same sku" "subtotal sums price x qty" "total applies the coupon"; do
    grep -Fq "$name" "$log" || { cat "$log" >&2; die "test absent du log : $name"; }
  done

  summary=$(cd "$clone" && just --summary)
  for r in guard check test features; do
    case " $summary " in
      *" $r "*) ;;
      *) die "recette absente de just --summary : $r" ;;
    esac
  done

  contract_log=$WORK/contract.log
  if ! just --justfile "$KIT_ROOT/justfile" check-contract "$clone" >"$contract_log" 2>&1; then
    cat "$contract_log" >&2
    die "check-contract a échoué"
  fi
  grep -q '^ok   contract' "$contract_log" || { cat "$contract_log" >&2; die "contrat non validé"; }

  code=0
  git -C "$clone" grep -inE 'holdout|oracle|reference\.patch' >"$WORK/forbidden.log" 2>&1 || code=$?
  [ "$code" -eq 1 ] || { cat "$WORK/forbidden.log" >&2; die "terme interdit présent dans la fixture"; }

  while IFS= read -r f; do
    case " ${SOCLE_DIFF[*]} " in
      *" $f "*) ;;
      *) die "fichier hors Socle dans le diff seed -> fixture : $f" ;;
    esac
  done < <(git -C "$REPO" diff --name-only "$TAG^" "$TAG")

  for f in src/cart.ts src/cart.test.ts web/index.html; do
    [ "$(git -C "$SEED" rev-parse "HEAD:$f")" = "$(git -C "$REPO" rev-parse "$TAG:$f")" ] ||
      die "comportement modifié : $f diffère du seed"
  done

  printf 'check: OK\n'
  printf '  dépôt      : %s\n' "$REPO"
  printf '  manifeste  : %s\n' "$MANIFEST"
  printf '  archive    : %s (%s)\n' "$ARCHIVE" "$(manifest_get archive.sha256)"
  printf '  commit     : %s\n' "$(git -C "$REPO" rev-parse "$TAG^{commit}")"
  printf '  guard/check: RESULT: PASS, 3 tests d’origine\n'
  printf '  contrat    : ok (guard, check, test, features)\n'
  printf '  diff seed  :\n'
  git -C "$REPO" diff --stat "$TAG^" "$TAG" | sed 's/^/    /'
}

cleanup_resolve() {
  if [ -n "${WORK:-}" ] && [ -d "$WORK" ]; then
    git -C "$REPO" worktree remove --force "$WORK/worktree" >/dev/null 2>&1 || true
    git -C "$REPO" branch -D agent/test-fixture-ac6 >/dev/null 2>&1 || true
    rm -rf "$WORK"
  fi
}

resolve_proof() {
  build
  require_tools
  local home_src=${BENCH_HOME:-${AGENT_HOME:-}}
  [ -n "$home_src" ] || die "AGENT_HOME (ou BENCH_HOME) requis pour resolve : il porte models.json"
  [ -f "$home_src/models.json" ] || die "models.json absent de $home_src"
  WORK=$(mktemp -d "${TMPDIR:-/tmp}/bench-fixture-resolve.XXXXXX")
  trap cleanup_resolve EXIT
  local home=$WORK/home wt=$WORK/worktree branch=agent/test-fixture-ac6
  mkdir -p "$home"
  cp "$home_src/models.json" "$home/models.json"
  cat >"$home/AGENTS.md" <<EOF
# Home — probe fixture

<!-- home-schema: 1 -->

## Projets

| Nom | Chemin | Remote | Base | Statut |
| :--- | :--- | :--- | :--- | :--- |
| fixture-minishop | \`$REPO\` | — | main | actif |
EOF
  cat >"$WORK/resolve.mjs" <<'JS'
import { pathToFileURL } from "node:url";
const { resolveTicket } = await import(pathToFileURL(process.env.KIT_CORE).href);
const r = await resolveTicket(process.env.FIXTURE_REPO, "docs/tickets/00-smoke.md", "main", process.env.FIXTURE_HOME);
console.log(JSON.stringify({ name: r.name, repo: r.repo, base: r.base, prGate: r.prGate, ticketFile: r.ticketFile, ticketTitle: r.ticketTitle }, null, 2));
JS
  KIT_CORE="$KIT_ROOT/harness/core.ts" FIXTURE_REPO="$REPO" FIXTURE_HOME="$home" \
    node --experimental-strip-types "$WORK/resolve.mjs" >"$WORK/resolve.json" 2>"$WORK/resolve.err" ||
    { cat "$WORK/resolve.err" >&2; die "resolveTicket a échoué"; }
  cat "$WORK/resolve.json" >&2

  git -C "$REPO" branch -D "$branch" >/dev/null 2>&1 || true
  git -C "$REPO" worktree add -q -b "$branch" "$wt" "$TAG" || die "création du worktree impossible"
  if ! (cd "$wt" && just guard && just check) >"$WORK/worktree.log" 2>&1; then
    cat "$WORK/worktree.log" >&2
    die "guard/check dans le worktree a échoué"
  fi
  grep -qx 'RESULT: PASS' "$WORK/worktree.log" ||
    { cat "$WORK/worktree.log" >&2; die "RESULT: PASS absent dans le worktree"; }

  printf 'resolve: OK\n'
  printf '  projet   : %s\n' "$(node -e 'const r = require(process.argv[1]); process.stdout.write(`${r.name} (${r.base}, pr.gate ${r.prGate})`)' "$WORK/resolve.json")"
  printf '  ticket   : docs/tickets/00-smoke.md\n'
  printf '  worktree : %s (créé puis supprimé, guard/check: RESULT: PASS)\n' "$wt"
}

command=${1:-}
[ $# -gt 0 ] && shift
case $command in
  build) build "$@" ;;
  verify)
    require_tools
    verify_repo
    git -C "$REPO" cat-file -p "refs/tags/$TAG" >&2
    ;;
  check) check "$@" ;;
  resolve)
    require_tools
    resolve_proof
    ;;
  -h | --help | help) usage ;;
  '') usage; exit 2 ;;
  *) die "commande inconnue : $command (build, verify, check)" ;;
esac
