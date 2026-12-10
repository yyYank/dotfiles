import { Readable } from "node:stream";
import { main, type Io } from "../src/cli.ts";

export async function run(argv: string[], opts: { stdin?: string; env?: NodeJS.ProcessEnv; cwd?: string } = {}) {
  let stdout = "";
  let stderr = "";
  const io: Io = {
    stdin: Readable.from([Buffer.from(opts.stdin ?? "")]),
    stdout: (s) => (stdout += s),
    stderr: (s) => (stderr += s),
    // ユーザー設定の影響を受けないよう XDG_CONFIG_HOME を存在しない場所に向ける
    env: { PATH: process.env.PATH, XDG_CONFIG_HOME: "/nonexistent-prose-guard", ...opts.env },
    cwd: opts.cwd ?? "/nonexistent-prose-guard",
  };
  const code = await main(argv, io);
  return { code, stdout, stderr };
}
