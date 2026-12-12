#!/bin/bash
# PreToolUse(Bash): 破壊的な git 操作と、commit メッセージへの Claude/Anthropic 系の文言を止める（許可の有無に関係なく効く）。
# 判定は cmd-guard（tools/cmd-guard）がコマンドを構文解析し、rules.toml の set = "always" のルールで行う。
# `git -C <dir> ...`、`bash -c "..."`、パイプ、&&、フラグの順番の入れ替えも、引数の配列で判定する。

bin="${CMD_GUARD_BIN:-$HOME/.claude/bin/cmd-guard}"
if [ ! -x "$bin" ]; then
  # 判定できないまま通さない
  jq -cn --arg reason "cmd-guard が見つからないため止めました: $bin（make deploy claude で入れてください）" \
    '{hookSpecificOutput:{hookEventName:"PreToolUse",permissionDecision:"deny",permissionDecisionReason:$reason}}'
  exit 0
fi
exec "$bin" hook --set always
