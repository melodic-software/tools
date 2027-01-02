#!/usr/bin/env bash
set -euo pipefail
version=$(curl -fsSL https://nodejs.org/dist/latest-v24.x/SHASUMS256.txt | grep -o 'node-v[0-9.]*-linux-x64.tar.gz' | sed -n 1p)
curl -fsSL "https://nodejs.org/dist/latest-v24.x/$version" | tar -xz -C /usr/local --strip-components=1
cd "$(git -C "$(dirname "$0")" rev-parse --show-toplevel)"
npm ci --ignore-scripts --no-audit --no-fund | tail -1
