# Home Repo

Point d'entrée unique des sessions agentiques : consignes, skills, harness de workflows et template
de projet partagés par tous les dépôts d'une personne ou d'une équipe.

## Language

**Home Repo**:
Le dépôt central qui porte l'universel et pointe vers les **Projets** ; jamais leur code.
_Avoid_: monorepo, meta repo

**Kit**:
Tout le **Home Repo** sauf ce qui est propre à une **Instance** ; il évolue par `just kit-update`.

**Instance**:
Un **Home Repo** adopté par une personne, une équipe ou une entreprise ; ce qui lui est propre vit dans `INSTANCE.md`.

**Retrofit**:
La pose du **Socle** dans un **Projet** existant : la dette existante est enregistrée, pas réécrite.

**Projet**:
Un dépôt cible listé dans la table `## Projets`, outillé par `/init-project`.

**Socle**:
Le contenu de `templates/project-base/` une fois posé et spécialisé dans un **Projet**.
_Avoid_: boilerplate, scaffold

**Profil**:
Un dossier de `templates/stacks/` qui fournit, au-dessus du **Socle**, les recettes, configs et canaries d'une stack.
_Avoid_: preset, flavor

**Ratchet**:
Une vérification dont la référence ne fait que se durcir (dette qui baisse, couverture qui monte), lue sur la branche de base.

**Promotion**:
Le déploiement dans l'environnement suivant d'un artefact déjà vérifié dans le précédent, sans le reconstruire.

**Harness**:
Le code déterministe de `harness/` qui calcule chaque verdict d'un workflow, sans moteur.
_Avoid_: framework, orchestrator

**Adapter**:
Le code qui branche le **Harness** sur un moteur de workflows durable précis (ex. T3 Code).
_Avoid_: plugin, connector

**Garde-fou**:
Une vérification mécanique qui refuse un changement, prouvée par son **Canary**.

**Canary**:
Un défaut volontaire qu'un **Garde-fou** doit rejeter ; s'il passe, le garde-fou est cassé.

**Levée humaine**:
La décision d'un humain d'accepter un changement qu'un **Garde-fou** levable refuse (`ALLOW_GUARD_CHANGES=1`).
_Avoid_: bypass

**Preuve**:
Le résultat typé de `/verify` sur un commit précis, avec des artefacts qui existent.

**Finding**:
Un problème relevé en review, qui cite une règle (`STD-xxx`, règle locale, `INV-xx`) ou un critère `AC-n`.

**Blocker**:
Un **Finding** qui bloque la PR et relance la boucle de correction.
_Avoid_: showstopper

**Ticket prêt**:
Un ticket dont chaque critère `AC-n` est observable et dont la **Preuve** attendue est écrite.

## Relationships

- Le **Home Repo** liste des **Projets** ; chacun reçoit un **Socle**.
- Un **Adapter** n'apporte que la durabilité ; le **Harness** décide.
- Un **Finding** de sévérité blocker est un **Blocker**.
