# Home Repo — recettes mécaniques. `just check` est exigé pour tout changement du Home Repo.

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

# Rend les skills du Home Repo disponibles dans toutes les sessions (liens dans ~/.claude/skills et ~/.agents/skills).
link-skills:
    ./scripts/link-skills.sh

# Avance les skills vendorisés au HEAD de leur source ; relire `git diff` avant de commiter.
update-skills ref="latest":
    node scripts/vendor-skills.mjs {{ ref }}

# Scripts du socle : exécutables, syntaxe valide (sh et bash pour le guard), comportement prouvé.
check-templates:
    #!/usr/bin/env bash
    set -euo pipefail
    for f in templates/project-base/scripts/*.sh templates/project-base/.githooks/* templates/stacks/*/canaries/_setup.sh; do
      test -x "$f" || { echo "$f n'est pas exécutable" >&2; exit 1; }
      bash -n "$f"
    done
    sh -n templates/project-base/scripts/agent-guard.sh
    bash tests/agent-guard.test.sh
    bash tests/template.test.sh

# Profils de stack prouvés de bout en bout (réseau : registres de paquets ; uv et pnpm requis).
check-stacks:
    #!/usr/bin/env bash
    set -euo pipefail
    for stack in templates/stacks/*/; do bash tests/stacks.test.sh "$(basename "$stack")"; done

# Cœur indépendant du moteur : tests sur de vrais dépôts jetables (git + just, aucun réseau).
check-core:
    node --test tests/core.test.ts

# harness/ + adapters : TypeScript effaçable uniquement (type stripping de Node), aucun import d'effect.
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
    node -e 'const m = require("./.agents/vendored-skills.json"); for (const s of m.sources) { require("fs").accessSync(s.licenseFile); for (const n of Object.keys(s.skills)) require("fs").accessSync(`.agents/skills/${n}/.vendored`); }'
    bash tests/link-skills.test.sh

# Progressive disclosure : AGENTS.md maître < 120 lignes, celui du template < 80 ; CLAUDE.md importe AGENTS.md.
check-docs:
    test "$(wc -l < AGENTS.md)" -lt 120 || { echo "AGENTS.md : $(wc -l < AGENTS.md) lignes (max 119)" >&2; exit 1; }
    test "$(wc -l < templates/project-base/AGENTS.md)" -lt 80 || { echo "template AGENTS.md ≥ 80 lignes" >&2; exit 1; }
    for f in CLAUDE.md templates/project-base/CLAUDE.md; do grep -qx '@AGENTS.md' "$f" || { echo "$f doit être « @AGENTS.md »" >&2; exit 1; }; done

# Garde-fous appliqués au Home Repo lui-même ; harness, adapters, tests, scripts et manifeste protégés en plus.
guard:
    AGENT_GUARD_PROTECTED_EXTRA=$'(^|/)harness/\n(^|/)\\.t3/\n^tests/\n^scripts/\n^\\.agents/vendored-skills\\.json$\n^templates/stacks/[^/]+/canaries/' ./{{ guard_script }}

check: check-templates check-core check-workflows check-skills check-docs
