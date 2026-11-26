# Recettes propres à la stack, importées par le justfile. Un profil (templates/stacks/<stack>/)
# fournit ce fichier tout prêt ; sinon, remplacer chaque [TODO: CUSTOMIZE]. Fichier protégé par le guard.
# Les recettes lint et unit se limitent à $CHANGED_FILES quand il est défini (`just check-changed`).

# CI (toutes forges) : installation verrouillée des dépendances, après la toolchain.
ci-setup:
    @echo "just ci-setup : [TODO: CUSTOMIZE]" >&2; exit 1

# Corrections automatiques (format + lint --fix) des fichiers donnés, tout le dépôt sinon.
# Lancé par le pre-commit ; un agent ne l'appelle jamais lui-même.
fix *files:
    @echo "just fix : [TODO: CUSTOMIZE]" >&2; exit 1

# Lint + format:check + frontières de modules, à travers le ratchet :
#   <rapport « fichier<TAB>règle »> | ./scripts/ratchet.sh debt check lint-baseline.tsv
lint:
    @echo "just lint : [TODO: CUSTOMIZE]" >&2; exit 1

typecheck:
    @echo "just typecheck : [TODO: CUSTOMIZE]" >&2; exit 1

# Tests rapides par l'interface publique, puis plancher de couverture :
#   <« métrique<TAB>pourcentage »> | ./scripts/ratchet.sh floor check coverage-floor.tsv
unit:
    @echo "just unit : [TODO: CUSTOMIZE]" >&2; exit 1

# Tests lents : vraie base, navigateur, e2e.
integration:
    @echo "just integration : [TODO: CUSTOMIZE]" >&2; exit 1

# Démarre l'app/service et joue le scénario de .agents/skills/verify/SKILL.md.
# Preuves dans ${VERIFY_ARTIFACTS_DIR:-/tmp/verify}, jamais dans le dépôt.
verify:
    @echo "just verify : [TODO: CUSTOMIZE]" >&2; exit 1
