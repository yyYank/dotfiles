// prose-guard CLI。終了コード: 0 合格 / 1 文章品質違反 / 2 設定・実行エラー
import { spawnSync } from "node:child_process";
import { realpathSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { ConfigError, loadConfig, resolveProfile, type Profile } from "./core/config.ts";
import { InputError, readStdin, readTextFile } from "./core/input.ts";
import { fixText, lintText } from "./core/lint.ts";
import { formatText, toResult, type Result } from "./core/result.ts";
import { planGh } from "./adapters/github.ts";
import { preToolUseHook, stopHook } from "./adapters/claude-code.ts";

export const EXIT = { ok: 0, violation: 1, error: 2 } as const;

export type Io = {
  stdin: NodeJS.ReadableStream;
  stdout: (s: string) => void;
  stderr: (s: string) => void;
  env: NodeJS.ProcessEnv;
  cwd: string;
};

const USAGE = `usage:
  prose-guard lint|fix|check [file] [--stdin] [--profile reply|github|document] [--format text|json] [--config path] [--debug]
  prose-guard gh <gh の引数...>
  prose-guard hook claude-stop|claude-pretooluse|codex-stop|codex-pretooluse [--profile name]`;

function print(io: Io, result: Result, format: string, label: string, includeWarnings: boolean) {
  if (format === "json") {
    io.stdout(`${JSON.stringify(result)}\n`);
    return;
  }
  const text = formatText(result, label, includeWarnings);
  if (text) io.stdout(`${text}\n`);
}

async function runLint(command: string, argv: string[], io: Io): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      stdin: { type: "boolean", default: false },
      profile: { type: "string" },
      format: { type: "string", default: "text" },
      config: { type: "string" },
      debug: { type: "boolean", default: false },
    },
  });
  if (values.format !== "text" && values.format !== "json") throw new ConfigError(`未知の出力形式です: ${values.format}`);
  const file = positionals[0];
  if (Boolean(file) === values.stdin) throw new ConfigError("ファイルか --stdin のどちらか一方を指定してください");

  const profile = resolveProfile(loadConfig({ cwd: io.cwd, env: io.env, configPath: values.config }), values.profile);
  const text = file ? readTextFile(file) : await readStdin(io.stdin);
  const label = file ?? "<stdin>";
  if (values.debug) io.stderr(`[prose-guard] command=${command} profile=${values.profile ?? "(default)"} input=${label} chars=${text.length}\n`);

  if (command === "fix") {
    const { output, result } = await fixText(text, profile);
    if (file) {
      if (output !== text) writeFileSync(file, output);
      print(io, result, values.format, label, true);
    } else {
      io.stdout(output);
      const remaining = formatText(result, label, true);
      if (values.format === "json") io.stderr(`${JSON.stringify(result)}\n`);
      else if (remaining) io.stderr(`${remaining}\n`);
    }
    return result.ok ? EXIT.ok : EXIT.violation;
  }

  const result = await lintText(text, profile);
  // check は機械判定用なので、テキスト出力では差し戻しに必要な error だけを出す
  print(io, result, values.format, label, command === "lint");
  return result.ok ? EXIT.ok : EXIT.violation;
}

async function runGh(argv: string[], io: Io): Promise<number> {
  const plan = planGh(argv);
  const gh = io.env.PROSE_GUARD_GH_BIN || "gh";
  if (plan.kind === "unverifiable") {
    io.stderr(`prose-guard: ${plan.reason}\n`);
    return EXIT.violation;
  }
  let stdinBody: string | undefined;
  if (plan.kind === "check") {
    const profile = resolveProfile(loadConfig({ cwd: io.cwd, env: io.env }), "github");
    const targets: Array<{ label: string; text: string }> = [];
    if (plan.title !== undefined) targets.push({ label: "title", text: plan.title });
    if (plan.body?.source === "inline") targets.push({ label: "body", text: plan.body.text });
    if (plan.body?.source === "file") targets.push({ label: plan.body.path, text: readTextFile(plan.body.path) });
    if (plan.body?.source === "stdin") {
      stdinBody = await readStdin(io.stdin);
      targets.push({ label: "<stdin>", text: stdinBody });
    }
    let ok = true;
    for (const t of targets) {
      // タイトルに見出し必須ルールを当てないよう、本文以外はルールを絞る
      const p: Profile = t.label === "title" ? { ...profile, rules: { ...profile.rules, "required-headings": false } } : profile;
      const result = await lintText(t.text, p);
      if (!result.ok) {
        ok = false;
        io.stderr(`${formatText(result, t.label, false)}\n`);
      }
    }
    if (!ok) {
      io.stderr("prose-guard: 文章品質違反のため投稿しませんでした\n");
      return EXIT.violation;
    }
  }
  // シェルを介さず引数配列をそのまま渡す。gh は --repo が無いとカレントディレクトリの remote に投稿するため、
  // 起動スクリプトが mise -C で移る前の場所（PROSE_GUARD_CWD）で動かす
  const res = spawnSync(gh, argv, {
    stdio: stdinBody === undefined ? "inherit" : ["pipe", "inherit", "inherit"],
    input: stdinBody,
    env: io.env,
    cwd: io.env.PROSE_GUARD_CWD || undefined,
  });
  if (res.error) {
    io.stderr(`prose-guard: gh を実行できません: ${res.error.message}\n`);
    return EXIT.error;
  }
  return res.status ?? EXIT.violation;
}

// フックでは終了コード2が「ブロック」を意味するため使わない。内部エラーは1（非ブロック）で返す
async function runHook(argv: string[], io: Io): Promise<number> {
  try {
    const { values, positionals } = parseArgs({ args: argv, allowPositionals: true, options: { profile: { type: "string" } } });
    const event = positionals[0];
    const m = /^(claude|codex)-(stop|pretooluse)$/.exec(event ?? "");
    if (!m) throw new ConfigError(`未知のフックです: ${event}`);
    const agent = m[1] as "claude" | "codex";
    const config = loadConfig({ cwd: io.cwd, env: io.env });
    const input = JSON.parse(await readStdin(io.stdin));
    if (typeof input !== "object" || input === null) throw new Error("フック入力が JSON オブジェクトではありません");
    const out =
      m[2] === "stop"
        ? await stopHook(input, resolveProfile(config, values.profile ?? "reply"), io.env, agent)
        : await preToolUseHook(input, resolveProfile(config, values.profile ?? "github"));
    if (out.stdout) io.stdout(`${out.stdout}\n`);
    return EXIT.ok;
  } catch (e) {
    io.stderr(`prose-guard: ${(e as Error).message}\n`);
    return 1;
  }
}

export async function main(argv: string[], io: Io): Promise<number> {
  const [command, ...rest] = argv;
  try {
    if (command === "lint" || command === "fix" || command === "check") return await runLint(command, rest, io);
    if (command === "gh") return await runGh(rest, io);
    if (command === "hook") return await runHook(rest, io);
    io.stderr(`${USAGE}\n`);
    return EXIT.error;
  } catch (e) {
    if (e instanceof ConfigError || e instanceof InputError || (e as { code?: string }).code?.startsWith("ERR_PARSE_ARGS")) {
      io.stderr(`prose-guard: ${(e as Error).message}\n`);
      return EXIT.error;
    }
    io.stderr(`prose-guard: 実行エラー: ${(e as Error).message}\n`);
    return EXIT.error;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const code = await main(process.argv.slice(2), {
    stdin: process.stdin,
    stdout: (s) => process.stdout.write(s),
    stderr: (s) => process.stderr.write(s),
    env: process.env,
    cwd: process.cwd(),
  });
  process.exitCode = code;
}
