#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
NPM_REGISTRY_URL="https://registry.npmjs.org/"
DRY_RUN="${DRY_RUN:-0}"
SKIP_TESTS="${SKIP_TESTS:-0}"
TEMP_NPMRC=""

# 删除可能包含临时认证配置的文件。
cleanup() {
  if [[ -n "$TEMP_NPMRC" ]]; then
    rm -f "$TEMP_NPMRC"
  fi
}
trap cleanup EXIT

command -v pnpm >/dev/null 2>&1 || {
  echo "错误：未找到 pnpm，请先安装 pnpm 9 或更高版本。" >&2
  exit 1
}

cd "$SCRIPT_DIR"

# 显式 token 只写入临时 npmrc；未传 token 时沿用用户现有 npm 配置。
if [[ -n "${NPM_TOKEN:-}" ]]; then
  REGISTRY_AUTH_PATH="${NPM_REGISTRY_URL#http://}"
  REGISTRY_AUTH_PATH="${REGISTRY_AUTH_PATH#https://}"
  TEMP_NPMRC="$(mktemp)"
  chmod 600 "$TEMP_NPMRC"
  printf '@sanguinius:registry=%s\n//%s:_authToken=${NPM_TOKEN}\n' \
    "$NPM_REGISTRY_URL" "$REGISTRY_AUTH_PATH" >"$TEMP_NPMRC"
  export NPM_CONFIG_USERCONFIG="$TEMP_NPMRC"
fi

echo ">>> TypeScript 类型检查"
pnpm run typecheck

if [[ "$SKIP_TESTS" == "1" ]]; then
  echo ">>> 跳过测试，直接构建"
  pnpm run build
else
  echo ">>> 运行测试并构建"
  pnpm test
fi

# 同时覆盖默认与 scope registry，避免项目 .npmrc 将 scoped 包发往旧地址。
PUBLISH_ARGS=(
  publish
  --no-git-checks
  --access=public
  --registry="$NPM_REGISTRY_URL"
  --@sanguinius:registry="$NPM_REGISTRY_URL"
)
if [[ "$DRY_RUN" == "1" ]]; then
  PUBLISH_ARGS+=(--dry-run)
  echo ">>> Dry run：检查发布包，不上传"
else
  echo ">>> 发布到 $NPM_REGISTRY_URL"
fi

pnpm "${PUBLISH_ARGS[@]}"
