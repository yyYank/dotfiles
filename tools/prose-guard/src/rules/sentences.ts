// 段落を文に分割する。コード・URL を含む文は自動修正の対象から外すために印を付ける。
import type { TxtNode, TxtParentNode } from "@textlint/ast-node-types";

export type Sentence = {
  text: string;
  // 段落ソース内の範囲 [start, end)
  start: number;
  end: number;
  // 削除時に一緒に消す直後の空白を含めた終端
  removeEnd: number;
  hasCode: boolean;
  hasUrl: boolean;
};

export type ParagraphInfo = {
  node: TxtNode;
  source: string;
  sentences: Sentence[];
  // 段落全体が一つのリスト項目の中身か
  inListItem: boolean;
};

const URL_RE = /https?:\/\//;

export function isInside(node: TxtNode, type: string): boolean {
  let p = (node as TxtNode & { parent?: TxtParentNode }).parent;
  while (p) {
    if (p.type === type) return true;
    p = (p as TxtNode & { parent?: TxtParentNode }).parent;
  }
  return false;
}

export function splitParagraph(node: TxtParentNode, source: string): ParagraphInfo {
  const base = node.range[0];
  const codeRanges: Array<[number, number]> = [];
  let hasLinkChild = false;
  for (const child of node.children ?? []) {
    if (child.type === "Code") codeRanges.push([child.range[0] - base, child.range[1] - base]);
    if (child.type === "Link" || child.type === "Image" || child.type === "Html") hasLinkChild = true;
  }
  const sentences: Sentence[] = [];
  const re = /[^。！？!?\n]+[。！？!?]*/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(source))) {
    const start = m.index;
    const end = start + m[0].length;
    let removeEnd = end;
    while (removeEnd < source.length && /[ \t　\n]/.test(source[removeEnd]!)) removeEnd++;
    const text = m[0].trim();
    if (!text) continue;
    sentences.push({
      text,
      start: start + (m[0].length - m[0].trimStart().length),
      end: start + m[0].trimEnd().length,
      removeEnd,
      hasCode: codeRanges.some(([s, e]) => s < end && e > start),
      hasUrl: URL_RE.test(m[0]) || hasLinkChild,
    });
  }
  return { node, source, sentences, inListItem: isInside(node, "ListItem") };
}
