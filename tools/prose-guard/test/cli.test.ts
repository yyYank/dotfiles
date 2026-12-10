import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { run } from "./helpers.ts";

const dir = mkdtempSync(join(tmpdir(), "prose-guard-cli-"));
const file = (name: string, text: string) => {
  const p = join(dir, name);
  writeFileSync(p, text);
  return p;
};

describe("CLI", () => {
  it("合格時は無出力で終了コード0", async () => {
    const r = await run(["check", "--stdin"], { stdin: "結論はAです。\n" });
    expect(r).toEqual({ code: 0, stdout: "", stderr: "" });
  });

  it("違反時は終了コード1で位置付きの診断を出す", async () => {
    const r = await run(["check", file("ng.md", "ご質問ありがとうございます。\n")]);
    expect(r.code).toBe(1);
    expect(r.stdout).toMatch(/ng\.md:1:1 error redundant-introduction/);
  });

  it("check のテキスト出力は warning を出さず、lint は出す", async () => {
    const text = "これは非常に重要です。\n";
    expect((await run(["check", "--stdin"], { stdin: text })).stdout).toBe("");
    expect((await run(["lint", "--stdin"], { stdin: text })).stdout).toMatch(/warning empty-emphasis/);
  });

  it("JSON 出力の形式", async () => {
    const r = await run(["check", "--stdin", "--format", "json"], { stdin: "ご質問ありがとうございます。\n" });
    expect(JSON.parse(r.stdout)).toEqual({
      ok: false,
      diagnostics: [
        { ruleId: "redundant-introduction", severity: "error", message: "情報を増やさない前置きです", line: 1, column: 1, fixable: true },
      ],
    });
  });

  it("fix --stdin は修正後の文章を標準出力に返す", async () => {
    const r = await run(["fix", "--stdin"], { stdin: "ご質問ありがとうございます。\n\n結論はAです。\n" });
    expect(r).toEqual({ code: 0, stdout: "結論はAです。\n", stderr: "" });
  });

  it("fix はファイルを書き換える", async () => {
    const p = file("fix.md", "ご質問ありがとうございます。\n\n結論はAです。\n");
    expect((await run(["fix", p])).code).toBe(0);
    expect(readFileSync(p, "utf8")).toBe("結論はAです。\n");
  });

  it("設定エラー・入力エラーは終了コード2", async () => {
    expect((await run(["check", "--stdin", "--profile", "nope"], { stdin: "" })).code).toBe(2);
    expect((await run(["check", join(dir, "missing.md")])).code).toBe(2);
    expect((await run(["check"])).code).toBe(2);
    expect((await run(["check", "--stdin", "--format", "xml"], { stdin: "" })).code).toBe(2);
    expect((await run(["check", "--stdin", "--config", file("bad.json", "{")], { stdin: "" })).code).toBe(2);
    expect((await run(["check", "--stdin", "--config", file("unknown.json", '{"profiles":{"reply":{"rules":{"x":true}}}}')], { stdin: "" })).code).toBe(2);
    expect((await run(["nope"])).code).toBe(2);
  });

  it("プロジェクト設定でルールを無効化できる", async () => {
    const project = mkdtempSync(join(tmpdir(), "prose-guard-project-"));
    writeFileSync(join(project, ".prose-guard.json"), JSON.stringify({ profiles: { reply: { rules: { "redundant-introduction": false } } } }));
    const r = await run(["check", "--stdin"], { stdin: "ご質問ありがとうございます。\n", cwd: project });
    expect(r.code).toBe(0);
  });
});
