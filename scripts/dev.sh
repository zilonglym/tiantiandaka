#!/usr/bin/env bash
# 本地开发：同时启动后端（8080）与前端 H5 dev server（5173，/api 代理到 8080）。
# 数据库落在仓库内 data/，与 NAS 上的库完全独立。
set -euo pipefail

cd "$(dirname "$0")/.."

trap 'kill 0' EXIT INT TERM

npm run dev --workspace server &
npm run dev --workspace client &

echo "后端 http://127.0.0.1:8080  前端 http://127.0.0.1:5173  （Ctrl+C 结束两个进程）"
wait
