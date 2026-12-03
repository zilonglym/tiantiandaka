#!/usr/bin/env bash
# 本地 CI：依赖检查 + 自动化测试 + 生产构建。
set -euo pipefail
cd "$(dirname "$0")/.."

if [ ! -d node_modules ]; then
  echo "==> 安装依赖"
  npm ci
fi

echo "==> 运行自动化测试"
npm test

echo "==> 构建 H5 产物"
npm run build

echo "==> 生产依赖审计"
npm audit --omit=dev || true

echo "CI 通过：测试与构建均成功。"
