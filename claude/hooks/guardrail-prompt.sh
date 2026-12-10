#!/bin/bash
# UserPromptSubmit hook: guardrail_prompt.txt と、response-format.toml から作った応答形式の指示を出力する。

source ~/.claude/hooks/lib/response-format.sh

cat ~/.claude/guardrail_prompt.txt
printf -- '- 回答は所定フォーマット（%s）で、%s行以内・%s字以内にまとめる。\n' \
  "$(format_sections_joined)" "$PROMPT_MAX_LINES" "$PROMPT_MAX_CHARS"
python3 ~/.claude/hooks/lib/section_form.py describe
