# Scan de secrets

## Ce que ça fait

Le socle et le kit scannent l'arbre présent avec gitleaks (`just secrets` côté projet,
`just check-secrets` côté kit ; STD-040 devient mécanique au lieu de rester en prose). La
recette est dans `just check`, donc la même porte mord en local, avant push, et dans la CI du
modèle comme dans celle du kit. La sortie est toujours redactée. Sans `gitleaks` dans le PATH,
`scripts/secrets.sh` télécharge la version épinglée (8.30.1) après vérification de son SHA-256 ;
sans scanner obtenable, la recette échoue en disant quoi installer — jamais de passage silencieux.

## Preuves

| Critère | Commande | Preuve attendue |
| --- | --- | --- |
| Le kit passe le scan | `just check-secrets` | `no leaks found` |
| Un faux jeton ajouté fait échouer la porte | `just check-templates` | `ok canaries : 7 rejets` |
| Le scan est dans le check complet | `just check` | `✓ check-secrets` puis `RESULT: PASS` |

## Hors périmètre

L'historique git : le scan voit l'arbre présent, pas un secret committé puis retiré (rotation et
purge d'historique, #111). Le texte des PR et des commentaires n'est pas scanné.

## Risques connus

Un faux positif se traite par une allowlist étroite et commentée dans `.gitleaks.toml` (un chemin
de fixture anonymisée), jamais par une exclusion globale : la seule exception versionnée couvre
l'arbre fixture du canary `secret-token`, le même fichier copié ailleurs reste détecté. Un
environnement hors-ligne sans cache ni binaire échoue explicitement plutôt que de passer au vert.
