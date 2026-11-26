# Le socle livre par tronc, artefact unique et promotion

Le socle fixe par défaut la livraison continue de l'ADR 0002 du template : `main` comme seul tronc,
un artefact par commit déployé en dev à chaque merge, promotion du même artefact vers staging puis
prod sur approbation humaine, tags `deploy/<env>/<sha>` et `deployed/<env>`, rollback automatique,
version SemVer posée sur le commit promu. Inspiré de Cookout (tags `deploy/<sha>`, rollback, version
explicite) en gardant un seul tronc : Cookout sépare un tronc d'intégration (`v1`) d'une branche
livrée (`main`) avancée par son gate, ce qui ne se justifie qu'avec beaucoup d'agents en parallèle et
des tests trop lents pour chaque PR. Écarté : GitFlow (`develop`) et les branches par environnement,
qui divergent.
