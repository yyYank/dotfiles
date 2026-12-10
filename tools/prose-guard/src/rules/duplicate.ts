// 文の重複・高類似を検出する（警告のみ）。意味的な重複は対象外で、文字 bigram の Jaccard 係数で近似する。
import type { TextlintRuleModule } from "@textlint/types";
import { collectParagraphs } from "./phrases.ts";

const MIN_LENGTH = 10;

function normalize(text: string): string {
  return text.replace(/[\s、。，．,.！？!?「」『』（）()]/g, "");
}

function bigrams(text: string): Set<string> {
  const set = new Set<string>();
  for (let i = 0; i < text.length - 1; i++) set.add(text.slice(i, i + 2));
  return set;
}

export function similarity(a: string, b: string): number {
  const x = bigrams(normalize(a));
  const y = bigrams(normalize(b));
  if (x.size === 0 || y.size === 0) return 0;
  let inter = 0;
  for (const g of x) if (y.has(g)) inter++;
  return inter / (x.size + y.size - inter);
}

const duplicate: TextlintRuleModule<{ threshold?: number }> = (context, options = {}) => {
  const { RuleError, report, locator } = context;
  const threshold = options.threshold ?? 0.8;
  return collectParagraphs(context, (paras) => {
    const seen: string[] = [];
    for (const para of paras) {
      for (const s of para.sentences) {
        if (normalize(s.text).length < MIN_LENGTH || s.hasCode) continue;
        if (seen.some((prev) => similarity(prev, s.text) >= threshold)) {
          report(para.node, new RuleError("前の文とほぼ同じ内容です", { padding: locator.range([s.start, s.end]) }));
        } else {
          seen.push(s.text);
        }
      }
    }
  });
};

export default duplicate;
