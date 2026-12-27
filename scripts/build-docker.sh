#!/usr/bin/env bash
# 构建 Sabio Docker 镜像
# 用法：
#   bash scripts/build-docker.sh [--no-cache] [--tag <tag>]
# 可选环境变量：
#   REGISTRY=registry.example.org
#   NAMESPACE=demo
#   IMAGE_NAME=sabio-teamchat
#   IMAGE_TAG=0.1.0
#   IMAGE=registry.example.org/demo/sabio-teamchat:0.1.0
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
cd "$REPO_DIR"

usage() {
  sed -n '2,/^set /p' "$SCRIPT_DIR/build-docker.sh" | sed '$d; s/^# \{0,1\}//'
}

NO_CACHE=()
CLI_TAG=""

while [[ $# -gt 0 ]]; do
  case "$1" in
    --no-cache)
      NO_CACHE=(--no-cache)
      shift
      ;;
    -t|--tag)
      if [[ $# -lt 2 ]]; then
        echo "缺少 tag 参数" >&2
        usage
        exit 1
      fi
      CLI_TAG="$2"
      shift 2
      ;;
    --tag=*)
      CLI_TAG="${1#*=}"
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      if [[ -z "$CLI_TAG" ]]; then
        CLI_TAG="$1"
        shift
      else
        echo "未知参数：$1" >&2
        usage
        exit 1
      fi
      ;;
  esac
done

if ! command -v docker >/dev/null 2>&1; then
  echo "找不到 docker 命令，请先安装或配置 Docker" >&2
  exit 1
fi

if ! command -v node >/dev/null 2>&1; then
  echo "找不到 node 命令，无法读取 package.json 版本号" >&2
  exit 1
fi

IMAGE_NAME="${IMAGE_NAME:-sabio-teamchat}"
PACKAGE_VERSION="$(node -p "require('./package.json').version")"
IMAGE_TAG="${CLI_TAG:-${IMAGE_TAG:-$PACKAGE_VERSION}}"

LOCAL_IMAGE="${IMAGE_NAME}:${IMAGE_TAG}"
TAGS=(-t "$LOCAL_IMAGE")
if [[ -n "${IMAGE:-}" ]]; then
  TAGS+=(-t "$IMAGE")
elif [[ -n "${REGISTRY:-}" || -n "${NAMESPACE:-}" ]]; then
  TAGS+=(-t "${REGISTRY:+$REGISTRY/}${NAMESPACE:+$NAMESPACE/}$LOCAL_IMAGE")
fi

if [[ ${#NO_CACHE[@]} -gt 0 ]]; then
  echo "强制重新构建（--no-cache）"
fi

echo "构建镜像：${LOCAL_IMAGE}"
docker build "${NO_CACHE[@]}" "${TAGS[@]}" .

echo "构建完成：${LOCAL_IMAGE}"
