# Mutation testing incrémental sur le diff, avec un plancher qui ne baisse jamais

La couverture de lignes ne dit pas si un test mord : elle prouve qu'une ligne est exécutée, pas
qu'une erreur sur cette ligne serait détectée. Un agent écrit des tests presque gratuitement, donc
le volume de tests n'est plus un signal ; il faut mesurer leur pouvoir de détection. Le mutation
testing introduit volontairement des bugs et vérifie que la suite échoue.

Deux contraintes rendent un run complet inutilisable dans la boucle d'un agent : le temps (des
minutes à des heures sur un vrai dépôt) et les mutants équivalents, qui ne changent pas le
comportement et demandent un tri humain. La pratique qui se dégage (Thoughtworks, Test Double,
Trail of Bits) est de muter **seulement le diff**, de laisser l'auteur traiter les survivants, et
de ne pas transformer le score en pourcentage global.

Chaque profil fournit donc `just mutate` :

- cibles = fichiers source modifiés depuis la base (`scripts/changed-files.sh`) et sources importées
  par les tests modifiés ; `--all` pour un run complet, ou une liste de fichiers ;
- StrykerJS + runner Vitest pour `ts`, `ts-web` et `ts-effect` (seul le projet Vitest `unit` tue les
  mutants) ; mutmut pour `python` (tests unitaires seulement, `-m "not integration and not live"`) ;
- score par fichier dans `mutation-floor.tsv`, comparé par `scripts/ratchet.sh floor check-subset`
  (seules les clés du run sont vérifiées) ; `just mutate-raise` monte le plancher sans jamais le
  baisser ;
- la CI des PR lance `./scripts/check.sh ?mutate` après `just test`, et le harness `ticket-to-pr`
  exécute un step `runMutate` optionnel (recette absente = vert) avant `/verify`. Pas dans
  `just check`, qui doit rester la boucle rapide.

Le plancher démarre vide : un projet peut adopter la mutation sans être bloqué, puis figer le score
des fichiers qu'il touche. Un fichier sans aucun mutant n'entre pas au plancher (un fichier dont les
mutants ne sont couverts par aucun test y entre à 0 %, et ne peut plus baisser) ; un mutant survivant
sur un fichier déjà figé fait échouer le run et revient à l'auteur comme un gate rouge.

Status: accepted

Considered Options:
- Run complet à chaque CI : trop lent, et la majorité des mutants ne concernent pas le diff.
- Score global unique : un gros fichier non testé masque une régression sur le fichier touché.
- Remplacer le plancher de couverture : refusé, les deux mesurent des choses différentes ; la
  couverture reste le filet des fichiers anciens, la mutation le signal du diff.
- Rendre la mutation bloquante dès le premier jour : refusé, les mutants équivalents et le coût de
  démarrage produiraient des échecs que personne ne peut corriger.
