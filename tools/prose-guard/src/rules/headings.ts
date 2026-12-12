// 見出しのルール: 「Xとは：Y」、決まった語の補足括弧、比喩のラベル（「〜の横」「〜係」「〜番」）。
// 判定は nanaism/yomiyasu（MIT License）の yomiyasu_lint.py の heading_colon、redundant_bracket、metaphor_label を元にした。
import type { TxtNode } from "@textlint/ast-node-types";
import type { TextlintRuleModule } from "@textlint/types";
import { collectLines, type VisibleLine } from "./symbols.ts";

function createHeadingRule(re: RegExp, message: string): TextlintRuleModule {
  return (context) => {
    const { Syntax, RuleError, report, locator } = context;
    return collectLines(context, (lines) => {
      for (const l of lines) {
        if (l.node.type !== Syntax.Header) continue;
        const m = re.exec(l.text);
        if (m) report(l.node, new RuleError(message, { padding: locator.range([l.start + m.index, l.start + m.index + m[0].length]) }));
      }
    });
  };
}

export const headingColon = createHeadingRule(/とは[：:]/, "見出しが「Xとは：Y」の形です。「Xの仕組みと使い方」のような名詞句にしてください");

export const redundantBracket = createHeadingRule(
  /（(?:素の出力|いわゆる|概要|詳細|感謝と設計への反映)）/,
  "見出しの補足括弧が、同じ情報の繰り返しか不要な補足になっています。削るか本文に移してください",
);

const LABEL_MAX = 8;
const LABEL_MIN_BODY = 60;
const LABEL_ENDINGS = ["の横", "のそば", "係", "番"];
const LABEL_NOT_ENDINGS = ["関係", "連係", "一番", "二番", "順番", "番号", "様", "さま", "殿", "各位", "御中", "さん", "くん", "ちゃん", "先生", "氏"];
const LABEL_MARKS = /[「『“"（(]/;
const LABEL_NUMBERING = /^(?:[0-9０-９]+[.)．）]|[（(][0-9０-９]+[)）]|[①-⑳]|第[0-9０-９一二三四五六七八九十]+[章節部回条])/;
const LABEL_SEPARATED = /[^\s—―─━・/／:：、，,|｜~〜\-–]\s*[\s—―─━・/／:：、，,|｜~〜\-–]+\s*[^\s—―─━・/／:：、，,|｜~〜\-–]/;
const SENTENCE_END = /[。．.！？!?]$/;

// 見出しと段落の1行目から、記号と番号を除いたラベルを取り出す。ラベルの形でなければ null
export function labelOf(line: string): string | null {
  const raw = line.replace(/^#+\s*/, "").trim();
  if (!raw || SENTENCE_END.test(raw) || LABEL_MARKS.test(raw)) return null;
  const body = raw.replace(LABEL_NUMBERING, "").trim();
  if (LABEL_SEPARATED.test(body) || /[A-Za-z0-9０-９Ａ-Ｚａ-ｚ]/.test(body)) return null;
  if (!/^[ぁ-んァ-ヴー一-龥々〆ヵヶ]+$/u.test(body)) return null;
  if (body.length < 2 || body.length > LABEL_MAX || /[ぁ-ん]{4,}/.test(body)) return null;
  if (LABEL_NOT_ENDINGS.some((w) => body.endsWith(w))) return null;
  return LABEL_ENDINGS.some((w) => body.endsWith(w)) ? body : null;
}

export const metaphorLabel: TextlintRuleModule = (context) => {
  const { Syntax, RuleError, report, locator } = context;
  return collectLines(context, (lines) => {
    const firstLines = new Set<VisibleLine>();
    const seen = new Set<TxtNode>();
    for (const l of lines) {
      if (seen.has(l.node)) continue;
      seen.add(l.node);
      if (l.node.type === Syntax.Header || l.node.type === Syntax.Paragraph) firstLines.add(l);
    }
    for (const l of firstLines) {
      const label = labelOf(l.text);
      if (!label) continue;
      const others = lines.filter((o) => o !== l).map((o) => o.text).join("\n");
      if (others.replace(/\s/g, "").length < LABEL_MIN_BODY) continue;
      // ラベルの漢字・カタカナの語が本文にも出るなら、比喩ではなく本文の語を使ったラベル
      const stem = LABEL_ENDINGS.reduce((s, w) => (s.endsWith(w) ? s.slice(0, -w.length) : s), label);
      const words = stem.match(/[一-龥々〆ヵヶ]{2,}|[ァ-ヴー]{2,}/gu) ?? [];
      if (words.some((w) => others.includes(w))) continue;
      const at = l.text.indexOf(label);
      report(l.node, new RuleError(`「${label}」は比喩のラベルかもしれません。何をする節なのかが分かる名詞句にしてください`, {
        padding: locator.range([l.start + at, l.start + at + label.length]),
      }));
    }
  });
};
