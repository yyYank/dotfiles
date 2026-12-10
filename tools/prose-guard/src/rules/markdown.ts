// Markdown の機械的な整合性: 閉じていないコードフェンスと、テンプレートの必須見出しの欠落。
import type { TextlintRuleModule } from "@textlint/types";

export const unclosedCodeFence: TextlintRuleModule = (context) => {
  const { Syntax, RuleError, report, getSource, locator } = context;
  return {
    [Syntax.Document](node) {
      const text = getSource(node);
      let open: { fence: string; index: number } | null = null;
      let index = 0;
      for (const line of text.split("\n")) {
        const m = /^ {0,3}(`{3,}|~{3,})/.exec(line);
        if (m) {
          const fence = m[1]!;
          if (!open) open = { fence, index };
          else if (fence[0] === open.fence[0] && fence.length >= open.fence.length && line.trim() === fence) open = null;
        }
        index += line.length + 1;
      }
      if (open) {
        report(node, new RuleError("コードブロックが閉じられていません", { padding: locator.range([open.index, open.index + open.fence.length]) }));
      }
    },
  };
};

export const requiredHeadings: TextlintRuleModule<{ headings?: string[] }> = (context, options = {}) => {
  const { Syntax, RuleError, report, getSource } = context;
  const required = options.headings ?? [];
  const found = new Set<string>();
  return {
    [Syntax.Header](node) {
      found.add(getSource(node).replace(/^#+\s*/, "").trim());
    },
    [`${Syntax.Document}:exit`](node) {
      for (const h of required) {
        if (!found.has(h)) report(node, new RuleError(`必須の見出し「${h}」がありません`));
      }
    },
  };
};
