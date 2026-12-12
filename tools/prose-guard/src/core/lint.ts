// textlint カーネルでの検査と自動修正。修正は収束するまで繰り返し、最後に再検査する。
import { TextlintKernel, type TextlintKernelRule } from "@textlint/kernel";
import markdownPlugin from "@textlint/textlint-plugin-markdown";
import type { TextlintRuleModule } from "@textlint/types";
import { ConfigError, type Profile } from "./config.ts";
import { toDiagnostic, toResult, type Result } from "./result.ts";
import { createPhraseRule, emptyEmphasis, introduction, summary, unsolicitedOffer } from "../rules/phrases.ts";
import duplicate from "../rules/duplicate.ts";
import { requiredHeadings, unclosedCodeFence } from "../rules/markdown.ts";
import { loadDict, loanword, loanwordSuggest, vagueWording } from "../rules/loanword.ts";
import { negationRepetition, redundantExpression } from "../rules/wording.ts";
import { bareVerbChain, cleftListEnding, copyCommaNoun, countDeclaration, instructionResidue, shortMochiron } from "../rules/shapes.ts";
import { headingColon, metaphorLabel, redundantBracket } from "../rules/headings.ts";
import { dashDecoration, dashInsertion, dashListEnding, emojiProhibited, trailingColon } from "../rules/symbols.ts";

const RULES: Record<string, { rule: TextlintKernelRule["rule"]; severity: "error" | "warning" }> = {
  "redundant-introduction": { rule: createPhraseRule(introduction), severity: "error" },
  "redundant-summary": { rule: createPhraseRule(summary), severity: "error" },
  "unsolicited-offer": { rule: createPhraseRule(unsolicitedOffer), severity: "error" },
  "empty-emphasis": { rule: createPhraseRule(emptyEmphasis), severity: "warning" },
  "duplicate-sentence": { rule: duplicate, severity: "warning" },
  "unclosed-code-fence": { rule: unclosedCodeFence, severity: "error" },
  "required-headings": { rule: requiredHeadings, severity: "error" },
  loanword: { rule: loanword, severity: "error" },
  "loanword-suggest": { rule: loanwordSuggest, severity: "error" },
  "vague-wording": { rule: vagueWording, severity: "error" },
  "redundant-expression": { rule: redundantExpression, severity: "error" },
  "negation-repetition": { rule: negationRepetition, severity: "error" },
  "emoji-prohibited": { rule: emojiProhibited, severity: "error" },
  "dash-decoration": { rule: dashDecoration, severity: "error" },
  "dash-insertion": { rule: dashInsertion, severity: "error" },
  "dash-list-ending": { rule: dashListEnding, severity: "error" },
  "trailing-colon": { rule: trailingColon, severity: "error" },
  "heading-colon": { rule: headingColon, severity: "error" },
  "redundant-bracket": { rule: redundantBracket, severity: "error" },
  "metaphor-label": { rule: metaphorLabel, severity: "error" },
  "short-mochiron": { rule: shortMochiron, severity: "error" },
  "instruction-residue": { rule: instructionResidue, severity: "error" },
  "cleft-list-ending": { rule: cleftListEnding, severity: "error" },
  "count-declaration": { rule: countDeclaration, severity: "error" },
  "copy-comma-noun": { rule: copyCommaNoun, severity: "error" },
  "bare-verb-chain": { rule: bareVerbChain, severity: "error" },
};

// 辞書を読むルール。読み込みの失敗を設定エラーにするため、カーネルに渡す前に読む
const DICT_RULES = new Set(["loanword", "loanword-suggest", "vague-wording"]);

// 長さの検査は既存の enforce-brevity.sh / response-format.toml が担うので外す
const PRESET_DISABLED = new Set(["sentence-length", "max-comma", "max-ten", "max-kanji-continuous-len"]);

const MAX_FIX_PASSES = 3;

async function buildRules(profile: Profile): Promise<TextlintKernelRule[]> {
  const rules: TextlintKernelRule[] = [];
  for (const [ruleId, setting] of Object.entries(profile.rules)) {
    const def = RULES[ruleId];
    if (!def) throw new ConfigError(`未知のルールです: ${ruleId}`);
    if (setting === false) continue;
    const options: Record<string, unknown> = { severity: def.severity, ...(typeof setting === "object" ? setting : {}) };
    if (DICT_RULES.has(ruleId)) options.dict = loadDict(typeof options.dict === "string" ? options.dict : undefined);
    rules.push({ ruleId, rule: def.rule, options });
  }
  if (profile.technicalWritingPreset) {
    // kuromoji の辞書読み込みが重いので document プロファイルでだけ読み込む
    const preset = (await import("textlint-rule-preset-ja-technical-writing")).default as {
      rules: Record<string, TextlintRuleModule>;
      rulesConfig: Record<string, unknown>;
    };
    for (const [id, rule] of Object.entries(preset.rules)) {
      if (PRESET_DISABLED.has(id) || preset.rulesConfig[id] === false) continue;
      const cfg = preset.rulesConfig[id];
      rules.push({ ruleId: `ja-technical-writing/${id}`, rule, options: typeof cfg === "object" ? cfg as object : true });
    }
  }
  return rules;
}

const kernel = new TextlintKernel();
const plugins = [{ pluginId: "markdown", plugin: markdownPlugin }];

export async function lintText(text: string, profile: Profile): Promise<Result> {
  const rules = await buildRules(profile);
  const res = await kernel.lintText(text, { ext: ".md", plugins, rules });
  return toResult(res.messages.map(toDiagnostic));
}

// 文の削除で残った空行を詰める。コードブロックの中は触らない
export function tidyBlankLines(text: string): string {
  const out: string[] = [];
  let fence: string | null = null;
  for (const line of text.split("\n")) {
    const m = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (m) fence = fence === null ? m[1]! : line.trim().startsWith(fence) ? null : fence;
    const blank = fence === null && line.trim() === "";
    if (blank && (out.length === 0 || out[out.length - 1] === "")) continue;
    out.push(blank ? "" : line);
  }
  while (out.length > 0 && out[out.length - 1] === "") out.pop();
  return out.join("\n") + (text.endsWith("\n") ? "\n" : "");
}

export async function fixText(text: string, profile: Profile): Promise<{ output: string; result: Result }> {
  const rules = await buildRules(profile);
  let output = text;
  for (let i = 0; i < MAX_FIX_PASSES; i++) {
    const res = await kernel.fixText(output, { ext: ".md", plugins, rules });
    if (res.output === output) break;
    output = res.output;
  }
  if (output !== text) output = tidyBlankLines(output);
  return { output, result: await lintText(output, profile) };
}
