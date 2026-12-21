// 記号のルール: 絵文字、ダッシュ（装飾・挟み込み・列挙の締め）、行末のコロン。
// 判定は nanaism/yomiyasu（MIT License）の yomiyasu_lint.py の emoji_prohibited、dash_*、trailing_colon を元にした。
import type { TxtNode, TxtParentNode } from "@textlint/ast-node-types";
import type { TextlintRuleContext, TextlintRuleModule } from "@textlint/types";
import { isInside } from "./sentences.ts";

export type VisibleLine = { node: TxtNode; text: string; start: number };

// 段落と見出しの行。インラインコードは「x」で伏せる（空白だと行末の判定でその前の文字が行末になる）。引用の中と表は対象外
export function collectLines(context: TextlintRuleContext, onDone: (lines: VisibleLine[]) => void) {
  const { Syntax, getSource } = context;
  const lines: VisibleLine[] = [];
  const visit = (node: TxtParentNode) => {
    if (isInside(node, "BlockQuote")) return;
    const base = node.range[0];
    let text = getSource(node);
    const mask = (n: TxtNode) => {
      if (n.type === "Code") {
        const [s, e] = [n.range[0] - base, n.range[1] - base];
        text = text.slice(0, s) + text.slice(s, e).replace(/[^\n]/g, "x") + text.slice(e);
      }
      for (const c of (n as TxtParentNode).children ?? []) mask(c);
    };
    mask(node);
    let start = 0;
    for (const line of text.split("\n")) {
      lines.push({ node, text: line, start });
      start += line.length + 1;
    }
  };
  return {
    [Syntax.Paragraph]: visit,
    [Syntax.Header]: visit,
    [`${Syntax.Document}:exit`]() {
      onDone(lines);
    },
  };
}

const EMOJI_RE = /\p{Regional_Indicator}{2}|[0-9#*]️?⃣|\p{Extended_Pictographic}️|\p{Emoji_Presentation}/gu;
// 指し示しと PR 本文の署名行に使う絵文字は許可する
const ALLOWED_EMOJIS = new Set(["👉", "🤖"]);

export const emojiProhibited: TextlintRuleModule = (context) => {
  const { Syntax, RuleError, report, locator, getSource } = context;
  return {
    [Syntax.Str](node: TxtNode) {
      if (isInside(node, "BlockQuote")) return;
      for (const m of getSource(node).matchAll(EMOJI_RE)) {
        if (ALLOWED_EMOJIS.has(m[0])) continue;
        const padding = locator.range([m.index!, m.index! + m[0].length]);
        report(node, new RuleError(`絵文字（${m[0]}）は装飾です。意味を担っていなければ削ってください`, { padding }));
      }
    },
  };
};

const DASH = "—―─━";
const END_DECORATION = "[\\s\\uFE0F\\p{Emoji_Presentation}]*";
const LIST_ITEM = `[^、。！？!?\\s${DASH}]{1,12}`;
const DASH_LIST_ENDING_RE = new RegExp(`(?:^|(?<=[。！？!?]))\\s*${LIST_ITEM}(?:、[ \\t　]*${LIST_ITEM}){2,}[ \\t　]*[${DASH}]+${END_DECORATION}(?:[。．.]|$)`, "u");
const DASH_INSERTION_RE = new RegExp(`[${DASH}]{1,2}[^${DASH}。\\n]{1,40}[${DASH}]{1,2}`, "u");
const DASH_RE = new RegExp(`[${DASH}]`);
const DIAGRAM_RE = /[│┃├┣└┗┌┏┐┓┘┛┬┳┴┻┼╋╭╮╰╯]/;
const ATTRIBUTION_RES = [
  /^(?:出典|引用元|著者|Source|Author)\s*[:：]/i,
  /^[一-龥々ァ-ヴーA-Za-z .・'’-]+『[^』]+』(?:[ \t　]*(?:（[^）]*）|\([^)]*\)))*[。.]?$/,
  /^[A-Z][A-Za-z.'’−-]*(?:[ \t]+[A-Z][A-Za-z.'’−-]*)+,[ \t]+\S/,
];
// 「人間―」のように地名で終わらない語の後のダッシュは区間として扱わない
const NON_ROUTE_ENDINGS = ["人間", "時間", "期間", "空間", "世間", "仲間", "手間", "目線", "視線", "動線", "光線", "伏線", "生命線", "方便", "利便", "不便"];
const ROUTE_RE = new RegExp(`([一-龥々ァ-ヴー]{1,6})[${DASH}](?=[一-龥々ァ-ヴー])`, "gu");

type DashKind = "dash-list-ending" | "dash-insertion" | "dash-decoration";

function blank(s: string): string {
  return s.replace(/[^\n]/g, " ");
}

function maskQuoted(text: string): string {
  let prev = "";
  let out = text;
  while (prev !== out) {
    prev = out;
    out = out.replace(/「[^「」]*」|『[^『』]*』|\[[^[\]]*\]/g, blank);
  }
  return out;
}

export function classifyDash(line: string): DashKind | null {
  if (!DASH_RE.test(line)) return null;
  let text = line;
  const lead = new RegExp(`^[\\s${DASH}]+`).exec(text);
  if (lead && ATTRIBUTION_RES.some((re) => re.test(text.slice(lead[0].length)))) text = blank(lead[0]) + text.slice(lead[0].length);
  // [記事](URL) — 著者 のようにリンクの後ろに置く著者名のダッシュは除く
  text = text.replace(new RegExp(`(\\]\\([^)]*\\))[ \\t]*[${DASH}]+`, "g"), "$1");
  text = maskQuoted(text);
  text = text.replace(ROUTE_RE, (m, left: string) => (NON_ROUTE_ENDINGS.some((w) => left.endsWith(w)) ? m : left + " "));
  if (!DASH_RE.test(text)) return null;
  if (DIAGRAM_RE.test(text) || /^[\p{P}\p{S}\p{Z}\s]*$/u.test(text)) return null;
  if (DASH_LIST_ENDING_RE.test(text)) return "dash-list-ending";
  if (DASH_INSERTION_RE.test(text)) return "dash-insertion";
  return "dash-decoration";
}

const DASH_MESSAGES: Record<DashKind, string> = {
  "dash-list-ending": "名詞を読点で並べてダッシュで閉じています。何についての列挙かを述語で言い切ってください",
  "dash-insertion": "補足をダッシュで挟んでいます。読点や助詞、括弧でつなぐか、文を分けてください",
  "dash-decoration": "ダッシュ記号で飾っています。読点や助詞、括弧でつなぐか、文を分けてください",
};

// 1文書で出すのは、3種を合わせて最初の3件まで
const DASH_LIMIT = 3;

function createDashRule(kind: DashKind): TextlintRuleModule {
  return (context) => {
    const { RuleError, report, locator } = context;
    return collectLines(context, (lines) => {
      const found = lines.map((l) => ({ l, k: classifyDash(l.text) })).filter((x) => x.k !== null).slice(0, DASH_LIMIT);
      for (const { l, k } of found) {
        if (k !== kind) continue;
        const at = l.text.search(DASH_RE);
        report(l.node, new RuleError(DASH_MESSAGES[kind], { padding: locator.range([l.start + at, l.start + at + 1]) }));
      }
    });
  };
}

export const dashListEnding = createDashRule("dash-list-ending");
export const dashInsertion = createDashRule("dash-insertion");
export const dashDecoration = createDashRule("dash-decoration");

export const trailingColon: TextlintRuleModule = (context) => {
  const { RuleError, report, locator } = context;
  return collectLines(context, (lines) => {
    for (const l of lines) {
      const text = l.text.trimEnd();
      const trimmed = text.trim();
      if (!/[：:]$/.test(trimmed) || /^:{3,}$/.test(trimmed) || trimmed.startsWith("http")) continue;
      const at = l.start + text.length - 1;
      report(l.node, new RuleError("行末にコロンがあります。不要な前置きなら削るか、文として言い切ってください", { padding: locator.range([at, at + 1]) }));
    }
  });
};
