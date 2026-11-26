#!/usr/bin/env bash
# Déploie UN artefact déjà construit (identifié par son commit) dans un environnement, le vérifie, et
# le trace. Ne construit jamais : `just build` produit l'artefact une fois (merge sur main), dev et
# toutes les promotions réutilisent le même.
#   succès        tag immuable deploy/<env>/<sha court> + tag mobile deployed/<env> (= ce qui tourne)
#   échec         retour automatique au précédent deployed/<env>, puis sortie en échec
# Usage : deploy.sh <env> [sha]   (défaut : HEAD). Recettes du projet (deploy.just) : deploy-to, smoke.
set -euo pipefail

env=${1:?environnement} sha=$(git rev-parse --verify "${2:-HEAD}^{commit}")
short=${sha:0:8}
say() { printf 'deploy: %s\n' "$*" >&2; }
ident=()
git config user.email >/dev/null || ident=(-c user.name=deploy -c user.email=deploy@localhost)
origin=0
if git remote get-url origin >/dev/null 2>&1; then origin=1; git fetch -q --force --tags origin || true; fi

previous=$(git rev-parse -q --verify "refs/tags/deployed/$env^{commit}" || true)
say "$env : $short (en place : ${previous:0:8}${previous:+ }${previous:-aucun})"
if just deploy-to "$env" "$sha" && just smoke "$env"; then
  git "${ident[@]}" tag -f -a "deploy/$env/$short" -m "deploy $env $sha" "$sha" >/dev/null
  git "${ident[@]}" tag -f -a "deployed/$env" -m "deployed $env $sha" "$sha" >/dev/null
  [ "$origin" = 0 ] || git push -q -f origin "refs/tags/deploy/$env/$short" "refs/tags/deployed/$env"
  say "OK : $env = $short"
  exit 0
fi

say "ÉCHEC : déploiement ou vérification de $short en $env"
if [ -n "$previous" ] && [ "$previous" != "$sha" ]; then
  if just deploy-to "$env" "$previous" && just smoke "$env"; then
    say "rollback OK : $env = ${previous:0:8}"
  else
    say "ROLLBACK EN ÉCHEC : intervention humaine requise sur $env"
  fi
fi
exit 1
