# Scan de secrets

## Ce que ça fait

Le socle et le kit scannent avec gitleaks (`just secrets` côté projet, `just check-secrets` côté
kit ; STD-040 devient mécanique au lieu de rester en prose) en deux passes : les fichiers qui
peuvent être committés — suivis et non suivis non ignorés par git — et les commits de la branche
depuis la base (`merge-base..HEAD`, jamais l'historique antérieur), pour attraper aussi un secret
committé puis retiré de l'arbre. La recette est dans `just check` et au pre-commit du socle, donc
la même porte mord en local, avant commit, avant push, et dans la CI du modèle comme dans celle
du kit. La sortie est toujours redactée, et les contournements inline du scanner sont désactivés
(`.gitleaks.toml` est protégé par le guard : l'allonger exige la levée humaine). Le scanner est
épinglé : `GITLEAKS_BIN`, un gitleaks du PATH à la version exacte (8.30.1), ou un téléchargement
vérifié par SHA-256 (miroir interne `GITLEAKS_DOWNLOAD_URL`) ; introuvable, la recette sort en 69
(panne d'environnement, ADR 0023) — jamais un faux vert, jamais confondu avec un secret trouvé.
La configuration est celle du socle (`templates/project-base/.gitleaks.toml`), réutilisée par le kit.

## Preuves

| Critère | Commande | Preuve attendue |
| --- | --- | --- |
| Le kit passe le scan | `just check-secrets` | `no leaks found` |
| Un faux jeton ajouté fait échouer la porte | `just check-templates` | `canaries : 7 rejets` |
| Un `.env` gitignoré ne fait pas échouer le local | `just check-templates` | `gitignoré n'est pas scanné` |
| Un jeton hors fixture est vu, redacté, avec le message d'action | `just check-templates` | `jeton jamais en clair dans la sortie` |
| Un secret committé puis retiré dans la branche est vu | `just check-templates` | `secret committé puis retiré dans la branche est vu` |
| Le scan est dans le check complet | `just check` | `✓ check-secrets` puis `RESULT: PASS` |

## Hors périmètre

L'historique antérieur à la base : le scan couvre l'arbre versionnable présent et les commits de
la branche depuis `merge-base`, pas un secret ancien déjà purgé de la base (rotation et purge
d'historique existant, #111). Un fichier gitignoré (`.env` local) n'est pas scanné tant qu'il ne
peut pas être committé ; committé, il entre dans le périmètre et mord. Le texte des PR et des
commentaires n'est pas scanné.

## Risques connus

Un faux positif se traite par une allowlist étroite et commentée dans `.gitleaks.toml` (un chemin
de fixture anonymisée), jamais par une exclusion globale : la seule exception versionnée couvre
l'arbre fixture du canary `secret-token`, le même fichier copié ailleurs reste détecté. Les fichiers
de plus de 5 Mo sont ignorés par le scanner. En Cage, `gitleaks` est un prérequis dur de l'image
(le gate tourne sans réseau : aucun téléchargement ni miroir n'y est joignable) ; sur un runner
d'entreprise sans accès GitHub, préinstaller le binaire (`GITLEAKS_BIN`) ou pointer
`GITLEAKS_DOWNLOAD_URL` vers un miroir. Sous Windows, pas de téléchargement automatique : un
`gitleaks` dans le PATH (version épinglée) ou `GITLEAKS_BIN` est requis. Le canary contient un
faux jeton au format GitHub exact : une forge avec protection anti-push de secrets activée peut
rejeter le push initial du socle côté serveur — allowlister ce chemin fixture côté forge, ou
présenter le canary comme la fixture qu'il est avant le premier push.
