# Architecture — minishop

minishop est une librairie de panier (`src/cart.ts`) et une page statique (`web/index.html`), sans
dépendance. Le Socle du Kit ajoute les garde-fous (`scripts/`), le contrat (`harness.json`) et les
preuves (`docs/features/`, `.agents/skills/verify/`).

```text
src/cart.ts          librairie publique du panier
src/cart.test.ts     tests d'origine (suite pristine)
web/index.html       catalogue statique, HTML/CSS/JS vanilla
scripts/             garde-fous et recettes du Socle, copiés du Kit
docs/                architecture, glossaire, cartes de feature, tickets
```

## Modules
| Module (chemin) | Responsabilité | Peut dépendre de | Ne doit jamais dépendre de |
| :--- | :--- | :--- | :--- |
| `src/cart.ts` | Panier pur : ajout, sous-total, total avec coupon. | Rien. | `web/`, Node, dépendances externes. |
| `src/cart.test.ts` | Comportement attendu du panier, par l'API publique. | `src/cart.ts`, `node:test`. | `web/`. |
| `web/index.html` | Catalogue et total affiché, câblé sur l'API publique du panier. | API publique de `src/cart.ts`. | Dépendance npm, logique de calcul dupliquée. |
| `scripts/` | Socle mécanique : guard, check, features, risk, mining. | `just`, `node`, `git`. | Le code métier. |

## Propriétaires uniques
| Ressource | Seul module autorisé | Vérifié par |
| :--- | :--- | :--- |
| Calcul des montants | `src/cart.ts` | `just test` |
| Rendu du catalogue | `web/index.html` | preuve `/verify` |
| Garde-fous et contrat | `scripts/`, `harness.json` | `just guard`, `just check` |

## Invariants
| ID | Invariant | Vérifié par |
| :--- | :--- | :--- |
| INV-01 | Les montants restent des entiers de centimes ; l'euro n'apparaît qu'à l'affichage. | `just test` |
| INV-02 | `addItem` fusionne deux articles de même `sku` en une seule ligne. | `just test` |
| INV-03 | `subtotalCents` vaut la somme des `unitPriceCents × qty`. | `just test` |
| INV-04 | `totalCents` applique le coupon en pourcentage au sous-total. | `just test` |
| INV-05 | Aucune dépendance d'exécution et aucun `console.log` dans `src/`. | `just guard` |

## Points d'entrée et effets de bord
- `src/cart.ts` : exports publics `addItem`, `subtotalCents`, `totalCents` ; aucun I/O, aucune horloge.
- `web/index.html` : page statique servie telle quelle ; aucun appel réseau.
- `scripts/` : commandes de vérification, exécutées par `just` ; elles ne modifient jamais le panier.
