// 診断結果の型と出力形式。
import type { TextlintMessage } from "@textlint/types";

export type Diagnostic = {
  ruleId: string;
  severity: "error" | "warning";
  message: string;
  line: number;
  column: number;
  fixable: boolean;
};

export type Result = { ok: boolean; diagnostics: Diagnostic[] };

export function toDiagnostic(m: TextlintMessage): Diagnostic {
  return {
    ruleId: m.ruleId,
    severity: m.severity === 2 ? "error" : "warning",
    message: m.message,
    line: m.line,
    column: m.column,
    fixable: Boolean(m.fix),
  };
}

export function toResult(diagnostics: Diagnostic[]): Result {
  return { ok: !diagnostics.some((d) => d.severity === "error"), diagnostics };
}

export function formatText(result: Result, label = "<stdin>", includeWarnings = true): string {
  return result.diagnostics
    .filter((d) => includeWarnings || d.severity === "error")
    .map((d) => `${label}:${d.line}:${d.column} ${d.severity} ${d.ruleId} ${d.message}`)
    .join("\n");
}
