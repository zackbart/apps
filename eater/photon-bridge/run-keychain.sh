#!/bin/zsh
set -euo pipefail

export SPECTRUM_PROJECT_ID="$(security find-generic-password -a eater -s eater-photon-project-id -w)"
export SPECTRUM_PROJECT_SECRET="$(security find-generic-password -a eater -s eater-photon-project-secret -w)"
export PHOTON_ALLOWED_SENDER="$(security find-generic-password -a eater -s eater-photon-allowed-sender -w)"
export PHOTON_BRIDGE_SECRET="$(security find-generic-password -a eater -s eater-photon-bridge-secret -w)"
export EATER_WORKER_URL="https://eater.onemany.workers.dev"

if [[ "${1:-}" == "welcome" ]]; then
  exec npm run welcome
fi

exec npm start
