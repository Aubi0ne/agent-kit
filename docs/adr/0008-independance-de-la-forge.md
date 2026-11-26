# Indépendance de la forge : git et just au cœur, la forge en couche

Tout ce qui décide (guard, ratchets, hooks, `check`, canaries, `deploy`/`promote`, `release.sh`) ne
dépend que de git et `just` ; la forge n'apporte qu'une couche mince : fichiers de CI qui appellent
les mêmes recettes, emplacement de CODEOWNERS et du modèle de PR/MR, page de release, et deux
opérations du harness (ouvrir une PR/MR, lister les PR/MR mergées), écrites pour GitHub (`gh`) et
GitLab (`glab api`, l'API REST stable). `compose.sh --forge gitlab` pose la couche GitLab à la place
de `.github/` ; le Home Repo a sa CI dans les deux formats. Pourquoi : la même instance doit tourner
sur un GitHub personnel et sur le GitLab interne d'une entreprise sans réécriture.
