# Revue de design sur captures

## Ce que ça fait

Quand `harness.json` déclare `shots.kind: "recipe"` avec `shots.uiPaths` et que le diff d'un ticket
touche un de ces globs, `ticket-to-pr` lance la recette `shots` **dans la Cage** (ADR 0019), récolte
les PNG puis un relecteur frais et en lecture seule les compare au `DESIGN.md` du projet, aux
fichiers `tokens.*` et à la grille `design-review.md`. Le profil `ts-web` pose un squelette
`DESIGN.md` à `[TODO: CUSTOMIZE]`, la grille `DR-n` (`docs/agents/design-review.md`), la recette
`just shots` déterministe (PNG clair/sombre dans `$SHOTS_DIR`), un `harness.json` minimal déclarant
`shots` + `shots.uiPaths`, `docs/design/tokens.css` en `[TODO: CUSTOMIZE]` gardé par le contrôle
hors-tokens de `just lint` (canari) et l'index `src/ui/README.md` des composants partagés
(`src/ui/` est accepté par les frontières à côté de `src/modules/`) ; `/init-project` les spécialise.
Sur un projet `ts-web` **neuf**, `/init-project` propose en outre — optionnel, après composition
et avant de trancher `DESIGN.md` — 2 à 3 directions visuelles jetables (`prototype/UI.md`)
construites par Claude Opus, chacune capturée par `just shots` ; l'humain choisit, la direction
retenue remplit `DESIGN.md` et `tokens.css` (marqueurs retirés), les variantes partent sur une
branche jetable avec pointeur dans le ticket ou la spec, et l'étape sautée ne laisse aucun effet
de bord. En `--retrofit`, rien ne change ; `/new-project` ne porte qu'un pointeur vers cette
étape (l'app n'existe pas encore en phase `cadre`).
Il ne reçoit jamais
les findings de la review de code (pas d'ancrage) et n'écrit rien : ses findings `DR-n` entrent dans
le registre avec l'axe `design`, un blocker empêche la PR, sa citation est vérifiée contre la ligne
de la grille au SHA relu, et les corrections passent par `review-fix` puis une nouvelle capture.
Sur une carte à référence visuelle, la preuve `/verify` utilise le rôle `verify-ui` (repli
`review`) au lieu de `verify` ; le recouvrement borné avec
`design-review` est décrit dans [Vérification UI](verify-ui.md) et `docs/agents/runs.md`.
Sans `shots`, sans chemin UI touché, sans `DESIGN.md`/grille ou hors Cage, la passe est sautée avec
une raison dans le journal. Avec `shots.publish: "pr-attach"`,
les captures du commit livré sont jointes à la PR GitHub (`gh pr create --attach`) ou téléversées sur
GitLab (`projects/:id/uploads`), avec repli texte si l'upload échoue ; aucune capture n'est commitée.
En amont, quand `docs/design/DESIGN.md` est présent à la résolution, le brief `implement` rappelle de
le lire (tokens et index des composants s'ils existent), de n'utiliser que des tokens, de réutiliser
un composant existant avant d'en créer un (`DR-4`) et de couvrir chargement, vide, erreur et succès
(`UI-09`) ; sans `DESIGN.md`, le brief est inchangé, et l'implémenteur (texte seul) ne lance jamais
la recette `shots` ni ne juge de captures. Le template `project-base` pointe en une ligne vers
`DESIGN.md`, `tokens.css`, l'index `src/ui/` et la grille, seulement pour les profils qui posent
`DESIGN.md` (ex. `ts-web`).

## Preuves

| Critère | Commande | Preuve attendue |
| --- | --- | --- |
| `shots.uiPaths` optionnel, glob sans fichier averti, `pr-attach` accepté | `just check-core` | `ok` sur « shots.uiPaths : optionnel… » |
| Déclenchement sur diff UI, saut journalisé (non-UI, docs manquantes), relance après `review-fix`, axe `design` et blocker résolu | `just check-core` | `ok` sur « workflow ticket-to-pr : le générateur… » |
| Registre : axe `design`, `DR-n` citable, blocker qui bloque puis se résout | `just check-core` | `ok` sur « review design : axe design… » |
| Brief sans findings de code, captures + DESIGN + tokens + grille | `just check-core` | `ok` sur « briefs : le relecteur de design… » |
| Brief `implement` avec/sans `DESIGN.md` (rappel tokens, `DR-4`, `UI-09` ; jamais `shots`), champ `hasDesign` conservé par le schéma | `just check-core` | `ok` sur « briefs : implement rappelle le contrat de design… » et « schéma T3 : Resolved conserve… » |
| Pointeur design en une ligne du template (ts-web et retrofit seulement, sans fuite hors ts-web) | `./tests/ui-rules.test.sh` | `ok` sur « pointeur design… » |
| Brief de design nourri comme les autres (commentaires bornés du ticket, `authorNote` au round 2) | `just check-core` | `ok` sur « designReview reçoit ticketForBrief » |
| Recouvrement borné avec `verify-ui` sur un ticket UI | `just check-core` | `ok` sur « workflow ticket-to-pr : le générateur… » et « prBody et modèles : verify-ui nommé… » |
| `--attach` GitHub, retombée texte, upload GitLab et repli | `just check-core` | `ok` sur les tests « forge GitHub : shots.publish pr-attach… » et « forge GitLab : shots.publish pr-attach… » |
| Recette `shots` par l'Exécuteur, PNG récoltés | `just check-core` | `ok` sur « cage : shots et diff UI… » |
| Squelette `DESIGN.md` et grille `DR-n` du template `ts-web` : budgets, IDs, pose en retrofit | `./tests/profiles.test.sh` | `ok` sur « contrat de design… » |
| Projet `ts-web` composé : recette `shots` + `harness.json` (`shots`, `uiPaths`) cohérent (`check-contract` sans warning `uiPaths`), `tokens.css` en `[TODO: CUSTOMIZE]`, contrôle hors-tokens rouge/vert, index `src/ui/`, pointeur en une ligne, pose en retrofit sans fuite hors `ts-web` | `./tests/ui-rules.test.sh` | `ok` sur « recette shots… », « harness.json ts-web… », « tokens.css… », « contrôle hors-tokens… », « src/ui/… » |
| `just shots` du projet composé produit les PNG clair et sombre, `just check` vert (canaries `hardcoded-token-*` — couleur nommée, hex, CSS, rayon, espacement — et `ui-boundary` compris) | `./tests/stacks.test.sh ts-web` | `ok` sur « just shots : PNG clair et sombre… » et « stack ts-web : tous les cas passent » |
| Étape direction visuelle d'`/init-project` (`ts-web` neuf, optionnelle, prototypes capturés avant `DESIGN.md`, choix humain, branche jetable, saut sans effet de bord, retrofit inchangé) et pointeur de `/new-project` | `just check-guardrails` | `pass` sur « init-project ts-web neuf : étape optionnelle… (#300) » |
| Version du workflow alignée | `just check-workflows` | `ok` sur `ticket-to-pr.ts` |
| Le kit reste vert | `just check` | `RESULT: PASS` |

## Hors périmètre

La migration du squelette et de la grille vers les projets existants (`compose.sh` n'écrase rien ;
tickets de suivi), le diff de pixels (ADR 0004 du template `ts-web`), la migration de
`maisonnee/harness.json` vers `"pr-attach"` (ticket de suivi) et le run T3 réel de bout en bout
(après merge : `just sync-workflows`, redémarrage T3). Modifier le skill vendorisé `prototype`
et choisir la direction à la place de l'humain sont hors périmètre (#300).

## Risques connus

La recette `shots` dépend de l'image de Cage du Home (Playwright, serveur applicatif). Un échec de
capture ne bloque pas le run : la passe est sautée et journalisée, donc une preuve visuelle absente
reste visible seulement dans le journal. Les captures ne sont publiées que si elles portent sur le
commit livré ; un HEAD déplacé après la review les écarte de la PR. Le déroulé Opus des directions
(#300) est interactif (session Claude Code sur l'hôte) : aucun test automatisé ne génère les
variantes ni ne choisit ; la preuve mécanisée est le test de contenu du skill et la composition
fixture neuf/retrofit (`./tests/ui-rules.test.sh`).
