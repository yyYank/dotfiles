// 定型句ルール: 前置き・総括・頼まれていない提案・過剰な修飾。
// 文単位で照合し、段落ごとに削除しても Markdown 構造が壊れない場合だけ自動修正を付ける。
import type { TextlintRuleContext, TextlintFixableRuleModule } from "@textlint/types";
import type { TxtParentNode } from "@textlint/ast-node-types";
import { isInside, splitParagraph, type ParagraphInfo, type Sentence } from "./sentences.ts";

type Pattern = { re: RegExp; fixable: boolean };

type PhraseRuleSpec = {
  message: string;
  patterns: Pattern[];
  // tail: 文書末尾の段落だけを見る
  scope: "all" | "tail";
  // match: 文全体が定型句と一致 / contains: 文中の語句を検出（修正しない）
  mode: "match" | "contains";
};

const P = (re: RegExp, fixable = true): Pattern => ({ re, fixable });

export const introduction: PhraseRuleSpec = {
  message: "情報を増やさない前置きです",
  scope: "all",
  mode: "match",
  patterns: [
    P(/^(ご質問|ご依頼|ご相談)(いただき)?(ありがとうございます|ありがとうございました)[。！!]?$/),
    P(/^(良い|いい|素晴らしい|鋭い)(ご)?質問(です|ですね)[。！!]?$/),
    P(/^(それでは|では|ここから|以下で|以下では)、?(詳しく|順番に|順に)?(説明|解説|ご説明|ご紹介|紹介)(して)?(いき|し)ます[。！!]?$/),
    P(/^(まずは|まず)、?基本的な(ところ|部分|点)から見ていきましょう[。！!]?$/),
    // 後続のリストを指すことが多いので削除はしない
    P(/^ここで(重要|大切|大事)なのは(次|以下)の(点|こと|とおり)です[。：:]?$/, false),
  ],
};

export const summary: PhraseRuleSpec = {
  message: "本文を繰り返すだけの総括です。新しい情報がなければ削ってください",
  scope: "tail",
  mode: "match",
  patterns: [
    P(/^(まとめると|要するに|つまり|総じて)、?(上記|以上|これら|前述)の(内容|点|こと|ポイント)が(重要|大切|大事|ポイント)です[。！!]?$/, false),
    P(/^以上を踏まえて、?.*(対応|検討|判断|進め)(しましょう|してください|すると良いでしょう|するとよいでしょう)[。！!]?$/, false),
    P(/^(以上|上記)が(説明|解説|回答|ポイント|まとめ)(です|となります)[。！!]?$/, false),
  ],
};

export const unsolicitedOffer: PhraseRuleSpec = {
  message: "依頼されていない提案です",
  scope: "tail",
  mode: "match",
  patterns: [
    P(/^(必要|ご必要|ご希望|ご要望)(であれば|でしたら|があれば|に応じて)、?.*(できます|いたします|します|お知らせください|お申し付けください)[。！!]?$/),
    P(/^(他に|ほかに)も?、?(ご質問|質問|気になる(点|こと)|不明点)(など)?があれば、?.*(ください|どうぞ)[。！!]?$/),
    P(/^お気軽に.*(ください|どうぞ)[。！!]?$/),
  ],
};

export const emptyEmphasis: PhraseRuleSpec = {
  message: "情報量の少ない強調表現です。必要な強調か確認してください",
  scope: "all",
  mode: "contains",
  patterns: [P(/非常に|極めて|きわめて|圧倒的に|徹底的に|包括的かつ体系的/g, false)],
};

export function collectParagraphs(context: TextlintRuleContext, onDone: (paras: ParagraphInfo[]) => void) {
  const { Syntax, getSource } = context;
  const paras: ParagraphInfo[] = [];
  return {
    [Syntax.Paragraph](node: TxtParentNode) {
      if (isInside(node, "BlockQuote")) return;
      paras.push(splitParagraph(node, getSource(node)));
    },
    [`${Syntax.Document}:exit`]() {
      onDone(paras);
    },
  };
}

// 段落全体を消すとリスト項目が空になる場合などは修正しない
function canRemove(para: ParagraphInfo, s: Sentence): boolean {
  if (s.hasCode || s.hasUrl) return false;
  const wholeParagraph = para.sentences.length === 1;
  return !(wholeParagraph && para.inListItem);
}

export function createPhraseRule(spec: PhraseRuleSpec): TextlintFixableRuleModule {
  const reporter = (context: TextlintRuleContext) => {
    const { RuleError, report, fixer, locator } = context;
    return collectParagraphs(context, (paras) => {
      const targets = spec.scope === "tail" ? paras.slice(-1) : paras;
      for (const para of targets) {
        for (const s of para.sentences) {
          if (spec.mode === "contains") {
            for (const { re } of spec.patterns) {
              for (const m of s.text.matchAll(re)) {
                const at = para.source.indexOf(s.text, s.start) + m.index!;
                report(para.node, new RuleError(`${spec.message}: ${m[0]}`, { padding: locator.range([at, at + m[0].length]) }));
              }
            }
            continue;
          }
          const hit = spec.patterns.find((p) => p.re.test(s.text));
          if (!hit) continue;
          const padding = locator.range([s.start, s.end]);
          if (hit.fixable && canRemove(para, s)) {
            report(para.node, new RuleError(spec.message, { padding, fix: fixer.removeRange([s.start, s.removeEnd]) }));
          } else {
            report(para.node, new RuleError(spec.message, { padding }));
          }
        }
      }
    });
  };
  return { linter: reporter, fixer: reporter };
}
