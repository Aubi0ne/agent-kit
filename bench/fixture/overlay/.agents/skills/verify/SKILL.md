---
name: verify
description: Prouve qu'un changement de minishop marche en conditions réelles — sert la page statique, joue le parcours du panier par son interface publique, produit des artefacts vérifiables. Utiliser après `just guard && just check`, avant toute review ou PR, et quand un workflow demande /verify.
---

# /verify — preuve comportementale

Les tests prouvent le code ; ce skill prouve le **comportement**. Un résultat sans artefact
vérifiable est un échec.

## Entrées
- Le ticket (critères d'acceptation + section « Preuve /verify attendue »).
- `VERIFY_ARTIFACTS_DIR` : dossier des preuves, **hors du dépôt** (défaut `/tmp/verify`).
  N'écris rien dans le worktree : un arbre sale fait échouer le workflow.

## 0. Plan boîte noire (avant toute sonde)
Lire **uniquement** le ticket, `docs/features/` et ce skill — pas `src/`, pas `git diff` : on prouve
ce que l'utilisateur observe, pas ce que le code dit faire. Écrire `$VERIFY_ARTIFACTS_DIR/plan.md` :
pour chaque critère `AC-n` (identifiant cité), le cas nominal, au moins un cas limite ou d'erreur, et
comment l'observer depuis l'extérieur. Le harnais refuse une preuve sans `plan.md` couvrant chaque
`AC-n` du ticket.

## 1. Démarrer
`just verify` fait tout : il sert `web/`, attend le signal de disponibilité, joue le scénario du
panier, écrit les artefacts dans `$VERIFY_ARTIFACTS_DIR` et arrête le serveur par un trap. Le lancer
avec le dossier de preuves du run :

```sh
VERIFY_ARTIFACTS_DIR="$VERIFY_ARTIFACTS_DIR" just verify
```

Le log doit finir par `VERIFY: PASS`. Pour un diagnostic manuel, le serveur se lance avec
`python3 -m http.server 4173 --bind 127.0.0.1 --directory web` et s'arrête à la fin.

## 2. Jouer le scénario réel
1. `curl -fsS http://127.0.0.1:4173/` : la page contient les trois produits (thé, café, chocolat)
   et le total initial `0,00 €`.
2. Panier : ajouter deux thés (4,50 € l'unité) donne un sous-total de 900 centimes ; un coupon de
   10 % donne un total de 810 centimes. Vérifier aussi un cas limite du ticket (coupon 0, panier
   vide, quantité multiple).
3. Si le ticket touche l'UI, piloter les boutons « Ajouter » dans un navigateur et vérifier le total
   affiché au format français (`4,50 €`).

## 3. Preuve attendue
- `$VERIFY_ARTIFACTS_DIR/plan.md` : un cas par `AC-n`.
- `$VERIFY_ARTIFACTS_DIR/http.html` : page servie par `just verify`.
- `$VERIFY_ARTIFACTS_DIR/scenario.log` : assertions du panier (fusion, sous-total, total, panier vide).
- `$VERIFY_ARTIFACTS_DIR/scenario.mjs` : script public rejoué par `just verify`.
- `$VERIFY_ARTIFACTS_DIR/server.log` : log du serveur statique.
- Captures `<écran>-<thème>.png` pour toute UI touchée.

## 4. Critères d'échec (n'importe lequel suffit)
- `just verify` échoue, ou son log ne finit pas par `VERIFY: PASS`.
- Un critère d'acceptation n'est pas observé, ou une erreur apparaît dans les logs.
- Un artefact listé au §3 manque ou est vide, ou `plan.md` ne couvre pas chaque `AC-n`.
- Le total affiché n'est pas au format français attendu, ou une dépendance nouvelle apparaît.

## 5. Arrêter et rendre compte
`just verify` arrête le serveur ; pour un lancement manuel, le tuer. Rendre :
`{ passed: boolean, proofSummary: string, artifacts: string[] }` — `proofSummary` cite ce qui a
été observé (pas ce qui était attendu) ; `artifacts` = chemins absolus existants, `plan.md` compris.
