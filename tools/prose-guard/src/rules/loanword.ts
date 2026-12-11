// 辞書による語の検出。辞書は TOML で dotfiles に置く。
// [[words]]（from / to / fix）: カタカナ語を無理に訳した語。fix=true は loanword（error・自動修正）、fix=false は loanword-suggest（error・修正しない）
// [[vague]]（word / hint / gloss）: 意味がぼやける比喩・言い回し。vague-wording（error・修正しない）
//   gloss=true の語は、直後に括弧で説明が付いていれば、その箇所と文書中のそれ以降の出現を検出しない
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parse } from "smol-toml";
import type { TxtNode } from "@textlint/ast-node-types";
import type { TextlintFixableRuleModule, TextlintRuleContext, TextlintRuleModule } from "@textlint/types";
import { ConfigError } from "../core/config.ts";
import { isInside } from "./sentences.ts";

export type Word = { from: string; to: string; fix: boolean };
export type Vague = { word: string; hint: string; gloss: boolean };
export type Dict = { words: Word[]; vague: Vague[] };

export const BUNDLED_DICT = fileURLToPath(new URL("../../dict/loanwords.toml", import.meta.url));

export function loadDict(path: string = BUNDLED_DICT): Dict {
  let raw: string;
  try {
    raw = readFileSync(path, "utf8");
  } catch {
    throw new ConfigError(`辞書ファイルを読めません: ${path}`);
  }
  let data: { words?: unknown; vague?: unknown };
  try {
    data = parse(raw);
  } catch (e) {
    throw new ConfigError(`辞書ファイルが TOML として読めません: ${path}: ${(e as Error).message}`);
  }
  const table = (name: "words" | "vague"): Record<string, unknown>[] => {
    const v = data[name] ?? [];
    if (!Array.isArray(v)) throw new ConfigError(`辞書の ${name} は配列にしてください: ${path}`);
    return v;
  };
  const text = (v: unknown) => typeof v === "string" && v !== "";
  const words = table("words").map(({ from, to, fix }, i) => {
    if (!text(from) || !text(to) || typeof fix !== "boolean") {
      throw new ConfigError(`辞書の words の ${i + 1} 件目に from・to（文字列）と fix（真偽値）が必要です: ${path}`);
    }
    return { from, to, fix } as Word;
  });
  const vague = table("vague").map(({ word, hint, gloss = false }, i) => {
    if (!text(word) || !text(hint) || typeof gloss !== "boolean") {
      throw new ConfigError(`辞書の vague の ${i + 1} 件目に word・hint（文字列）が必要で、gloss は真偽値です: ${path}`);
    }
    return { word, hint, gloss } as Vague;
  });
  return { words, vague };
}

// 引用以外の Str ノードで、語の出現位置ごとに onHit を呼ぶ
function eachHit(context: TextlintRuleContext, terms: string[], onHit: (node: TxtNode, term: string, at: number, text: string) => void) {
  const { Syntax, getSource } = context;
  return {
    [Syntax.Str](node: TxtNode) {
      if (isInside(node, "BlockQuote")) return;
      const text = getSource(node);
      for (const term of terms) {
        for (let at = text.indexOf(term); at >= 0; at = text.indexOf(term, at + term.length)) onHit(node, term, at, text);
      }
    },
  };
}

type DictOptions = { dict?: Dict };

function createLoanwordRule(fix: boolean): TextlintFixableRuleModule<DictOptions> {
  const reporter: TextlintFixableRuleModule<DictOptions>["linter"] = (context, options = {}) => {
    const { RuleError, report, fixer, locator } = context;
    const words = new Map((options.dict?.words ?? []).filter((w) => w.fix === fix).map((w) => [w.from, w.to]));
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

export const vagueWording: TextlintRuleModule<DictOptions> = (context, options = {}) => {
  const { RuleError, report, locator } = context;
  const entries = new Map((options.dict?.vague ?? []).map((v) => [v.word, v]));
  const explained = new Set<string>();
  return eachHit(context, [...entries.keys()], (node, word, at, text) => {
    const { hint, gloss } = entries.get(word)!;
    if (gloss && "（(".includes(text[at + word.length] ?? " ")) explained.add(word);
    if (explained.has(word)) return;
    report(node, new RuleError(`「${word}」は意味がぼやける言い回しです。${hint}`, { padding: locator.range([at, at + word.length]) }));
  });
};
