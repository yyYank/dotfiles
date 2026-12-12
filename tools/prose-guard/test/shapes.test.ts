import { describe, expect, it } from "vitest";
import { loadConfig, resolveProfile } from "../src/core/config.ts";
import { lintText } from "../src/core/lint.ts";

const env = { XDG_CONFIG_HOME: "/nonexistent-prose-guard" };
const profile = (name = "reply") => resolveProfile(loadConfig({ cwd: "/nonexistent-prose-guard", env }), name);
const SHAPE_RULES = new Set(["short-mochiron", "instruction-residue", "cleft-list-ending", "count-declaration", "copy-comma-noun", "bare-verb-chain"]);
const diag = async (text: string, name = "reply") =>
  (await lintText(text, profile(name))).diagnostics.filter((d) => SHAPE_RULES.has(d.ruleId)).map((d) => [d.ruleId, d.severity]);

describe("文頭の「もちろん、」", () => {
  it("「もちろん、」のあとに数語だけ続く短い文を error にする", async () => {
    expect(await diag("もちろん、問題ない。")).toEqual([["short-mochiron", "error"]]);
  });

  it("問いへの答えと、了承の返事は検出しない", async () => {
    expect(await diag("これは使えますか？もちろん、問題ない。")).toEqual([]);
    expect(await diag("もちろん、できます。")).toEqual([]);
  });
});

describe("AI への指示の残り", () => {
  it("書き方の指示と、扱わない範囲の予告を error にする", async () => {
    expect(await diag("この記事では、専門用語を使わずに説明します。")).toEqual([["instruction-residue", "error"]]);
    expect(await diag("本記事ではセキュリティには触れません。")).toEqual([["instruction-residue", "error"]]);
  });

  it("参照先を示す範囲の説明は検出しない", async () => {
    expect(await diag("本記事では認証は扱いません。詳しくは別の記事を参照してください。")).toEqual([]);
  });
});

describe("「〜のは、A、B、C。」", () => {
  it("述語を書かずに名詞の並びで終える文を error にする", async () => {
    expect(await diag("今回変わったのは、速度、メモリ、起動時間。")).toEqual([["cleft-list-ending", "error"]]);
  });

  it("前の文に前提がある場合と、問いへの答えは検出しない", async () => {
    expect(await diag("設定を変えた。今回変わったのは、速度、メモリ、起動時間。")).toEqual([]);
    expect(await diag("何が変わったか？今回変わったのは、速度、メモリ、起動時間。")).toEqual([]);
  });
});

describe("数の宣言", () => {
  it("「ポイントは3つです」を error にする", async () => {
    expect(await diag("ポイントは3つです。")).toEqual([["count-declaration", "error"]]);
    expect(await diag("以下の3つの観点で見る。")).toEqual([["count-declaration", "error"]]);
  });

  it("3以外の数は検出しない", async () => {
    expect(await diag("ポイントは2つです。")).toEqual([]);
  });
});

describe("キャッチコピーの型", () => {
  it("「修飾語、名詞。」で終わる短い文を error にする", async () => {
    expect(await diag("誰も知らない、真実。")).toEqual([["copy-comma-noun", "error"]]);
  });

  it("返事や、述語で終わる文は検出しない", async () => {
    expect(await diag("はい、そうです。")).toEqual([]);
    expect(await diag("設定を読み込んだ、その後で再起動する。")).toEqual([]);
  });
});

describe("動詞を読点で並べて止める文", () => {
  it("主語も目的語もない動詞を3つ以上並べる文を error にする", async () => {
    expect(await diag("書く、消す、また書く。")).toEqual([["bare-verb-chain", "error"]]);
  });

  it("助詞を含む文と、丁寧形は検出しない", async () => {
    expect(await diag("ファイルを開く、編集する、保存する。")).toEqual([]);
    expect(await diag("書きます、消します、書きます。")).toEqual([]);
  });
});

describe("プロファイル", () => {
  it("3つのプロファイルすべてで有効になっている", async () => {
    for (const name of ["reply", "github", "document"]) {
      expect((await diag("ポイントは3つです。", name)).map((d) => d[0])).toContain("count-declaration");
    }
  });
});
