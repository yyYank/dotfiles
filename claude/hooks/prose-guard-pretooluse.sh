#!/bin/bash
# PreToolUse(Bash): gh pr/issue の create/edit/comment/review で投稿する本文を prose-guard で検査する。
# 本文を確定できないコマンド（コマンド置換・ヒアドキュメント・パイプ・複文など）は deny し、prose-guard gh を案内する。

bin="${PROSE_GUARD_BIN:-$HOME/.claude/bin/prose-guard}"
if [ ! -x "$bin" ]; then
  echo "prose-guard が見つかりません: $bin" >&2
  exit 1
fi
exec "$bin" hook claude-pretooluse
