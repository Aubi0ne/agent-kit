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

# Une fois après le clone : pilote de fusion « ours », qui garde INSTANCE.md local (voir .gitattributes).
setup:
    git config merge.ours.driver true

# Nouvelle instance du kit (équipe, entreprise) : l'origine actuelle devient `upstream`, <url> devient
# `origin`, INSTANCE.md repart du modèle vierge avec cette seule ligne. Ensuite : `just kit-update`.
adopt url name="home-repo" base="main":
    #!/usr/bin/env bash
    set -euo pipefail
    if git remote get-url upstream >/dev/null 2>&1; then echo "upstream existe déjà : instance déjà adoptée" >&2; exit 1; fi
    git remote rename origin upstream
    git remote add origin "{{ url }}"
    git config merge.ours.driver true
    cp templates/instance/INSTANCE.md INSTANCE.md
    printf '| %s | `.` | %s | %s | actif |\n' "{{ name }}" "{{ url }}" "{{ base }}" >> INSTANCE.md
    git add INSTANCE.md
    git commit --quiet -m "chore: instance {{ name }}"
    echo "Instance créée. Compléter INSTANCE.md (règles), puis : git push -u origin {{ base }}" >&2

# Récupère les évolutions du kit ; INSTANCE.md garde la version de l'instance. Puis : just check.
kit-update remote="upstream" branch="main":
    #!/usr/bin/env bash
    set -euo pipefail
    git config merge.ours.driver true
    git fetch --quiet {{ remote }} {{ branch }}
    git merge --no-edit -m "chore: mise à jour du kit depuis {{ remote }}/{{ branch }}" "{{ remote }}/{{ branch }}"
    echo "Kit à jour. Vérifier : just check" >&2

# Rend les skills du Home Repo disponibles dans toutes les sessions (liens dans ~/.claude/skills et ~/.agents/skills).
link-skills:
    ./scripts/link-skills.sh

# Avance les skills vendorisés au HEAD de leur source ; relire `git diff` avant de commiter.
update-skills ref="latest":
    node scripts/vendor-skills.mjs {{ ref }}

# Valide le contrat d'un Home Repo externe (schéma, AGENTS.md, table ## Projets).
check-home path="":
    node scripts/check-home.mjs {{ path }}

# Scripts du socle et du kit : exécutables, syntaxe valide, comportement prouvé.
check-templates:
    #!/usr/bin/env bash
    set -euo pipefail
    for f in templates/project-base/scripts/*.sh templates/project-base/.githooks/* templates/stacks/*/canaries/_setup.sh scripts/link-skills.sh scripts/link-global-rules.sh; do
      test -x "$f" || { echo "$f n'est pas exécutable" >&2; exit 1; }
      bash -n "$f"
    done
    test -x scripts/check-home.mjs || { echo "scripts/check-home.mjs n'est pas exécutable" >&2; exit 1; }
    node --check scripts/check-home.mjs
    sh -n templates/project-base/scripts/agent-guard.sh
    bash tests/agent-guard.test.sh
    bash tests/template.test.sh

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
    node -e 'const fs = require("fs"); for (const f of [".agents/vendored-skills.json", ".agents/vendored-skills.local.json"].filter(fs.existsSync)) for (const s of JSON.parse(fs.readFileSync(f)).sources) { fs.accessSync(s.licenseFile); for (const n of Object.keys(s.skills)) fs.accessSync(`.agents/skills/${n}/.vendored`); }'
    bash tests/link-skills.test.sh
    bash tests/link-global-rules.test.sh

# Progressive disclosure : AGENTS.md maître < 120 lignes, celui du template < 80 ; imports de CLAUDE.md ; INSTANCE.md ; templates/home.
check-docs:
    test "$(wc -l < AGENTS.md)" -lt 120 || { echo "AGENTS.md : $(wc -l < AGENTS.md) lignes (max 119)" >&2; exit 1; }
    test "$(wc -l < templates/project-base/AGENTS.md)" -lt 80 || { echo "template AGENTS.md ≥ 80 lignes" >&2; exit 1; }
    grep -qx '@AGENTS.md' templates/project-base/CLAUDE.md || { echo "template CLAUDE.md doit importer @AGENTS.md" >&2; exit 1; }
    grep -qx '@AGENTS.md' CLAUDE.md && grep -qx '@INSTANCE.md' CLAUDE.md || { echo "CLAUDE.md doit importer @AGENTS.md et @INSTANCE.md" >&2; exit 1; }
    grep -q '^## Projets' INSTANCE.md && grep -q '^## Projets' templates/instance/INSTANCE.md || { echo "INSTANCE.md : section ## Projets absente" >&2; exit 1; }
    test "$(wc -l < templates/home/AGENTS.md)" -lt 120 || { echo "templates/home/AGENTS.md ≥ 120 lignes" >&2; exit 1; }
    grep -q '<!-- home-schema: 1 -->' templates/home/AGENTS.md || { echo "templates/home/AGENTS.md : marqueur home-schema absent" >&2; exit 1; }
    grep -q '^## Projets' templates/home/AGENTS.md || { echo "templates/home/AGENTS.md : section ## Projets absente" >&2; exit 1; }
    grep -qx '@AGENTS.md' templates/home/CLAUDE.md || { echo "templates/home/CLAUDE.md doit importer @AGENTS.md" >&2; exit 1; }

# Garde-fous appliqués au Home Repo lui-même ; harness, adapters, tests, scripts et manifeste protégés en plus.
guard:
    AGENT_GUARD_PROTECTED_EXTRA=$'(^|/)harness/\n(^|/)\\.t3/\n^tests/\n^scripts/\n^\\.agents/vendored-skills\\.json$\n^templates/stacks/[^/]+/canaries/' ./{{ guard_script }}

# Indépendance de la forge : pipelines GitLab valides (profils et Home Repo), release.sh avec git-cliff (réseau ; uv requis).
check-forges:
    bash tests/gitlab-ci.test.sh
    bash tests/release.test.sh

# Modèles kit / instance et kit / home : contrat vérifié de bout en bout.
check-kit:
    bash tests/kit.test.sh
    bash tests/home-template.test.sh

check: check-templates check-core check-workflows check-skills check-docs check-kit
