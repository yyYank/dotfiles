// 入力の読み取り。シンボリックリンクは解決し、通常ファイルかつ上限サイズ以下だけを読む。
import { readFileSync, realpathSync, statSync } from "node:fs";

export const MAX_INPUT_BYTES = 1024 * 1024;

export class InputError extends Error {}

export function readTextFile(path: string): string {
  let real: string;
  try {
    real = realpathSync(path);
  } catch {
    throw new InputError(`ファイルが見つかりません: ${path}`);
  }
  const st = statSync(real);
  if (!st.isFile()) throw new InputError(`通常ファイルではありません: ${path}`);
  if (st.size > MAX_INPUT_BYTES) throw new InputError(`ファイルが大きすぎます(上限 ${MAX_INPUT_BYTES} bytes): ${path}`);
  return readFileSync(real, "utf8");
}

export async function readStdin(stream: NodeJS.ReadableStream = process.stdin): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of stream) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buf.length;
    if (size > MAX_INPUT_BYTES) throw new InputError(`標準入力が大きすぎます(上限 ${MAX_INPUT_BYTES} bytes)`);
    chunks.push(buf);
  }
  return Buffer.concat(chunks).toString("utf8");
}
