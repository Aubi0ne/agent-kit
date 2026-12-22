# Profil `ts-web` — UI, contrat de design et direction visuelle

Lis ce fichier quand `STACK` vaut `ts-web` (y compris le dossier front `web/` d'un projet full-stack Python + React), avant la spécialisation de `SKILL.md` §3.

- Profil `ts-web` : `docs/agents/ui-rules.md` (`UI-nn`, autorité + preuve + pièges) est posé par
  `compose.sh` ; le pointeur d'une ligne dans `## Pointeurs` suit le même mécanisme de bloc
  conditionnel que la livraison. Si `AGENTS.md` est en `CONFLIT` (retrofit), ajouter cette ligne au
  `## Pointeurs` existant. Pas de skill UI/UX : `scripts/link-skills.sh` chargerait sa description
  dans toutes les sessions, backend compris.
- Profil `ts-web`, contrat de design : `docs/design/DESIGN.md` (squelette, questions
  `[TODO: CUSTOMIZE]`) et `docs/agents/design-review.md` (grille `DR-n`) sont posés en neuf et en
  `--retrofit`. Trancher chaque question du `DESIGN.md` avec l'humain et retirer les marqueurs ; le
  fichier de tokens exécutable du projet reste la source unique des valeurs (aucun YAML dans
  `DESIGN.md`). Le profil pose aussi `docs/design/tokens.css` (valeurs `[TODO: CUSTOMIZE]` à
  remplacer avec l'humain ; `just lint` refuse couleur, rayon et espacement littéraux hors
  tokens, canaris `hardcoded-token-*`), l'index `src/ui/README.md` des composants partagés
  (`DR-4`) et un `harness.json` minimal déclarant `shots` (recette `shots`, `uiPaths` UI) à
  spécialiser ci-dessous, jamais à repasser à `none` sans décision. En `--retrofit`, un
  `DESIGN.md` ou une grille déjà présents restent en `CONFLIT`, à fusionner sans écraser.
- Profil `ts-web` **neuf**, direction visuelle optionnelle (avant `DESIGN.md`) : après la
  composition (`SKILL.md` §2) et avant de trancher les questions du `DESIGN.md` ci-dessus, proposer à
  l'humain — jamais imposer — de voir la direction en vrai plutôt qu'au seul questionnaire :
  2 à 3 directions visuelles jetables, construites par **Claude Opus** dans son harnais natif
  (Claude Code, en session interactive sur l'hôte, hors Cage ; décision du 2026-12-10), selon
  la branche UI du skill `prototype` (`prototype/UI.md`, vendorisé, pas modifié) : variantes
  structurellement différentes sur une route jetable de l'app composée (`?variant=`, barre
  masquée en production), avec les composants `src/ui/` du projet, en lecture seule ou sur
  stubs. Capturer **chaque** direction par la recette `shots` du projet (`just shots`, clair et
  sombre, viewport déclaré) et présenter les captures à l'humain. **Choisir est son choix
  (choix humain) : ne jamais choisir à sa place** — consigner la variante retenue et pourquoi.
  La direction retenue tranche alors les questions visuelles du `DESIGN.md` (aperçu, couleur,
  typographie, mise en page, surfaces) : remplir `DESIGN.md` et les valeurs de
  `docs/design/tokens.css`, retirer les `[TODO: CUSTOMIZE]` tranchés des deux fichiers (les
  tokens restent la source unique des valeurs) ; les questions non visuelles restantes se
  tranchent au questionnaire ci-dessus. Le code des variantes et le switcher partent sur une
  **branche jetable** (ex. `prototype/directions-visuelles`), jamais sur la branche principale :
  un pointeur (branche, variante retenue, captures) est consigné dans le ticket ou la spec
  (`docs/specs/`) ; la branche principale ne garde que `DESIGN.md` et `tokens.css` remplis — le
  gagnant n'est fondu dans l'app réelle, le cas échéant, que réécrit proprement
  (`prototype/UI.md` §6), jamais promu tel quel. Si l'humain refuse ou préfère s'en tenir au
  questionnaire, l'étape est **sautée sans effet de bord** (ni branche, ni capture, ni fichier) : on
  suit le questionnaire du point précédent, et la sortie de `SKILL.md` §3 reste la même (aucun
  `[TODO: CUSTOMIZE]`). En `--retrofit`, cette étape n'est ni proposée ni exécutée :
  **rien ne change** (contrat de design traité au point 6 de `retrofit.md`).
