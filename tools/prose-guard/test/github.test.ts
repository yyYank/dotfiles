import { chmodSync, existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { planGh } from "../src/adapters/github.ts";
import { run } from "./helpers.ts";

// 実際の gh の代わりに、受け取った引数と標準入力を記録する偽の gh を使う（GitHub へは投稿しない）
const dir = mkdtempSync(join(tmpdir(), "prose-guard-gh-"));
const fakeGh = join(dir, "gh");
const argsLog = join(dir, "args.json");
const stdinLog = join(dir, "stdin.txt");
const cwdLog = join(dir, "cwd.txt");
writeFileSync(
  fakeGh,
  `#!/usr/bin/env node
const fs = require("node:fs");
fs.writeFileSync(${JSON.stringify(argsLog)}, JSON.stringify(process.argv.slice(2)));
fs.writeFileSync(${JSON.stringify(cwdLog)}, process.cwd());
if (process.env.FAKE_GH_READ_STDIN) fs.writeFileSync(${JSON.stringify(stdinLog)}, fs.readFileSync(0, "utf8"));
process.exit(Number(process.env.FAKE_GH_EXIT || 0));
`,
);
chmodSync(fakeGh, 0o755);

const gh = (argv: string[], opts: { stdin?: string; exit?: number } = {}) =>
  run(["gh", ...argv], {
    stdin: opts.stdin,
    env: { PROSE_GUARD_GH_BIN: fakeGh, FAKE_GH_EXIT: String(opts.exit ?? 0), ...(opts.stdin === undefined ? {} : { FAKE_GH_READ_STDIN: "1" }) },
  });
const calledWith = () => (existsSync(argsLog) ? JSON.parse(readFileSync(argsLog, "utf8")) : null);

beforeEach(() => {
  rmSync(argsLog, { force: true });
  rmSync(stdinLog, { force: true });
});

describe("planGh", () => {
  it("本文の指定方法を判別する", () => {
    expect(planGh(["pr", "create", "--title", "T", "--body", "B"])).toEqual({ kind: "check", title: "T", body: { source: "inline", text: "B" } });
    expect(planGh(["pr", "create", "-t", "T", "-b", "B"])).toEqual({ kind: "check", title: "T", body: { source: "inline", text: "B" } });
    expect(planGh(["issue", "comment", "1", "--body=B"])).toEqual({ kind: "check", body: { source: "inline", text: "B" } });
    expect(planGh(["pr", "review", "-F", "pr.md"])).toEqual({ kind: "check", body: { source: "file", path: "pr.md" } });
    expect(planGh(["issue", "edit", "1", "--body-file", "-"])).toEqual({ kind: "check", body: { source: "stdin" } });
  });

  it("投稿しないコマンドは素通しする", () => {
    expect(planGh(["pr", "view", "1"])).toEqual({ kind: "passthrough" });
    expect(planGh(["auth", "status"])).toEqual({ kind: "passthrough" });
  });

  it("本文を確定できないときは unverifiable にする", () => {
    expect(planGh(["pr", "create", "--fill"]).kind).toBe("unverifiable");
    expect(planGh(["pr", "create", "--web"]).kind).toBe("unverifiable");
    expect(planGh(["issue", "comment", "1"]).kind).toBe("unverifiable");
    expect(planGh(["pr", "create", "--title", "T"]).kind).toBe("unverifiable");
  });

  it("本文なしの edit / review は本文検査なしで許可する", () => {
    expect(planGh(["pr", "edit", "1", "--add-label", "bug"])).toEqual({ kind: "check" });
    expect(planGh(["pr", "review", "1", "--approve"])).toEqual({ kind: "check" });
  });
});

describe("prose-guard gh", () => {
  it("合格した本文はクォートや日本語・Markdown を含めて引数のまま gh に渡す", async () => {
    const body = '## 変更内容\n\n- `a "b" $(c)` を修正\n- 日本語の説明です。\n';
    const r = await gh(["pr", "create", "--title", "修正: 'x'", "--body", body]);
    expect(r.code).toBe(0);
    expect(calledWith()).toEqual(["pr", "create", "--title", "修正: 'x'", "--body", body]);
  });

  it("違反した本文は投稿せず終了コード1", async () => {
    const r = await gh(["pr", "create", "--title", "T", "--body", "ご質問ありがとうございます。\n\n変更しました。"]);
    expect(r.code).toBe(1);
    expect(r.stderr).toMatch(/redundant-introduction/);
    expect(calledWith()).toBeNull();
  });

  it("--body-file の本文を検査する", async () => {
    const ok = join(dir, "ok.md");
    const ng = join(dir, "ng.md");
    writeFileSync(ok, "## 変更内容\n\n- A を修正\n");
    writeFileSync(ng, "変更しました。\n\n```ts\nconst a = 1;\n");
    expect((await gh(["pr", "create", "-t", "T", "-F", ok])).code).toBe(0);
    expect(calledWith()).toEqual(["pr", "create", "-t", "T", "-F", ok]);
    rmSync(argsLog);
    expect((await gh(["pr", "create", "-t", "T", "-F", ng])).code).toBe(1);
    expect(calledWith()).toBeNull();
  });

  it("--body-file - は標準入力を検査してから gh に流す", async () => {
    const r = await gh(["issue", "comment", "1", "--body-file", "-"], { stdin: "再現手順を追記しました。\n" });
    expect(r.code).toBe(0);
    expect(readFileSync(stdinLog, "utf8")).toBe("再現手順を追記しました。\n");
  });

  it("本文を確定できない場合は投稿しない", async () => {
    const r = await gh(["pr", "create", "--fill"]);
    expect(r.code).toBe(1);
    expect(calledWith()).toBeNull();
  });

  it("gh の終了コードを伝播する", async () => {
    expect((await gh(["pr", "create", "-t", "T", "-b", "変更しました。"], { exit: 4 })).code).toBe(4);
    expect((await gh(["pr", "view", "1"], { exit: 3 })).code).toBe(3);
  });

  it("PROSE_GUARD_CWD があれば gh をそのディレクトリで動かす（起動スクリプトが移る前の場所。gh は起票先をここの remote で決める）", async () => {
    const r = await run(["gh", "pr", "view", "1"], { env: { PROSE_GUARD_GH_BIN: fakeGh, PROSE_GUARD_CWD: dir } });
    expect(r.code).toBe(0);
    expect(realpathSync(readFileSync(cwdLog, "utf8"))).toBe(realpathSync(dir));
  });

  it("gh が無ければ終了コード2", async () => {
    const r = await run(["gh", "pr", "view"], { env: { PROSE_GUARD_GH_BIN: join(dir, "missing-gh") } });
    expect(r.code).toBe(2);
  });
});
