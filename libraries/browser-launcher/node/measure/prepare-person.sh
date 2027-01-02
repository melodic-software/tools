#!/usr/bin/env bash
set -euo pipefail
cd "$(git -C "$(dirname "$0")" rev-parse --show-toplevel)"
apt-get update -qq
apt-get install -y -qq --no-install-recommends xvfb xauth >/dev/null
useradd -m person
printf '[user]\ndefault=person\n' >>/etc/wsl.conf
mv "$PWD" ~person/tools
chown -R person: ~person/tools
