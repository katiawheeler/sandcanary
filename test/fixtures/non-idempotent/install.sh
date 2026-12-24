#!/bin/bash
set -euo pipefail
if [ -f /work/.done ]; then
  echo "second install changed the tree"
  exit 1
fi
echo done > /work/.done
