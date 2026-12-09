# Credits

La grille de `modernize` (établir l'intention, regarder ce qui a changé autour, verdict
MODERNISER / REFAIRE / FERMER, rebase comparé par `git range-diff`, rapport court) vient de
[`t3dotgg/tstack`](https://github.com/t3dotgg/tstack), skill
[`skills/modernize/SKILL.md`](https://github.com/t3dotgg/tstack/blob/680a65b151827c0844366a1aa03ef419d977dacf/skills/modernize/SKILL.md),
commit `680a65b151827c0844366a1aa03ef419d977dacf` (2026-12-04), auteur Theo Browne, sous licence
MIT ([.agents/licenses/tstack-skills.txt](../../licenses/tstack-skills.txt)).

Adaptations pour ce kit : verdicts en français, `--force-with-lease` ancré sur le SHA observé,
arrêt du push après le début d'une relecture humaine, rapport borné à quinze secondes, et
suppression de la dépendance à `leaving-pr-comments` (aucun commentaire de PR n'est posté sans
demande).
