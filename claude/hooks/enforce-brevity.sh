#!/bin/bash
# Stop hook: 最終応答が response-format.toml の [check] の上限を超えていたら block。
# メッセージには [prompt] の値を出す（指示より判定を緩くしてバッファを持たせる）。
# ループ防止は「同一セッションで最大 N 回まで検査」に変更（stop_hook_active では素通ししない）。

source ~/.claude/hooks/lib/response-format.sh

MAX_BLOCK=100

input=$(cat)

tp=$(printf '%s' "$input" | jq -r '.transcript_path // empty')
[ -n "$tp" ] && [ -f "$tp" ] || exit 0

sid=$(printf '%s' "$input" | jq -r '.session_id // "unknown"')
counter="/tmp/claude-brevity-count-${sid}"

text=$(jq -rs '[.[] | select(.type=="assistant") | .message.content[]? | select(.type=="text") | .text] | last // empty' "$tp")
[ -z "$text" ] && exit 0

stripped=$(printf '%s' "$text" | sed '/^```/,/^```/d')
chars=$(printf '%s' "$stripped" | tr -d '[:space:]' | wc -m | tr -d ' ')
lines=$(printf '%s' "$stripped" | grep -c .)

if [ "$chars" -le "$CHECK_MAX_CHARS" ] && [ "$lines" -le "$CHECK_MAX_LINES" ]; then
  rm -f "$counter"
  exit 0
fi

n=$(cat "$counter" 2>/dev/null || echo 0)
n=$((n + 1))
printf '%s' "$n" > "$counter"

# 上限に達したら素通し（無限ループ防止）
if [ "$n" -gt "$MAX_BLOCK" ]; then
  rm -f "$counter"
  exit 0
fi

jq -cn --arg r "応答が制限超過(${chars}字/${lines}行)。${PROMPT_MAX_LINES}行以内・${PROMPT_MAX_CHARS}字以内に収めてね！（${n}/${MAX_BLOCK}回目）" \
  '{decision:"block", reason:$r}'
exit 0