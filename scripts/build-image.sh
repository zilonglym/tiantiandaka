#!/usr/bin/env bash
# 依赖变更时的镜像发布：本机构建 -> 打包 -> 传到 NAS -> 导入。
# 仅当 package.json / package-lock.json 变化时需要使用；日常代码发布用 npm run deploy。
set -euo pipefail
cd "$(dirname "$0")/.."

DEPLOY_ENV_FILE="${DEPLOY_ENV_FILE:-.env.deploy}"
if [ -f "$DEPLOY_ENV_FILE" ]; then
  # shellcheck disable=SC1090
  set -a && . "$DEPLOY_ENV_FILE" && set +a
fi

: "${NAS_HOST:?请先配置 NAS_HOST}"
: "${NAS_PATH:?请先配置 NAS_PATH}"
NAS_USER="${NAS_USER:-zhaoyuan}"
NAS_PORT="${NAS_PORT:-22}"
NAS_SSH_KEY="${NAS_SSH_KEY:-$HOME/.ssh/tiantian_nas}"
NAS_SSH_KEY="${NAS_SSH_KEY/#\~/$HOME}"
IMAGE_TAG="tiantian-goal-workbench:local"

SSH_OPTS=(-p "$NAS_PORT" -o StrictHostKeyChecking=accept-new)
if [ -f "$NAS_SSH_KEY" ]; then
  SSH_OPTS+=(-i "$NAS_SSH_KEY")
fi

echo "==> [1/4] 构建镜像"
docker compose build

echo "==> [2/4] 导出并压缩镜像"
TMP_ARCHIVE="$(mktemp -t tiantian-image).tar.gz"
docker save "$IMAGE_TAG" | gzip -1 > "$TMP_ARCHIVE"
echo "本地产物：$TMP_ARCHIVE（$(du -h "$TMP_ARCHIVE" | cut -f1)）"

cleanup() { rm -f "$TMP_ARCHIVE"; }
trap cleanup EXIT

echo "==> [3/4] 传输到 $NAS_HOST"
scp -P "$NAS_PORT" ${NAS_SSH_KEY:+-i "$NAS_SSH_KEY"} "$TMP_ARCHIVE" \
  "$NAS_USER@$NAS_HOST:$NAS_PATH/tiantian-image.tar.gz"
# 同步依赖清单，让后续 npm run deploy 的依赖哈希校验与本机一致。
scp -P "$NAS_PORT" ${NAS_SSH_KEY:+-i "$NAS_SSH_KEY"} package.json package-lock.json \
  "$NAS_USER@$NAS_HOST:$NAS_PATH/"

echo "==> [4/4] 远端导入并重启"
ssh "${SSH_OPTS[@]}" "$NAS_USER@$NAS_HOST" \
  "cd '$NAS_PATH' && gunzip -c tiantian-image.tar.gz | docker load && rm -f tiantian-image.tar.gz && docker compose up -d --no-build --force-recreate"

echo "镜像发布完成。"
