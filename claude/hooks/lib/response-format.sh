#!/bin/bash
# ~/.claude/response-format.toml を読み、シェル変数として展開する。各フックから source する。
# PROMPT_MAX_CHARS / PROMPT_MAX_LINES / UNCERTAINTY_SECTION
# PROMPT_SECTIONS / PROMPT_HINTS（同じ添字で対応する配列）
# CHECK_MAX_CHARS / CHECK_MAX_LINES

eval "$(python3 - <<'PY'
import os, shlex, tomllib

with open(os.path.expanduser("~/.claude/response-format.toml"), "rb") as f:
    c = tomllib.load(f)
p, k = c["prompt"], c["check"]
q = lambda xs: "(" + " ".join(shlex.quote(x) for x in xs) + ")"
print(f"PROMPT_MAX_CHARS={int(p['max_chars'])}")
print(f"PROMPT_MAX_LINES={int(p['max_lines'])}")
print(f"UNCERTAINTY_SECTION={shlex.quote(p['uncertainty_section'])}")
print("PROMPT_SECTIONS=" + q(s["name"] for s in p["sections"]))
print("PROMPT_HINTS=" + q(s["hint"] for s in p["sections"]))
print(f"CHECK_MAX_CHARS={int(k['max_chars'])}")
print(f"CHECK_MAX_LINES={int(k['max_lines'])}")
PY
)"

# 「【A】／【B】…」形式の見出し一覧
format_sections_joined() {
  local out="" s
  for s in "${PROMPT_SECTIONS[@]}"; do
    out="${out:+${out}／}【${s}】"
  done
  printf '%s' "$out"
}

# 書き直し用のテンプレート（見出しと説明を交互に並べる。箇条書きの続きと読まれないよう見出しの間に空行を入れる）
format_sections_template() {
  local i
  for i in "${!PROMPT_SECTIONS[@]}"; do
    printf '**【%s】**\n（%s）\n\n' "${PROMPT_SECTIONS[$i]}" "${PROMPT_HINTS[$i]}"
  done
}
