#!/bin/bash
# Stop hook: 最終応答に着手宣言(「進めます」等)が含まれていたら decision:block で
# 「進める許可をいただけますか？」という許可依頼形への書き直しを強制する。
# コードブロック内は検査対象から除外。

# CLAUDE_GUARD_MODE=auto で起動したセッション（定期実行など）では、ユーザーの返事を待たない
[ "$CLAUDE_GUARD_MODE" = "auto" ] && exit 0

input=$(cat)

# 書き直しループ防止(既に Stop hook 起因で継続中なら素通し)
active=$(printf '%s' "$input" | jq -r '.stop_hook_active // false')
[ "$active" = "true" ] && exit 0

tp=$(printf '%s' "$input" | jq -r '.transcript_path // empty')
[ -n "$tp" ] && [ -f "$tp" ] || exit 0

text=$(jq -rs '[.[] | select(.type=="assistant") | .message.content[]? | select(.type=="text") | .text] | last // empty' "$tp")
[ -z "$text" ] && exit 0

stripped=$(printf '%s' "$text" | sed '/^```/,/^```/d')

pattern='進めます|実装します|続けます|着手します|再開します|進めていきます|作業を始めます'
hit=$(printf '%s' "$stripped" | grep -oE "$pattern" | head -1)

if [ -n "$hit" ]; then
  jq -cn --arg r "着手宣言(「${hit}」)を検出。方針を見せてユーザーの判断を待とう！一緒に進めるほうがうまくいくよ。許可を得るまで実装・編集ツールは実行しない。執拗に許可を求めず、会話の中で自然に合意を得てね。" \
    '{decision:"block", reason:$r}'
fi
exit 0
