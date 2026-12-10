"""response-format.toml の form 指定（bullets / prose）を扱う。

  python3 section_form.py describe   guardrail 用の説明行を出力する
  python3 section_form.py check      標準入力の応答を検査し、違反を1行ずつ出力する
"""

import os
import re
import sys
import tomllib

BULLET = re.compile(r"^\s*(?:[-*・]|\d+[.)])\s+")

with open(os.path.expanduser("~/.claude/response-format.toml"), "rb") as f:
    CONF = tomllib.load(f)
SECTIONS = CONF["prompt"]["sections"]
CHECK = CONF["check"]


def count_chars(s):
    return len(re.sub(r"\s", "", s))


def describe(sec):
    if sec.get("form") == "bullets":
        return f"【{sec['name']}】は箇条書きだけで書く（最大{sec['max_items']}項目・1項目{sec['max_item_chars']}字以内）"
    if sec.get("form") == "prose":
        return f"【{sec['name']}】は箇条書きを使わず文章で書く（1文{sec['max_sentence_chars']}字以内）"
    return None


def bodies(text):
    """見出しごとの本文を返す。見出しの前後の ** は除く"""
    names = [s["name"] for s in SECTIONS]
    pattern = "|".join(re.escape(f"【{n}】") for n in names)
    parts = re.split(f"({pattern})", text)
    out = {}
    for i in range(1, len(parts) - 1, 2):
        body = re.sub(r"^\s*\*+", "", parts[i + 1])
        body = re.sub(r"\*+\s*$", "", body)
        out[parts[i][1:-1]] = body
    return out


def check(text):
    errors = []
    found = bodies(text)
    for sec in SECTIONS:
        form, name = sec.get("form"), sec["name"]
        if form is None or name not in found:
            continue
        lines = [l for l in found[name].splitlines() if l.strip()]
        if form == "bullets":
            if any(not BULLET.match(l) for l in lines):
                errors.append(f"【{name}】に箇条書き以外の行がある")
            items = [BULLET.sub("", l) for l in lines if BULLET.match(l)]
            if len(items) > sec["max_items"]:
                errors.append(f"【{name}】が{len(items)}項目ある（{sec['max_items']}項目以内）")
            limit = sec["max_item_chars"] + CHECK["item_chars_slack"]
            for item in items:
                if count_chars(item) > limit:
                    errors.append(f"【{name}】の項目が{count_chars(item)}字ある（{sec['max_item_chars']}字以内）: {item[:20]}…")
        elif form == "prose":
            if any(BULLET.match(l) for l in lines):
                errors.append(f"【{name}】に箇条書きがある（文章で書く）")
            limit = sec["max_sentence_chars"] + CHECK["sentence_chars_slack"]
            for s in re.split(r"(?<=[。！？!?])|\n", found[name]):
                if count_chars(s) > limit:
                    errors.append(f"【{name}】の1文が{count_chars(s)}字ある（{sec['max_sentence_chars']}字以内）: {s.strip()[:20]}…")
    return errors


if __name__ == "__main__":
    if sys.argv[1] == "describe":
        for sec in SECTIONS:
            d = describe(sec)
            if d:
                print(f"- {d}。")
    else:
        for e in check(sys.stdin.read()):
            print(e)
