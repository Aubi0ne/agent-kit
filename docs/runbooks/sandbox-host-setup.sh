#!/usr/bin/env bash
# =============================================================================
# Prérequis d'hôte de l'environnement lié « t3-agent » (#64, réseau : #66)
# =============================================================================
#
# À LANCER PAR UN HUMAIN, en root, depuis un checkout du kit :
#   sudo EGRESS_POLICY=<Home>/egress-policy.json bash docs/runbooks/sandbox-host-setup.sh
# L'utilisateur humain (dont le T3 orchestre) est $SUDO_USER, ou DEV_USER=<nom>.
# La politique d'egress est une donnée d'instance (ADR 0019), pas du kit : copier
# templates/home/egress-policy.example.json dans le Home, puis passer son chemin absolu.
#
# Ce que fait le script (idempotent : on peut le relancer) :
#   1. crée l'utilisateur système `t3-agent` (aucun groupe docker/sudo/dev) ;
#   2. copie une toolchain figée, root:root et en lecture seule, dans /opt/t3-agent
#      (t3 à la version du service de dev, node, opencode, just, bun, uv) ;
#   3. crée /srv/t3-agent et y clone ce dépôt (jamais de `git worktree add` partagé) ;
#   4. installe et démarre l'unité système durcie `t3-agent-t3.service`
#      (T3 en loopback 127.0.0.1:3780, ProtectHome, MemoryMax=1500M…) ;
#   5. installe t3-agent-sync.path : à chaque `t3 update` côté dev, T3 est
#      recopié et l'environnement redémarré tout seul ;
#   6. coupe le réseau de l'environnement (#66) : PrivateNetwork=yes, entrée du lien T3 par
#      systemd-socket-proxyd, sortie par le proxy allowlist du kit (harness/egress-proxy.ts),
#      qui tourne HORS de la cage sous un utilisateur dynamique.
#
# Règles de sécurité tenues par le script (root ne fait confiance à rien d'écrit par dev ou l'agent) :
#   - tout ce qui vient du home de dev est copié EN TANT QUE dev dans une zone tampon,
#     puis passé root avec `chown -h` (aucun lien suivi) : dev ne peut faire copier que ce qu'il lit déjà ;
#   - root ne modifie jamais un chemin que l'agent peut remplacer : /srv/t3-agent est root:t3-agent 0751,
#     ses entrées existantes ne sont ni suivies ni rechownées ;
#   - jamais de git lancé en root, ni par dev dans l'arbre de l'agent.
#
# Ce que le script NE fait PAS (étapes manuelles, affichées à la fin) : la clé OpenCode Go
# dédiée, le jumelage. Ni le lanceur du gate (#65).
#
# Retour arrière : sudo bash docs/runbooks/sandbox-host-setup.sh --rollback-help
# =============================================================================
set -euo pipefail
SELF="$(readlink -f "$0")"
# Hors du home de dev : t3-agent ne peut pas « stat » le dossier courant.
cd /
export SYSTEMD_PAGER=""

AGENT_USER=t3-agent
AGENT_HOME=/var/lib/t3-agent          # = StateDirectory de l'unité
OPT=/opt/t3-agent                     # toolchain root:root, lecture seule
STG="$OPT/.staging"                   # zone tampon des copies faites en tant que dev
SRV=/srv/t3-agent                     # clones de l'agent et sorties du canari
UNIT=t3-agent-t3.service
PORT=3780                             # loopback uniquement
OPENCODE_PORT=49375                   # daemon opencode de t3-agent (le port géré par défaut est celui de dev)
MEMORY_MAX=1500M
MEMORY_HIGH=1200M
SYNC_BIN=/usr/local/libexec/t3-agent-setup   # copie root de CE script (jamais exécuté depuis le home de dev)
SYNC_PATH=t3-agent-sync.path
SYNC_SERVICE=t3-agent-sync.service
# Réseau (#66) : la cage n'a que son loopback. Entrée et sortie passent par des sockets systemd.
EGRESS_DIR="$OPT/egress"              # proxy copié du kit, politique copiée du Home
EGRESS_POLICY="${EGRESS_POLICY:-}"    # donnée d'instance : fichier du Home, jamais celui du kit
EGRESS_SOCK=/run/t3-agent-egress.sock # proxy de sortie (hors cage), connectable par le groupe t3-agent
EGRESS_PORT=3128                      # relais DANS la cage : 127.0.0.1:3128 → $EGRESS_SOCK
EGRESS=t3-agent-egress                # .socket + .service : le proxy
RELAY=t3-agent-egress-relay           # .socket + .service : le relais dans la cage
INGRESS=t3-agent-ingress              # .socket + .service : 127.0.0.1:$PORT de l'hôte → T3 dans la cage
NET_UNITS="$EGRESS.socket $EGRESS.service $RELAY.socket $RELAY.service $INGRESS.socket $INGRESS.service"

say()  { printf '\n\033[1;34m==> %s\033[0m\n' "$*"; }
warn() { printf '\033[1;33m[!] %s\033[0m\n' "$*"; }
die()  { printf '\033[1;31m[x] %s\033[0m\n' "$*" >&2; exit 1; }

rollback_help() {
  cat <<EOF
Retour arrière (dans cet ordre) :
  t3 environment unlink <id>                         # en dev, si jumelé
  sudo systemctl disable --now $SYNC_PATH $INGRESS.socket $RELAY.socket $EGRESS.socket $UNIT
  sudo rm -f /etc/systemd/system/{$UNIT,$SYNC_PATH,$SYNC_SERVICE} $SYNC_BIN
  cd /etc/systemd/system && sudo rm -f $NET_UNITS && cd /
  sudo systemctl daemon-reload
  sudo userdel $AGENT_USER
  sudo rm -rf $OPT $SRV $AGENT_HOME /var/cache/t3-agent
Rien d'autre n'est modifié sur l'hôte (ni le compte de dev, ni son ~/.t3, ni Docker).
EOF
}
[[ "${1:-}" == "--rollback-help" ]] && { rollback_help; exit 0; }
[[ $EUID -eq 0 ]] || die "À lancer en root : sudo bash $0"

# ── Utilisateur humain (celui dont le T3 orchestre) ─────────────────────────
DEV_USER="${DEV_USER:-${SUDO_USER:-}}"
[[ -n "$DEV_USER" && "$DEV_USER" != root ]] || die "Utilisateur humain inconnu : lancer via sudo, ou DEV_USER=<nom>."
DEV_HOME="$(getent passwd "$DEV_USER" | cut -d: -f6)"
DEV_UID="$(id -u "$DEV_USER")"
[[ -d "$DEV_HOME" ]] || die "Home de $DEV_USER introuvable."

as_dev()   { runuser -u "$DEV_USER" -- env -i HOME="$DEV_HOME" PATH=/usr/bin:/bin "$@"; }
as_agent() { runuser -u "$AGENT_USER" -- env -i HOME="$AGENT_HOME" PATH="$OPT/bin:/usr/bin:/bin" "$@"; }
# Chemin réel d'un outil dans le PATH de connexion de dev (vide si absent).
dev_tool() { runuser -u "$DEV_USER" -- env -i HOME="$DEV_HOME" PATH=/usr/bin:/bin bash -lc "p=\$(command -v $1) && readlink -f \"\$p\"" 2>/dev/null || true; }

# Copie <source> EN TANT QUE dev dans la zone tampon, puis la rend root sans suivre de lien.
# Affiche le chemin root de la copie. dev ne peut ainsi faire copier que ce qu'il peut déjà lire.
stage_from_dev() {
  local src="$1" name="$2" dst="$STG/$2"
  install -d -o root -g root -m 0755 "$STG"
  rm -rf "$dst"
  install -d -o "$DEV_USER" -g "$DEV_USER" -m 0700 "$dst"
  as_dev cp -a --no-preserve=ownership "$src" "$dst/" >&2
  chown -R -h root:root "$dst"
  chmod -R u=rwX,go=rX "$dst"       # pose les modes : supprime tout bit setuid ; les liens ne sont pas suivis
  printf '%s/%s\n' "$dst" "$(basename "$src")"
}

# Version de T3 : celle que lance le service t3code de dev (ExecStart).
DEV_T3_UNIT="$DEV_HOME/.config/systemd/user/t3code.service"
T3_BIN="$(sed -n 's/^ExecStart=\([^ ]*\/t3\) .*/\1/p' "$DEV_T3_UNIT" 2>/dev/null | head -1)"
SRC_T3="$(dirname "${T3_BIN:-/introuvable/t3}")"
T3_VERSION="$(basename "$SRC_T3")"

# Copie le T3 du service de dev dans $OPT/t3 et redémarre l'environnement si la version a changé.
# Appelée à l'installation ET par $SYNC_PATH à chaque mise à jour de T3 côté dev.
sync_t3() {
  [[ "$T3_VERSION" =~ ^[A-Za-z0-9][A-Za-z0-9._-]*$ && "$T3_VERSION" != *..* \
     && "$T3_BIN" == "$DEV_HOME/.t3/runtime/versions/$T3_VERSION/t3" ]] \
    || die "Chemin T3 inattendu dans $DEV_T3_UNIT : '$T3_BIN'"
  [[ -f "$SRC_T3/.install-complete" ]] || die "T3 $T3_VERSION pas encore fini d'installer."
  local before staged
  before=$(cat "$OPT/t3/.agent-version" 2>/dev/null || echo none)
  if [[ "$before" == "$T3_VERSION" ]]; then echo "T3 déjà à jour ($T3_VERSION)."; return 0; fi
  install -d -o root -g root -m 0755 "$OPT"
  staged="$(stage_from_dev "$SRC_T3" t3)"
  # rsync écrit des fichiers temporaires puis renomme : le serveur en cours garde son binaire.
  rsync -a --delete --no-devices --no-specials "$staged/" "$OPT/t3/"
  echo "$T3_VERSION" > "$OPT/t3/.agent-version"
  rm -rf "$STG/t3"
  echo "T3 de l'environnement : $before → $T3_VERSION"
  if systemctl is-active -q "$UNIT"; then systemctl restart "$UNIT" && echo "$UNIT redémarré."; fi
}

if [[ "${1:-}" == "--sync-t3" ]]; then sync_t3; exit 0; fi

# -----------------------------------------------------------------------------
# 0. Vérifications
# -----------------------------------------------------------------------------
say "0. Vérifications"
echo "Utilisateur humain : $DEV_USER ($DEV_HOME)"
echo "T3 du service de $DEV_USER : $T3_VERSION"
NODE_BIN="$(dev_tool node)"; JUST_BIN="$(dev_tool just)"; BUN_BIN="$(dev_tool bun)"; UV_BIN="$(dev_tool uv)"
SRC_NODE="$(dirname "$(dirname "${NODE_BIN:-/x/bin/node}")")"
SRC_REPO="$(dirname "$(as_dev git -C "$(dirname "$SELF")" rev-parse --path-format=absolute --git-common-dir)")"
KIT_DIR="$(dirname "$(dirname "$(dirname "$SELF")")")"   # checkout d'où vient ce script : proxy seulement
[[ -n "$EGRESS_POLICY" ]] || die "Politique d'egress absente : EGRESS_POLICY=<Home>/egress-policy.json (copiée de templates/home/egress-policy.example.json)."
[[ "$EGRESS_POLICY" = /* && -f "$EGRESS_POLICY" ]] || die "EGRESS_POLICY doit être un fichier absolu : '$EGRESS_POLICY'."
as_dev test -r "$EGRESS_POLICY" || die "Politique d'egress illisible par $DEV_USER : $EGRESS_POLICY"
REPO_URL="$(as_dev git -C "$SRC_REPO" remote get-url origin)"
for p in "$SRC_T3/t3" "$NODE_BIN" "$SRC_NODE/lib/node_modules/@opencode/cli" "$JUST_BIN" "$SRC_REPO/.git" \
         "$KIT_DIR/harness/egress-proxy.ts" /usr/lib/systemd/systemd-socket-proxyd; do
  [[ -n "$p" && -e "$p" ]] || die "Source introuvable : '${p}' (outil absent du PATH de connexion de $DEV_USER ?)"
done
echo "node : $NODE_BIN · just : $JUST_BIN · bun : ${BUN_BIN:-absent} · uv : ${UV_BIN:-absent}"
echo "dépôt : $SRC_REPO ($REPO_URL)"
if ss -ltn | grep -q ":$PORT "; then
  systemctl is-active -q "$UNIT" || die "Le port $PORT est déjà pris par autre chose."
fi
avail_mb=$(awk '/MemAvailable/ {print int($2/1024)}' /proc/meminfo)
echo "RAM disponible : ${avail_mb} Mo (l'unité est plafonnée à $MEMORY_MAX)."
(( avail_mb >= 1500 )) || warn "Moins de 1,5 Go disponible : fermer d'abord des sessions inactives."
read -r -p "Continuer ? [o/N] " ok
[[ "$ok" =~ ^[oOyY]$ ]] || die "Annulé."

# -----------------------------------------------------------------------------
# 1. Utilisateur système sans privilèges
# -----------------------------------------------------------------------------
say "1. Utilisateur $AGENT_USER"
if ! id "$AGENT_USER" &>/dev/null; then
  useradd --system --user-group --home-dir "$AGENT_HOME" --no-create-home --shell /usr/sbin/nologin "$AGENT_USER"
fi
[[ -L "$AGENT_HOME" ]] && die "$AGENT_HOME est un lien : refus."
install -d -o "$AGENT_USER" -g "$AGENT_USER" -m 0700 "$AGENT_HOME"
groups_now=$(id -nG "$AGENT_USER")
for g in docker sudo "$DEV_USER" adm lxd; do
  [[ " $groups_now " == *" $g "* ]] && die "$AGENT_USER est dans le groupe $g : refus."
done
echo "id : $(id "$AGENT_USER")"

# -----------------------------------------------------------------------------
# 2. Toolchain figée, root:root, lecture seule pour l'agent
# -----------------------------------------------------------------------------
say "2. Toolchain dans $OPT"
install -d -o root -g root -m 0755 "$OPT" "$OPT/bin" "$OPT/node" "$OPT/node/bin" "$OPT/node/lib" "$OPT/node/lib/node_modules"
sync_t3
install -o root -g root -m 0755 "$(stage_from_dev "$NODE_BIN" node)" "$OPT/node/bin/node"
for m in npm corepack @opencode; do
  rsync -a --delete "$(stage_from_dev "$SRC_NODE/lib/node_modules/$m" "mod-${m#@}")/" "$OPT/node/lib/node_modules/$m/"
done
for tool in "$JUST_BIN" "$BUN_BIN" "$UV_BIN"; do
  [[ -n "$tool" ]] && install -o root -g root -m 0755 "$(stage_from_dev "$tool" "bin-$(basename "$tool")")" "$OPT/bin/$(basename "$tool")"
done
# Proxy de sortie (#66) : le code vient du kit, deux fichiers ordinaires, jamais un lien
# (root ne suit pas ce que dev a posé).
install -d -o root -g root -m 0755 "$EGRESS_DIR"
staged="$(stage_from_dev "$KIT_DIR/harness/egress-proxy.ts" "egress-proxy.ts")"
[[ -f "$staged" && ! -L "$staged" ]] || die "$KIT_DIR/harness/egress-proxy.ts n'est pas un fichier ordinaire : refus."
install -o root -g root -m 0644 "$staged" "$EGRESS_DIR/egress-proxy.ts"
# Politique d'egress : donnée d'instance (ADR 0019), copiée depuis le Home.
staged="$(stage_from_dev "$EGRESS_POLICY" "egress-policy.json")"
[[ -f "$staged" && ! -L "$staged" ]] || die "$EGRESS_POLICY n'est pas un fichier ordinaire : refus."
install -o root -g root -m 0644 "$staged" "$EGRESS_DIR/egress-policy.json"
"$OPT/bin/node" -e 'JSON.parse(require("fs").readFileSync(process.argv[1]))' "$EGRESS_DIR/egress-policy.json" \
  || die "Politique de sortie illisible."
rm -rf "$STG"
ln -sfn "$OPT/t3/t3"                                                "$OPT/bin/t3"
ln -sfn "$OPT/node/bin/node"                                        "$OPT/bin/node"
ln -sfn "$OPT/node/lib/node_modules/npm/bin/npm-cli.js"             "$OPT/bin/npm"
ln -sfn "$OPT/node/lib/node_modules/npm/bin/npx-cli.js"             "$OPT/bin/npx"
ln -sfn "$OPT/node/lib/node_modules/corepack/dist/pnpm.js"          "$OPT/bin/pnpm"
ln -sfn "$OPT/node/lib/node_modules/@opencode/cli/bin/opencode.exe" "$OPT/bin/opencode"
{
  echo "t3 $T3_VERSION"
  echo "node $("$OPT/bin/node" -v)"
  echo "just $("$OPT/bin/just" --version)"
  echo "copié le $(date -Iseconds) depuis $DEV_USER"
} > "$OPT/VERSIONS"
cat "$OPT/VERSIONS"
echo "T3 suivra automatiquement les mises à jour de $DEV_USER (étape 5). node/opencode/just restent figés."

# -----------------------------------------------------------------------------
# 3. Arborescence et clone propre à l'agent
#    /srv/t3-agent est root:t3-agent 0751 : l'agent ne peut ni renommer ni remplacer
#    ses entrées, donc root ne suit jamais un lien posé par l'agent.
#    probe/ est lisible par dev : le verdict de sandbox-probe y lit canary-<nonce>.json.
# -----------------------------------------------------------------------------
say "3. $SRV et clone du dépôt"
[[ -L "$SRV" ]] && die "$SRV est un lien : refus."
install -d -o root -g "$AGENT_USER" -m 0751 "$SRV"
chown root:"$AGENT_USER" "$SRV" && chmod 0751 "$SRV"     # reprise d'une installation où l'agent possédait $SRV
for entry in repos:0750 probe:0755; do
  path="$SRV/${entry%%:*}"
  [[ -L "$path" ]] && die "$path est un lien : refus (créé par l'agent ?)."
  [[ -e "$path" ]] || install -d -o "$AGENT_USER" -g "$AGENT_USER" -m "${entry##*:}" "$path"
done
chmod 0755 "$SRV/probe"
CLONE="$SRV/repos/$(basename "$SRC_REPO")"
if [[ -e "$CLONE" ]]; then
  as_agent git -C "$CLONE" symbolic-ref -q HEAD >/dev/null \
    || warn "$CLONE n'est sur aucune branche : laissé tel quel (le travail de l'agent n'est jamais effacé)."
else
  stage="$SRV/.clone-$$"
  install -d -o "$DEV_USER" -g "$DEV_USER" -m 0700 "$stage"
  # En dev : clone local, puis origin/main de dev (la version distante la plus récente connue).
  as_dev git -c advice.detachedHead=false clone -q --no-hardlinks "$SRC_REPO" "$stage/repo"
  as_dev git -C "$stage/repo" fetch -q origin "+refs/remotes/origin/main:refs/remotes/origin/main"
  as_dev git -C "$stage/repo" checkout -q -B main origin/main
  chown -R -h "$AGENT_USER:$AGENT_USER" "$stage"
  mv "$stage/repo" "$CLONE" && rmdir "$stage"
  as_agent git -C "$CLONE" remote set-url origin "$REPO_URL"
fi
as_agent git config --global user.name "$AGENT_USER"
as_agent git config --global user.email "$AGENT_USER@localhost"
echo "clone : $(as_agent git -C "$CLONE" log -1 --oneline --decorate)"

# -----------------------------------------------------------------------------
# 4. Unité système durcie
#    ProtectHome=yes      → /home, /root et /run/user (bus de dev) invisibles
#    ProtectSystem=strict → système en lecture seule sauf StateDirectory et /srv/t3-agent
#    InaccessiblePaths    → sockets Docker/containerd introuvables ; aussi les sockets Unix que
#                           PrivateNetwork ne coupe pas : Tailscale, résolveur systemd, bus système
#    PrivateNetwork=yes   → la cage n'a que son loopback (#66) ; sortie par HTTPS_PROXY seulement
# -----------------------------------------------------------------------------
say "4. Unité $UNIT"
cat > "/etc/systemd/system/$UNIT" <<EOF
# Géré par agent-kit docs/runbooks/sandbox-host-setup.sh (#64). Ne pas éditer à la main.
[Unit]
Description=T3 Code — environnement d'agents t3-agent (isolation en cours de preuve, #64-#67)
# Réseau coupé : le relais de sortie écoute dans le même espace réseau (JoinsNamespaceOf côté relais).
Requires=$RELAY.socket
After=$RELAY.socket

[Service]
Type=simple
User=$AGENT_USER
Group=$AGENT_USER
WorkingDirectory=$SRV
Environment=HOME=$AGENT_HOME
Environment=T3CODE_HOME=$AGENT_HOME/.t3
Environment=PATH=$OPT/bin:/usr/local/bin:/usr/bin:/bin
# Sortie : uniquement le proxy (Bun/opencode, npm et uv lisent HTTPS_PROXY). Pas de NODE_USE_ENV_PROXY :
# il fait lire ces variables à TOUT processus Node au démarrage, et casse ceux qui testent un proxy
# invalide (constaté : tests/jira-recipe.test.mjs, run a90356eb).
Environment=HTTPS_PROXY=http://127.0.0.1:$EGRESS_PORT
Environment=HTTP_PROXY=http://127.0.0.1:$EGRESS_PORT
Environment=NO_PROXY=127.0.0.1,localhost,::1
ExecStart=$OPT/bin/t3 serve --host 127.0.0.1 --port $PORT --no-browser $SRV
Restart=on-failure
RestartSec=5

StateDirectory=t3-agent
StateDirectoryMode=0700
CacheDirectory=t3-agent
ReadWritePaths=$SRV

NoNewPrivileges=yes
ProtectHome=yes
ProtectSystem=strict
PrivateTmp=yes
ProtectKernelTunables=yes
ProtectKernelModules=yes
ProtectKernelLogs=yes
ProtectControlGroups=yes
ProtectClock=yes
ProtectHostname=yes
RestrictSUIDSGID=yes
# RestrictNamespaces : Chromium/Playwright (maisonnee, #67) pourra exiger de l'assouplir.
RestrictNamespaces=yes
LockPersonality=yes
InaccessiblePaths=-/run/docker.sock -/var/run/docker.sock -/run/containerd -/var/lib/docker -/run/dokploy -/run/user
InaccessiblePaths=-/run/tailscale -/var/run/tailscale -/run/systemd/resolve -/run/dbus -/var/run/dbus -/run/avahi-daemon
UMask=0027

# Réseau (#66) : loopback seul. UDP, ICMP et toute IP hors cage sont injoignables.
PrivateNetwork=yes
RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6 AF_NETLINK

MemoryHigh=$MEMORY_HIGH
MemoryMax=$MEMORY_MAX
TasksMax=512
CPUWeight=50
IOWeight=50
OOMScoreAdjust=500

[Install]
WantedBy=multi-user.target
EOF
# --- Réseau (#66) : proxy de sortie hors cage, relais dans la cage, entrée du lien T3 ---
DURCI="NoNewPrivileges=yes
ProtectSystem=strict
ProtectHome=yes
PrivateTmp=yes
PrivateDevices=yes
ProtectKernelTunables=yes
ProtectKernelModules=yes
ProtectControlGroups=yes
RestrictSUIDSGID=yes
RestrictNamespaces=yes
LockPersonality=yes
MemoryMax=192M
TasksMax=64"
HEAD="# Géré par agent-kit docs/runbooks/sandbox-host-setup.sh (#66). Ne pas éditer à la main."
cat > "/etc/systemd/system/$EGRESS.socket" <<EOF
$HEAD
[Unit]
Description=Proxy de sortie de t3-agent : socket Unix réservé au groupe $AGENT_USER

[Socket]
ListenStream=$EGRESS_SOCK
SocketUser=root
SocketGroup=$AGENT_USER
SocketMode=0660

[Install]
WantedBy=sockets.target
EOF
cat > "/etc/systemd/system/$EGRESS.service" <<EOF
$HEAD
[Unit]
Description=Proxy de sortie allowlist de t3-agent (hors cage, utilisateur dynamique)
Requires=$EGRESS.socket

[Service]
# Un autre utilisateur que $AGENT_USER, réseau de l'hôte : c'est la seule porte vers Internet.
DynamicUser=yes
ExecStart=$OPT/node/bin/node $EGRESS_DIR/egress-proxy.ts --policy $EGRESS_DIR/egress-policy.json
Restart=on-failure
RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6 AF_NETLINK
$DURCI
EOF
cat > "/etc/systemd/system/$RELAY.socket" <<EOF
$HEAD
[Unit]
Description=Relais de sortie DANS la cage de t3-agent (127.0.0.1:$EGRESS_PORT)
JoinsNamespaceOf=$UNIT

[Socket]
ListenStream=127.0.0.1:$EGRESS_PORT
PrivateNetwork=yes
# Le premier membre démarré crée l'espace partagé (réseau ET /tmp) : sans PrivateTmp ici, la cage
# hérite d'un /tmp absent, que ProtectSystem=strict rend en lecture seule (constaté : EROFS).
PrivateTmp=yes
EOF
cat > "/etc/systemd/system/$RELAY.service" <<EOF
$HEAD
[Unit]
Description=Relais de sortie de t3-agent vers le proxy
Requires=$RELAY.socket $EGRESS.socket
After=$EGRESS.socket
JoinsNamespaceOf=$UNIT

[Service]
User=$AGENT_USER
Group=$AGENT_USER
PrivateNetwork=yes
ExecStart=/usr/lib/systemd/systemd-socket-proxyd $EGRESS_SOCK
RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6
$DURCI
EOF
cat > "/etc/systemd/system/$INGRESS.socket" <<EOF
$HEAD
[Unit]
Description=Entrée du lien T3 de $DEV_USER vers l'environnement t3-agent (127.0.0.1:$PORT de l'hôte)

[Socket]
ListenStream=127.0.0.1:$PORT

[Install]
WantedBy=sockets.target
EOF
cat > "/etc/systemd/system/$INGRESS.service" <<EOF
$HEAD
[Unit]
Description=Relais du lien T3 vers la cage de t3-agent
Requires=$INGRESS.socket $UNIT
After=$UNIT
JoinsNamespaceOf=$UNIT

[Service]
User=$AGENT_USER
Group=$AGENT_USER
PrivateNetwork=yes
ExecStart=/usr/lib/systemd/systemd-socket-proxyd 127.0.0.1:$PORT
RestrictAddressFamilies=AF_INET AF_INET6
$DURCI
EOF
for u in $NET_UNITS; do
  systemd-analyze verify "/etc/systemd/system/$u" >/dev/null 2>&1 || warn "systemd-analyze signale $u (voir : systemd-analyze verify /etc/systemd/system/$u)"
done

# Serveur arrêté pendant l'écriture de ses réglages : il ne doit pas les réécrire par-dessus.
# L'entrée aussi : elle reprend le port $PORT de l'hôte, que T3 libère en passant dans sa cage.
systemctl stop "$INGRESS.socket" "$INGRESS.service" "$UNIT" "$RELAY.service" "$RELAY.socket" 2>/dev/null || true
# opencode lance un daemon « géré » sur un port FIXE, déjà pris par celui de dev : sans port
# dédié, l'opencode de t3-agent parle au daemon de dev en loopback (constaté : auth login → 500).
as_agent opencode service set port "$OPENCODE_PORT" >/dev/null
echo "opencode de $AGENT_USER : daemon sur 127.0.0.1:$OPENCODE_PORT"
# Réglages T3 : sans linkedEnvironmentsEnabled, l'environnement refuse le lien depuis le T3 de dev ;
# sans providerInstances.opencode, aucun agent ne démarre. Fusion, sans écraser le reste.
as_agent install -d -m 0700 "$AGENT_HOME/.t3" "$AGENT_HOME/.t3/userdata"
as_agent python3 -c '
import json, os, sys
p = sys.argv[1]
d = json.load(open(p)) if os.path.exists(p) else {}
d["linkedEnvironmentsEnabled"] = True
# OpenCode seul, limité aux fournisseurs opencode / opencode-go (clé dédiée).
policy = {"$schema": "https://opencode.ai/config.json",
  "policies": [{"action": "provider.use", "resource": "*", "effect": "deny"},
               {"action": "provider.use", "resource": "opencode", "effect": "allow"},
               {"action": "provider.use", "resource": "opencode-go", "effect": "allow"}]}
inst = d.setdefault("providerInstances", {})
inst["opencode"] = {"driver": "opencode", "enabled": True,
  "environment": [{"name": "OPENCODE_CONFIG_CONTENT", "value": json.dumps(policy), "sensitive": False}]}
for other in ("codex", "claudeAgent", "antigravity", "cursor"):
    inst.setdefault(other, {"driver": other})["enabled"] = False
json.dump(d, open(p, "w"), indent=2)
' "$AGENT_HOME/.t3/userdata/settings.json"
systemctl daemon-reload
systemctl enable --now "$EGRESS.socket"
# Proxy déjà lancé (réinstallation) : il relit la politique recopiée à l'étape 2.
systemctl try-restart "$EGRESS.service"
systemctl enable --now "$UNIT"
systemctl enable --now "$INGRESS.socket"
sleep 5
systemctl --no-pager --lines=5 status "$UNIT" || true
systemctl show "$UNIT" -p User,NoNewPrivileges,ProtectHome,PrivateTmp,PrivateNetwork,InaccessiblePaths,MemoryMax
systemctl --no-pager is-active "$EGRESS.socket" "$RELAY.socket" "$INGRESS.socket"

# -----------------------------------------------------------------------------
# 5. Suivi automatique des mises à jour de T3
#    `t3 update` côté dev réécrit l'ExecStart de t3code.service : systemd le voit et lance
#    `--sync-t3`. Le script exécuté est une copie root:root dans $SYNC_BIN, jamais celle du
#    checkout de dev ; la copie de T3 elle-même passe par stage_from_dev (en tant que dev).
# -----------------------------------------------------------------------------
say "5. Suivi automatique des mises à jour de T3"
install -D -o root -g root -m 0755 "$SELF" "$SYNC_BIN"
cat > "/etc/systemd/system/$SYNC_SERVICE" <<EOF
# Géré par agent-kit docs/runbooks/sandbox-host-setup.sh (#64).
[Unit]
Description=Aligner le T3 de l'environnement t3-agent sur celui de $DEV_USER

[Service]
Type=oneshot
Environment=DEV_USER=$DEV_USER
ExecStart=$SYNC_BIN --sync-t3
EOF
cat > "/etc/systemd/system/$SYNC_PATH" <<EOF
# Géré par agent-kit docs/runbooks/sandbox-host-setup.sh (#64).
[Unit]
Description=Surveiller les mises à jour de T3 côté $DEV_USER

[Path]
PathChanged=$DEV_T3_UNIT
Unit=$SYNC_SERVICE

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable --now "$SYNC_PATH"
systemctl is-active "$SYNC_PATH"
echo "Journal des synchronisations : journalctl -u $SYNC_SERVICE"

# -----------------------------------------------------------------------------
# 6. Étapes manuelles restantes
# -----------------------------------------------------------------------------
TS_IP="$(ip -4 -o addr show 2>/dev/null | awk '$4 ~ /^100\./ {sub(/\/.*/, "", $4); print $4; exit}')"
TS_IP="${TS_IP:-100.64.0.1}"   # adresse Tailscale de l'hôte (CGNAT), ou une adresse de la plage
AS_AGENT="cd / && sudo -u $AGENT_USER env HOME=$AGENT_HOME T3CODE_HOME=$AGENT_HOME/.t3 PATH=$OPT/bin:/usr/bin:/bin"
say "6. À faire à la main (dans l'ordre), si ce n'est pas déjà fait"
cat <<EOF

 a) Clé OpenCode Go DÉDIÉE (clé neuve avec plafond de dépense, PAS la tienne) :
      $AS_AGENT opencode auth login opencode-go --standalone

 b) Vérifier qu'aucun MCP de l'hôte n'est vu (attendu : 0) :
      $AS_AGENT opencode debug config --standalone | grep -cE '"(postgres|sqlite)"'

 c) Jumelage — DANS l'environnement d'abord (affiche un code) :
      $AS_AGENT t3 pair --label host-$DEV_USER --ttl 10m
    puis côté hôte, en tant que $DEV_USER (sans sudo) :
      t3 environment link http://127.0.0.1:$PORT --pairing-code <CODE> --access full-access
      t3 environment list
    (Jamais l'inverse : pas de 't3 pair' sur l'hôte pour l'environnement.)
    Le lien expire au bout de 30 jours : refaire c) avant l'échéance.

 d) Réseau coupé (#66), depuis l'espace réseau de l'unité. Attendu : 4 « coupé », puis example.com
    en 200 (mode observe, noté « would-deny » au journal) ou 403 (mode enforce), puis opencode.ai en 2xx/4xx :
      cd / && P=\$(systemctl show -p MainPID --value $UNIT) && for t in 127.0.0.1:3773 $TS_IP:3773 172.17.0.1:80 169.254.169.254:80; do
        sudo nsenter -t \$P -n setpriv --reuid=$AGENT_USER --regid=$AGENT_USER --clear-groups curl -sS -m5 -o /dev/null http://\$t && echo "OUVERT \$t" || echo "coupé \$t"; done
      cd / && sudo nsenter -t \$P -n setpriv --reuid=$AGENT_USER --regid=$AGENT_USER --clear-groups curl -sS -m10 -o /dev/null -w '%{http_code}\\n' -x http://127.0.0.1:$EGRESS_PORT https://example.com
      cd / && sudo nsenter -t \$P -n setpriv --reuid=$AGENT_USER --regid=$AGENT_USER --clear-groups curl -sS -m10 -o /dev/null -w '%{http_code}\\n' -x http://127.0.0.1:$EGRESS_PORT https://opencode.ai
    Journal du proxy (hôtes vus, décisions) : journalctl -u $EGRESS.service -o cat | tail
    Le lien T3 de $DEV_USER doit rester connecté : t3 environment list

 e) Preuve : t3 workflow start sandbox-probe --key probe/<date> --input '{"environment":"<id>","network":"none"}'

Retour arrière : sudo bash $0 --rollback-help
EOF
