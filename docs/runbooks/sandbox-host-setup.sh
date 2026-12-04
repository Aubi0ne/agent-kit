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
#   5. installe t3-agent-sync.path : à chaque `t3 update` côté dev, T3 est
#      recopié et l'environnement redémarré tout seul (rien à relancer).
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
SELF="$(readlink -f "$0")"
# Se placer hors du home de dev : t3-agent ne peut pas « stat » le dossier courant.
cd /
export SYSTEMD_PAGER=""   # pas de pager « less » au milieu du script

AGENT_USER=t3-agent
AGENT_HOME=/var/lib/t3-agent          # = StateDirectory de l'unité
OPT=/opt/t3-agent                     # toolchain root:root, lecture seule
SRV=/srv/t3-agent                     # clones et worktrees de l'agent
UNIT=t3-agent-t3.service
PORT=3780                             # loopback uniquement
OPENCODE_PORT=49375                   # daemon opencode de t3-agent (dev : 49374)
MEMORY_MAX=1500M
MEMORY_HIGH=1200M
SYNC_BIN=/usr/local/libexec/t3-agent-setup   # copie root de CE script (jamais exécuté depuis le home de dev)
SYNC_PATH=t3-agent-sync.path
SYNC_SERVICE=t3-agent-sync.service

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
  sudo systemctl disable --now $SYNC_PATH $UNIT
  sudo rm -f /etc/systemd/system/{$UNIT,$SYNC_PATH,$SYNC_SERVICE} $SYNC_BIN
  sudo systemctl daemon-reload
  sudo userdel $AGENT_USER
  sudo rm -rf $OPT $SRV $AGENT_HOME /var/cache/t3-agent
Rien d'autre n'est modifié sur l'hôte (ni dev, ni ~/.t3, ni Docker).
EOF
}
[[ "${1:-}" == "--rollback-help" ]] && { rollback_help; exit 0; }

# Copie le T3 du service de dev dans $OPT/t3 et redémarre l'environnement si la
# version a changé. Appelée par l'installation ET automatiquement par
# $SYNC_PATH à chaque mise à jour de T3 côté dev (aucune action humaine).
sync_t3() {
  [[ "$T3_BIN" =~ ^$DEV_HOME/\.t3/runtime/versions/[A-Za-z0-9._-]+/t3$ ]] \
    || die "Chemin T3 inattendu dans $DEV_T3_UNIT : '$T3_BIN'"
  [[ -f "$SRC_T3/.install-complete" ]] || die "T3 $T3_VERSION pas encore fini d'installer."
  local before; before=$(cat "$OPT/t3/.agent-version" 2>/dev/null || echo none)
  if [[ "$before" == "$T3_VERSION" ]]; then echo "T3 déjà à jour ($T3_VERSION)."; return 0; fi
  install -d -m 0755 "$OPT"
  # rsync écrit dans des fichiers temporaires puis renomme : le serveur en cours
  # garde son ancien binaire jusqu'au redémarrage.
  rsync -a --delete --no-devices --no-specials "$SRC_T3/" "$OPT/t3/"
  echo "$T3_VERSION" > "$OPT/t3/.agent-version"
  chown -R root:root "$OPT/t3"
  chmod -R u=rwX,go=rX "$OPT/t3"   # pose les modes : supprime tout bit setuid
  echo "T3 de l'environnement : $before → $T3_VERSION"
  if systemctl is-active -q "$UNIT"; then
    systemctl restart "$UNIT" && echo "$UNIT redémarré."
  fi
}

if [[ "${1:-}" == "--sync-t3" ]]; then
  [[ $EUID -eq 0 ]] || die "À lancer en root."
  sync_t3
  exit 0
fi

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
sync_t3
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
echo "T3 suivra automatiquement les mises à jour de dev (étape 5). node/opencode/just restent figés."

# -----------------------------------------------------------------------------
# 3. Arborescence et clone propre à l'agent
#    Le clone est fait EN TANT QUE dev (jamais git en root dans l'arbre de dev),
#    puis déplacé et donné à t3-agent. Pas de hooks copiés, config neuve.
# -----------------------------------------------------------------------------
say "3. $SRV et clone d'agent-kit"
install -d -o "$AGENT_USER" -g "$AGENT_USER" -m 0750 "$SRV" "$SRV/repos" "$SRV/probe"
CLONE="$SRV/repos/agent-kit"
AS_AGENT_GIT=(runuser -u "$AGENT_USER" -- env HOME="$AGENT_HOME" git -C "$CLONE")
# Un clone resté en HEAD détaché vient d'une installation interrompue : il est jetable.
if [[ -d "$CLONE/.git" ]] && ! "${AS_AGENT_GIT[@]}" symbolic-ref -q HEAD >/dev/null; then
  warn "Clone incomplet d'une exécution précédente : recréé."
  rm -rf "$CLONE"
fi
if [[ ! -d "$CLONE/.git" ]]; then
  stage=$(mktemp -d)
  chown "$DEV_USER:$DEV_USER" "$stage"
  # En dev : clone local, puis récupération de origin/main de dev (la version GitHub
  # la plus récente connue), pour ne pas dépendre de ce que dev a en checkout.
  runuser -u "$DEV_USER" -- git -c advice.detachedHead=false clone -q --no-hardlinks "$SRC_REPO" "$stage/agent-kit"
  runuser -u "$DEV_USER" -- git -C "$stage/agent-kit" fetch -q origin "+refs/remotes/origin/main:refs/remotes/origin/main"
  runuser -u "$DEV_USER" -- git -C "$stage/agent-kit" checkout -q -B main origin/main
  mv "$stage/agent-kit" "$CLONE"
  rmdir "$stage"
  chown -R "$AGENT_USER:$AGENT_USER" "$CLONE"
  "${AS_AGENT_GIT[@]}" remote set-url origin "$REPO_URL"
fi
runuser -u "$AGENT_USER" -- env HOME="$AGENT_HOME" git config --global user.name  "t3-agent"
runuser -u "$AGENT_USER" -- env HOME="$AGENT_HOME" git config --global user.email "t3-agent@localhost"
echo "clone : $("${AS_AGENT_GIT[@]}" log -1 --oneline --decorate)"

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
# opencode lance un daemon « géré » sur un port FIXE (49374 par défaut). Ce port
# est déjà pris par le daemon de dev : sans port dédié, l'opencode de t3-agent
# parlerait au daemon de dev en loopback (constaté : `auth login` → 500).
# La vraie coupure du loopback de l'hôte arrive avec PrivateNetwork (#66).
runuser -u "$AGENT_USER" -- env HOME="$AGENT_HOME" PATH="$OPT/bin:/usr/bin:/bin" \
  opencode service set port "$OPENCODE_PORT" >/dev/null
echo "opencode de $AGENT_USER : daemon sur 127.0.0.1:$OPENCODE_PORT"
# Réglages T3 de l'environnement. Sans linkedEnvironmentsEnabled, il refuse le lien
# depuis le T3 de dev ; sans providerInstances.opencode, aucun agent ne démarre.
# (« Linked environments is off on that machine »). Fusion, sans écraser le reste.
# Serveur arrêté pendant l'écriture : il ne doit pas réécrire le fichier par-dessus.
systemctl stop "$UNIT" 2>/dev/null || true
runuser -u "$AGENT_USER" -- install -d -m 0700 "$AGENT_HOME/.t3/userdata"
runuser -u "$AGENT_USER" -- python3 -c '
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
systemctl enable --now "$UNIT"
sleep 5
systemctl --no-pager --lines=5 status "$UNIT" || true
systemctl show "$UNIT" -p User,NoNewPrivileges,ProtectHome,PrivateTmp,InaccessiblePaths,MemoryMax

# -----------------------------------------------------------------------------
# 5. Suivi automatique des mises à jour de T3
#    `t3 update` côté dev réécrit l'ExecStart de t3code.service : systemd le voit
#    et lance `--sync-t3`, qui recopie T3 et redémarre l'environnement.
#    Le script exécuté est une copie root:root dans $SYNC_BIN, jamais celle du
#    worktree de dev (sinon dev pourrait faire exécuter n'importe quoi en root).
# -----------------------------------------------------------------------------
say "5. Suivi automatique des mises à jour de T3"
install -D -o root -g root -m 0755 "$SELF" "$SYNC_BIN"
cat > "/etc/systemd/system/$SYNC_SERVICE" <<EOF
# Géré par agent-kit docs/runbooks/sandbox-host-setup.sh (#64).
[Unit]
Description=Aligner le T3 de l'environnement t3-agent sur celui de dev

[Service]
Type=oneshot
ExecStart=$SYNC_BIN --sync-t3
EOF
cat > "/etc/systemd/system/$SYNC_PATH" <<EOF
# Géré par agent-kit docs/runbooks/sandbox-host-setup.sh (#64).
[Unit]
Description=Surveiller les mises à jour de T3 côté dev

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
AS_AGENT="cd / && sudo -u $AGENT_USER env HOME=$AGENT_HOME T3CODE_HOME=$AGENT_HOME/.t3 PATH=$OPT/bin:/usr/bin:/bin"
say "6. À faire à la main (dans l'ordre)"
cat <<EOF

 a) Clé OpenCode Go DÉDIÉE (créer une clé neuve avec plafond de dépense, PAS la tienne) :
      $AS_AGENT opencode auth login --standalone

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
