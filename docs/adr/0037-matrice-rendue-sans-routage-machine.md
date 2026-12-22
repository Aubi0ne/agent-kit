# La matrice rendue ne recopie plus le routage des workflows

**Date :** 2026-12-22

Amende l'ADR 0018, qui faisait rendre par `just models` la table des rôles et les surcharges par
projet dans `global/AGENTS.md`. Ce fichier est lu au début de chaque session, sur tous les harnais,
alors que seul le harness utilise ces rôles, et il les lit dans `models.json`. La copie coûtait du
contexte à chaque session sans changer le comportement d'un agent.

Le rendu garde ce qui sert à déléguer : catégories, secours, notes, modèles à éviter et modèles
gratuits. Il renvoie vers `models.json` pour les rôles. Schéma, résolution et validation sont inchangés.

Considered Options :
- **Rendre la table dans un second fichier** : écarté, une copie de plus à garder synchronisée.
- **Garder la table** : écarté, voir ci-dessus.

Consequences : le modèle d'un rôle se lit dans `models.json`, plus dans `global/AGENTS.md`. Un Home
qui monte de version doit relancer `just models`, sinon `just check-models` signale une dérive.
Porte réversible.
