#!/bin/bash
# Stop hook: 最終応答が response-format.toml の必須見出しを満たしていなければ
# decision:block で書き直しを強制する。

source ~/.claude/hooks/lib/response-format.sh

input=$(cat)

# 書き直しループ防止(既に Stop hook 起因で継続中なら素通し)
active=$(printf '%s' "$input" | jq -r '.stop_hook_active // false')
[ "$active" = "true" ] && exit 0

tp=$(printf '%s' "$input" | jq -r '.transcript_path // empty')
[ -n "$tp" ] && [ -f "$tp" ] || exit 0

text=$(jq -rs '[.[] | select(.type=="assistant") | .message.content[]? | select(.type=="text") | .text] | last // empty' "$tp")
[ -z "$text" ] && exit 0

missing=""
for name in "${PROMPT_SECTIONS[@]}"; do
  section="【${name}】"
  if ! printf '%s' "$text" | grep -qF "$section"; then
    missing="${missing}${section} "
  fi
done

if [ -n "$missing" ]; then
  jq -cn --arg r "応答に必須セクションが不足しています: ${missing}。以下の形式で書き直してください。
$(format_sections_template)
" \
    '{decision:"block", reason:$r}'
  exit 0
fi

# 見出しごとの形（箇条書き / 文章）と字数
violations=$(printf '%s' "$text" | python3 ~/.claude/hooks/lib/section_form.py check)
if [ -n "$violations" ]; then
  jq -cn --arg r "見出しの書き方が指定と違います。直して書き直してください。
${violations}
$(python3 ~/.claude/hooks/lib/section_form.py describe)" \
    '{decision:"block", reason:$r}'
fi
exit 0
