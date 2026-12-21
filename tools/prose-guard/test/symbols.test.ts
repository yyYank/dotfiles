import { describe, expect, it } from "vitest";
import { loadConfig, resolveProfile } from "../src/core/config.ts";
import { lintText } from "../src/core/lint.ts";

const env = { XDG_CONFIG_HOME: "/nonexistent-prose-guard" };
const profile = (name = "reply") => resolveProfile(loadConfig({ cwd: "/nonexistent-prose-guard", env }), name);
const SYMBOL_RULES = new Set(["emoji-prohibited", "dash-decoration", "dash-insertion", "dash-list-ending", "trailing-colon"]);
const diag = async (text: string, name = "reply") =>
  (await lintText(text, profile(name))).diagnostics.filter((d) => SYMBOL_RULES.has(d.ruleId)).map((d) => [d.ruleId, d.severity]);

describe("絵文字", () => {
  it("絵文字を error にする", async () => {
    expect(await diag("完了しました✅")).toEqual([["emoji-prohibited", "error"]]);
    expect(await diag("準備OK 🚀")).toEqual([["emoji-prohibited", "error"]]);
  });

  it("コードの中と、文字として表示される記号（©、™）は検出しない", async () => {
    expect(await diag("`✅` を出力する。")).toEqual([]);
    expect(await diag("© 2026 Example™")).toEqual([]);
  });

  it("許可している絵文字（👉、🤖）は検出しない", async () => {
    expect(await diag("👉 詳細は PR を参照")).toEqual([]);
    expect(await diag("🤖 Generated with Claude Code")).toEqual([]);
  });
});

describe("ダッシュ", () => {
  it("名詞を読点で並べてダッシュで閉じる形は dash-list-ending にする", async () => {
    expect(await diag("速さ、安さ、確かさ──。")).toEqual([["dash-list-ending", "error"]]);
  });

  it("ダッシュで挟んだ補足は dash-insertion にする", async () => {
    expect(await diag("仕様—つまり契約—を守る。")).toEqual([["dash-insertion", "error"]]);
  });

  it("それ以外のダッシュは dash-decoration にする", async () => {
    expect(await diag("結果は──成功だった。")).toEqual([["dash-decoration", "error"]]);
  });

  it("区間のダッシュ、ダッシュだけの区切り線、引用、コード、表は検出しない", async () => {
    expect(await diag("東京―大阪間を移動する。")).toEqual([]);
    expect(await diag("──────")).toEqual([]);
    expect(await diag("> 結果は──成功だった。")).toEqual([]);
    expect(await diag("`a—b—c` を渡す。")).toEqual([]);
    expect(await diag("| 列 |\n|---|\n| 結果は──成功 |\n", "github")).toEqual([]);
  });

  it("出典の行の先頭にあるダッシュは検出しない", async () => {
    expect(await diag("— 夏目漱石『こころ』")).toEqual([]);
  });

  it("1文書で出すのは最初の3件まで", async () => {
    expect(await diag("A──B。\n\nC──D。\n\nE──F。\n\nG──H。")).toHaveLength(3);
  });
});

describe("行末のコロン", () => {
  it("行末のコロンを error にする", async () => {
    expect(await diag("手順は次のとおり:")).toEqual([["trailing-colon", "error"]]);
    expect(await diag("- 設定項目：\n- 値")).toEqual([["trailing-colon", "error"]]);
  });

  it("コードの末尾、:::、URL で始まる行は検出しない", async () => {
    expect(await diag("次を実行する `foo:`")).toEqual([]);
    // 行末がインラインコードなら、その前のコロンは行末ではない
    expect(await diag("- 例: `[[deny]] cmd = \"gh\"`")).toEqual([]);
    expect(await diag(":::")).toEqual([]);
    expect(await diag("http://localhost:")).toEqual([]);
  });
});

describe("プロファイル", () => {
  it("3つのプロファイルすべてで有効になっている", async () => {
    for (const name of ["reply", "github", "document"]) {
      expect((await diag("完了✅", name)).map((d) => d[0])).toContain("emoji-prohibited");
    }
  });
});
