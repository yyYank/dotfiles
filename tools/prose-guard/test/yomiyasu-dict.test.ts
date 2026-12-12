import { describe, expect, it } from "vitest";
import { loadConfig, resolveProfile } from "../src/core/config.ts";
import { lintText } from "../src/core/lint.ts";

const env = { XDG_CONFIG_HOME: "/nonexistent-prose-guard" };
const profile = (name = "reply") => resolveProfile(loadConfig({ cwd: "/nonexistent-prose-guard", env }), name);
const ruleIds = async (text: string) => (await lintText(text, profile())).diagnostics.map((d) => [d.ruleId, d.severity]);

// nanaism/yomiyasu の語のルールを vague 辞書に移した分。ルールごとに代表の語を確かめる
const cases: Array<[string, string]> = [
  ["slop_vocabulary", "この設計には手触りがある。"],
  ["slop_vocabulary", "議論の解像度が高い。"],
  ["metaphor_verb", "その変更で前提が崩れる。"],
  ["metaphor_verb", "この設定は地味に効く。"],
  ["translated_term", "ライブラリの版を上げる。"],
  ["translated_term", "この修正で回帰が出た。"],
  ["calque", "この機能は価値を足す。"],
  ["calque", "根因を調べる。"],
  ["thin_evaluation", "このエディタは使い勝手が良い。"],
  ["renyo_noun", "値の比べが要る。"],
  ["ai_phrase", "AI は今や欠かせない存在だ。"],
  ["ai_phrase", "用途は多岐にわたる。"],
];

describe("yomiyasu から移した語（vague-wording）", () => {
  it.each(cases)("%s: 「%s」を error にする", async (_rule, text) => {
    expect(await ruleIds(text)).toContainEqual(["vague-wording", "error"]);
  });

  it("文字どおりの意味で使う技術用語は検出しない", async () => {
    expect(await ruleIds("画面の解像度を 1920x1080 にする。")).toEqual([]);
    expect(await ruleIds("乱数生成器を初期化する。")).toEqual([]);
  });
});
