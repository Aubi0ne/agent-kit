# Agent Kit — recettes mécaniques. `just check` est exigé pour tout changement du kit.

set shell := ["bash", "-euo", "pipefail", "-c"]

t3_workflows := env("T3CODE_WORKFLOWS", env("T3CODE_HOME", home_directory() / ".t3") / "workflows")
guard_script := "templates/project-base/scripts/agent-guard.sh"

# Liste les recettes du kit.
default:
    @just --list

# Extrait `.t3/`, `harness/`, `standards/` et `executors/` en snapshot immuable et lie T3 dessus (#107, #163, #230).
sync-workflows:
    #!/usr/bin/env bash
    set -euo pipefail
    dir="{{ justfile_directory() }}"
    dest=$(realpath -m "{{ t3_workflows }}")
    src="$dir/.t3/workflows"
    releases="$(dirname "$dest")/workflow-releases"
    resolve() { case "$1" in /*) realpath -m "$1" ;; *) realpath -m "$dir/$1" ;; esac; }
    git_dir=$(git -C "$dir" rev-parse --git-dir 2>/dev/null) || {
      echo "refus : $dir n'est pas un dépôt git ; lance depuis le checkout principal :" >&2
      echo "        cd <checkout principal> && just sync-workflows" >&2
      exit 1
    }
    common_dir=$(git -C "$dir" rev-parse --git-common-dir)
    linked=0
    [ "$(resolve "$git_dir")" = "$(resolve "$common_dir")" ] || linked=1
    case "/$(realpath -m "$dir")/" in */.worktrees/*) linked=1 ;; esac
    if [ "$linked" = 1 ]; then
      main_wt=$(git -C "$dir" worktree list --porcelain 2>/dev/null | awk '/^worktree /{print substr($0, 10); exit}' || true)
      echo "refus : $dir est un worktree lié (ou se trouve sous .worktrees/) ;" >&2
      echo "        le harnais de prod ne charge que du code mergé, jamais un worktree de ticket." >&2
      echo "        lance depuis le checkout principal : cd ${main_wt:-<checkout principal>} && just sync-workflows" >&2
      exit 1
    fi
    if ! git -C "$dir" fetch --quiet origin; then
      echo "refus : git fetch origin a échoué dans $dir ; impossible de prouver que HEAD est mergé." >&2
      exit 1
    fi
    default_ref=$(git -C "$dir" symbolic-ref --quiet --short refs/remotes/origin/HEAD 2>/dev/null || true)
    if [ -z "$default_ref" ] && git -C "$dir" rev-parse -q --verify refs/remotes/origin/main >/dev/null; then default_ref=origin/main; fi
    if [ -z "$default_ref" ]; then
      echo "refus : branche par défaut d'origin introuvable dans $dir (ni origin/HEAD ni origin/main)." >&2
      exit 1
    fi
    head=$(git -C "$dir" rev-parse HEAD) upstream=$(git -C "$dir" rev-parse "$default_ref")
    if [ "$head" != "$upstream" ]; then
      if [ "${SYNC_WORKFLOWS_ALLOW_UNMERGED:-}" = 1 ]; then
        echo "attention : HEAD $(git -C "$dir" rev-parse --short HEAD) ≠ $default_ref $(git -C "$dir" rev-parse --short "$default_ref") ; SYNC_WORKFLOWS_ALLOW_UNMERGED=1, poursuite." >&2
      else
        ahead=$(git -C "$dir" rev-list --count "$default_ref..HEAD")
        behind=$(git -C "$dir" rev-list --count "HEAD..$default_ref")
        echo "refus : HEAD $(git -C "$dir" rev-parse --short HEAD) n'est pas $default_ref $(git -C "$dir" rev-parse --short "$default_ref") ($ahead en avance, $behind en retard)." >&2
        echo "        merge sur $default_ref puis relance depuis le checkout principal : cd $dir && just sync-workflows" >&2
        echo "        override explicite (humain) : SYNC_WORKFLOWS_ALLOW_UNMERGED=1" >&2
        exit 1
      fi
    fi
    if [ "$(realpath -m "$dest")" = "$(realpath "$src")" ]; then
      echo "refus : T3 lit le checkout ($src) ; son dossier surveillé doit être dédié." >&2
      echo "        pointe T3CODE_WORKFLOWS vers ~/.t3/workflows, puis relance : just sync-workflows" >&2
      exit 1
    fi
    # Aucune bascule tant qu'un run non terminé dépend d'une version sortante. T3 gèlerait le run
    # (« <workflow>@<version> is no longer defined ») ; la lecture des runs passe par l'adapter.
    if ! command -v t3 >/dev/null 2>&1; then
      echo "refus : t3 introuvable ; impossible de prouver qu'aucun run non terminé ne dépend d'une version sortante." >&2
      echo "        lance la recette sur l'hôte de T3 Code, pas depuis un shell sans T3." >&2
      exit 1
    fi
    versions=$(mktemp)
    if ! git -C "$dir" show "$head:.t3/workflows/versions.json" > "$versions" 2>/dev/null; then
      rm -f "$versions"
      echo "refus : .t3/workflows/versions.json absent du commit $head ; rien ne dit quelles versions sont servies." >&2
      exit 1
    fi
    if ! node "$dir/.t3/workflows/lib/t3-cli.ts" outgoing-runs "$versions"; then
      rm -f "$versions"
      echo "        liens inchangés : $dest" >&2
      exit 1
    fi
    rm -f "$versions"
    # Snapshot immuable du commit : liens et KIT_ROOT résolus vers .t3/, harness/, standards/ et
    # executors/ (l'Exécuteur suit le même commit que les workflows, INV-04).
    snapshot="$releases/$head"
    if [ -n "${AGENT_HOME:-}" ] && [ ! -f "$dir/scripts/check-models-snapshot.mjs" ]; then
      echo "refus : $dir/scripts/check-models-snapshot.mjs absent du checkout ; models.json du Home non validable contre le candidat, liens inchangés : $dest" >&2
      exit 1
    fi
    models_validated=0
    if [ ! -d "$snapshot" ]; then
      mkdir -p "$releases"
      tmp=$(mktemp -d "$releases/.tmp.XXXXXX")
      trap 'rm -rf "$tmp"' EXIT
      paths=(.t3)
      for extra in harness standards executors; do
        if git -C "$dir" cat-file -e "$head:$extra" 2>/dev/null; then paths+=("$extra"); fi
      done
      git -C "$dir" archive --format=tar "$head" -- "${paths[@]}" | tar -xf - -C "$tmp"
      # Dépendances de l'Exécuteur installées dans le temporaire : le snapshot les porte et le mv
      # reste atomique. Un échec npm ne bascule aucun lien.
      if [ -f "$tmp/executors/sandcastle/package-lock.json" ]; then
        if ! (cd "$tmp/executors/sandcastle" && npm ci --ignore-scripts --prefer-offline); then
          echo "refus : npm ci --ignore-scripts --prefer-offline a échoué dans $tmp/executors/sandcastle ;" >&2
          echo "        snapshot non extrait, liens inchangés : $dest" >&2
          exit 1
        fi
      fi
      # #316 : `models.json` du Home (si `AGENT_HOME` est défini) relu par le parseur du candidat,
      # avant le `mv` : un refus supprime le temporaire (trap) et ne bascule aucun lien.
      if [ -n "${AGENT_HOME:-}" ]; then
        if ! node "$dir/scripts/check-models-snapshot.mjs" "$AGENT_HOME" "$tmp"; then
          echo "refus : models.json incompatible avec le snapshot candidat $tmp ;" >&2
          echo "        snapshot non extrait, liens inchangés : $dest" >&2
          exit 1
        fi
        models_validated=1
      fi
      mv "$tmp" "$snapshot"
      trap - EXIT
      echo "extrait $snapshot"
    fi
    # Snapshot déjà extrait : même validation du candidat, toujours avant la bascule des liens.
    if [ "$models_validated" != 1 ] && [ -n "${AGENT_HOME:-}" ]; then
      if ! node "$dir/scripts/check-models-snapshot.mjs" "$AGENT_HOME" "$snapshot"; then
        echo "refus : models.json incompatible avec le snapshot candidat $snapshot ; liens inchangés : $dest" >&2
        exit 1
      fi
    fi
    for f in "$snapshot/.t3/workflows"/*.ts; do
      [ -e "$f" ] || continue
      link="$dest/$(basename "$f")"
      if [ -e "$link" ] && [ ! -L "$link" ]; then echo "refus : $link est un vrai fichier (à déplacer à la main)" >&2; exit 1; fi
    done
    # Snapshot servie avant la bascule : c'est le « précédent » gardé pour revenir en arrière.
    previous=""
    for link in "$dest"/*.ts; do
      [ -L "$link" ] || continue
      target=$(readlink -f "$link" 2>/dev/null || true)
      case "$target" in "$releases"/*/*)
        rest=${target#"$releases/"}
        previous=${rest%%/*}
        break ;;
      esac
    done
    mkdir -p "$dest"
    for f in "$snapshot/.t3/workflows"/*.ts; do
      [ -e "$f" ] || continue
      link="$dest/$(basename "$f")"
      ln -sfn "$f" "$link" && echo "lié     $link -> $f"
    done
    for link in "$dest"/*.ts; do
      [ -L "$link" ] || continue
      name=$(basename "$link")
      [ -e "$snapshot/.t3/workflows/$name" ] && continue
      case "$(readlink "$link")" in
        "$releases"/*|"$dir"/*) rm -f "$link" && echo "retiré  $link (workflow absent du snapshot)" ;;
      esac
    done
    # Deux snapshots suffisent : le courant et le précédent (retour arrière manuel).
    for d in "$releases"/*/; do
      [ -d "$d" ] || continue
      name=$(basename "$d")
      case "$name" in
        .tmp.*) rm -rf "$d" ;;
        "$head"|"${previous:-.}") ;;
        *) rm -rf "$d" && echo "purgé   $d (snapshot hors courant/précédent)" ;;
      esac
    done

# Bascule complète : synchro gardée, redémarrage T3 et preuve des name@version enregistrés (#163).
deploy-workflows:
    #!/usr/bin/env bash
    set -euo pipefail
    dir="{{ justfile_directory() }}"
    dest=$(realpath -m "{{ t3_workflows }}")
    home=$(realpath -m "${T3CODE_HOME:-$(dirname "$dest")}")
    log="$home/userdata/logs/boot-service.log"
    versions="$dir/.t3/workflows/versions.json"
    cli="$dir/.t3/workflows/lib/t3-cli.ts"
    just --justfile "$dir/justfile" --working-directory "$dir" sync-workflows
    offset=0
    [ -f "$log" ] && offset=$(stat -c %s "$log")
    echo "redémarrage : systemctl --user restart t3code"
    systemctl --user restart t3code
    # Contrôle d'enregistrement partagé avec `just t3-restart` : seul le dernier bloc journalisé
    # fait foi, l'ancien serveur peut écrire avant le nouveau (#246).
    if out=$(WAIT_REGISTRATION_ATTEMPTS="${DEPLOY_WORKFLOWS_ATTEMPTS:-240}" \
      WAIT_REGISTRATION_INTERVAL_MS=500 \
      node "$cli" wait-registration "$versions" "$log" "$offset"); then
      echo "✓ workflows : $out"
    else
      code=$?
      case "$code" in
        3) echo "refus : T3 n'a pas journalisé « Workflows registered » après redémarrage (journal : $log)." >&2 ;;
        *) echo "refus : T3 n'a pas enregistré les name@version de versions.json ; la bascule est incomplète." >&2 ;;
      esac
      exit 1
    fi

# Pose la pause du dispatch : le workflow `dispatch` sort en skip avant tout démarrage de run.
[positional-arguments]
dispatch-pause reason:
    node "{{ justfile_directory() }}/.t3/workflows/lib/t3-cli.ts" dispatch-pause "$@"

# Lève la pause du dispatch posée par `dispatch-pause` ou `drain-workflows`.
dispatch-resume:
    node "{{ justfile_directory() }}/.t3/workflows/lib/t3-cli.ts" dispatch-resume

# Déploiement drainé (#164) : pause du dispatch, attente des runs sortants, bascule, reprise.
drain-workflows:
    #!/usr/bin/env bash
    set -euo pipefail
    dir="{{ justfile_directory() }}"
    cli="$dir/.t3/workflows/lib/t3-cli.ts"
    versions="$dir/.t3/workflows/versions.json"
    interval="${DRAIN_WORKFLOWS_INTERVAL:-5}"
    attempts="${DRAIN_WORKFLOWS_ATTEMPTS:-360}"
    node "$cli" dispatch-pause "drain-workflows : bascule des workflows en cours"
    drained=0
    for _ in $(seq 1 "$attempts"); do
      status=0
      node "$cli" drain-status "$versions" || status=$?
      case "$status" in
        0) drained=1; break ;;
        2) exit 2 ;;
        1) sleep "$interval" ;;
        *) exit "$status" ;;
      esac
    done
    if [ "$drained" != 1 ]; then
      echo "refus : des runs sortants tournent encore après ${attempts} tentative(s) ; pause du dispatch conservée." >&2
      echo "        vérifier : t3 workflow list --json, puis relancer : just drain-workflows" >&2
      exit 1
    fi
    if ! just --justfile "$dir/justfile" --working-directory "$dir" deploy-workflows; then
      echo "refus : deploy-workflows a échoué ; pause du dispatch conservée (just dispatch-resume pour la lever)." >&2
      exit 1
    fi
    node "$cli" dispatch-resume
    echo "✓ drain-workflows : runs sortants terminés, workflows déployés, dispatch repris"

# Rend les skills du kit disponibles dans toutes les sessions (liens dans ~/.claude/skills et ~/.agents/skills).
link-skills:
    ./scripts/link-skills.sh

# Avance les skills vendorisés au HEAD de leur source ; relire `git diff` avant de commiter.
update-skills ref="latest":
    node scripts/vendor-skills.mjs {{ ref }}

# Valide le contrat d'un Home Repo externe (schéma, AGENTS.md, table ## Projets, table ## Dispatch).
check-home path="":
    node scripts/check-home.mjs {{ path }}

# Rend la matrice de délégation et de modèles de <home>/global/AGENTS.md depuis models.json.
[no-cd]
models home=".":
    node "{{ justfile_directory() }}/scripts/render-models.mjs" "{{ home }}"

# Vérifie que la matrice rendue dans <home>/global/AGENTS.md est à jour (mode --check, sans écrire).
[no-cd]
check-models home=".":
    node "{{ justfile_directory() }}/scripts/render-models.mjs" "{{ home }}" --check

# Valide le contrat harness.json d'un dépôt cible (schéma + cohérence avec le dépôt).
[no-cd]
[positional-arguments]
check-contract path *args:
    node "{{ justfile_directory() }}/scripts/check-contract.mjs" "$@"

# Mesure l'avancement d'onboarding d'un Projet (8 étapes, sans état stocké).
[no-cd]
[positional-arguments]
project-status target *args:
    @node "{{ justfile_directory() }}/scripts/project-status.mjs" "$@"

# Liste les worktrees terminés (dry-run par défaut) ; --apply les retire sans forcer (#429).
[no-cd]
[positional-arguments]
prune-worktrees *args:
    @node "{{ justfile_directory() }}/scripts/prune-worktrees.mjs" "$@"

# Scripts du socle et du kit : exécutables, syntaxe valide, comportement prouvé (cinq suites bornées).
check-templates:
    #!/usr/bin/env bash
    set -euo pipefail
    for f in templates/project-base/scripts/*.sh templates/project-base/.githooks/* templates/stacks/*/canaries/_setup.sh scripts/compose.sh scripts/link-skills.sh scripts/link-global-rules.sh .agents/skills/prune-context/usage.sh; do
      test -x "$f" || { echo "$f n'est pas exécutable" >&2; exit 1; }
      bash -n "$f"
    done
    for f in scripts/check-home.mjs scripts/check-models-snapshot.mjs scripts/check-skills.mjs scripts/check-contract.mjs scripts/project-status.mjs scripts/render-models.mjs scripts/pr-link.mjs scripts/whats-new.mjs scripts/prune-worktrees.mjs; do
      test -x "$f" || { echo "$f n'est pas exécutable" >&2; exit 1; }
      node --check "$f"
    done
    for f in templates/project-base/scripts/*.mjs; do
      test -x "$f" || { echo "$f n'est pas exécutable" >&2; exit 1; }
      node --check "$f"
    done
    sh -n templates/project-base/scripts/agent-guard.sh
    jobs=${CHECK_JOBS:-4}
    case "$jobs" in
      '' | *[!0-9]* | 0) jobs=1 ;;
    esac
    repo=$(pwd)
    names=(agent-guard template delivery profiles corporate)
    work=$(mktemp -d)
    trap 'rm -rf "$work"' EXIT
    run_test() {
      local idx=$1 name=${names[$1]} dir="$work/$1" rc=0
      mkdir -p "$dir/tmp" "$dir/cwd"
      (cd "$dir/cwd" && env -u CHECK_JOBS TMPDIR="$dir/tmp" TMP="$dir/tmp" TEMP="$dir/tmp" \
        bash "$repo/tests/$name.test.sh") >"$dir/log" 2>&1 || rc=$?
      printf '%s\n' "$rc" >"$dir/rc"
      : >"$dir/done"
    }
    pids=()
    idxs=()
    rcs=()
    n=${#names[@]}
    next=0
    while [ "$next" -lt "$n" ] || [ "${#pids[@]}" -gt 0 ]; do
      while [ "$next" -lt "$n" ] && [ "${#pids[@]}" -lt "$jobs" ]; do
        dir="$work/$next"
        mkdir -p "$dir"
        run_test "$next" &
        pids+=("$!")
        idxs+=("$next")
        next=$((next + 1))
      done
      completed=0
      npids=()
      nidxs=()
      for j in "${!pids[@]}"; do
        pid=${pids[$j]}
        idx=${idxs[$j]}
        if [ -e "$work/$idx/done" ]; then
          wait "$pid" 2>/dev/null || true
          rcs[$idx]=$(cat "$work/$idx/rc")
          completed=1
        else
          npids+=("$pid")
          nidxs+=("$idx")
        fi
      done
      pids=()
      [ "${#npids[@]}" -eq 0 ] || pids=("${npids[@]}")
      idxs=()
      [ "${#nidxs[@]}" -eq 0 ] || idxs=("${nidxs[@]}")
      if [ "$completed" = 0 ] && [ "${#pids[@]}" -gt 0 ]; then sleep 0.05; fi
    done
    for ((i = 0; i < n; i++)); do
      cat "$work/$i/log"
      if [ "${rcs[$i]:-1}" != 0 ]; then exit "${rcs[$i]}"; fi
    done

# Profils de stack prouvés de bout en bout, projet neuf et retrofit legacy (réseau ; uv et pnpm requis).
# Hors Cage, jamais dans `just check` : /verify le lance sur l'hôte uniquement pour les stacks que
# le diff impacte (source unique du périmètre : scripts/ci-plan.mjs, voir le skill verify).
check-stacks stack="all":
    #!/usr/bin/env bash
    set -euo pipefail
    case "{{ stack }}" in
      all) stacks="python ts ts-web ts-effect" ;;
      python | ts | ts-web | ts-effect) stacks="{{ stack }}" ;;
      *) echo "check-stacks: stack inconnu : {{ stack }} (python|ts|ts-web|ts-effect|all)" >&2; exit 1 ;;
    esac
    for name in $stacks; do
      bash tests/stacks.test.sh "$name"
      bash tests/retrofit.test.sh "$name"
    done

# Validation de l'argument de `check-stacks` et calcul des stacks impactés, sur stubs (sans réseau).
check-stacks-unit:
    bash tests/check-stacks.test.sh

# Sortie réseau des agents (#66) : proxy allowlist (liste vide = tout coupé) et canari réseau, sans Internet.
check-egress:
    node --test tests/egress.test.ts

# Cœur indépendant du moteur : tests sur de vrais dépôts jetables (git + just, aucun réseau).
check-core:
    node --test tests/core.test.ts

# Lancé par `verify-host`, jamais dans une Cage. Docker absent : code 69 (ADR 0023). Aucun saut par
# variable d'environnement.
# Contrôle d'hôte : évalue le Canary dans une vraie Cage Docker (ADR 0019).
check-cage:
    node harness/check-cage.ts

# Préparation d'un worktree neuf, lancée par le harness à sa création (`core.createWorktree`).
# Installe Sandcastle, exigé par `just verify-host` (`check-executor`), versions épinglées, sans script npm.
ci-setup:
    cd executors/sandcastle && npm ci --prefer-offline --ignore-scripts --no-audit --no-fund

# Exécuteur Sandcastle : logique pure (sans Docker, sans npm install), version épinglée comprise.
check-executor-unit:
    node --test executors/sandcastle/test/*.test.mjs

# Lancé par `verify-host`, jamais dans une Cage. Docker ou Sandcastle absent : code 69 (ADR 0023).
# Contrôle d'hôte : Exécuteur Sandcastle dans de vraies cages Docker, scénarios du spike n° 2 (ADR 0019).
check-executor:
    node executors/sandcastle/scripts/check-executor.mjs

# `just sync-workflows` sert un snapshot immuable et refuse les runs orphelins (issues #107, #163).
check-sync-workflows:
    bash tests/sync-workflows.test.sh

# `just dispatch-pause` / `dispatch-resume` et `just drain-workflows` : pause, attente, bascule, reprise (#164).
check-drain-workflows:
    bash tests/drain-workflows.test.sh

# harness/ + adapters : TypeScript effaçable uniquement (type stripping de Node), aucun import d'effect ;
# Vérifie les définitions chargées avec les globals T3 et les options de workflow(...) contre celles que T3 déclare.
check-workflows:
    node tests/check-workflows.mjs

# Plan d'impact de la CI (job `plan` de check.yml) : routage des chemins vers les stacks et la forge.
check-ci-plan:
    node --test tests/ci-plan.test.mjs

# Chaque skill a un frontmatter YAML Agent Skills conforme (`name` = dossier, `description` 1..1024) ; chaque skill vendorisé a sa provenance.
check-skills:
    #!/usr/bin/env bash
    set -euo pipefail
    node scripts/check-skills.mjs
    node --test tests/check-skills.test.mjs
    node -e 'const fs = require("fs"); for (const s of JSON.parse(fs.readFileSync(".agents/vendored-skills.json")).sources) { fs.accessSync(s.licenseFile); for (const n of Object.keys(s.skills)) fs.accessSync(`.agents/skills/${n}/.vendored`); }'
    bash tests/link-skills.test.sh
    bash tests/link-global-rules.test.sh

# Progressive disclosure : AGENTS.md maître < 120 lignes, celui du template < 80 ; imports de CLAUDE.md ; absence d'INSTANCE.md ; templates/home.
# Rayon d'impact du diff courant (base par défaut : origin/HEAD).
risk base="":
    @node scripts/risk.mjs {{ quote(base) }}

# Régénère l'index des ADR (docs/adr/README.md).
adr-index:
    node scripts/adr-index.mjs

# Régénère l'index des docs (docs/README.md) depuis le manifeste de navigation docs/nav.json.
docs-index:
    node scripts/docs-nav.mjs

# Stage les sources du site Starlight sous site/ + régénère site/urls.txt (hors réseau, sans npm ;
# le build npm `astro build` vit dans le Dockerfile et sur l'hôte).
docs-build:
    node scripts/docs-site.mjs --out site/src/content/docs --sidebar site/sidebar.generated.json --nav-out site/nav.json --nginx-out site/nginx-redirects.generated.conf --write-urls

# Vérifie le site Starlight hors réseau : staging temporaire, sidebar, liens et ancres.
docs-check:
    node scripts/docs-site.mjs --check

# Garde-fous documentaires : AGENTS.md, index des docs, ADR et site Starlight.
# Vérifie les liens, les ancres et les champs du contrat.
check-docs:
    test "$(wc -l < AGENTS.md)" -lt 120 || { echo "AGENTS.md : $(wc -l < AGENTS.md) lignes (max 119)" >&2; exit 1; }
    test "$(wc -l < templates/project-base/AGENTS.md)" -lt 80 || { echo "template AGENTS.md ≥ 80 lignes" >&2; exit 1; }
    grep -qx '@AGENTS.md' templates/project-base/CLAUDE.md || { echo "template CLAUDE.md doit importer @AGENTS.md" >&2; exit 1; }
    grep -qx '@AGENTS.md' CLAUDE.md || { echo "CLAUDE.md doit importer @AGENTS.md" >&2; exit 1; }
    test ! -e INSTANCE.md || { echo "INSTANCE.md interdit dans le kit (ADR 0010)" >&2; exit 1; }
    test "$(wc -l < templates/home/AGENTS.md)" -lt 120 || { echo "templates/home/AGENTS.md ≥ 120 lignes" >&2; exit 1; }
    grep -q '<!-- home-schema: 1 -->' templates/home/AGENTS.md || { echo "templates/home/AGENTS.md : marqueur home-schema absent" >&2; exit 1; }
    grep -q '^## Projets' templates/home/AGENTS.md || { echo "templates/home/AGENTS.md : section ## Projets absente" >&2; exit 1; }
    grep -qx '@AGENTS.md' templates/home/CLAUDE.md || { echo "templates/home/CLAUDE.md doit importer @AGENTS.md" >&2; exit 1; }
    test "$(wc -l < README.md)" -le 85 || { echo "README.md : $(wc -l < README.md) lignes (max 85)" >&2; exit 1; }
    node scripts/adr-index.mjs --check
    node scripts/docs-nav.mjs --check
    node scripts/check-docs-index.mjs
    node templates/project-base/scripts/check-doc-links.mjs
    node --test tests/adr-index.test.mjs tests/docs-index.test.mjs tests/docs-reference.test.mjs tests/docs-models.test.mjs
    node scripts/docs-site.mjs --check
    node --test tests/docs-site.test.mjs

# Garde-fous appliqués au kit lui-même ; harness, adapters, tests, scripts et manifeste protégés en plus.
guard:
    AGENT_GUARD_PROTECTED_EXTRA=$'(^|/)harness/\n(^|/)\\.t3/\n^tests/\n^scripts/\n^\\.agents/vendored-skills\\.json$\n^templates/stacks/[^/]+/canaries/' ./{{ guard_script }}

# Recette Jira Data Center : syntaxe et comportement contre un faux serveur Jira local (sans réseau).
check-recipes:
    node --check templates/project-base/scripts/recipes/jira.mjs
    node --test tests/jira-recipe.test.mjs

# Contrat d'architecture, cartes de feature, blast radius et mining des findings du socle.
check-guardrails:
    node --test tests/guardrails.test.mjs
    node --test tests/risk-kit.test.mjs

# Indépendance de la forge : pipelines GitLab valides (profils et kit), release.sh avec git-cliff (réseau ; uv requis).
check-forges:
    bash tests/gitlab-ci.test.sh
    bash tests/release.test.sh

# Outils retirés : aucune mention hors ADR, specs, archives datées et liste noire (#118).
check-retired-tools:
    node scripts/check-retired-tools.mjs

# Scan de secrets de l'arbre présent (STD-040 mécanisé, #111) : même porte que le socle.
check-secrets:
    ./templates/project-base/scripts/secrets.sh

# `just t3-restart` du Home : faux systemctl et faux journal, dernier enregistrement fait foi (#237).
check-t3-restart:
    bash tests/t3-restart.test.sh

# Rétention des worktrees terminés (#429) : fixtures git, dry-run, --apply, refus et branches conservées.
check-prune-worktrees:
    node --test tests/prune-worktrees.test.mjs

# Modèle kit / home : contrat vérifié de bout en bout.
check-kit:
    bash tests/home-template.test.sh
    bash tests/check-runner.test.sh

# Rattache une PR GitHub ouverte à son issue hors run (`agent:pr-open`), idempotent (#335).
[no-cd]
[positional-arguments]
pr-link *args:
    node "{{ justfile_directory() }}/scripts/pr-link.mjs" "$@"

# Runs observables en lecture seule sur le store T3 (#287) : liste filtrée, du plus récent au plus ancien.
[no-cd]
[positional-arguments]
runs *args:
    node "{{ justfile_directory() }}/.t3/workflows/lib/t3-cli.ts" runs "$@"

# Chronologie d'un run du store T3 (#287) : étapes, tentatives, modèles, thread ou session de Cage.
[no-cd]
[positional-arguments]
run id *args:
    node "{{ justfile_directory() }}/.t3/workflows/lib/t3-cli.ts" run "$@"

# Glance (#372) : état courant des agents, action humaine d'abord, bandeau si snapshot absent/périmé.
[no-cd]
[positional-arguments]
status *args:
    node "{{ justfile_directory() }}/.t3/workflows/lib/t3-cli.ts" status "$@"

# Veille des nouveautés (#397) : journal local + commits visibles du dépôt, sans LLM ni écriture.
[no-cd]
[positional-arguments]
whats-new *args:
    node "{{ justfile_directory() }}/scripts/whats-new.mjs" "$@"

# Page HTML statique du Glance (#372), écrite atomiquement pour un timer indépendant de T3.
[no-cd]
[positional-arguments]
status-page out *args:
    node "{{ justfile_directory() }}/.t3/workflows/lib/t3-cli.ts" status-page "$@"

# Runs observables : projection pure sur fixtures anonymisées, adapter sur faux `t3`, canary de schéma (#287).
check-runs:
    node --test tests/runs.test.ts

# Veille des nouveautés (#397) : fixtures journal/commits, curseur, --ack/--all/--json, sans réseau.
check-whats-new:
    node --test tests/whats-new.test.ts

# Runner silencieux du template : affiche « ✓ recette » puis RESULT: PASS, et la sortie complète en échec.
check:
    @CHECK_JOBS="${CHECK_JOBS:-4}" ./templates/project-base/scripts/check.sh check-secrets check-templates check-core check-egress check-sync-workflows check-drain-workflows check-t3-restart check-prune-worktrees check-workflows check-ci-plan check-stacks-unit check-executor-unit check-skills check-docs check-kit check-recipes check-retired-tools check-guardrails check-runs check-whats-new

# Preuve /verify du kit exécutable DANS une Cage (ticket-to-pr sandboxé) : check complet (journal
# détaillé) et guard du template (rouge puis levé), écrits dans VERIFY_ARTIFACTS_DIR (défaut
# /tmp/verify). Les contrôles Docker sont des contrôles d'hôte, lancés par `just verify-host` (ADR 0019).
# Preuve machine du kit dans une Cage : check complet et guard du template, sans Docker.
verify:
    #!/usr/bin/env bash
    set -euo pipefail
    repo=$(pwd)
    dir="${VERIFY_ARTIFACTS_DIR:-/tmp/verify}"
    mkdir -p "$dir"
    # Projet jetable hors du dossier de preuves : la récolte de la Cage refuse les liens symboliques
    # du template et ne garde que les journaux réguliers.
    scratch=$(mktemp -d)
    trap 'rm -rf "$scratch"' EXIT
    echo "verify: check..." >&2
    if ! CHECK_TEE="$dir/check-tests.log" just check >"$dir/check.log" 2>&1; then
      tail -n 80 "$dir/check.log" >&2
      echo "RESULT: FAIL (check)" >&2
      exit 1
    fi
    tail -n 1 "$dir/check.log" >&2
    # Le guard du template mord sur un projet jetable, puis la levée humaine le laisse passer.
    # `AGENT_GUARD_BASE` (SHA figé de la Cage) n'existe pas dans ce dépôt jetable : le guard y lit sa
    # base locale `main`, comme sur l'hôte.
    (
      cd "$scratch"
      git init -q -b main
      git -c user.email=t@t -c user.name=t commit -q --allow-empty -m base
      git checkout -qb work
      cp -a "$repo/templates/project-base/." .
      if env -u AGENT_GUARD_BASE ./scripts/agent-guard.sh >"$dir/scratch-guard-1.log" 2>&1; then
        echo "verify: le guard du template n'a pas mordu" >&2
        echo "RESULT: FAIL (scratch-guard)" >&2
        exit 1
      fi
      env -u AGENT_GUARD_BASE ALLOW_GUARD_CHANGES=1 ./scripts/agent-guard.sh >"$dir/scratch-guard-2.log" 2>&1
    )
    echo "✓ scratch-guard" >&2
    echo "RESULT: PASS" >&2

# Aucun contrôle ne se saute selon une variable d'environnement ; un prérequis absent rend le code
# réservé 69 (VERIFY_ENV_EXIT_CODE, ADR 0023), propagé pour que le harness le classe « env ».
# Preuve d'hôte complète, jamais dans une Cage : `verify`, puis `check-cage` et `check-executor`.
verify-host:
    #!/usr/bin/env bash
    set -euo pipefail
    dir="${VERIFY_ARTIFACTS_DIR:-/tmp/verify}"
    mkdir -p "$dir"
    echo "verify-host: verify..." >&2
    verify=0
    VERIFY_ARTIFACTS_DIR="$dir" just verify >"$dir/verify-host.log" 2>&1 || verify=$?
    if [ "$verify" -ne 0 ]; then
      cat "$dir/verify-host.log" >&2
      echo "RESULT: FAIL (verify)" >&2
      exit "$verify"
    fi
    tail -n 1 "$dir/verify-host.log" >&2
    echo "verify-host: check-cage..." >&2
    cage=0
    just check-cage >"$dir/cage.log" 2>&1 || cage=$?
    if [ "$cage" -ne 0 ]; then
      cat "$dir/cage.log" >&2
      echo "RESULT: FAIL (check-cage)" >&2
      exit "$cage"
    fi
    head -n 3 "$dir/cage.log" >&2
    echo "verify-host: check-executor..." >&2
    executor=0
    just check-executor >"$dir/executor.log" 2>&1 || executor=$?
    if [ "$executor" -ne 0 ]; then
      cat "$dir/executor.log" >&2
      echo "RESULT: FAIL (check-executor)" >&2
      exit "$executor"
    fi
    grep -E '^(✓|  boucle JSON|check-executor|RESULT)' "$dir/executor.log" >&2
    echo "RESULT: PASS" >&2
