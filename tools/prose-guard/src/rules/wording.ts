// 言い回しのルール: 冗長な「〜することができる」と、打ち消しの多用。
import type { TxtNode } from "@textlint/ast-node-types";
import type { TextlintFixableRuleModule, TextlintRuleModule } from "@textlint/types";
import { isInside } from "./sentences.ts";

const KOTOGA_RE = /(?:する)?ことができ/g;
// 二字以上の漢語・カタカナ語・英数字に続く「することが」だけを消す（「達することができる」→「達できる」にしないため）
const FIXABLE_BEFORE_RE = /(?:\p{Script=Han}{2}|[\p{Script=Katakana}ー]|[A-Za-z0-9])$/u;

const redundantReporter: TextlintFixableRuleModule["linter"] = (context) => {
  const { Syntax, RuleError, report, fixer, locator, getSource } = context;
  return {
    [Syntax.Str](node: TxtNode) {
      if (isInside(node, "BlockQuote")) return;
      const text = getSource(node);
      for (const m of text.matchAll(KOTOGA_RE)) {
        const at = m.index!;
        const padding = locator.range([at, at + m[0].length]);
        if (m[0].startsWith("する") && FIXABLE_BEFORE_RE.test(text.slice(0, at))) {
          report(node, new RuleError("「〜することができる」は「〜できる」と書いてください", { padding, fix: fixer.removeRange([at, at + "することが".length]) }));
        } else {
          report(node, new RuleError("「〜ことができる」は冗長です。可能形（使える・書ける など）で書いてください", { padding }));
        }
      }
    },
  };
};

export const redundantExpression: TextlintFixableRuleModule = { linter: redundantReporter, fixer: redundantReporter };

const NEGATION_RE = /ではなく|わけではな|わけではありません/g;

// 1つの文書に max 回以上あれば、すべての箇所を報告する
export const negationRepetition: TextlintRuleModule<{ max?: number }> = (context, options = {}) => {
  const { Syntax, RuleError, report, locator, getSource } = context;
  const max = options.max ?? 3;
  const hits: Array<{ node: TxtNode; at: number; len: number }> = [];
  return {
    [Syntax.Str](node: TxtNode) {
      if (isInside(node, "BlockQuote")) return;
      for (const m of getSource(node).matchAll(NEGATION_RE)) hits.push({ node, at: m.index!, len: m[0].length });
    },
    [`${Syntax.Document}:exit`]() {
      if (hits.length < max) return;
      for (const h of hits) {
        report(h.node, new RuleError(`打ち消しが文書中に${hits.length}回あります。誤解を防ぐのに要る打ち消しだけを残してください`, { padding: locator.range([h.at, h.at + h.len]) }));
      }
    },
  };
};
