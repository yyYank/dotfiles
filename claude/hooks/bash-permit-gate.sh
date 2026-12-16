#!/bin/bash
# PreToolUse(Bash): 直近のユーザー発言に「y / ok / 許可」が無い間は、Bash 経由の gh / git 書き込み系を
# 機械的に deny する（edit-permit-gate.sh と同じフラグを共有。読み取り系は許可不要）。
# 書き込み系かどうかは cmd-guard（tools/cmd-guard）がコマンドを構文解析し、rules.toml の set = "permit" のルールで判定する。

# CLAUDE_GUARD_MODE=auto で起動したセッション（定期実行など）では、ユーザーの返事を待たない
[ "$CLAUDE_GUARD_MODE" = "auto" ] && exit 0

input=$(cat)
cmd=$(printf '%s' "$input" | jq -r '.tool_input.command // empty')
[ -z "$cmd" ] && exit 0

# フラグは session 単位(permit-flag.sh と対応)
sid=$(printf '%s' "$input" | jq -r '.session_id // "unknown"')
flag="/tmp/claude-edit-permit-${sid}"
log="/tmp/claude-permit.log"
printf '%s bash-gate flag=%s cmd=%.40s\n' "$(date +%FT%T)" "$([ -f "$flag" ] && echo yes || echo no)" "$cmd" >> "$log"
if [ -f "$flag" ]; then
  exit 0
fi

bin="${CMD_GUARD_BIN:-$HOME/.claude/bin/cmd-guard}"
if [ ! -x "$bin" ]; then
  # 判定できないまま通さない
  jq -cn --arg reason "cmd-guard が見つからないため止めました: $bin（make deploy claude で入れてください）" \
    '{hookSpecificOutput:{hookEventName:"PreToolUse",permissionDecision:"deny",permissionDecisionReason:$reason}}'
  exit 0
fi
printf '%s' "$input" | exec "$bin" hook --set permit
