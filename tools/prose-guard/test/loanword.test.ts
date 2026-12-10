import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ConfigError, loadConfig, resolveProfile, type Profile } from "../src/core/config.ts";
import { fixText, lintText } from "../src/core/lint.ts";

const env = { XDG_CONFIG_HOME: "/nonexistent-prose-guard" };
const profile = (name = "reply") => resolveProfile(loadConfig({ cwd: "/nonexistent-prose-guard", env }), name);
const diag = async (text: string, p: Profile = profile()) =>
  (await lintText(text, p)).diagnostics.map((d) => [d.ruleId, d.severity, d.fixable]);

const dir = mkdtempSync(join(tmpdir(), "prose-guard-loanword-"));
const withDict = (toml: string): Profile => {
  const path = join(dir, `d-${Math.random()}.toml`);
  writeFileSync(path, toml);
  const base = profile();
  return { ...base, rules: { loanword: { dict: path }, "loanword-suggest": { dict: path } } };
};

describe("カタカナ語の無理な訳語（同梱の辞書）", () => {
  it("言い換え先が1つの訳語は error で自動修正できる", async () => {
    expect(await diag("既定ではオフです。")).toEqual([["loanword", "error", true]]);
  });

  it("文脈で変わる訳語は warning で修正しない", async () => {
    expect(await diag("この表を正本にします。")).toEqual([["loanword-suggest", "warning", false]]);
  });

  it("自動修正でカタカナ語に置き換え、再検査で合格する", async () => {
    const { output, result } = await fixText("既定値は3です。既定では有効です。\n", profile());
    expect(output).toBe("デフォルト値は3です。デフォルトでは有効です。\n");
    expect(result.ok).toBe(true);
  });

  it("コードブロック・インラインコード・引用の中は検出しない", async () => {
    expect(await diag("```\n既定\n```\n")).toEqual([]);
    expect(await diag("`既定` の値です。")).toEqual([]);
    expect(await diag("> 既定ではオフです。\n")).toEqual([]);
  });

  it("全プロファイルで有効になっている", async () => {
    for (const name of ["reply", "github", "document"]) {
      expect((await lintText("既定ではオフです。", profile(name))).diagnostics.map((d) => d.ruleId)).toContain("loanword");
    }
  });
});

describe("辞書ファイル", () => {
  it("dict オプションで別の辞書を使える", async () => {
    const p = withDict('[[words]]\nfrom = "鍵"\nto = "キー"\nfix = true\n');
    expect(await diag("鍵を渡します。既定です。", p)).toEqual([["loanword", "error", true]]);
  });

  it("壊れた辞書は設定エラーにする", async () => {
    await expect(lintText("本文", withDict("[[words]\n"))).rejects.toThrow(ConfigError);
    await expect(lintText("本文", withDict('[[words]]\nfrom = "鍵"\n'))).rejects.toThrow(ConfigError);
    await expect(lintText("本文", { ...profile(), rules: { loanword: { dict: join(dir, "missing.toml") } } })).rejects.toThrow(ConfigError);
  });
});

describe("意味がぼやける比喩・言い回し", () => {
  it("辞書の vague の語を error にし、言い換えの手がかりを出す", async () => {
    const r = await lintText("この設定で処理が破綻します。", profile());
    expect(r.diagnostics.map((d) => [d.ruleId, d.severity, d.fixable])).toEqual([["vague-wording", "error", false]]);
    expect(r.diagnostics[0]!.message).toContain("何がどう失敗するか");
  });

  it("推量のぼかし・翻訳調・チャットの定型句も同梱の辞書で検出する", async () => {
    for (const text of ["これは正しいと言えるでしょう。", "お役に立てれば幸いです。", "設定が静かに壊れる。", "このAPIはフットガンだ。"]) {
      expect([text, await diag(text)]).toEqual([text, [["vague-wording", "error", false]]]);
    }
  });

  it("前後を含めて登録した語だけを検出する", async () => {
    expect(await diag("判定を安全側に倒します。")).toEqual([["vague-wording", "error", false]]);
    expect(await diag("木が倒れました。")).toEqual([]);
  });

  it("dict オプションで別の辞書の vague を使える", async () => {
    const path = join(dir, "vague.toml");
    writeFileSync(path, '[[vague]]\nword = "いい感じ"\nhint = "具体的な状態を書く"\n');
    const p = { ...profile(), rules: { "vague-wording": { dict: path } } };
    expect(await diag("いい感じに動きます。", p)).toEqual([["vague-wording", "error", false]]);
  });

  it("gloss = true の語は、直後に括弧で説明があれば検出しない", async () => {
    expect(await diag("このAPIはフットガン（うっかり自滅する設計）だ。")).toEqual([]);
    expect(await diag("このAPIはフットガン(うっかり自滅する設計)だ。")).toEqual([]);
    expect(await diag("このAPIはフットガンだ。")).toEqual([["vague-wording", "error", false]]);
    // 一度説明を添えたら、その後の出現は検出しない
    expect(await diag("このAPIはフットガン（うっかり自滅する設計）だ。\n\n別のフットガンもある。")).toEqual([]);
    // gloss のない語は括弧があっても検出する
    expect(await diag("処理が破綻（停止）する。")).toEqual([["vague-wording", "error", false]]);
  });

  it("gloss が真偽値でなければ設定エラーにする", async () => {
    const path = join(dir, "vague-gloss.toml");
    writeFileSync(path, '[[vague]]\nword = "いい感じ"\nhint = "具体的に"\ngloss = "yes"\n');
    await expect(lintText("本文", { ...profile(), rules: { "vague-wording": { dict: path } } })).rejects.toThrow(ConfigError);
  });

  it("vague の項目が欠けていたら設定エラーにする", async () => {
    const path = join(dir, "vague-bad.toml");
    writeFileSync(path, '[[vague]]\nword = "いい感じ"\n');
    await expect(lintText("本文", { ...profile(), rules: { "vague-wording": { dict: path } } })).rejects.toThrow(ConfigError);
  });
});
