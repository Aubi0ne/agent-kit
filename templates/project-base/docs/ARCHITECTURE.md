# Architecture — Feature Map

Le **contrat d'architecture pour les agents** (5 règles, mécanisation, dette) est dans
`docs/architecture-contract.md`.

[TODO: CUSTOMIZE] Arborescence réelle (2 niveaux, générée puis annotée) :

```text
[TODO: CUSTOMIZE]
```

## Modules
| Module (chemin) | Responsabilité | Peut dépendre de | Ne doit jamais dépendre de |
| :--- | :--- | :--- | :--- |
| [TODO: CUSTOMIZE] | | | |

Un module = des fichiers d'entrée publics à sa racine, des internes privés (`lib/`, `tests/`), aucun
fichier qui ne fait que ré-exporter. Les frontières sont vérifiées par `just lint` (ADR 0001).

## Propriétaires uniques
Chaque global ou lib sensible a un seul module propriétaire : la remplacer touche un seul endroit.

| Ressource | Seul module autorisé | Vérifié par |
| :--- | :--- | :--- |
| Variables d'environnement | [TODO: CUSTOMIZE] `config` | [TODO: CUSTOMIZE] |
| Horloge, aléa | [TODO: CUSTOMIZE] | |
| Base de données / SQL | [TODO: CUSTOMIZE] `storage` | |
| Lib UI / composants tiers | [TODO: CUSTOMIZE] `design-system` | |

## Invariants
Chaque invariant est numéroté (`INV-01`…), citable en review, et dit comment il est vérifié.

| ID | Invariant | Vérifié par |
| :--- | :--- | :--- |
| INV-01 | [TODO: CUSTOMIZE] | [TODO: CUSTOMIZE] (test, lint, type, revue) |

## Points d'entrée et effets de bord
[TODO: CUSTOMIZE] Où entrent les requêtes/commandes, où vivent les I/O (DB, réseau, horloge, fichiers).
