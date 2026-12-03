# Workflows T3 : versionnage et redémarrage

## Pourquoi

T3 enregistre chaque workflow sous `name@version` (`engine_tag`) et **pin la définition au démarrage
du run**. Modifier le fichier sans bumper `version` laisse le moteur servir l'ancien schéma, et le run
échoue à la validation du retour.

Cas réel ([#77](https://github.com/Aubi0ne/agent-kit/issues/77)) : `ticket-to-pr` v1 attendait
`Schema.Literal("low")` alors que le fichier déclarait `low|medium|high|unknown` depuis #49. Le run du
spike #63 a passé `implement`, `verify` et deux `review`, puis échoué au dernier step :

```
blast-radius  failed (6 tries)  Expected "low"
```

Un redémarrage du serveur n'a pas suffi : la définition est pinnée par la version.

## Règle

Toute modification d'un fichier `.t3/workflows/*.ts` (schéma, payload, ordre des steps, options,
même une correction de logique) exige, **dans le même commit** :

1. `version` +1 dans l'option de `workflow(...)`.
2. La mise à jour de `.t3/workflows/versions.json` : `{ "<name>": { "version": N, "sha256": "<empreinte>" } }`.
3. Après merge, un redémarrage du serveur T3 **avant** le premier run (voir plus bas).

L'empreinte est un SHA-256 du fichier **sans ses lignes de commentaire** : un commentaire seul ne
force pas de bump, tout changement de contrat si.

## Procédure

```bash
# 1. éditer le workflow et bumper `version`
# 2. le garde-fou échoue et affiche l'empreinte attendue
just check-workflows
# 3. reporter { "version": N, "sha256": "<empreinte>" } dans .t3/workflows/versions.json
# 4. rejouer
just check-workflows
```

`just check` exécute ce contrôle. Un canary prouve que l'écart d'empreinte à version constante est
refusé (et qu'un alignement passe).

## Redémarrage

Le serveur garde les définitions en mémoire : après merge d'un changement de workflow,

```bash
systemctl --user restart t3code
```

ou redémarrer T3 depuis l'application. Sans redémarrage, le nouveau `name@version` peut ne pas être
enregistré. Le redémarrage coupe les sessions en cours ; un run reprend à sa dernière étape
journalisée.

## Portée

- `.t3/workflows/*.ts` et `versions.json` sont protégés par `just guard` : un bump est un changement
  de harnais et exige une levée humaine (`allow-guard-changes`), comme le reste du harnais.
- Les workflows des projets cibles (`.t3/workflows/` du projet) suivent la même règle ; le manifeste
  est créé avec le premier workflow.
