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
