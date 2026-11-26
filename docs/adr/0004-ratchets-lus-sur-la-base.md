# Ratchets lus sur la branche de base

La dette de lint et de types (`*-baseline.tsv`) et le plancher de couverture (`coverage-floor.tsv`) ne
sont pas protégés par le guard : `scripts/ratchet.sh` prend comme référence la version du fichier sur
la branche de base (`git show`), ne retient de la branche que ce qui durcit, et échoue si la branche
relâche la référence sans levée humaine. Écarté : protéger ces fichiers, ce qui aurait exigé une levée
humaine à chaque amélioration (dette en baisse, couverture en hausse). Pourquoi : améliorer doit rester
libre pour un agent, relâcher doit rester impossible sans décision humaine.
