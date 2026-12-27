#!/usr/bin/env bash
set -e

REPO_DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "$REPO_DIR"

echo "📦 安装依赖..."
pnpm install --frozen-lockfile

echo "🔨 编译 SDK..."
pnpm --filter @sanguinius/sabio-client-sdk build

echo "🔨 构建前端..."
pnpm --filter @sanguinius/sabio-web build

echo "🔨 构建文档站..."
pnpm --filter @sanguinius/sabio-docs build

# 检查 .env.prod 存在
if [ ! -f "$REPO_DIR/packages/server/.env.prod" ]; then
  echo "⚠️  找不到 packages/server/.env.prod，请先创建此文件"
  exit 1
fi

echo "🚀 启动/重载 sabio server..."
if pm2 describe sabio > /dev/null 2>&1; then
  pm2 reload ecosystem.config.cjs --update-env
else
  pm2 start ecosystem.config.cjs
fi

# # 启动/重载 HDBSCAN 聚类微服务
# CLUSTER_DIR="$REPO_DIR/packages/cluster-service"
# if [ -f "$CLUSTER_DIR/main.py" ]; then
#   echo "🚀 启动/重载 cluster-service..."
#   if pm2 describe cluster-service > /dev/null 2>&1; then
#     pm2 reload cluster-service
#   else
#     pm2 start main.py \
#       --name cluster-service \
#       --cwd "$CLUSTER_DIR" \
#       --interpreter python
#   fi
# fi

pm2 save

echo "✅ 部署完成！访问 http://localhost:3100"
