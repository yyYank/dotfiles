#!/bin/bash
# PreToolUse hook: 直近のユーザー発言以降に、response-format.toml の uncertainty_section の見出しを
# 「なし」以外で申告した状態でのツール実行を deny する。
# 「申告したら質問して停止し、ユーザーの回答を待つ」を機械的に強制する。

# CLAUDE_GUARD_MODE=auto で起動したセッション（定期実行など）では、ユーザーの返事を待たない
[ "$CLAUDE_GUARD_MODE" = "auto" ] && exit 0

source ~/.claude/hooks/lib/response-format.sh

input=$(cat)
tp=$(printf '%s' "$input" | jq -r '.transcript_path // empty')
[ -n "$tp" ] && [ -f "$tp" ] || exit 0

# 最後の「本物のユーザー発言」(tool_result を含まない user エントリ)以降の
# assistant テキストを連結して取り出す
texts=$(jq -rs '
  [ .[] | select(.type=="user" or .type=="assistant") ] as $es
  | ([ $es | to_entries[]
      | select(.value.type=="user")
      | select([.value.message.content[]? | select(.type=="tool_result")] | length == 0)
      | select((.value.message.content | type) == "string"
               or ([.value.message.content[]? | select(.type=="text")] | length > 0))
      | .key ] | last) as $lu
  | if $lu == null then "" else
      ([ $es[($lu+1):][] | select(.type=="assistant")
         | .message.content[]? | select(.type=="text") | .text ] | join("\n"))
    end
' "$tp" 2>/dev/null)
[ -z "$texts" ] && exit 0

# 見出しと同じ行に値があればそれを、無ければ次の空でない行を値とし、「なし」で始まらないものを数える
heading="【${UNCERTAINTY_SECTION}】"
bad=$(printf '%s' "$texts" | HEADING="$heading" python3 -c '
import os, re, sys
h = os.environ["HEADING"]
lines = sys.stdin.read().splitlines()
bad = 0
for i, line in enumerate(lines):
    if h not in line:
        continue
    value = line.split(h, 1)[1]
    rest = (l for l in lines[i + 1:] if l.strip())
    if not re.sub(r"[\s*：:]", "", value):
        value = next(rest, "")
    if not re.sub(r"^[\s*（(「]+", "", value).startswith("なし"):
        bad += 1
print(bad)
')
if [ "${bad:-0}" -gt 0 ]; then
  jq -cn --arg r "「${UNCERTAINTY_SECTION}」を申告した状態でのツール実行は禁止です。ユーザーに質問し、不明点や独自判断がない状態になるよう努めてください。" \
    '{hookSpecificOutput:{hookEventName:"PreToolUse",permissionDecision:"deny",permissionDecisionReason:$r}}'
fi
exit 0
