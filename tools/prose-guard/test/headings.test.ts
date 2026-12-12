import { describe, expect, it } from "vitest";
import { loadConfig, resolveProfile } from "../src/core/config.ts";
import { lintText } from "../src/core/lint.ts";

const env = { XDG_CONFIG_HOME: "/nonexistent-prose-guard" };
const profile = (name = "reply") => resolveProfile(loadConfig({ cwd: "/nonexistent-prose-guard", env }), name);
const HEADING_RULES = new Set(["heading-colon", "redundant-bracket", "metaphor-label"]);
const diag = async (text: string, name = "reply") =>
  (await lintText(text, profile(name))).diagnostics.filter((d) => HEADING_RULES.has(d.ruleId)).map((d) => [d.ruleId, d.severity]);

// metaphor-label は本文が60字以上の文書だけを見るので、見出しと関係のない本文を足す
const BODY = "\n\nこの文書では、設定ファイルの読み込み順と、環境変数による上書きの規則を説明する。読み込みは起動時に一度だけ行い、実行中の変更は反映しない。\n";

describe("見出しのコロン", () => {
  it("「Xとは：Y」の見出しを error にする", async () => {
    expect(await diag("## キャッシュとは：仕組みと使い方")).toEqual([["heading-colon", "error"]]);
  });

  it("本文の「とは：」は検出しない", async () => {
    expect(await diag("キャッシュとは：一時的な保存領域のこと。")).toEqual([]);
  });
});

describe("見出しの補足括弧", () => {
  it("見出しの（概要）（いわゆる）などを error にする", async () => {
    expect(await diag("## 設定（概要）")).toEqual([["redundant-bracket", "error"]]);
    expect(await diag("## 型推論（いわゆる）")).toEqual([["redundant-bracket", "error"]]);
  });

  it("本文と、固定の語以外の括弧は検出しない", async () => {
    expect(await diag("設定（概要）を読む。")).toEqual([]);
    expect(await diag("## 設定（v2）")).toEqual([]);
  });
});

describe("比喩のラベル", () => {
  it("「〜の横」「〜係」「〜番」で終わる短い見出しを error にする", async () => {
    expect(await diag("## 入力の横" + BODY)).toEqual([["metaphor-label", "error"]]);
    expect(await diag("## 片付け係" + BODY)).toEqual([["metaphor-label", "error"]]);
  });

  it("関係、番号、順番などの語と、本文に出る語のラベルは検出しない", async () => {
    expect(await diag("## 依存関係" + BODY)).toEqual([]);
    expect(await diag("## 順番" + BODY)).toEqual([]);
    expect(await diag("## 設定ファイル係" + BODY)).toEqual([]);
  });

  it("本文が60字未満の文書は検出しない", async () => {
    expect(await diag("## 片付け係\n\n短い本文。")).toEqual([]);
  });
});

describe("プロファイル", () => {
  it("3つのプロファイルすべてで有効になっている", async () => {
    for (const name of ["reply", "github", "document"]) {
      expect((await diag("## 設定（概要）", name)).map((d) => d[0])).toContain("redundant-bracket");
    }
  });
});
