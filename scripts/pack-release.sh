#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
VERSION="$(node -e "process.stdout.write(require('${ROOT}/package.json').version)")"
OUT="${ROOT}/dist"
mkdir -p "${OUT}"
STAGE="$(mktemp -d)"
trap 'rm -rf "${STAGE}"' EXIT
cp -R "${OUT}/tools" "${STAGE}/" 2>/dev/null || true
cp -R "${OUT}/nodes" "${STAGE}/" 2>/dev/null || true
cp -R "${ROOT}/packages/skills/flowxIntegration" "${STAGE}/flowxIntegration"
cp -R "${ROOT}/schemas" "${STAGE}/schemas"
cp "${ROOT}/README.md" "${STAGE}/README.md"
(cd "${STAGE}" && zip -qr "${OUT}/flowx-toonflow-${VERSION}.zip" .)
echo "Packed ${OUT}/flowx-toonflow-${VERSION}.zip"
