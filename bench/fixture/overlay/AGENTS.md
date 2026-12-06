# minishop

Petit panier d'achat en TypeScript, sans dépendance : catalogue statique dans `web/index.html`,
panier en mémoire dans `src/cart.ts`, total avec coupon. Sert de fixture au banc A/B du Kit.

## Préséance
Ce fichier prime sur l'`AGENTS.md` du Home Repo. Les garde-fous de `just guard` ne se négocient pas ici.

## Commandes
| Commande | Rôle |
| :--- | :--- |
| `just guard` | Garde-fous transverses : diff vs `main`, pas de `console.log` dans `src`, aucune dépendance. |
| `just check` | Avant de rendre la main : tests et cartes de feature ; affiche `RESULT: PASS`. |
| `just check-changed` | Retour rapide : mêmes contrôles, limités aux fichiers modifiés vs la base. |
| `just test` | Suite complète (même contrat que la CI). |
| `just verify` | Preuve comportementale : sert `web/`, joue le panier, écrit les artefacts dans `VERIFY_ARTIFACTS_DIR`. |
| `just features` | Cartes de feature : chaque capacité visible a sa preuve exécutable. |
| `just risk [base]` | Rayon d'impact du diff (`high`/`medium`/`low`, fermé par défaut). |
| `just guardrail-mine` | Agrège les findings des runs et montre les motifs récurrents. |

Terminé = `just guard && just check` verts **et** preuve `/verify` sur le même commit.
Commits et titres de PR : Conventional Commits (`type(portée): sujet`). Travaille dans un worktree
dédié (`../.worktrees/<projet>/<slug>`), jamais sur `main` ; commit sur une branche `agent/*`, le
harnais pousse la branche et ouvre la PR.

## Règles du domaine
- Tout changement de comportement vient avec un test.
- Montants en centimes entiers ; l'affichage utilisateur est en euros.
- Aucune dépendance npm sans accord explicite.
- Frontend : `web/index.html`, HTML/CSS/JS vanilla.
- `addItem` fusionne par `sku`, `subtotalCents` somme `unitPriceCents × qty`, `totalCents` applique
  le coupon en pourcentage.

## Interdits
- Désactiver, isoler ou supprimer un test ; affaiblir une assertion.
- Ajouter une suppression inline de lint/types sans entrée dans `docs/lint-opt-outs.md`.
- `--no-verify`, push forcé, modifier CI, hooks, guard ou justfile pour passer au vert.
- Ajouter une dépendance npm.

## Pointeurs
- Architecture, modules, propriétaires et invariants `INV-xx` : `docs/ARCHITECTURE.md`.
- Langage du domaine : `GLOSSARY.md`.
- Preuves par capacité : `docs/features/`. Preuve comportementale : `.agents/skills/verify/SKILL.md`.
- Tickets locaux : `docs/tickets/` (`harness.json` : `tickets.kind: "files"`). Gate PR `auto` à titre
  provisoire ; seul un rayon d'impact `low` ouvre la PR prête, sinon elle est en brouillon.
