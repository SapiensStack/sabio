#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DRY_RUN="${DRY_RUN:-0}"
SKIP_TESTS="${SKIP_TESTS:-0}"

# 优先使用项目虚拟环境，避免误用系统 Python。
if [[ -x "$SCRIPT_DIR/.venv/bin/python" ]]; then
  PYTHON_BIN="$SCRIPT_DIR/.venv/bin/python"
else
  PYTHON_BIN="${PYTHON_BIN:-python3}"
fi

command -v "$PYTHON_BIN" >/dev/null 2>&1 || {
  echo "错误：未找到 Python：$PYTHON_BIN" >&2
  exit 1
}

for module in build twine; do
  if ! "$PYTHON_BIN" -c "import $module" >/dev/null 2>&1; then
    echo "错误：缺少 Python 模块 $module。" >&2
    echo "请先运行：$PYTHON_BIN -m pip install build twine" >&2
    exit 1
  fi
done

cd "$SCRIPT_DIR"

if [[ "$SKIP_TESTS" != "1" ]] && "$PYTHON_BIN" -c 'import pytest' >/dev/null 2>&1; then
  echo ">>> 运行 Python 测试"
  "$PYTHON_BIN" -m pytest tests
elif [[ "$SKIP_TESTS" == "1" ]]; then
  echo ">>> 已通过 SKIP_TESTS=1 跳过测试"
else
  echo ">>> 未安装 pytest，跳过测试"
fi

echo ">>> 清理并构建 Python 分发包"
rm -rf dist
"$PYTHON_BIN" -m build
"$PYTHON_BIN" -m twine check dist/*

if [[ "$DRY_RUN" == "1" ]]; then
  echo ">>> Dry run：构建和校验完成，不上传"
  exit 0
fi

export TWINE_USERNAME=__token__
if [[ -z "${TWINE_PASSWORD:-}" && -f "$HOME/.config/sabio/pypi-token" ]]; then
  TWINE_PASSWORD="$(<"$HOME/.config/sabio/pypi-token")"
  TWINE_PASSWORD="${TWINE_PASSWORD%$'\r'}"
fi
if [[ -z "${TWINE_PASSWORD:-}" && -t 0 ]]; then
  read -rsp "PyPI API Token: " TWINE_PASSWORD
  echo
fi
export TWINE_PASSWORD="${TWINE_PASSWORD:?请在终端输入 PyPI API Token 或通过 CI 密钥设置 TWINE_PASSWORD}"
echo ">>> 上传 Python 分发包到 PyPI"
"$PYTHON_BIN" -m twine upload --repository-url https://upload.pypi.org/legacy/ dist/*
