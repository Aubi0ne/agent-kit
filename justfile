# Agent Kit — recettes mécaniques. `just check` est exigé pour tout changement du kit.

set shell := ["bash", "-euo", "pipefail", "-c"]

t3_workflows := env("T3CODE_WORKFLOWS", env("T3CODE_HOME", home_directory() / ".t3") / "workflows")
guard_script := "templates/project-base/scripts/agent-guard.sh"

default:
    @just --list

# Lie .t3/workflows/*.ts dans le dossier surveillé par T3 Code (rechargé à chaud) ; retire nos liens morts.
sync-workflows:
    #!/usr/bin/env bash
    set -euo pipefail
    src="{{ justfile_directory() }}/.t3/workflows" dest="{{ t3_workflows }}"
    if [ "$(realpath -m "$dest")" = "$(realpath "$src")" ]; then echo "T3 lit déjà $src : rien à lier"; exit 0; fi
    mkdir -p "$dest"
    for f in "$src"/*.ts; do
      link="$dest/$(basename "$f")"
      if [ -e "$link" ] && [ ! -L "$link" ]; then echo "refus : $link est un vrai fichier (à déplacer à la main)" >&2; exit 1; fi
      ln -sfn "$f" "$link" && echo "lié     $link -> $f"
    done
    for link in "$dest"/*.ts; do
      [ -L "$link" ] && [ ! -e "$link" ] || continue
      case "$(readlink "$link")" in "$src"/*) rm "$link" && echo "retiré  $link (lien mort)" ;; esac
    done

# Rend les skills du kit disponibles dans toutes les sessions (liens dans ~/.claude/skills et ~/.agents/skills).
link-skills:
    ./scripts/link-skills.sh

# Avance les skills vendorisés au HEAD de leur source ; relire `git diff` avant de commiter.
update-skills ref="latest":
    node scripts/vendor-skills.mjs {{ ref }}

# Valide le contrat d'un Home Repo externe (schéma, AGENTS.md, table ## Projets, table ## Dispatch).
check-home path="":
    node scripts/check-home.mjs {{ path }}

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

# Scripts du socle et du kit : exécutables, syntaxe valide, comportement prouvé.
check-templates:
    #!/usr/bin/env bash
    set -euo pipefail
    for f in templates/project-base/scripts/*.sh templates/project-base/.githooks/* templates/stacks/*/canaries/_setup.sh scripts/compose.sh scripts/link-skills.sh scripts/link-global-rules.sh .agents/skills/prune-context/usage.sh; do
      test -x "$f" || { echo "$f n'est pas exécutable" >&2; exit 1; }
      bash -n "$f"
    done
    for f in scripts/check-home.mjs scripts/check-contract.mjs scripts/project-status.mjs; do
      test -x "$f" || { echo "$f n'est pas exécutable" >&2; exit 1; }
      node --check "$f"
    done
    for f in templates/project-base/scripts/*.mjs; do
      test -x "$f" || { echo "$f n'est pas exécutable" >&2; exit 1; }
      node --check "$f"
    done
    sh -n templates/project-base/scripts/agent-guard.sh
    bash tests/agent-guard.test.sh
    bash tests/template.test.sh
    bash tests/delivery.test.sh
    bash tests/profiles.test.sh
    bash tests/corporate.test.sh

# Profils de stack prouvés de bout en bout, projet neuf et retrofit legacy (réseau ; uv et pnpm requis).
check-stacks:
    #!/usr/bin/env bash
    set -euo pipefail
    for stack in templates/stacks/*/; do
      bash tests/stacks.test.sh "$(basename "$stack")"
      bash tests/retrofit.test.sh "$(basename "$stack")"
    done

# Cœur indépendant du moteur : tests sur de vrais dépôts jetables (git + just, aucun réseau).
check-core:
    node --test tests/core.test.ts

# harness/ + adapters : TypeScript effaçable uniquement (type stripping de Node), aucun import d'effect ;
# définitions chargées avec les globals T3, options de workflow(...) contrôlées contre celles du moteur.
check-workflows:
    node tests/check-workflows.mjs

# Chaque skill a un SKILL.md dont le `name` est celui de son dossier ; chaque skill vendorisé a sa provenance.
check-skills:
    #!/usr/bin/env bash
    set -euo pipefail
    for d in .agents/skills/*/ templates/project-base/.agents/skills/*/; do
      name=$(basename "$d")
      grep -qx "name: $name" "$d/SKILL.md" || { echo "$d : « name: $name » absent de SKILL.md" >&2; exit 1; }
      grep -q '^description: ' "$d/SKILL.md" || { echo "$d : description absente" >&2; exit 1; }
    done
    node -e 'const fs = require("fs"); for (const s of JSON.parse(fs.readFileSync(".agents/vendored-skills.json")).sources) { fs.accessSync(s.licenseFile); for (const n of Object.keys(s.skills)) fs.accessSync(`.agents/skills/${n}/.vendored`); }'
    bash tests/link-skills.test.sh
    bash tests/link-global-rules.test.sh

# Progressive disclosure : AGENTS.md maître < 120 lignes, celui du template < 80 ; imports de CLAUDE.md ; absence d'INSTANCE.md ; templates/home.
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

# Indépendance de la forge : pipelines GitLab valides (profils et kit), release.sh avec git-cliff (réseau ; uv requis).
check-forges:
    bash tests/gitlab-ci.test.sh
    bash tests/release.test.sh

# Modèle kit / home : contrat vérifié de bout en bout.
check-kit:
    bash tests/home-template.test.sh

check: check-templates check-core check-workflows check-skills check-docs check-kit check-recipes check-guardrails
