import { describe, expect, it } from "vitest";
import { loadConfig, resolveProfile } from "../src/core/config.ts";
import { fixText, lintText } from "../src/core/lint.ts";

const env = { XDG_CONFIG_HOME: "/nonexistent-prose-guard" };
const profile = (name: string) => resolveProfile(loadConfig({ cwd: "/nonexistent-prose-guard", env }), name);
const ids = async (text: string, name = "reply") => (await lintText(text, profile(name))).diagnostics.map((d) => d.ruleId);

describe("不要な前置き", () => {
  it("定型の前置きを検出する", async () => {
    expect(await ids("ご質問ありがとうございます。結論はAです。")).toContain("redundant-introduction");
    expect(await ids("それでは詳しく説明していきます。\n\n結論はAです。")).toContain("redundant-introduction");
    expect(await ids("まずは基本的なところから見ていきましょう。")).toContain("redundant-introduction");
    expect(await ids("ここで重要なのは次の点です。\n\n- A")).toContain("redundant-introduction");
  });

  it("中身のある文は検出しない", async () => {
    expect(await ids("ここで重要なのはキャッシュの寿命です。")).toEqual([]);
  });

  it("コードブロック・引用・インラインコード内は検出しない", async () => {
    expect(await ids("```\nご質問ありがとうございます。\n```\n")).toEqual([]);
    expect(await ids("> ご質問ありがとうございます。\n")).toEqual([]);
  });
});

describe("不要な総括", () => {
  it("末尾の情報を足さない総括を検出する", async () => {
    expect(await ids("Aを使います。\n\nまとめると、上記の内容が重要です。")).toContain("redundant-summary");
    expect(await ids("Aを使います。\n\n以上を踏まえて適切に対応しましょう。")).toContain("redundant-summary");
  });

  it("末尾以外や情報を含むまとめは検出しない", async () => {
    expect(await ids("まとめると、上記の内容が重要です。\n\nAを使います。")).toEqual([]);
    expect(await ids("まとめると、Aは2倍速く、Bはメモリを半分にします。")).toEqual([]);
  });

  it("応答形式の必須見出しは総括として扱わない", async () => {
    const text = "【プロンプトへの回答】\n了解です。\n【結論】\n- Aを使う\n【理由】\nAが速いからです。\n【不明点や独自判断】\nなし\n";
    expect(await ids(text)).toEqual([]);
  });
});

describe("不要な提案", () => {
  it("末尾の定型の提案を検出する", async () => {
    expect(await ids("結論はAです。\n\n必要であれば、さらに詳しく説明できます。")).toContain("unsolicited-offer");
    expect(await ids("結論はAです。\n\nご希望でしたら、サンプルコードも作成できます。")).toContain("unsolicited-offer");
  });
});

describe("過剰な修飾と重複（警告のみ）", () => {
  it("過剰な修飾は warning で ok を落とさない", async () => {
    const r = await lintText("これは非常に重要です。", profile("reply"));
    expect(r.diagnostics.map((d) => [d.ruleId, d.severity])).toEqual([["empty-emphasis", "warning"]]);
    expect(r.ok).toBe(true);
  });

  it("ほぼ同じ文の繰り返しを warning にする", async () => {
    const r = await lintText("設定ファイルはホームに置きます。\n\n設定ファイルはホームに置きます！", profile("reply"));
    expect(r.diagnostics.map((d) => [d.ruleId, d.severity])).toEqual([["duplicate-sentence", "warning"]]);
  });
});

describe("文章量は検査しない", () => {
  it("長い文や多い行でも違反にならない", async () => {
    const long = Array.from({ length: 30 }, (_, i) => `- 項目${i}は${"あ".repeat(120)}です。`).join("\n");
    // 似た項目の重複警告は出るが、長さを理由にした診断は出ない
    expect((await ids(long)).filter((id) => id !== "duplicate-sentence")).toEqual([]);
  });
});

describe("Markdown", () => {
  it("閉じていないコードブロックを github プロファイルで検出する", async () => {
    expect(await ids("本文\n\n```ts\nconst a = 1;\n", "github")).toContain("unclosed-code-fence");
    expect(await ids("本文\n\n```ts\nconst a = 1;\n```\n", "github")).toEqual([]);
  });
});

describe("自動修正", () => {
  it("前置きと提案を削除し、再検査で合格する", async () => {
    const { output, result } = await fixText("ご質問ありがとうございます。\n\n結論はAです。\n\n必要であれば、さらに詳しく説明できます。\n", profile("reply"));
    expect(output).toBe("結論はAです。\n");
    expect(result.ok).toBe(true);
  });

  it("同じ段落内の前置きだけを削除する", async () => {
    const { output } = await fixText("ご質問ありがとうございます。結論はAです。\n", profile("reply"));
    expect(output).toBe("結論はAです。\n");
  });

  it("修正不要なら原文を維持する", async () => {
    const text = "結論はAです。\n\n\n\n```\n\n\n```\n";
    expect((await fixText(text, profile("reply"))).output).toBe(text);
  });

  it("冪等である", async () => {
    const first = (await fixText("ご質問ありがとうございます。\n\n結論はAです。\n", profile("reply"))).output;
    expect((await fixText(first, profile("reply"))).output).toBe(first);
  });

  it("総括・URL・インラインコードを含む文・リスト項目全体は削除しない", async () => {
    const cases = [
      "Aを使います。\n\nまとめると、上記の内容が重要です。\n",
      "結論はAです。\n\n必要であれば https://example.com も説明できます。\n",
      "結論はAです。\n\n必要であれば `make` の使い方も説明できます。\n",
      "結論はAです。\n\n- 必要であれば、さらに詳しく説明できます。\n",
    ];
    for (const text of cases) {
      const { output, result } = await fixText(text, profile("reply"));
      expect(output).toBe(text);
      expect(result.ok).toBe(false);
    }
  });

  it("コードブロックとURLを壊さない", async () => {
    const text = "ご質問ありがとうございます。\n\n詳細は https://example.com/a?b=1 を見てください。\n\n```sh\nご質問ありがとうございます。\n```\n";
    const { output } = await fixText(text, profile("reply"));
    expect(output).toBe("詳細は https://example.com/a?b=1 を見てください。\n\n```sh\nご質問ありがとうございます。\n```\n");
  });
});
