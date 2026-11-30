# Livraison externe : option du socle, pas un fork

Beaucoup de dépôts existants livrent hors du dépôt (outil de CD qui rejoue ses propres contrôles puis
déploie, synchronisation GitOps, plateforme qui déploie depuis la branche de base). `compose.sh
--delivery external` (défaut : `kit`, ADR 0007) n'y pose ni `deploy.just`, ni les scripts
`deploy`/`promote`/`release`, ni les workflows `promote`/`release`, et remplace l'ADR 0002 du projet
par « livraison externe ». Les parties de livraison des fichiers communs (`justfile`, CI, `AGENTS.md`,
README) sont encadrées par des marqueurs `>>> livraison-kit` / `>>> livraison-externe` : `compose.sh`
retire le bloc de l'autre mode et les marqueurs des seuls fichiers qu'il pose. `/init-project` propose
`external` sur indices (Jenkinsfile, ArgoCD, Octopus…) et le fait confirmer par l'humain. Écarté : des
copies dédiées de `ci.yml`/`.gitlab-ci.yml` (dérive entre copies), un `import?` silencieux de
`deploy.just` (recettes `deploy`/`promote` mortes). Pourquoi : une seule chaîne de livraison, celle que
l'organisation audite déjà, et un agent dont la preuve reste la CI de la PR/MR.
