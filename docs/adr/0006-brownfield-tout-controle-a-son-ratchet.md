# Brownfield : tout contrôle global a son ratchet

Un dépôt legacy reçoit le socle sans être réécrit : `compose.sh --retrofit` ne pose ni code d'exemple
ni canaries de stack, et chaque contrôle global passe par `ratchet.sh debt` (lint, types, frontières,
dépendances, code mort), le format se limite aux fichiers modifiés (`format_scope := "changed"`), la
couverture part du niveau actuel ; la dette existante est enregistrée une fois par un humain
(`just debt-init`). Écarté : exiger un dépôt conforme avant d'adopter le socle, ce qui bloque tout
projet existant. Pourquoi : la dette ancienne est tolérée, la dette nouvelle impossible, et chaque
modification rapproche le legacy des règles.
