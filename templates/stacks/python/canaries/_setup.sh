#!/usr/bin/env bash
# Worktree jetable des canaries : son propre environnement, depuis le cache uv (rapide, hors ligne si déjà vu).
set -euo pipefail
uv sync --frozen --quiet
