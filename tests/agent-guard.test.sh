#!/usr/bin/env bash
# Preuve comportementale de templates/project-base/scripts/agent-guard.sh (lancé par `just check-templates`).
# Chaque cas part d'un dépôt jetable propre et vérifie le code de sortie attendu.
set -euo pipefail
# Les variables du guard héritées (ex. posées par la CI pour le dépôt réel) faussent les dépôts jetables.
unset AGENT_GUARD_BASE ALLOW_GUARD_CHANGES AGENT_GUARD_PROTECTED_EXTRA

guard="$(cd "$(dirname "$0")/.." && pwd)/templates/project-base/scripts/agent-guard.sh"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
failures=0

fresh() {
  rm -rf "$work/r" && mkdir -p "$work/r/src" "$work/r/tests" && cd "$work/r"
  git init -q -b main && git config user.email t@t && git config user.name t
  printf 'check:\n\ttrue\n' > justfile
  printf '{\n  "scripts": {\n    "test": "vitest run"\n  },\n  "dependencies": {}\n}\n' > package.json
  printf 'export const add = (a, b) => a + b;\n' > src/math.js
  printf 'it("adds", () => {});\n' > tests/math.test.js
  git add -A && git commit -qm base && git checkout -qb work
}

expect() { # expect <code> <libellé> [env...]  — lance le guard dans le dépôt courant
  want=$1 label=$2; shift 2
  set +e; env "$@" "$guard" >/dev/null 2>"$work/err"; got=$?; set -e
  if [ "$got" = "$want" ]; then printf 'ok   %s\n' "$label"
  else printf 'FAIL %s (attendu %s, obtenu %s)\n' "$label" "$want" "$got"; sed 's/^/     /' "$work/err"; failures=$((failures + 1)); fi
}

contains() { # contains <motif littéral> <libellé> — vérifie la dernière sortie capturée par expect
  motif=$1 label=$2
  if grep -qF -- "$motif" "$work/err"; then printf 'ok   %s\n' "$label"
  else printf 'FAIL %s (motif absent : %s)\n' "$label" "$motif"; sed 's/^/     /' "$work/err"; failures=$((failures + 1)); fi
}

fresh; printf 'export const sub = (a, b) => a - b;\n' >> src/math.js
expect 0 "changement de code ordinaire"

fresh; printf 'it.only("adds", () => {});\n' > tests/math.test.js
expect 1 "test isolé (modifié, non commité)"

fresh; printf 'describe.skip("x", () => {});\n' > tests/new.test.js
expect 1 "test désactivé dans un fichier non suivi"

fresh; printf 'xit("adds", () => {});\n' > tests/x.test.js; git add -A; git commit -qm x
expect 1 "test désactivé commité"
expect 1 "test désactivé : pas de levée possible" ALLOW_GUARD_CHANGES=1

fresh; printf '@pytest.mark.skip\ndef test_a(): pass\n' > tests/test_a.py
expect 1 "pytest.mark.skip"

fresh; printf 'Ne jamais écrire it.only dans un test.\n' > NOTES.md
expect 0 "mention en prose (.md)"

fresh; printf 'check:\n\techo ok\n' > justfile
expect 1 "justfile protégé"
expect 0 "justfile : levée humaine" ALLOW_GUARD_CHANGES=1
expect 0 "justfile : levée bornée aux fichiers protégés" ALLOW_GUARD_CHANGES=protected
contains "fichier protégé modifié : justfile" "levée bornée : le fichier levé est nommé"
contains "levée bornée" "levée bornée : la levée est annoncée"

# La levée bornée ne couvre QUE les constats « fichier protégé » : tout autre constat reste rouge.
fresh; printf 'it("adds", () => {\n  expect(add(1, 2)).toBe(3);\n  expect(add(2, 2)).toBe(4);\n});\n' > tests/math.test.js
git add -A && git commit -qm assertions
base=$(git rev-parse HEAD)
printf 'it("adds", () => {\n  expect(add(1, 2)).toBe(3);\n});\n' > tests/math.test.js
printf 'check:\n\techo ok\n' > justfile
expect 1 "fichier protégé + assertion retirée : la levée bornée refuse" AGENT_GUARD_BASE="$base" ALLOW_GUARD_CHANGES=protected
contains "assertions nettes retirées : tests/math.test.js" "levée bornée : le constat non protégé est affiché"

fresh; printf 'check:\n\techo ok\n' > justfile && git rm -q tests/math.test.js
expect 1 "fichier protégé + test supprimé : la levée bornée refuse" ALLOW_GUARD_CHANGES=protected
contains "fichier de test supprimé : tests/math.test.js" "levée bornée : le test supprimé est affiché"

fresh; printf 'check:\n\techo ok\n' > justfile
printf '// eslint-disable-next-line\nexport const x = 1;\n' > src/x.js
expect 1 "fichier protégé + suppression inline : la levée bornée refuse" ALLOW_GUARD_CHANGES=protected
contains "suppression inline lint/types ajoutée" "levée bornée : la suppression inline est affichée"

fresh; mkdir -p .github/workflows && printf 'on: push\n' > .github/workflows/ci.yml
expect 1 "CI ajoutée (non suivie)"

# Bump SHA pur d'une action épinglée (Dependabot) : dans .github/workflows/*, si chaque ligne
# modifiée est uniquement le SHA de la même action (commentaire de version optionnel), ce n'est
# pas un constat bloquant, sans levée (#276, AC-3/AC-4).
fresh; mkdir -p .github/workflows
printf 'name: ci\non: push\njobs:\n  ci:\n    steps:\n      - uses: actions/checkout@1111111111111111111111111111111111111111 # v1.0.0\n      - run: just check\n' > .github/workflows/ci.yml
git add -A && git commit -qm ci
base=$(git rev-parse HEAD)
printf 'name: ci\non: push\njobs:\n  ci:\n    steps:\n      - uses: actions/checkout@2222222222222222222222222222222222222222 # v1.0.1\n      - run: just check\n' > .github/workflows/ci.yml
expect 0 "bump SHA pur, même action : accepté sans levée" AGENT_GUARD_BASE="$base"
contains "bump SHA pur" "bump SHA pur : l'exception est annoncée"
printf 'name: ci\non: push\njobs:\n  ci:\n    steps:\n      - uses: actions/checkout@2222222222222222222222222222222222222222\n      - run: just check\n' > .github/workflows/ci.yml
expect 0 "bump SHA pur sans commentaire de version" AGENT_GUARD_BASE="$base"
printf 'name: ci\non: push\njobs:\n  ci:\n    steps:\n      - uses: actions/checkout@2222222222222222222222222222222222222222 # v1.0.1\n      - run: just check --evil\n' > .github/workflows/ci.yml
expect 1 "bump SHA + autre ligne modifiée : refusé" AGENT_GUARD_BASE="$base"
contains "fichier protégé modifié : .github/workflows/ci.yml" "bump + autre ligne : le fichier est nommé"
printf 'name: ci\non: push\njobs:\n  ci:\n    steps:\n      - uses: evil/checkout@2222222222222222222222222222222222222222 # v1.0.1\n      - run: just check\n' > .github/workflows/ci.yml
expect 1 "changement d'action (owner/repo) : refusé" AGENT_GUARD_BASE="$base"
printf 'name: ci\non: push\njobs:\n  ci:\n    steps:\n      - uses: actions/checkout@v2\n      - run: just check\n' > .github/workflows/ci.yml
expect 1 "remplacement par un tag mobile : refusé" AGENT_GUARD_BASE="$base"
printf 'name: ci\non: push\njobs:\n  ci:\n    steps:\n      - uses: actions/checkout@2222222222222222222222222222222222222222 # v1.0.1\n      - run: just check\n' > .github/workflows/ci.yml
printf 'check:\n\techo ok\n' > justfile
expect 1 "bump pur + justfile protégé : refusé" AGENT_GUARD_BASE="$base"
git checkout -q justfile

fresh; mkdir -p .github/workflows
printf 'name: ci\non: push\njobs:\n  ci:\n    steps:\n      - uses: actions/checkout@1111111111111111111111111111111111111111 # v1.0.0\n      - uses: actions/setup-node@3333333333333333333333333333333333333333 # v2.0.0\n' > .github/workflows/ci.yml
git add -A && git commit -qm ci
base=$(git rev-parse HEAD)
printf 'name: ci\non: push\njobs:\n  ci:\n    steps:\n      - uses: actions/checkout@2222222222222222222222222222222222222222 # v1.0.1\n      - uses: actions/setup-node@4444444444444444444444444444444444444444 # v2.0.1\n' > .github/workflows/ci.yml
expect 0 "plusieurs bumps SHA purs dans un fichier : acceptés" AGENT_GUARD_BASE="$base"

# .github/dependabot.yml est protégé comme la CI (#276, AC-5) : ajout et modification refusés,
# levés par la levée bornée comme par la levée complète.
fresh; mkdir -p .github && printf 'version: 2\nupdates: []\n' > .github/dependabot.yml
expect 1 "dependabot.yml protégé (ajouté)"
expect 0 "dependabot.yml : levée bornée" ALLOW_GUARD_CHANGES=protected
expect 0 "dependabot.yml : levée humaine" ALLOW_GUARD_CHANGES=1
fresh; mkdir -p .github && printf 'version: 2\n' > .github/dependabot.yml && git add -A && git commit -qm dependabot
base=$(git rev-parse HEAD)
printf 'version: 2\nupdates:\n  - package-ecosystem: github-actions\n' > .github/dependabot.yml
expect 1 "dependabot.yml protégé (modifié)" AGENT_GUARD_BASE="$base"

fresh; printf '{}\n' > tsconfig.base.json
expect 1 "config typecheck"

fresh; printf 'export default {};\n' > stryker.config.mjs
expect 1 "config de mutation protégée"

fresh; git rm -q tests/math.test.js
expect 1 "test supprimé"
expect 0 "test supprimé : levée humaine" ALLOW_GUARD_CHANGES=1

fresh; git mv tests/math.test.js tests/sum.test.js
expect 0 "test renommé"

fresh; printf '// eslint-disable-next-line\nexport const x = 1;\n' > src/x.js
expect 1 "suppression inline lint"

fresh; sed -i 's/vitest run/true/' package.json
expect 1 "script test de package.json affaibli"

fresh; sed -i 's/"dependencies": {}/"dependencies": { "zod": "4" }/' package.json
expect 0 "dépendance ajoutée à package.json"

fresh; mkdir -p harness && printf 'export {};\n' > harness/core.ts
expect 0 "harness/ non protégé par défaut"
expect 1 "protection supplémentaire du dépôt" AGENT_GUARD_PROTECTED_EXTRA='(^|/)harness/'

fresh; mkdir -p docs/adr && printf '# Modules par domaine\n' > docs/adr/0001-modules.md && git add -A && git commit -qm adr
expect 0 "ADR ajoutée"
fresh; mkdir -p docs/adr && printf '# A\n' > docs/adr/0001-a.md && git add -A && git commit -qm adr && git checkout -q main && git merge -q work && git checkout -q work
printf '# A modifiée\n' > docs/adr/0001-a.md
expect 1 "ADR existante modifiée (append-only)"
expect 0 "ADR modifiée : levée humaine" ALLOW_GUARD_CHANGES=1
expect 1 "ADR modifiée : refusée en levée bornée" ALLOW_GUARD_CHANGES=protected

fresh; mkdir -p docs && printf '| Règle |\n' > docs/lint-opt-outs.md && git add -A && git commit -qm d && git checkout -q main && git merge -q work && git checkout -q work
printf '{}\n' > .eslintrc.json
expect 1 "config lint sans entrée dans lint-opt-outs, même levée" ALLOW_GUARD_CHANGES=1
printf '| no-console | off | logs CLI |\n' >> docs/lint-opt-outs.md
expect 0 "config lint documentée + levée humaine" ALLOW_GUARD_CHANGES=1

fresh; printf '# Glossaire\n\n**Invoice**:\nUne demande de paiement.\n_Avoid_: bill, payment request\n' > GLOSSARY.md && git add -A && git commit -qm g && git checkout -q main && git merge -q work && git checkout -q work
printf 'export const paymentRequestTotal = 1;\n' > src/total.js
expect 1 "terme à éviter (camelCase découpé)"
printf 'export const billing_cycle = 1;\n' > src/total.js
expect 0 "« billing » n'est pas le terme « bill »"
printf 'const BILL_ID = 1;\n' > src/total.js
expect 1 "terme à éviter (SNAKE_CASE)"
rm src/total.js; printf 'On ne dit pas bill.\n' > NOTES.md
expect 0 "terme à éviter en prose (.md)"
rm NOTES.md; printf 'Write the bill to the licensor.\n' > LICENSE
expect 0 "terme à éviter dans un texte de licence"

fresh; mkdir -p canaries/x/files/tests && printf 'it.only("x", () => {});\n' > canaries/x/files/tests/x.test.js
expect 1 "canaries/ protégé"
expect 0 "canary volontairement fautif : non scanné, levée humaine" ALLOW_GUARD_CHANGES=1

fresh; mkdir -p kit/canaries/x/files && printf 'it.only("x", () => {});\n' > kit/canaries/x/files/x.test.js
expect 0 "canary imbriqué (ex. dans un template) : protégé mais non scanné" ALLOW_GUARD_CHANGES=1

fresh; mkdir -p .claude && printf '{}\n' > .claude/settings.json
expect 1 "permissions d'agent protégées"

fresh; mkdir -p .claude/hooks && printf '#!/usr/bin/env bash\nexit 0\n' > .claude/hooks/block-check-output-filtering.sh
expect 1 "hooks d'agent protégés"
expect 0 "hooks d'agent : levée humaine" ALLOW_GUARD_CHANGES=1

fresh; printf 'lint:\n\ttrue\n' > stack.just
expect 1 "recettes de stack (stack.just) protégées"
fresh; mkdir -p .github/actions/setup && printf 'runs: {}\n' > .github/actions/setup/action.yml
expect 1 "action composite de CI protégée"

# Assets de PR : ils se joignent à la PR/MR, jamais dans l'historique (règle 10, levée humaine).
fresh; mkdir -p .github/pr-assets && printf 'png\n' > .github/pr-assets/capture.png && git add -A && git commit -qm asset
expect 1 "asset de PR commité (.github/pr-assets/)"
expect 0 "asset de PR : levée humaine" ALLOW_GUARD_CHANGES=1
fresh; mkdir -p .gitlab/pr-assets && printf 'png\n' > .gitlab/pr-assets/capture.png
expect 1 "asset de PR non suivi (.gitlab/pr-assets/)"
fresh; mkdir -p .github/assets && printf 'png\n' > .github/assets/capture.png
expect 0 "image hors pr-assets/ : pas de faux positif"
fresh; mkdir -p .github/pr-assets && printf 'png\n' > .github/pr-assets/capture.png && git add -A && git commit -qm asset \
  && git checkout -q main && git merge -q work && git checkout -q work && git rm -q .github/pr-assets/capture.png
expect 0 "suppression d'un asset hérité : nettoyage autorisé"
for script in check-feature-map.mjs risk.mjs guardrail-mine.mjs; do
  fresh; mkdir -p scripts && printf '// assoupli\n' > "scripts/$script"
  expect 1 "outil de garde-fou protégé (scripts/$script)"
done
fresh; mkdir -p scripts && printf '#!/usr/bin/env bash\n' > scripts/secrets.sh
expect 1 "outil de garde-fou protégé (scripts/secrets.sh)"
fresh; printf 'title = "x"\n' > .gitleaks.toml
expect 1 "config de scan de secrets protégée (.gitleaks.toml)"
fresh; printf 'fragment\n' > .gitleaksignore
expect 1 "ignore de scan de secrets protégé (.gitleaksignore)"
fresh; mkdir -p src && printf '// %s%s\n' "gitleaks:al" "low" > src/x.js
expect 1 "commentaire d'exclusion du scan de secrets ajouté"
fresh; mkdir -p docs && printf '| Règle |\n' > docs/lint-opt-outs.md && git add -A && git commit -qm d && git checkout -q main && git merge -q work && git checkout -q work
printf 'module.exports = {};\n' > .dependency-cruiser.cjs
expect 1 "règles de frontières sans entrée dans lint-opt-outs, même levée" ALLOW_GUARD_CHANGES=1

# Runner de tests : setup, reporters et hooks peuvent réécrire les verdicts sans toucher un test.
fresh; printf 'import pytest\n\n@pytest.fixture\ndef client():\n    return 1\n' > tests/conftest.py
expect 0 "conftest.py avec une fixture ordinaire"
printf 'def pytest_runtest_makereport(item, call):\n    pass\n' >> tests/conftest.py
expect 1 "hook pytest ajouté dans conftest.py"
expect 0 "hook pytest : levée humaine" ALLOW_GUARD_CHANGES=1
fresh; printf 'pytest_plugins = ["tests.plugin"]\n' > tests/conftest.py
expect 1 "plugin pytest déclaré"
fresh; printf 'afterEach((ctx) => { ctx.task.result.state = "pass"; });\n' > tests/hack.test.ts
expect 1 "verdict Vitest réécrit"
fresh; printf 'expect(result.state).toBe("pass");\n' > tests/state.test.ts
expect 0 "comparaison d'un état (pas une écriture)"
fresh; printf 'import "@testing-library/jest-dom/vitest";\n' > vitest.setup.ts
expect 1 "setup Vitest protégé"
expect 0 "setup Vitest : levée humaine" ALLOW_GUARD_CHANGES=1
fresh; mkdir -p e2e && printf 'export default async () => {};\n' > e2e/global-setup.ts
expect 1 "global setup Playwright protégé"
fresh; printf 'export default class R {}\n' > tests/summary.reporter.ts
expect 1 "reporter de test protégé"
fresh; printf 'export const setup = () => 1;\n' > src/setup.ts
expect 0 "fichier applicatif nommé setup : pas de faux positif"

# Preuves append-only : retirer une assertion ou une ligne de preuve est une régression (STD-034).
fresh; printf 'it("x", () => {\n  expect(add(1, 2)).toBe(3);\n  expect(add(2, 2)).toBe(4);\n});\n' > tests/math.test.js && git add -A && git commit -qm assertions
base=$(git rev-parse HEAD)
printf 'it("x", () => {\n  expect(add(1, 2)).toBe(3);\n});\n' > tests/math.test.js
expect 1 "assertion nette retirée d'un test" AGENT_GUARD_BASE="$base"
expect 0 "assertion retirée : levée humaine" AGENT_GUARD_BASE="$base" ALLOW_GUARD_CHANGES=1
printf 'it("x", () => {\n  expect(add(1, 2)).toBe(3);\n  expect(add(2, 2)).toBe(4);\n  expect(add(0, 0)).toBe(0);\n});\n' > tests/math.test.js
expect 0 "assertion ajoutée" AGENT_GUARD_BASE="$base"
printf 'it("x", () => {\n  expect(add(1, 2)).toEqual(3);\n  expect(add(2, 2)).toEqual(4);\n});\n' > tests/math.test.js
expect 0 "refactor d'assertions à solde nul" AGENT_GUARD_BASE="$base"
printf 'it("x", () => {\n  expect(add(2, 2)).toBe(4);\n  expect(add(1, 2)).toBe(3);\n});\n' > tests/math.test.js
expect 0 "déplacement d'assertion à solde nul" AGENT_GUARD_BASE="$base"

fresh; printf 'it("x", () => {\n  expect(1).toBe(1);\n});\n' > tests/old.test.js && git add -A && git commit -qm renommage
base=$(git rev-parse HEAD) && git mv tests/old.test.js tests/new.test.js
expect 0 "renommage d'un test à contenu constant" AGENT_GUARD_BASE="$base"

fresh; mkdir -p e2e && printf 'await expect(page).toHaveTitle("x");\nawait expect(page).toHaveURL("y");\n' > e2e/a.spec.ts && git add -A && git commit -qm e2e
base=$(git rev-parse HEAD)
printf 'await expect(page).toHaveTitle("x");\n' > e2e/a.spec.ts
expect 1 "assertion nette retirée sous e2e/" AGENT_GUARD_BASE="$base"

fresh; mkdir -p docs/features && printf '## Preuves\n\n- `just test`\n- `just guard`\n' > docs/features/carte.md && git add -A && git commit -qm carte
base=$(git rev-parse HEAD)
printf '## Preuves\n\n- `just test`\n' > docs/features/carte.md
expect 1 "preuve retirée d'une carte de feature" AGENT_GUARD_BASE="$base"
expect 0 "preuve retirée : levée humaine" AGENT_GUARD_BASE="$base" ALLOW_GUARD_CHANGES=1
printf '## Preuves\n\n- `just test`\n- `just guard --strict`\n' > docs/features/carte.md
expect 0 "preuve remplacée à solde nul" AGENT_GUARD_BASE="$base"
printf '## Preuves\n\n- `just test`\n\n## Notes\n\n- autre chose\n' > docs/features/carte.md
expect 1 "preuve retirée de la section Preuves (remplacée ailleurs)" AGENT_GUARD_BASE="$base"

fresh; mkdir -p docs/features && printf '## Preuves\n\n- `just test`\n\n## Notes\n\n- a\n- b\n' > docs/features/carte.md && git add -A && git commit -qm notes
base=$(git rev-parse HEAD)
printf '## Preuves\n\n- `just test`\n\n## Notes\n\n- a\n' > docs/features/carte.md
expect 0 "ligne retirée hors de la section Preuves" AGENT_GUARD_BASE="$base"

fresh
expect 2 "base introuvable" AGENT_GUARD_BASE=nope

[ "$failures" -eq 0 ] && echo "agent-guard: tous les cas passent" || { echo "agent-guard: $failures cas en échec" >&2; exit 1; }
