#!/bin/bash
# Stop hook: 最終応答の定型句（前置き・総括・頼まれていない提案）を prose-guard で検査し、違反なら1回だけ差し戻す。
# 長さと見出しの形は enforce-brevity.sh / require-uncertainty.sh が担当する。本体は tools/prose-guard。

bin="${PROSE_GUARD_BIN:-$HOME/.claude/bin/prose-guard}"
if [ ! -x "$bin" ]; then
  echo "prose-guard が見つかりません: $bin" >&2
  exit 1
fi
exec "$bin" hook claude-stop
