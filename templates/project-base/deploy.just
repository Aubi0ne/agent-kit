# Recettes de livraison propres à la plateforme du projet (conteneurs, Fly, Kubernetes, Cloud Run…),
# importées par le justfile ; scripts/deploy.sh et promote.sh les enchaînent. Protégé par le guard.
# Un artefact est construit UNE fois par commit et identifié par lui : jamais reconstruit pour un
# environnement. Un agent ne déploie jamais : la CI déploie dev, un humain approuve les promotions.

# Construit et publie l'artefact du commit courant (ex. image <registre>/<app>:sha-<commit>).
build:
    @echo "just build : [TODO: CUSTOMIZE]" >&2; exit 1

# Déploie dans <env> l'artefact déjà publié du commit <sha> (sans rien reconstruire).
deploy-to env sha:
    @echo "just deploy-to : [TODO: CUSTOMIZE]" >&2; exit 1

# Vérifie <env> après déploiement : santé, parcours critique, absence d'erreurs (comme /verify, en vrai).
smoke env:
    @echo "just smoke : [TODO: CUSTOMIZE]" >&2; exit 1
