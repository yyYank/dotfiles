// カタカナ語を無理に訳した語の検出。辞書は TOML（[[words]] に from / to / fix）で dotfiles に置く。
// fix=true の語は loanword（error・自動修正）、fix=false の語は loanword-suggest（warning）が担当する。
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parse } from "smol-toml";
import type { TxtNode } from "@textlint/ast-node-types";
import type { TextlintFixableRuleModule, TextlintRuleContext } from "@textlint/types";
import { ConfigError } from "../core/config.ts";
import { isInside } from "./sentences.ts";

export type Word = { from: string; to: string; fix: boolean };

export const BUNDLED_DICT = fileURLToPath(new URL("../../dict/loanwords.toml", import.meta.url));

export function loadDict(path: string = BUNDLED_DICT): Word[] {
  let raw: string;
  try {
    raw = readFileSync(path, "utf8");
  } catch {
    throw new ConfigError(`辞書ファイルを読めません: ${path}`);
  }
  let words: unknown;
  try {
    words = (parse(raw) as { words?: unknown }).words ?? [];
  } catch (e) {
    throw new ConfigError(`辞書ファイルが TOML として読めません: ${path}: ${(e as Error).message}`);
  }
  if (!Array.isArray(words)) throw new ConfigError(`辞書の words は配列にしてください: ${path}`);
  return words.map((w, i) => {
    const { from, to, fix } = w as Partial<Word>;
    if (typeof from !== "string" || !from || typeof to !== "string" || !to || typeof fix !== "boolean") {
      throw new ConfigError(`辞書の ${i + 1} 件目に from・to（文字列）と fix（真偽値）が必要です: ${path}`);
    }
    return { from, to, fix };
  });
}

// 引用以外の Str ノードで、語の出現位置ごとに onHit を呼ぶ
function eachHit(context: TextlintRuleContext, terms: string[], onHit: (node: TxtNode, term: string, at: number) => void) {
  const { Syntax, getSource } = context;
  return {
    [Syntax.Str](node: TxtNode) {
      if (isInside(node, "BlockQuote")) return;
      const text = getSource(node);
      for (const term of terms) {
        for (let at = text.indexOf(term); at >= 0; at = text.indexOf(term, at + term.length)) onHit(node, term, at);
      }
    },
  };
}

function createLoanwordRule(fix: boolean): TextlintFixableRuleModule<{ words?: Word[] }> {
  const reporter: TextlintFixableRuleModule<{ words?: Word[] }>["linter"] = (context, options = {}) => {
    const { RuleError, report, fixer, locator } = context;
    const words = new Map((options.words ?? []).filter((w) => w.fix === fix).map((w) => [w.from, w.to]));
    return eachHit(context, [...words.keys()], (node, from, at) => {
      const to = words.get(from)!;
      const padding = locator.range([at, at + from.length]);
      if (fix) {
        report(node, new RuleError(`「${from}」は「${to}」と書いてください`, { padding, fix: fixer.replaceTextRange([at, at + from.length], to) }));
      } else {
        report(node, new RuleError(`「${from}」は無理な訳語かもしれません。「${to}」で通じるか確認してください`, { padding }));
      }
    });
  };
  return { linter: reporter, fixer: reporter };
}

export const loanword = createLoanwordRule(true);
export const loanwordSuggest = createLoanwordRule(false);
