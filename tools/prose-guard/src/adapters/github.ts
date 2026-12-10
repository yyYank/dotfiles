// gh コマンドの引数から投稿本文を取り出す。シェル文字列は扱わず、引数配列だけを解析する。
export type BodySource =
  | { source: "inline"; text: string }
  | { source: "file"; path: string }
  | { source: "stdin" };

export type GhPlan =
  // 本文を投稿しないコマンド。検査せずに gh を実行する
  | { kind: "passthrough" }
  | { kind: "check"; title?: string; body?: BodySource }
  // 本文を確定できない。投稿させない
  | { kind: "unverifiable"; reason: string };

const POSTING: Record<string, Set<string>> = {
  pr: new Set(["create", "edit", "comment", "review"]),
  issue: new Set(["create", "edit", "comment"]),
};

// 本文なしで実行するとエディタやテンプレートで本文が決まるサブコマンド
const BODY_REQUIRED = new Set(["create", "comment"]);

const EDITOR_FLAGS = new Set(["--editor", "-e", "--web", "-w", "--fill", "-f", "--fill-first", "--fill-verbose", "--template", "-T", "--recover"]);

function flagValue(args: string[], i: number, long: string, short: string): { value: string; next: number } | null {
  const a = args[i]!;
  if (a === long || a === short) {
    if (i + 1 >= args.length) return null;
    return { value: args[i + 1]!, next: i + 1 };
  }
  if (a.startsWith(`${long}=`)) return { value: a.slice(long.length + 1), next: i };
  if (!a.startsWith("--") && a.startsWith(short) && a.length > short.length) {
    const rest = a.slice(short.length);
    return { value: rest.startsWith("=") ? rest.slice(1) : rest, next: i };
  }
  return null;
}

export function planGh(args: string[]): GhPlan {
  const [group, action] = args;
  if (!group || !action || !POSTING[group]?.has(action)) return { kind: "passthrough" };

  let title: string | undefined;
  let body: BodySource | undefined;
  let usesEditor = false;
  for (let i = 2; i < args.length; i++) {
    const a = args[i]!;
    if (a === "--") break;
    const t = flagValue(args, i, "--title", "-t");
    if (t) {
      title = t.value;
      i = t.next;
      continue;
    }
    const b = flagValue(args, i, "--body", "-b");
    if (b) {
      body = { source: "inline", text: b.value };
      i = b.next;
      continue;
    }
    const f = flagValue(args, i, "--body-file", "-F");
    if (f) {
      body = f.value === "-" ? { source: "stdin" } : { source: "file", path: f.value };
      i = f.next;
      continue;
    }
    if (EDITOR_FLAGS.has(a.split("=")[0]!)) usesEditor = true;
  }

  if (usesEditor && !body) {
    return { kind: "unverifiable", reason: "エディタ・Web・テンプレート・--fill で決まる本文は検査できません。--body か --body-file で本文を指定してください" };
  }
  if (!body && BODY_REQUIRED.has(action)) {
    return { kind: "unverifiable", reason: "本文が指定されていません。--body か --body-file で本文を指定してください" };
  }
  return { kind: "check", title, body };
}
