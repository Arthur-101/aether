#!/usr/bin/env bash
# Builds the frozen Python daemon sidecar on macOS/Linux (Phase 0).
#
# Output: dist/aether-backend/aether-backend (+ _internal/). The Tauri bundle
# copies that folder into the app bundle Resources/aether-backend/.

set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT"

if [[ ! -f "backend/main.py" ]]; then
  echo "Run build_sidecar.sh from the Aether repo root." >&2
  exit 1
fi

PYTHON="${AETHER_PYTHON:-python3}"

"$PYTHON" -m PyInstaller \
  --noconfirm --clean \
  --distpath dist \
  --workpath build \
  aether-backend.spec

EXE="$ROOT/dist/aether-backend/aether-backend"
if [[ ! -f "$EXE" ]]; then
  echo "The sidecar executable was not produced: $EXE" >&2
  exit 1
fi
chmod +x "$EXE"

INTERNAL="$ROOT/dist/aether-backend/_internal"
LITELLM_DATA=(
  "litellm/model_prices_and_context_window_backup.json"
  "litellm/containers/endpoints.json"
  "litellm/llms/openai_like/providers.json"
  "litellm/router_strategy/complexity_router/fuse_presets.json"
  "litellm/litellm_core_utils/tokenizers/anthropic_tokenizer.json"
)
for rel in "${LITELLM_DATA[@]}"; do
  if [[ ! -f "$INTERNAL/$rel" ]]; then
    echo "The sidecar is missing LiteLLM data file: $rel" >&2
    exit 1
  fi
done

echo "Built $EXE"
echo "Verified ${#LITELLM_DATA[@]} LiteLLM data files under _internal/"

PYZ_TOC="$ROOT/build/aether-backend/PYZ-00.toc"
if [[ -f "$PYZ_TOC" ]]; then
  if ! grep -q "tiktoken_ext\.openai_public" "$PYZ_TOC"; then
    echo "tiktoken_ext.openai_public is missing from the PYZ; cloud requests will fail to tokenize." >&2
    exit 1
  fi
  echo "Verified tiktoken_ext.openai_public in the PYZ"
fi
