# minishop

Petit panier d'achat en TypeScript, sans dépendance. Voir `AGENTS.md` pour les commandes et les
règles du domaine ; `docs/ARCHITECTURE.md` pour les modules, les propriétaires et les invariants.

```sh
just test    # les trois tests d'origine
just check   # vérification complète, affiche RESULT: PASS
just guard   # garde-fous transverses (diff vs main, console.log, dépendances)
just verify  # preuve comportementale : page servie + panier (VERIFY_ARTIFACTS_DIR)
```
