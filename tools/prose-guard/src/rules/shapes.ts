// 文の型のルール: 短い「もちろん、」、AI への指示の残り、「〜のは、A、B、C。」、数の宣言、キャッチコピーの型、動詞の並び。
// 判定は nanaism/yomiyasu（MIT License）の yomiyasu_lint.py の short_mochiron、instruction_residue、cleft_list_ending、
// count_declaration、copy_comma_noun、bare_verb_chain を元にした。
import type { TextlintRuleModule } from "@textlint/types";
import { collectParagraphs } from "./phrases.ts";

// 判定に使う前後の文。prev は直前の段落の文も含む
type Context = { text: string; prev: string | null; next: string | null; isLast: boolean };

const QUESTION_END = /(?:[？?]|か[。．]?)$/;

// short-mochiron
const SHORT_MOCHIRON = /^(?:もちろん|勿論)、[^。！？!?、「」『』]{1,10}[。！!]$/;
const MOCHIRON_ANSWER = /^(?:もちろん|勿論)、(?:大丈夫|構いません|かまいません|いいですよ|いいよ|できます|可能です|です|だ)/;

function isShortMochiron({ text, prev }: Context): boolean {
  if (!SHORT_MOCHIRON.test(text) || MOCHIRON_ANSWER.test(text)) return false;
  return !(prev && QUESTION_END.test(prev));
}

// instruction-residue
const WRITING_ACTION = new RegExp(
  "(?:書(?:きます|く|いてみます|いていきます)|(?:説明|紹介|解説)し(?:ます|ていきます)|まとめ(?:ます|る|ていきます)|お伝えし(?:ます|ていきます)|述べ(?:ます|る)|"
    + "振り返(?:ります|る|っていきます)|お話し?し(?:ます|ていきます)|お届けします|話していきます)[。！？!?]?$",
);
const RESIDUE_OPENER = /^(?:この記事|本記事|本稿|このブログ|ここ|以下|今回)(?:では|は)/;
const WRITING_STYLE = new RegExp(
  "(?:トーン|文体|口調)で|(?:専門用語|箇条書き)を\\s*(?:できるだけ|なるべく)?(?:使わず|用いず|避け)|(?:AI|ＡＩ)(?:っぽさ|らしさ)(?:が出ないよう|を(?:抑え|なく|避け))|"
    + "飾らない言葉で|語り口で|トーンを意識|(?<![0-9０-９])[0-9０-９]+文?字(?:程度|以内|前後)?で",
);
const WRITING_LIMIT = /に(?:絞って|限定して|焦点を(?:当てて|絞って))|触れず|扱わず|立ち入らず|[はを]抜きにして/;
const SCOPE_EXCLUSION = new RegExp(RESIDUE_OPENER.source + "[^。！？!?]*(?:扱いません|扱わない|触れません|触れない|省きます|省く|割愛します|省略します)[。！？!?]?$");
const READER_SCOPE = /^(?:この|本)?(?:マニュアル|手順書|ガイド|論文|研究)(?:では|は)/;
const SCOPE_REFERENCE = /参照|ご覧|別途|付録|後述|後ほど|別の?[^。！？!?]{0,8}(?:記事|ページ|章|節|報告書?|資料|文書|ガイド)|(?:後|次|前)の(?:章|節)|第[0-9０-９一二三四五六七八九十]+章/;

function isInstructionResidue({ text, next }: Context): boolean {
  const action = WRITING_ACTION.test(text);
  if (action && (text.includes("ます") || RESIDUE_OPENER.test(text)) && WRITING_STYLE.test(text)) return true;
  if (!SCOPE_EXCLUSION.test(text) && !(action && WRITING_LIMIT.test(text))) return false;
  if (READER_SCOPE.test(text)) return false;
  return !(SCOPE_REFERENCE.test(text) || (next !== null && SCOPE_REFERENCE.test(next)));
}

// cleft-list-ending
const CLEFT_HEAD = "^(?<head>[^。！？!?]{0,60}?(?:[るたいうくすつぬむぶぐ]|な|[んい]だ))のは、";
const CLEFT_NOUN_END = "(?:[一-龥々〆ヵヶァ-ヴーｦ-ﾟA-Za-z0-9０-９Ａ-Ｚａ-ｚ%％さ]|(?<!の)み)";
const CLEFT_COMMA_ITEM = `(?:(?!から|より)[^、，,・。！？!?「」『』（）()\\[\\]\\sをがはにでへ]){0,14}(?:${CLEFT_NOUN_END}|もの|こと|[しきれえげぎちせ]|(?<!ばか)り)`;
const CLEFT_MIXED_ITEM = `(?:(?!から|より|および)[^、，,・。！？!?「」『』（）()\\[\\]\\sをがはにでへとや]){0,14}(?:${CLEFT_NOUN_END}|もの)`;
const CLEFT_TAIL = "(?:など|の[0-9０-９一二三四五六七八九十]+[つ点])?[。！!]?$";
const CLEFT_COMMA = new RegExp(`${CLEFT_HEAD}${CLEFT_COMMA_ITEM}(?:[、，・]${CLEFT_COMMA_ITEM}){2,}${CLEFT_TAIL}`, "u");
const CLEFT_MIXED = new RegExp(`${CLEFT_HEAD}(?<items>${CLEFT_MIXED_ITEM}(?:(?:[、，・]|と|や|および)${CLEFT_MIXED_ITEM})+)${CLEFT_TAIL}`, "u");
const CLEFT_STEM = /[一-龥々〆ヵヶ]+(?=[ぁ-ん]*$)/u;

function isCleftListEnding({ text, prev, isLast }: Context): boolean {
  if (!text.includes("のは、")) return false;
  if (!/[。！!]$/.test(text) && !isLast) return false;
  const s = text.replace(/\s{2,}/g, "Ｘ").replace(/\s/g, "");
  let m = CLEFT_COMMA.exec(s);
  if (!m) {
    m = CLEFT_MIXED.exec(s);
    // 「AとBの〜」のように、読点がなく1回だけつないで最後の項目に「の」がある形は名詞句なので除く
    const items = m?.groups?.items ?? "";
    if (m && !/[、，・]/.test(items) && (items.match(/[とや]|および/g) ?? []).length === 1 && /の[^とや]*$/.test(items)) m = null;
  }
  if (!m) return false;
  if (prev && QUESTION_END.test(prev)) return false;
  // 「のは」の前の動詞の漢字が前の文にあれば、前提が書いてある。「今回変わった」の「今回変」のように
  // 前の語と続く漢字を含むので、送り仮名の直前の1字で比べる
  const stem = CLEFT_STEM.exec(m.groups!.head!)?.[0]?.slice(-1);
  return !(stem && prev && prev.includes(stem));
}

// count-declaration
const COUNT_DECLARATION = /(?:ポイント|理由|観点|コツ|方法)は(?:3|三|３)つ(?:です|あります)|以下の(?:3|三|３)つの(?:観点|ポイント)/;

// copy-comma-noun
const COPY_COMMA_NOUN = /(?:^|、)([^、]+?[ないたの])、([一-龯々〆ヵヶぁ-ゖァ-ヴーA-Za-z0-9０-９Ａ-Ｚａ-ｚ]{1,7})。$/u;
const COPY_MODIFIER_PARTICLE = /を|[はがで](?![ぁ-ゖ])/;
const COPY_NOT_MODIFIER = new Set(["はい", "いいえ", "いい", "また", "まあ", "あの", "その", "この", "どの", "あのね", "ええ", "いや", "おい", "なお", "ただ", "しかし", "ちなみ", "つまり", "さて", "では"]);
const COPY_I_NOUNS = new Set(["思い", "想い", "願い", "違い", "匂い", "出会い", "味わい", "祝い", "誓い", "迷い", "笑い", "住まい", "佇まい", "問い", "扱い", "装い", "幸い"]);
const COPY_NOUN_NOT = /(?:[るたすだてでねよわかぞぜさうくぐつぬぶむずじ]|ない|ません|しい|たい)$|[はがにでの]/;

function isCopyCommaNoun({ text }: Context): boolean {
  if (text.length > 20) return false;
  const m = COPY_COMMA_NOUN.exec(text);
  if (!m) return false;
  const [, modifier, noun] = m as unknown as [string, string, string];
  if (noun.length > 6 || modifier.length < 2 || COPY_NOT_MODIFIER.has(modifier) || COPY_MODIFIER_PARTICLE.test(modifier)) return false;
  if (noun.endsWith("い") && !COPY_I_NOUNS.has(noun)) return false;
  return !COPY_NOUN_NOT.test(noun);
}

// bare-verb-chain
const BARE_VERB = /^[一-龯々ぁ-ゖァ-ヴー]*[うくぐすつぬぶむる]$/u;
const BARE_VERB_PART = /^[一-龯々ぁ-ゖァ-ヴー]*[うくぐすつぬぶむる]か?$/u;
const BARE_VERB_POLITE = /(?:ます|です|ません)か?$/;
const BARE_VERB_NOT_VERB = /(?:^[一二三四五六七八九十百千0-9０-９いくひとふたみよ]+つ|しく)か?$/;
const BARE_VERB_PARTICLE = /を|[はがに](?![ぁ-ゖ])/;

function isBareVerbChain({ text }: Context): boolean {
  if (text.length > 30 || !text.endsWith("。")) return false;
  const parts = text.slice(0, -1).split("、");
  if (parts.length < 3 || BARE_VERB_PARTICLE.test(text)) return false;
  const verb = (p: string, re: RegExp) => re.test(p) && !BARE_VERB_POLITE.test(p) && !BARE_VERB_NOT_VERB.test(p);
  return parts.slice(0, -1).every((p) => verb(p, BARE_VERB_PART)) && verb(parts[parts.length - 1]!, BARE_VERB);
}

function createShapeRule(check: (c: Context) => boolean, message: string): TextlintRuleModule {
  return (context) => {
    const { RuleError, report, locator } = context;
    return collectParagraphs(context, (paras) => {
      let prev: string | null = null;
      for (const para of paras) {
        para.sentences.forEach((s, i) => {
          const next = para.sentences[i + 1]?.text ?? null;
          if (check({ text: s.text, prev, next, isLast: i === para.sentences.length - 1 })) {
            report(para.node, new RuleError(message, { padding: locator.range([s.start, s.end]) }));
          }
          prev = s.text;
        });
      }
    });
  };
}

export const shortMochiron = createShapeRule(isShortMochiron, "「もちろん、」のあとに数語だけ続く短い文です。先回りして認めているだけなら「もちろん、」を外してください");
export const instructionResidue = createShapeRule(isInstructionResidue, "AI への指示（書き方や扱わない範囲の予告）が本文に残っています。その文を削ってください");
export const cleftListEnding = createShapeRule(isCleftListEnding, "「〜のは、A、B、C。」で述語を書かずに終えています。「〜では、A、B、Cが変わった。」のように述語まで書いてください");
export const countDeclaration = createShapeRule((c) => COUNT_DECLARATION.test(c.text), "数の宣言（「ポイントは3つです」など）です。宣言の文を削るか、中身とまとめてください");
export const copyCommaNoun = createShapeRule(isCopyCommaNoun, "修飾語と短い名詞の間に読点を打つキャッチコピーの型です。誰が何をどうするかを書いてください");
export const bareVerbChain = createShapeRule(isBareVerbChain, "主語も目的語もない動詞を読点で並べています。誰が何をどうするかを書いてください");
