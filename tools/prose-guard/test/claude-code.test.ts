import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { lastAssistantText, tokenize } from "../src/adapters/claude-code.ts";
import { run } from "./helpers.ts";

const dir = mkdtempSync(join(tmpdir(), "prose-guard-claude-"));
const state = mkdtempSync(join(tmpdir(), "prose-guard-state-"));
const hook = (event: string, input: unknown) =>
  run(["hook", event], { stdin: typeof input === "string" ? input : JSON.stringify(input), env: { XDG_STATE_HOME: state } });

const transcript = (...texts: string[]) => {
  const p = join(dir, `t-${Math.random()}.jsonl`);
  const lines = texts.flatMap((t) => [
    JSON.stringify({ type: "user", message: { content: "質問" } }),
    JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name: "Bash" }, { type: "text", text: t }] } }),
  ]);
  writeFileSync(p, lines.join("\n") + "\n{壊れた行\n");
  return p;
};

const NG = "ご質問ありがとうございます。\n\n結論はAです。";

describe("Stop フック", () => {
  it("transcript の最後の assistant テキストを取り出す", () => {
    const p = transcript("古い応答", "新しい応答");
    expect(lastAssistantText(readFileSync(p, "utf8"))).toBe("新しい応答");
  });

  it("合格した応答では何も出さない", async () => {
    const r = await hook("claude-stop", { session_id: "ok", transcript_path: transcript("結論はAです。") });
    expect(r).toEqual({ code: 0, stdout: "", stderr: "" });
  });

  it("違反した応答は decision=block と修正に必要な情報だけを返す", async () => {
    const r = await hook("claude-stop", { session_id: "ng", transcript_path: transcript(NG), stop_hook_active: false });
    expect(r.code).toBe(0);
    const out = JSON.parse(r.stdout);
    expect(out.decision).toBe("block");
    expect(out.reason).toContain("1行目 情報を増やさない前置きです:「ご質問ありがとうございます。」");
  });

  it("last_assistant_message があればそれを使う", async () => {
    const r = await hook("claude-stop", { session_id: "lam", last_assistant_message: NG });
    expect(JSON.parse(r.stdout).decision).toBe("block");
  });

  it("差し戻しは1回までで、続きの応答は素通しする（無限ループ防止）", async () => {
    const p = transcript(NG);
    expect(JSON.parse((await hook("claude-stop", { session_id: "loop", transcript_path: p, stop_hook_active: false })).stdout).decision).toBe("block");
    expect((await hook("claude-stop", { session_id: "loop", transcript_path: p, stop_hook_active: true })).stdout).toBe("");
    expect(existsSync(join(state, "prose-guard", "claude", "loop.count"))).toBe(false);
    // 新しい応答（stop_hook_active=false）ではまた検査する
    expect(JSON.parse((await hook("claude-stop", { session_id: "loop", transcript_path: p, stop_hook_active: false })).stdout).decision).toBe("block");
  });

  it("他のフックの差し戻しによる続きでも、自分が未差し戻しなら検査する", async () => {
    const r = await hook("claude-stop", { session_id: "other", transcript_path: transcript(NG), stop_hook_active: true });
    expect(JSON.parse(r.stdout).decision).toBe("block");
  });

  it("差し戻し回数はセッションごとに分かれる", async () => {
    const p = transcript(NG);
    await hook("claude-stop", { session_id: "s1", transcript_path: p, stop_hook_active: false });
    const r = await hook("claude-stop", { session_id: "s2", transcript_path: p, stop_hook_active: true });
    expect(JSON.parse(r.stdout).decision).toBe("block");
  });

  it("不正な入力ではブロックせず、終了コード1（非ブロックのエラー）を返す", async () => {
    expect((await hook("claude-stop", "not json")).code).toBe(1);
    expect((await hook("claude-stop", { transcript_path: join(dir, "missing.jsonl") })).code).toBe(1);
    expect((await hook("unknown", {})).code).toBe(1);
  });
});

describe("tokenize", () => {
  it("クォートを解いた引数配列にする", () => {
    expect(tokenize(`gh pr create --title 'a "b"' --body "c 'd' \\"e\\""`)).toEqual(["gh", "pr", "create", "--title", 'a "b"', "--body", "c 'd' \"e\""]);
  });

  it("展開・パイプ・複文・ヒアドキュメントは扱わない", () => {
    for (const cmd of ['gh pr create --body "$(cat x)"', "gh pr create --body `x`", "cat x | gh pr create -F -", "cd a && gh pr create -b x", "gh pr create -b x <<EOF", "gh pr create -b $BODY"]) {
      expect(tokenize(cmd)).toBeNull();
    }
  });
});

describe("PreToolUse フック", () => {
  const bash = (command: string) => hook("claude-pretooluse", { tool_name: "Bash", tool_input: { command }, cwd: dir });
  const decision = (stdout: string) => (stdout ? JSON.parse(stdout).hookSpecificOutput.permissionDecision : "allow");

  it("gh の投稿以外は何もしない", async () => {
    expect((await bash("ls -la")).stdout).toBe("");
    expect((await bash("gh pr view 1 | head")).stdout).toBe("");
    expect((await hook("claude-pretooluse", { tool_name: "Edit", tool_input: {} })).stdout).toBe("");
  });

  it("合格した --body は許可し、違反した --body は deny する", async () => {
    expect(decision((await bash("gh pr create --title 'Fix' --body '変更しました。'")).stdout)).toBe("allow");
    const r = await bash("gh pr comment 1 --body 'ご質問ありがとうございます。修正しました。'");
    expect(decision(r.stdout)).toBe("deny");
    expect(JSON.parse(r.stdout).hookSpecificOutput.permissionDecisionReason).toContain("情報を増やさない前置きです");
  });

  it("--body-file は cwd 基準で読んで検査する", async () => {
    writeFileSync(join(dir, "ok.md"), "## 変更内容\n\n- A を修正\n");
    writeFileSync(join(dir, "ng.md"), "修正しました。\n\n必要であれば、さらに詳しく説明できます。\n");
    expect(decision((await bash("gh pr create -t T --body-file ok.md")).stdout)).toBe("allow");
    expect(decision((await bash("gh pr create -t T --body-file ng.md")).stdout)).toBe("deny");
    expect(decision((await bash("gh pr create -t T --body-file missing.md")).stdout)).toBe("deny");
  });

  it("本文を確定できないコマンドは deny する", async () => {
    for (const cmd of [
      `gh pr create --title T --body "$(cat <<'EOF'\n本文\nEOF\n)"`,
      "cat body.md | gh issue create -t T -F -",
      "gh pr create --fill",
      "sudo gh pr create -b x",
    ]) {
      expect(decision((await bash(cmd)).stdout)).toBe("deny");
    }
  });

  it("prose-guard gh 経由は許可する（ラッパーが投稿前に検査する）", async () => {
    expect(decision((await bash("prose-guard gh pr create -t T --body-file ng.md")).stdout)).toBe("allow");
  });

  it("~ で始まるパスの prose-guard gh も許可する", async () => {
    expect(decision((await bash("~/.claude/bin/prose-guard gh pr create -t T --body-file ng.md")).stdout)).toBe("allow");
  });

  it("gh の文字列を含むだけで gh を実行しないコマンドは止めない", async () => {
    for (const cmd of [
      "echo gh pr create --body x",
      "echo 'gh pr create --body x'",
      `jq -cn --arg c "gh pr comment 1 --body 'x'" '{c:$c}'`,
      `git commit -m "gh pr create の本文を検査する"`,
      `grep -n "gh issue comment" src/a.ts | head`,
      "cat > cases.txt <<'EOF'\ngh pr create -b x\ngh issue comment 1 -b y\nEOF",
    ]) {
      expect([cmd, decision((await bash(cmd)).stdout)]).toEqual([cmd, "allow"]);
    }
  });

  it("gh を実行しうるコマンドは今までどおり検査する", async () => {
    for (const cmd of [
      "cd x && gh pr create -b x",
      "true; gh issue comment 1 -b x",
      "x=$(gh pr create -t T -b y)",
      "sudo gh pr create -b x",
      "GH_TOKEN=1 gh pr create -t T -b 'ご質問ありがとうございます。'",
      "/opt/homebrew/bin/gh pr comment 1 -b 'ご質問ありがとうございます。'",
      "bash -c 'gh pr create -t T -b x'",
      "gh pr create -t T -F - <<EOF\n本文\nEOF",
      "cat body.md | gh issue create -t T -F -",
    ]) {
      expect([cmd, decision((await bash(cmd)).stdout)]).toEqual([cmd, "deny"]);
    }
  });
});

describe("Codex フック", () => {
  it("Codex の Stop 入力（last_assistant_message）で差し戻し、回数は Claude Code と別に数える", async () => {
    const input = { session_id: "shared", last_assistant_message: NG, stop_hook_active: false };
    await hook("claude-stop", input);
    const r = await hook("codex-stop", { ...input, stop_hook_active: true });
    expect(JSON.parse(r.stdout).decision).toBe("block");
    expect(existsSync(join(state, "prose-guard", "codex", "shared.count"))).toBe(true);
  });

  it("Codex の PreToolUse 入力で gh の本文を検査する", async () => {
    const r = await hook("codex-pretooluse", { tool_name: "Bash", tool_input: { command: "gh issue comment 1 --body 'ご質問ありがとうございます。'" }, cwd: dir });
    expect(JSON.parse(r.stdout).hookSpecificOutput.permissionDecision).toBe("deny");
  });
});
