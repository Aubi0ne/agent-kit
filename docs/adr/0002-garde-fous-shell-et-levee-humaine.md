# Garde-fous en shell, levée humaine graduée

Les garde-fous transverses sont un seul script shell POSIX (`scripts/agent-guard.sh`), indépendant de
la stack, appliqué au diff contre la base par le pre-commit, les workflows et la CI, et prouvé par des
canaries. Deux règles ne se lèvent jamais (test désactivé, config lint sans entrée dans
`docs/lint-opt-outs.md`) ; les autres cèdent à `ALLOW_GUARD_CHANGES=1`, posé par un humain (label CI
`allow-guard-changes`). Pourquoi : un agent sous pression contourne une règle qu'aucune machine ne
vérifie, mais certains changements légitimes (supprimer un test obsolète, retoucher la CI) doivent
rester possibles avec une décision humaine visible.
