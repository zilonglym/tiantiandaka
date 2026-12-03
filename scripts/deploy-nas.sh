#!/usr/bin/env bash
# 一键发布到飞牛 OS：本地构建 -> 同步代码 -> 容器重建 -> 健康检查。
# 只同步代码目录，不重建镜像，通常 20-40 秒完成。
set -euo pipefail
cd "$(dirname "$0")/.."

DEPLOY_ENV_FILE="${DEPLOY_ENV_FILE:-.env.deploy}"
if [ -f "$DEPLOY_ENV_FILE" ]; then
  # shellcheck disable=SC1090
  set -a && . "$DEPLOY_ENV_FILE" && set +a
fi

: "${NAS_HOST:?请在 .env.deploy 中配置 NAS_HOST（参考 .env.deploy.example）}"
: "${NAS_PATH:?请在 .env.deploy 中配置 NAS_PATH}"
NAS_USER="${NAS_USER:-zhaoyuan}"
NAS_PORT="${NAS_PORT:-22}"
NAS_APP_PORT="${NAS_APP_PORT:-8080}"
NAS_SSH_KEY="${NAS_SSH_KEY:-$HOME/.ssh/tiantian_nas}"
NAS_SSH_KEY="${NAS_SSH_KEY/#\~/$HOME}"
COMPOSE_CMD="${COMPOSE_CMD:-docker compose}"
SKIP_CI="${SKIP_CI:-0}"

SSH_OPTS=(-p "$NAS_PORT" -o StrictHostKeyChecking=accept-new -o ConnectTimeout=10)
if [ -f "$NAS_SSH_KEY" ]; then
  SSH_OPTS+=(-i "$NAS_SSH_KEY")
fi

run_remote() {
  ssh "${SSH_OPTS[@]}" "$NAS_USER@$NAS_HOST" "$@"
}

if [ "$SKIP_CI" != "1" ]; then
  echo "==> [1/4] 本地校验与构建"
  bash scripts/ci.sh
else
  echo "==> [1/4] 跳过校验，仅构建产物"
  npm run build
fi

echo "==> [2/4] 检查远端依赖是否变化"
LOCAL_LOCK="$({ shasum -a 256 package-lock.json 2>/dev/null || sha256sum package-lock.json; } | awk '{print $1}')"
REMOTE_LOCK="$(run_remote "sha256sum '$NAS_PATH/package-lock.json' 2>/dev/null | awk '{print \$1}'" || true)"
if [ -n "$REMOTE_LOCK" ] && [ "$LOCAL_LOCK" != "$REMOTE_LOCK" ]; then
  echo "依赖清单已变化，代码同步无法生效。" >&2
  echo "请先在 NAS 上重建镜像（见 README「依赖变更时」），或临时使用 --force 跳过该检查。" >&2
  if [ "${FORCE_DEPLOY:-0}" != "1" ]; then
    exit 1
  fi
fi

echo "==> [3/4] 同步代码到 $NAS_HOST:$NAS_PATH"
tar czf - server/src server/scripts client/dist \
  package.json server/package.json client/package.json \
  docker-compose.yml \
  | run_remote "tar xzf - -C '$NAS_PATH'"

# 仓库内的 NAS 覆盖文件按 Compose 自动加载的文件名落盘。
cat docker-compose.nas.yml | run_remote "cat > '$NAS_PATH/docker-compose.override.yml'"

echo "==> [4/4] 重建容器并健康检查"
run_remote "cd '$NAS_PATH' && $COMPOSE_CMD up -d --no-build --force-recreate"

for _ in $(seq 1 20); do
  if curl -fsS --max-time 3 "http://$NAS_HOST:$NAS_APP_PORT/api/health" >/dev/null 2>&1; then
    echo "部署成功：http://$NAS_HOST:$NAS_APP_PORT/"
    exit 0
  fi
  sleep 2
done

echo "健康检查失败，请查看：ssh $NAS_USER@$NAS_HOST 'cd $NAS_PATH && $COMPOSE_CMD logs --tail 50'" >&2
exit 1
