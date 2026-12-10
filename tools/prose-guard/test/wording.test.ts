import { describe, expect, it } from "vitest";
import { loadConfig, resolveProfile } from "../src/core/config.ts";
import { fixText, lintText } from "../src/core/lint.ts";

const env = { XDG_CONFIG_HOME: "/nonexistent-prose-guard" };
const profile = (name = "reply") => resolveProfile(loadConfig({ cwd: "/nonexistent-prose-guard", env }), name);
const diag = async (text: string, name = "reply") =>
  (await lintText(text, profile(name))).diagnostics.map((d) => [d.ruleId, d.severity, d.fixable]);

describe("冗長な言い回し（〜することができる）", () => {
  it("漢語・カタカナ語＋することができる は error で「〜できる」に自動修正する", async () => {
    expect(await diag("設定を変更することができます。")).toEqual([["redundant-expression", "error", true]]);
    const { output, result } = await fixText("設定を変更することができます。ログをダウンロードすることができない。\n", profile());
    expect(output).toBe("設定を変更できます。ログをダウンロードできない。\n");
    expect(result.ok).toBe(true);
  });

  it("直し方が1つに決まらない動詞は自動修正せず error にする", async () => {
    expect(await diag("このツールを使うことができます。")).toEqual([["redundant-expression", "error", false]]);
    // 「達する」「愛する」のような一字の漢語サ変動詞は「達できる」にならないので修正しない
    expect(await diag("目標に達することができる。")).toEqual([["redundant-expression", "error", false]]);
  });

  it("コードと引用の中は検出しない", async () => {
    expect(await diag("`変更することができる` という文字列。")).toEqual([]);
    expect(await diag("> 変更することができる。\n")).toEqual([]);
  });
});

describe("打ち消しの多用", () => {
  it("「ではなく」「わけではない」が文書中に3回以上あれば、すべての箇所を error にする", async () => {
    const text = "AではなくBです。CではなくDです。速いわけではありません。";
    expect(await diag(text)).toEqual(Array(3).fill(["negation-repetition", "error", false]));
  });

  it("2回までは検出しない", async () => {
    expect(await diag("AではなくBです。速いわけではない。")).toEqual([]);
  });

  it("全プロファイルで有効になっている", async () => {
    for (const name of ["github", "document"]) {
      expect((await diag("AではなくB。CではなくD。EではなくF。", name)).map((d) => d[0])).toContain("negation-repetition");
    }
  });
});
