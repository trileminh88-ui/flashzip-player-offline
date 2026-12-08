#!/bin/bash
cd "$(dirname "$0")"
if ! command -v node >/dev/null 2>&1; then
  echo "May chua co Node.js. Hay cai ban LTS tai https://nodejs.org roi bam dup file nay lai."
  read -p "Bam Enter de thoat"; exit 1
fi
node server.js
