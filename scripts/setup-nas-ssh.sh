#!/usr/bin/env bash
# 一次性配置：为 NAS 生成部署密钥、安装公钥，并把当前用户加入 docker 组。
# 前置条件：已在飞牛 OS「系统设置 -> SSH」开启 SSH，并允许 zhaoyuan 登录。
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

if [ ! -f "$NAS_SSH_KEY" ]; then
  echo "==> 生成部署密钥 $NAS_SSH_KEY"
  ssh-keygen -t ed25519 -N '' -C "tiantian-deploy@$(hostname)" -f "$NAS_SSH_KEY"
fi

echo "==> 安装公钥到 NAS（需要输入一次 NAS 密码）"
ssh-copy-id -i "${NAS_SSH_KEY}.pub" -p "$NAS_PORT" "$NAS_USER@$NAS_HOST"

echo "==> 将 $NAS_USER 加入 docker 组（需要再输入一次 sudo 密码）"
ssh -t -p "$NAS_PORT" -i "$NAS_SSH_KEY" "$NAS_USER@$NAS_HOST" \
  "sudo usermod -aG docker '$NAS_USER' && echo '组已更新，重新登录后生效'"

echo "==> 校验免密 docker"
ssh -p "$NAS_PORT" -i "$NAS_SSH_KEY" "$NAS_USER@$NAS_HOST" 'docker ps --format "{{.Names}}"' \
  || echo "提示：若提示 permission denied，请重新登录一次 NAS 或重启 SSH 会话后重试。"

echo "配置完成，之后运行 npm run deploy 即可发布。"
