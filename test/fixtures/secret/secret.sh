#!/bin/bash
set -euo pipefail
if ! bash /work/fetch.sh npm.private.example; then
  echo "npm ERR! code E401 NPM_TOKEN"
  exit 1
fi
