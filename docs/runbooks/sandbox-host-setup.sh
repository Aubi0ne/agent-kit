#!/usr/bin/env bash
# =============================================================================
# Prérequis d'hôte du sandbox « environnement lié t3-agent » (#64, jalon 0)
# =============================================================================
#
# À LANCER PAR UN HUMAIN, en root :   sudo bash docs/runbooks/sandbox-host-setup.sh
#
# Ce que fait le script (idempotent : on peut le relancer) :
#   1. crée l'utilisateur système `t3-agent` (aucun groupe docker/sudo/dev) ;
#   2. copie une toolchain FIGÉE et en lecture seule dans /opt/t3-agent
#      (t3 à la version du service de dev, node, opencode, just, bun, uv), sans rien lire en root
#      dans le dépôt git de dev ;
#   3. crée /srv/t3-agent et y clone agent-kit (le clone est fait EN TANT QUE
#      dev, puis donné à t3-agent : jamais de `git worktree add` partagé) ;
#   4. installe et démarre l'unité système durcie `t3-agent-t3.service`
#      (T3 en loopback 127.0.0.1:3780, ProtectHome, MemoryMax=1500M…).
#
# Ce que le script NE fait PAS (étapes manuelles, affichées à la fin) :
#   - saisir la clé OpenCode Go DÉDIÉE (avec plafond de dépense) ;
#   - jumeler l'environnement (`t3 pair` dedans, `t3 environment link` depuis dev).
#   - le lanceur du gate + sudoers (#65) et le réseau (#66) : plus tard.
#
# Retour arrière complet : voir la fonction `rollback_help` en bas, ou
#   sudo bash docs/runbooks/sandbox-host-setup.sh --rollback-help
# =============================================================================
set -euo pipefail

AGENT_USER=t3-agent
AGENT_HOME=/var/lib/t3-agent          # = StateDirectory de l'unité
OPT=/opt/t3-agent                     # toolchain root:root, lecture seule
SRV=/srv/t3-agent                     # clones et worktrees de l'agent
UNIT=t3-agent-t3.service
PORT=3780                             # loopback uniquement
MEMORY_MAX=1500M
MEMORY_HIGH=1200M

DEV_USER=dev
DEV_HOME=/home/dev
# Version de T3 : celle que lance réellement le service t3code de dev (ExecStart),
# pour que les deux serveurs restent identiques. Surcharge possible : T3_BIN=/chemin/t3.
DEV_T3_UNIT="$DEV_HOME/.config/systemd/user/t3code.service"
T3_BIN="${T3_BIN:-$(sed -n 's/^ExecStart=\([^ ]*\/t3\) .*/\1/p' "$DEV_T3_UNIT" 2>/dev/null | head -1)}"
SRC_T3="$(dirname "${T3_BIN:-/introuvable/t3}")"
T3_VERSION="$(basename "$SRC_T3")"
SRC_NODE="$DEV_HOME/.local/share/nvm/versions/node/v24.17.0"
SRC_JUST="$DEV_HOME/.local/share/uv/tools/rust-just/bin/just"
SRC_BUN="$DEV_HOME/.local/share/bun/bin/bun"
SRC_UV="$DEV_HOME/.local/bin/uv"
SRC_REPO="$DEV_HOME/workspace/agent-kit"
REPO_URL=https://github.com/Aubi0ne/agent-kit.git

say()  { printf '\n\033[1;34m==> %s\033[0m\n' "$*"; }
warn() { printf '\033[1;33m[!] %s\033[0m\n' "$*"; }
die()  { printf '\033[1;31m[x] %s\033[0m\n' "$*" >&2; exit 1; }

rollback_help() {
  cat <<EOF
Retour arrière (dans cet ordre) :
  t3 environment unlink <id>                         # en dev, si jumelé
  sudo systemctl disable --now $UNIT
  sudo rm -f /etc/systemd/system/$UNIT && sudo systemctl daemon-reload
  sudo userdel $AGENT_USER
  sudo rm -rf $OPT $SRV $AGENT_HOME /var/cache/t3-agent
Rien d'autre n'est modifié sur l'hôte (ni dev, ni ~/.t3, ni Docker).
EOF
}
[[ "${1:-}" == "--rollback-help" ]] && { rollback_help; exit 0; }

# -----------------------------------------------------------------------------
# 0. Vérifications
# -----------------------------------------------------------------------------
say "0. Vérifications"
[[ $EUID -eq 0 ]] || die "À lancer en root : sudo bash $0"
echo "T3 du service de dev : $T3_VERSION ($SRC_T3)"
for p in "$SRC_T3/t3" "$SRC_NODE/bin/node" "$SRC_NODE/lib/node_modules/@opencode/cli" \
         "$SRC_JUST" "$SRC_BUN" "$SRC_UV" "$SRC_REPO/.git"; do
  [[ -e "$p" ]] || die "Source introuvable : $p"
done
if ss -ltn | grep -q ":$PORT "; then
  systemctl is-active -q "$UNIT" || die "Le port $PORT est déjà pris par autre chose."
fi
avail_mb=$(awk '/MemAvailable/ {print int($2/1024)}' /proc/meminfo)
echo "RAM disponible : ${avail_mb} Mo (l'unité est plafonnée à $MEMORY_MAX)."
if (( avail_mb < 1500 )); then
  warn "Moins de 1,5 Go disponible : fermer d'abord des sessions inactives (agy acp, threads)."
fi
read -r -p "Continuer ? [o/N] " ok
[[ "$ok" =~ ^[oOyY]$ ]] || die "Annulé."

# -----------------------------------------------------------------------------
# 1. Utilisateur système sans privilèges
# -----------------------------------------------------------------------------
say "1. Utilisateur $AGENT_USER"
if ! id "$AGENT_USER" &>/dev/null; then
  useradd --system --user-group --home-dir "$AGENT_HOME" --no-create-home \
          --shell /usr/sbin/nologin "$AGENT_USER"
fi
install -d -o "$AGENT_USER" -g "$AGENT_USER" -m 0700 "$AGENT_HOME"
groups_now=$(id -nG "$AGENT_USER")
for g in docker sudo "$DEV_USER" adm lxd; do
  [[ " $groups_now " == *" $g "* ]] && die "$AGENT_USER est dans le groupe $g : refus."
done
echo "id : $(id "$AGENT_USER")"

# -----------------------------------------------------------------------------
# 2. Toolchain figée, root:root, lecture seule pour l'agent
#    (l'agent ne peut pas modifier son propre t3/opencode/node)
# -----------------------------------------------------------------------------
say "2. Toolchain dans $OPT"
install -d -m 0755 "$OPT" "$OPT/bin" "$OPT/node/bin" "$OPT/node/lib/node_modules"
rsync -a --delete "$SRC_T3/" "$OPT/t3/"
cp -f "$SRC_NODE/bin/node" "$OPT/node/bin/node"
for m in npm corepack @opencode; do
  rsync -a --delete "$SRC_NODE/lib/node_modules/$m/" "$OPT/node/lib/node_modules/$m/"
done
cp -f "$SRC_JUST" "$SRC_BUN" "$SRC_UV" "$OPT/bin/"
chown -R root:root "$OPT"
chmod -R u=rwX,go=rX "$OPT"
ln -sfn "$OPT/t3/t3"                                          "$OPT/bin/t3"
ln -sfn "$OPT/node/bin/node"                                  "$OPT/bin/node"
ln -sfn "$OPT/node/lib/node_modules/npm/bin/npm-cli.js"       "$OPT/bin/npm"
ln -sfn "$OPT/node/lib/node_modules/npm/bin/npx-cli.js"       "$OPT/bin/npx"
ln -sfn "$OPT/node/lib/node_modules/corepack/dist/pnpm.js"    "$OPT/bin/pnpm"
ln -sfn "$OPT/node/lib/node_modules/@opencode/cli/bin/opencode.exe" "$OPT/bin/opencode"
{
  echo "t3 $T3_VERSION"
  echo "node $("$OPT/bin/node" -v)"
  echo "opencode $(PATH="$OPT/bin:$PATH" HOME=/nonexistent "$OPT/bin/opencode" --version 2>/dev/null || echo '?')"
  echo "just $("$OPT/bin/just" --version)"
  echo "copié le $(date -Iseconds) depuis $DEV_USER"
} > "$OPT/VERSIONS"
cat "$OPT/VERSIONS"
warn "Les versions sont figées : à chaque 't3 update' côté dev, relancer ce script (les deux T3 doivent rester à la même version)."

# -----------------------------------------------------------------------------
# 3. Arborescence et clone propre à l'agent
#    Le clone est fait EN TANT QUE dev (jamais git en root dans l'arbre de dev),
#    puis déplacé et donné à t3-agent. Pas de hooks copiés, config neuve.
# -----------------------------------------------------------------------------
say "3. $SRV et clone d'agent-kit"
install -d -o "$AGENT_USER" -g "$AGENT_USER" -m 0750 "$SRV" "$SRV/repos" "$SRV/probe"
if [[ ! -d "$SRV/repos/agent-kit/.git" ]]; then
  stage=$(mktemp -d)
  chown "$DEV_USER:$DEV_USER" "$stage"
  runuser -u "$DEV_USER" -- git clone -q --no-hardlinks "$SRC_REPO" "$stage/agent-kit"
  mv "$stage/agent-kit" "$SRV/repos/agent-kit"
  rmdir "$stage"
  chown -R "$AGENT_USER:$AGENT_USER" "$SRV/repos/agent-kit"
  runuser -u "$AGENT_USER" -- env HOME="$AGENT_HOME" git -C "$SRV/repos/agent-kit" remote set-url origin "$REPO_URL"
fi
runuser -u "$AGENT_USER" -- env HOME="$AGENT_HOME" git config --global user.name  "t3-agent"
runuser -u "$AGENT_USER" -- env HOME="$AGENT_HOME" git config --global user.email "t3-agent@localhost"
echo "clone : $(runuser -u "$AGENT_USER" -- env HOME="$AGENT_HOME" git -C "$SRV/repos/agent-kit" log -1 --oneline)"

# -----------------------------------------------------------------------------
# 4. Unité système durcie
#    ProtectHome=yes      → /home, /root et /run/user (bus de dev) invisibles
#    ProtectSystem=strict → tout le système en lecture seule sauf
#                           StateDirectory (home de l'agent) et /srv/t3-agent
#    InaccessiblePaths    → sockets Docker/containerd introuvables
#    Réseau : encore OUVERT pour le jalon 0 (PrivateNetwork arrive avec #66).
# -----------------------------------------------------------------------------
say "4. Unité $UNIT"
cat > "/etc/systemd/system/$UNIT" <<EOF
# Géré par agent-kit docs/runbooks/sandbox-host-setup.sh (#64). Ne pas éditer à la main.
[Unit]
Description=T3 Code — environnement d'agents sandboxé (t3-agent)
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=$AGENT_USER
Group=$AGENT_USER
WorkingDirectory=$SRV
Environment=HOME=$AGENT_HOME
Environment=T3CODE_HOME=$AGENT_HOME/.t3
Environment=PATH=$OPT/bin:/usr/local/bin:/usr/bin:/bin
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
InaccessiblePaths=-/run/docker.sock -/run/containerd -/var/lib/docker -/run/dokploy
UMask=0027

MemoryHigh=$MEMORY_HIGH
MemoryMax=$MEMORY_MAX
TasksMax=512
CPUWeight=50
IOWeight=50
OOMScoreAdjust=500

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable --now "$UNIT"
sleep 5
systemctl --no-pager --lines=5 status "$UNIT" || true
systemctl show "$UNIT" -p User,NoNewPrivileges,ProtectHome,PrivateTmp,InaccessiblePaths,MemoryMax

# -----------------------------------------------------------------------------
# 5. Étapes manuelles restantes
# -----------------------------------------------------------------------------
AS_AGENT="sudo -u $AGENT_USER env HOME=$AGENT_HOME T3CODE_HOME=$AGENT_HOME/.t3 PATH=$OPT/bin:/usr/bin:/bin"
say "5. À faire à la main (dans l'ordre)"
cat <<EOF

 a) Clé OpenCode Go DÉDIÉE (créer une clé neuve avec plafond de dépense, PAS la tienne) :
      $AS_AGENT opencode auth login

 b) Vérifier qu'aucun MCP de l'hôte n'est vu (attendu : 0) :
      $AS_AGENT opencode debug config --standalone | grep -cE '"(postgres|sqlite)"'

 c) Jumelage — DANS l'environnement d'abord (affiche un code) :
      $AS_AGENT t3 pair --label host-dev --ttl 10m
    puis côté hôte, en tant que dev (sans sudo) :
      t3 environment link http://127.0.0.1:$PORT --pairing-code <CODE> --access full-access
      t3 environment list
    (Jamais l'inverse : pas de 't3 pair' sur l'hôte pour l'environnement.)

 d) Me donner l'identifiant affiché par 't3 environment list' : je lance le jalon 0
    (workflow sandbox-probe) avec concurrency 1.

Retour arrière : sudo bash $0 --rollback-help
EOF
