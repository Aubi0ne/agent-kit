# Livraison continue : tronc main, artefact unique, promotion approuvée

Tout merge arrive sur `main` (trunk-based, ni `develop` ni branche par environnement). Chaque merge
construit UN artefact identifié par son commit (`just build`), le déploie en dev et le vérifie
(`just deploy dev`) ; staging puis prod reçoivent ce même artefact par promotion (`just promote`),
seulement s'il a été vérifié dans l'environnement précédent, après approbation humaine (environnements
protégés de la forge). Chaque déploiement réussi est tagué `deploy/<env>/<sha>` ; une vérification en
échec revient au déploiement précédent ; la version SemVer et ses notes se posent sur le commit promu
en prod. Écarté : un tag de version à chaque merge, une reconstruction par environnement. Pourquoi :
ce qui tourne en prod est exactement ce qui a été testé, et chaque mise en prod est tracée.
