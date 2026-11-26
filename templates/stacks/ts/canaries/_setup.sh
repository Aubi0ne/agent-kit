#!/usr/bin/env bash
# Worktree jetable des canaries : réutilise les dépendances du dépôt (aucune ne pointe vers le code).
set -euo pipefail
ln -s "$ROOT/node_modules" node_modules
