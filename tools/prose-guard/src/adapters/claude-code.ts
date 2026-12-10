// Claude Code と Codex の Stop / PreToolUse フック。入力はエージェントが標準入力に渡す JSON。
// Codex（0.154 で確認）も同じフィールド名と出力形式を使うので、処理を共有し、差し戻し回数の保存先だけ分ける。
// 応答は「何も出さずに終了コード0」か、フック仕様の JSON（Stop: decision=block / PreToolUse: permissionDecision=deny）。
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import type { Profile } from "../core/config.ts";
import { readTextFile } from "../core/input.ts";
import { lintText } from "../core/lint.ts";
import type { Diagnostic } from "../core/result.ts";
import { planGh } from "./github.ts";

export type HookOutput = { stdout: string };
const PASS: HookOutput = { stdout: "" };

export type Agent = "claude" | "codex";

export function stateDir(env: NodeJS.ProcessEnv, agent: Agent): string {
  return join(env.XDG_STATE_HOME || join(homedir(), ".local", "state"), "prose-guard", agent);
}

// AI が直すのに必要な情報だけを1行ずつ出す
function describe(text: string, diagnostics: Diagnostic[]): string {
  const lines = text.split("\n");
  return diagnostics
    .filter((d) => d.severity === "error")
    .map((d) => {
      const excerpt = (lines[d.line - 1] ?? "").slice(d.column - 1).trim().slice(0, 40);
      return `- ${d.line}行目 ${d.message}:「${excerpt}」`;
    })
    .join("\n");
}

// transcript(JSONL) の最後の assistant のテキストを取る（enforce-brevity.sh と同じ基準）
export function lastAssistantText(jsonl: string): string {
  let last = "";
  for (const line of jsonl.split("\n")) {
    if (!line.trim()) continue;
    let entry: { type?: string; message?: { content?: unknown } };
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    if (entry.type !== "assistant" || !Array.isArray(entry.message?.content)) continue;
    for (const block of entry.message.content as Array<{ type?: string; text?: string }>) {
      if (block.type === "text" && typeof block.text === "string") last = block.text;
    }
  }
  return last;
}

type StopInput = { session_id?: string; transcript_path?: string; stop_hook_active?: boolean; last_assistant_message?: string };

export async function stopHook(input: StopInput, profile: Profile, env: NodeJS.ProcessEnv, agent: Agent = "claude"): Promise<HookOutput> {
  const text = input.last_assistant_message ?? (input.transcript_path ? lastAssistantText(readFileSync(input.transcript_path, "utf8")) : "");
  if (!text.trim()) return PASS;

  // 差し戻し回数は session_id ごとのファイルで数える。stop_hook_active=false は新しい応答なので数え直す
  const sid = (input.session_id ?? "unknown").replace(/[^A-Za-z0-9_-]/g, "_");
  const dir = stateDir(env, agent);
  const counter = join(dir, `${sid}.count`);
  let count = 0;
  if (input.stop_hook_active) {
    try {
      count = Number(readFileSync(counter, "utf8")) || 0;
    } catch {}
  }

  const result = await lintText(text, profile);
  if (result.ok || count >= profile.maxRetries) {
    rmSync(counter, { force: true });
    return PASS;
  }
  mkdirSync(dir, { recursive: true });
  writeFileSync(counter, String(count + 1));
  const reason = `直前の応答に不要な表現があります。該当箇所を除いて答え直してください。\n${describe(text, result.diagnostics)}`;
  return { stdout: JSON.stringify({ decision: "block", reason }) };
}

// シェル文字列を単純な場合だけ引数配列にする。展開・リダイレクト・パイプ・複文などを含めば null
export function tokenize(command: string): string[] | null {
  const tokens: string[] = [];
  let cur = "";
  let inToken = false;
  for (let i = 0; i < command.length; i++) {
    const c = command[i]!;
    if (c === "'") {
      const end = command.indexOf("'", i + 1);
      if (end < 0) return null;
      cur += command.slice(i + 1, end);
      inToken = true;
      i = end;
    } else if (c === '"') {
      let j = i + 1;
      for (; j < command.length && command[j] !== '"'; j++) {
        const d = command[j]!;
        if (d === "$" || d === "`") return null;
        if (d === "\\" && j + 1 < command.length && '"\\$`'.includes(command[j + 1]!)) {
          cur += command[++j];
        } else {
          cur += d;
        }
      }
      if (j >= command.length) return null;
      inToken = true;
      i = j;
    } else if (c === "\\") {
      if (i + 1 >= command.length || command[i + 1] === "\n") return null;
      cur += command[++i];
      inToken = true;
    } else if (c === "~" && !inToken && command[i + 1] === "/") {
      // 先頭の ~/ は prose-guard のパス判定にだけ使うので展開せずに残す
      cur += c;
      inToken = true;
    } else if (c === " " || c === "\t") {
      if (inToken) tokens.push(cur);
      cur = "";
      inToken = false;
    } else if ("|&;<>()$`\n*?[]{}~".includes(c) || (c === "#" && !inToken)) {
      return null;
    } else {
      cur += c;
      inToken = true;
    }
  }
  if (inToken) tokens.push(cur);
  return tokens;
}

const GH_POSTING_RE = /(^|[^\w-])gh\s+(pr|issue)\s+(create|edit|comment|review)(?![\w-])/;
// コマンドの位置（行頭・; & | ( ` $( の直後、sudo などの前置コマンドや環境変数代入の後）にある gh だけを実行されうるものとみなす
const GH_COMMAND_RE =
  /(^|[;&|(`\n]|\$\()\s*((sudo|env|exec|time|command|xargs|nohup|then|do|else)\s+(-\S+\s+)*)*([A-Za-z_]\w*=\S*\s+)*(\S*\/)?gh\s+(pr|issue)\s+(create|edit|comment|review)(?![\w-])/;
// 引用符の中身を実行しうるコマンド。中の gh は文字列でも検査対象にする
const SHELL_RE = /(^|[\s;&|(`])(bash|sh|zsh|eval)(\s|$)/;

// gh で投稿しうるコマンドか。引用符の中・ヒアドキュメントの本文にあるだけの gh は対象外にする
export function mayPostWithGh(command: string): boolean {
  if (!GH_POSTING_RE.test(command)) return false;
  if (SHELL_RE.test(command)) return true;
  const stripped = command
    .replace(/<<-?\s*(['"]?)(\w+)\1[^\n]*\n[\s\S]*?\n\s*\2(?=\n|$)/g, (m) => m.slice(0, m.indexOf("\n")))
    .replace(/'[^']*'/g, "''")
    .replace(/"(?:[^"\\$`]|\\.)*"/g, '""');
  return GH_COMMAND_RE.test(stripped);
}
const UNVERIFIABLE =
  "gh で投稿する本文を確定できないため止めました。本文をファイルに書き、`prose-guard gh <サブコマンド> --body-file <ファイル>` の単独コマンドで実行してください。";

type PreToolUseInput = { tool_name?: string; tool_input?: { command?: string }; cwd?: string };

function deny(reason: string): HookOutput {
  return { stdout: JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: reason } }) };
}

export async function preToolUseHook(input: PreToolUseInput, profile: Profile): Promise<HookOutput> {
  const command = input.tool_input?.command;
  if (input.tool_name !== "Bash" || typeof command !== "string" || !mayPostWithGh(command)) return PASS;

  const tokens = tokenize(command.trim());
  if (!tokens) return deny(UNVERIFIABLE);
  let i = 0;
  while (i < tokens.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[i]!)) i++;
  const head = tokens[i];
  // prose-guard gh 経由なら投稿前に自分で検査する
  if (head === "prose-guard" || head?.endsWith("/prose-guard")) return tokens[i + 1] === "gh" ? PASS : deny(UNVERIFIABLE);
  if (head !== "gh") return deny(UNVERIFIABLE);

  const plan = planGh(tokens.slice(i + 1));
  if (plan.kind === "passthrough") return PASS;
  if (plan.kind === "unverifiable") return deny(plan.reason);
  if (plan.body?.source === "stdin") return deny(UNVERIFIABLE);

  const targets: Array<{ label: string; text: string }> = [];
  if (plan.title !== undefined) targets.push({ label: "タイトル", text: plan.title });
  if (plan.body?.source === "inline") targets.push({ label: "本文", text: plan.body.text });
  if (plan.body?.source === "file") {
    const path = isAbsolute(plan.body.path) || !input.cwd ? plan.body.path : join(input.cwd, plan.body.path);
    try {
      targets.push({ label: plan.body.path, text: readTextFile(path) });
    } catch (e) {
      return deny(`本文ファイルを読めないため止めました: ${(e as Error).message}`);
    }
  }
  const problems: string[] = [];
  for (const t of targets) {
    const p: Profile = t.label === "タイトル" ? { ...profile, rules: { ...profile.rules, "required-headings": false } } : profile;
    const result = await lintText(t.text, p);
    if (!result.ok) problems.push(`${t.label}:\n${describe(t.text, result.diagnostics)}`);
  }
  if (problems.length === 0) return PASS;
  return deny(`GitHub に投稿する文章に不要な表現があります。直してから実行してください。\n${problems.join("\n")}`);
}
