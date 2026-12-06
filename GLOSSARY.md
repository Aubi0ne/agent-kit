# Agent Kit

Outillage générique des sessions agentiques : consignes, skills, harness de workflows et templates
de projets et de homes partagés sans mélange entre contextes perso et pro.

## Language

**Kit**:
Ce dépôt générique (`agent-kit`), consommé par chaque **Home Repo** via un clone voisin taggé (ADR 0010).

**Home Repo**:
Le dépôt privé d'un contexte (perso, pro) qui consomme le **Kit** sur un tag figé, porte les règles globales et pointe vers ses **Projets** ; jamais leur code.
_Avoid_: monorepo, meta repo

**Retrofit**:
La pose du **Socle** dans un **Projet** existant : la dette existante est enregistrée, pas réécrite.

**Projet**:
Un dépôt cible listé dans la table `## Projets` du **Home Repo**, outillé par `/init-project`.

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

**Exécuteur**:
Le programme externe que l'**Adapter** appelle pour faire tourner l'agent et le code d'un **Projet** dans sa **Cage** (ADR 0019).
_Avoid_: runner de workflow, moteur

**Cage**:
L'environnement isolé et jetable où tournent l'agent et tout le code d'un **Projet** pendant une phase d'un run ; l'hôte n'en reçoit que des données.
_Avoid_: environnement lié, conteneur (la clé technique `sandbox` de `harness.json` reste)

**Matrice de délégation**:
La politique humaine de routage des modèles portée par `models.json` version 2 : catégories,
principal, fallbacks ordonnés, pièges à quota et exploration gratuite. Seules les specs de rôle et
leurs fallbacks sont lues par les workflows.

**Fallback**:
La liste ordonnée de modèles de secours d'une spec de rôle ; le premier modèle disponible remplace
le principal quand celui-ci atteint son quota (#130).

**Garde-fou**:
Une vérification mécanique qui refuse un changement, prouvée par son **Canary**.

**Canary**:
Un défaut ou une tentative de violation volontaire qu'un **Garde-fou** ou une **Cage** doit rejeter ; s'il passe, la protection est cassée.
_Avoid_: canari (dans les textes ; le code peut garder le nom existant)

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

- Un **Home Repo** consomme le **Kit** sur un tag figé et liste des **Projets** ; chacun reçoit un **Socle**.
- Un **Adapter** n'apporte que la durabilité ; le **Harness** décide.
- Un **Adapter** délègue l'exécution isolée à un **Exécuteur**, qui ouvre une **Cage** jetable par phase active.
- Un **Finding** de sévérité blocker est un **Blocker**.
