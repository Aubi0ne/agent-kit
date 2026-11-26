# Instance

Ce qui est propre à cette instance du Home Repo (perso, équipe, entreprise). Ce fichier n'est jamais
écrasé par une mise à jour du kit (`just kit-update`, fusion `merge=ours`) : le modifier dès
l'adoption (`just adopt`). Il complète `AGENTS.md` et prime sur lui ; l'`AGENTS.md` local d'un
projet prime sur les deux.

## Règles de l'instance
Aucune pour l'instant. Exemples : fournisseurs d'IA et modèles autorisés, données interdites dans les
prompts, forge et registres internes, conventions d'équipe, contacts sécurité.

## Projets
Pointeurs texte (pas de submodules), une ligne par dépôt, ajoutée par `/init-project`. Colonnes
fixes, lues par les workflows. Chemin relatif au Home Repo (ou absolu, ou `~/…`) ; Remote `—` si
aucun ; Statut `actif` | `en pause` | `archivé` (`weekly-retro` ne lit que `actif`).

| Nom | Chemin | Remote | Base | Statut |
| :--- | :--- | :--- | :--- | :--- |
| home-repo | `.` | https://github.com/Aubi0ne/home-repo.git | main | actif |
| maisonnee | `../maisonnee` | https://github.com/Aubi0ne/maisonnee.git | main | actif |
