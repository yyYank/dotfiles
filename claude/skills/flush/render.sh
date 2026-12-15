#!/bin/bash
# 節のHTMLを標準入力で受け取り、template.html に差し込んで ~/Desktop へ出力して開く。
# 使い方: render.sh 'タイトル' '何についての説明かを1文で' < 節のHTML
set -euo pipefail

if [ $# -ne 2 ]; then
  echo "usage: render.sh TITLE LEAD < sections.html" >&2
  exit 2
fi

template="$(cd "$(dirname "$0")" && pwd)/template.html"
out="$HOME/Desktop/flush-$(date +%Y%m%d-%H%M%S).html"

escape() {
  printf '%s' "$1" | sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g'
}

title="$(escape "$1")"
lead="$(escape "$2")"
sections="$(cat)"

if [ -z "$sections" ]; then
  echo "render.sh: 節のHTMLが空です" >&2
  exit 1
fi
if [ -e "$out" ]; then
  echo "render.sh: $out は既に存在します" >&2
  exit 1
fi

while IFS= read -r line; do
  case "$line" in
    '{{TITLE}}') printf '%s\n' "$title" ;;
    '{{LEAD}}') printf '%s\n' "$lead" ;;
    '{{SECTIONS}}') printf '%s\n' "$sections" ;;
    *) printf '%s\n' "$line" ;;
  esac
done < "$template" > "$out"

open "$out"
echo "$out"
