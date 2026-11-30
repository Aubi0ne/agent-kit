# Livraison externe : le dépôt prouve, un autre outil livre

La construction de l'artefact livré, le déploiement et la promotion entre environnements sont faits hors
de ce dépôt par [TODO: CUSTOMIZE] (ex. pipeline de déploiement qui rejoue ses propres contrôles, outil
de release, synchronisation GitOps). Ce dépôt ne porte donc ni recettes de déploiement ni workflow de
promotion ou de release : sa CI de PR/MR (`just guard`, `just check`, `just test`) est la preuve d'un
changement, et un merge sur la branche de base est ce que l'outil externe consomme. Un agent ne
déclenche, ne relance ni n'approuve jamais la livraison externe. Écarté : la livraison du kit
(artefact unique, `just deploy`/`promote`), qui doublonnerait la chaîne existante. Pourquoi : une seule
chaîne de livraison, celle que l'organisation audite déjà.
