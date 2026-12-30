# Décisions d'architecture

Index généré par `just adr-index` ; ne pas éditer à la main.

La date vient de l'en-tête de l'ADR (`**Date :** AAAA-MM-JJ`, ou une ligne `Statut` datée) ;
à défaut, de la date déjà inscrite dans cet index. Aucun repli muet : un ADR sans date échoue.

| N° | Titre | Statut | Date |
| :--- | :--- | :--- | :--- |
| 0001 | [Harness indépendant du moteur, adapters fins](0001-harness-independant-du-moteur.md) | — | 2026-11-26 |
| 0002 | [Garde-fous en shell, levée humaine graduée](0002-garde-fous-shell-et-levee-humaine.md) | — | 2026-11-26 |
| 0003 | [Skills tiers vendorisés à un commit précis](0003-skills-tiers-vendorises.md) | — | 2026-11-26 |
| 0004 | [Ratchets lus sur la branche de base](0004-ratchets-lus-sur-la-base.md) | — | 2026-11-26 |
| 0005 | [Kit et instance dans un même dépôt](0005-kit-et-instance.md) | — | 2026-11-26 |
| 0006 | [Brownfield : tout contrôle global a son ratchet](0006-brownfield-tout-controle-a-son-ratchet.md) | — | 2026-11-26 |
| 0007 | [Le socle livre par tronc, artefact unique et promotion](0007-livraison-trunk-artefact-unique.md) | — | 2026-11-26 |
| 0008 | [Indépendance de la forge : git et just au cœur, la forge en couche](0008-independance-de-la-forge.md) | — | 2026-11-26 |
| 0009 | [Contrats d'adapter dans l'adapter, kit agnostique](0009-contrats-d-adapter-dans-l-adapter.md) | — | 2026-11-27 |
| 0010 | [Kit générique et homes séparés](0010-kit-et-homes-separes.md) | — | 2026-11-28 |
| 0011 | [Profils de stack par héritage : ts-web étend ts](0011-profils-par-heritage.md) | — | 2026-11-28 |
| 0012 | [Gate PR réglable par projet : `pr.gate` dans harness.json](0012-gate-pr-reglable.md) | — | 2026-11-29 |
| 0013 | [Livraison externe : option du socle, pas un fork](0013-livraison-externe.md) | — | 2026-11-30 |
| 0014 | [Routage des modèles de workflows dans `$AGENT_HOME/models.json`](0014-routage-modeles-workflows.md) | — | 2026-12-02 |
| 0015 | [Le socle encode le contrat d'architecture, les preuves par capacité et la montée des guardrails](0015-contrat-architecture-preuves-guardrails.md) | accepted | 2026-12-02 |
| 0016 | [Rayon d'impact fermé par défaut et branché au gate PR](0016-rayon-impact-ferme-et-gate-pr.md) | accepted | 2026-12-02 |
| 0017 | [Mutation testing incrémental sur le diff, avec un plancher qui ne baisse jamais](0017-mutation-testing-incremental.md) | accepted | 2026-12-02 |
| 0018 | [Une seule matrice de modèles, dans `models.json` version 2](0018-matrice-modeles-unique.md) | accepted | 2026-12-07 |
| 0019 | [Runs autonomes : T3 orchestre, Sandcastle exécute chaque run dans sa cage](0019-runs-autonomes-t3-orchestre-sandcastle-execute.md) | accepted | 2026-12-06 |
| 0020 | [PR d'abord : en `pr.gate: auto`, le run ne pose plus de question](0020-pr-d-abord-aucune-question-en-pr-gate-auto.md) | accepted | 2026-12-06 |
| 0021 | [/verify : `just verify` par la machine, verdict typé de l'agent](0021-verify-socle-machine-et-verdict-type.md) | accepted | 2026-12-07 |
| 0022 | [Le fallback de `models.json` s'arme à l'exécution (#166)](0022-fallback-quota-a-l-execution.md) | accepted | 2026-12-09 |
| 0023 | [/verify : un code de sortie réservé pour une panne d'environnement](0023-verify-code-sortie-environnement.md) | accepted | 2026-12-07 |
| 0024 | [Workflows T3 servis depuis un snapshot immuable](0024-workflows-servis-depuis-un-snapshot-immuable.md) | — | 2026-12-08 |
| 0025 | [Un run n'attend jamais un humain : il finit, l'état suivant déclenche un nouveau run](0025-un-run-n-attend-jamais-l-humain.md) | accepted | 2026-12-09 |
| 0026 | [Catalogue T3 hors-ligne pour valider `models.json`](0026-catalogue-t3-hors-ligne.md) | accepted | 2026-12-09 |
| 0027 | [Une merge queue pour `main` : la file gère le retard, le merge reste humain](0027-merge-queue-pour-main.md) | accepted | 2026-12-10 |
| 0028 | [La file de merge lit ses contrôles légers dans `pr-meta.yml`](0028-file-de-merge-controles-legers-dans-pr-meta.md) | accepted | 2026-12-10 |
| 0029 | [Un refresh mécanique des branches en retard : la fusion de la base est un geste du harness](0029-refresh-mecanique-des-branches-en-retard.md) | accepted | 2026-12-10 |
| 0030 | [zod 4 (API classique) pour les profils `ts` et `ts-web`](0030-zod-4-api-classique-pour-ts.md) | accepted | 2026-12-10 |
| 0031 | [pydantic v2 pour le profil `python`](0031-pydantic-v2-schemas-python.md) | accepted | 2026-12-11 |
| 0032 | [Ratchet quotidien : une entrée de dette résorbée par jour, une petite PR](0032-ratchet-quotidien-une-entree-de-dette-par-jour.md) | — | 2026-12-12 |
| 0033 | [Syntaxe TypeScript effaçable uniquement (`erasableSyntaxOnly`) dans les profils TS](0033-ts-erasable-syntax-only.md) | accepted | 2026-12-12 |
| 0034 | [Starlight remplace docsify pour le site de documentation](0034-starlight-remplace-docsify-pour-le-site-de-documentation.md) | accepted | 2026-12-12 |
| 0035 | [Allowlist fermée des modèles et catalogue T3 privé du Home](0035-allowlist-modeles-et-catalogue-prive-du-home.md) | accepted | 2026-12-21 |
| 0036 | [Refresh paresseux : un seul candidat par tick et par Projet](0036-refresh-paresseux-candidat-unique.md) | accepted | 2026-12-29 |
| 0037 | [La matrice rendue ne recopie plus le routage des workflows](0037-matrice-rendue-sans-routage-machine.md) | — | 2026-12-22 |
| 0038 | [Les suivis d'un Projet sandboxé : rework en Cage, refresh sur l'hôte sans code du Projet](0038-suivis-d-un-projet-sandboxe.md) | — | 2026-12-22 |
| 0039 | [archify pour les schémas du site, isolé dans l'image Docker](0039-archify-dans-l-image-du-site.md) | accepted | 2026-12-24 |
| 0040 | [Auto-merge borné et veille des nouveautés](0040-auto-merge-borne-et-veille-des-nouveautes.md) | accepted | 2026-12-24 |
| 0041 | [archify au build du site](0041-archify-au-build-du-site.md) | accepted | 2026-12-25 |
