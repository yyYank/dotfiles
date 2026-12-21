# prose-guard

AI が書いた日本語の文章から、情報を増やさない定型句を検出・修正する CLI。

文章量（文字数・行数・1文の長さ）と応答形式の見出しは検査しない。これらは `claude/hooks/enforce-brevity.sh` と `claude/response-format.toml` が担当する。

## セットアップ

Node.js 24 以上（TypeScript の型除去で直接実行する）と pnpm が必要。npm への公開はしない。

```sh
make deploy claude   # pnpm install と ~/.claude/bin/prose-guard へのリンク
make deploy codex    # pnpm install と ~/.codex/bin/prose-guard へのリンク、hooks.json のコピー
```

どちらも `pnpm install --frozen-lockfile` と `ln -sfn` なので、何度実行しても同じ状態になる。PATH は変更しない。手で使う場合は `tools/prose-guard/bin/prose-guard` を直接実行するか、`tools/prose-guard/bin` を PATH に足す。

## 使い方

```sh
prose-guard lint  <file> | --stdin   # 全診断（warning 含む）を出す
prose-guard fix   <file> | --stdin   # 安全な修正を適用。--stdin なら修正後の文章を標準出力へ
prose-guard check <file> | --stdin   # 機械判定用。テキスト出力は error だけ

  --profile reply|github|document    # 既定は reply
  --format text|json
  --config <path>                    # 追加の設定ファイル
  --debug                            # 標準エラーに実行情報を出す（本文は出さない）
```

終了コード: `0` 合格（warning のみを含む） / `1` 文章品質違反 / `2` 設定・入力・実行エラー。

JSON 出力の形式は次のとおり。

```json
{"ok":false,"diagnostics":[{"ruleId":"redundant-introduction","severity":"error","message":"情報を増やさない前置きです","line":1,"column":1,"fixable":true}]}
```

## ルール

| ruleId | 対象 | 重大度 | 自動修正 |
|---|---|---|---|
| `redundant-introduction` | 「ご質問ありがとうございます」等の定型の前置き | error | 文ごと削除（「ここで重要なのは次の点です」は対象外） |
| `redundant-summary` | 末尾段落の「まとめると、上記の内容が重要です」等 | error | しない（AI に差し戻す） |
| `unsolicited-offer` | 末尾段落の「必要であれば〜できます」等 | error | 文ごと削除 |
| `empty-emphasis` | 「非常に」「極めて」等 | warning | しない |
| `duplicate-sentence` | ほぼ同じ文の繰り返し（文字 bigram の類似度 0.8 以上） | warning | しない |
| `unclosed-code-fence` | 閉じていないコードブロック | error | しない |
| `required-headings` | 設定した見出しの欠落（`headings` で指定） | error | しない |
| `loanword` | カタカナ語を無理に訳した語のうち、辞書で `fix = true` の語（`既定` など） | error | カタカナ語に置き換え |
| `loanword-suggest` | 辞書で `fix = false` の語（`正本` `経路` など、文脈で言い換え先が変わる語） | error | しない（AI に差し戻す） |
| `vague-wording` | 辞書の `[[vague]]` に登録した、意味がぼやける比喩・言い回し（`破綻` `側に倒` など） | error | しない（hint を添えて AI に差し戻す） |
| `redundant-expression` | `〜することができる` `〜ことができる` | error | 二字以上の漢語・カタカナ語に続く「することが」を削除（`変更できる` にする）。それ以外は AI に差し戻す |
| `negation-repetition` | 「ではなく」「わけではない」が1文書に `max` 回以上（デフォルトは3） | error | しない |
| `emoji-prohibited` | 絵文字（既定で絵文字として表示される文字、異体字セレクタ付きの記号、キーキャップ、国旗）。👉と🤖は許可する | error | しない |
| `dash-list-ending` | 名詞を読点で並べてダッシュ（—―─━）で閉じる形 | error | しない |
| `dash-insertion` | ダッシュで挟んだ補足 | error | しない |
| `dash-decoration` | それ以外のダッシュ。区間（東京―大阪）、ダッシュだけの区切り線、出典の行は除く。ダッシュ3種で1文書3件まで | error | しない |
| `trailing-colon` | 行末のコロン（`:::` と URL で始まる行は除く） | error | しない |
| `heading-colon` | 「Xとは：Y」の形の見出し | error | しない |
| `redundant-bracket` | 見出しの補足括弧（（概要）（詳細）（いわゆる）など決まった語） | error | しない |
| `metaphor-label` | 見出しや段落の1行目にある、「〜の横」「〜のそば」「〜係」「〜番」で終わる8字以下のラベル。本文が60字未満の文書と、ラベルの語が本文に出る場合は除く | error | しない |
| `short-mochiron` | 「もちろん、」のあとに10字以下だけ続く文（問いへの答えと「もちろん、できます」などは除く） | error | しない |
| `instruction-residue` | 「専門用語を使わずに説明します」「本記事では〜に触れません」など、AI への指示が本文に残った文（参照先を示す文は除く） | error | しない |
| `cleft-list-ending` | 「〜のは、A、B、C。」で述語を書かずに終える文（前の文に前提がある場合と問いへの答えは除く） | error | しない |
| `count-declaration` | 「ポイントは3つです」「以下の3つの観点」 | error | しない |
| `copy-comma-noun` | 「誰も知らない、真実。」のような20字以下のキャッチコピーの型 | error | しない |
| `bare-verb-chain` | 「書く、消す、また書く。」のように、助詞のない動詞を読点で3つ以上並べる30字以下の文 | error | しない |

- コードブロック・インラインコード・引用の中は検査しない
- インラインコードや URL を含む文、リスト項目全体になる文は削除しない
- 修正後は空行を詰めて再検査する。コードブロック内の空行は触らない
- 意味的な重複（言い換えによる繰り返し）は検出しない

## プロファイル

| 名前 | 用途 | 内容 |
|---|---|---|
| `reply` | AI の通常回答 | 上記の定型句ルール |
| `github` | PR・Issue・コメント | 定型句ルール + Markdown 整合性 |
| `document` | README・技術文書 | 定型句ルール + `textlint-rule-preset-ja-technical-writing`（長さ系の `sentence-length` `max-comma` `max-ten` `max-kanji-continuous-len` は無効） |

## 設定

優先順位: `--profile`・`--config` > `./.prose-guard.json` > `$XDG_CONFIG_HOME/prose-guard/config.json` > 同梱の `config.json`

```json
{
  "profiles": {
    "github": {
      "rules": {
        "required-headings": { "headings": ["Summary", "変更内容"] },
        "empty-emphasis": false
      }
    }
  }
}
```

ルールの値は `true` / `false` / オプションのオブジェクト（`severity: "error" | "warning"` で重大度を変えられる）。未知の ruleId とプロファイルは終了コード 2 になる。

### 訳語の辞書

`loanword` `loanword-suggest` `vague-wording` は `dict/loanwords.toml` を読む。語を足すときはこのファイルに追記する。

```toml
[[words]]
from = "既定"        # 検出する訳語
to = "デフォルト"    # 本来のカタカナ語
fix = true           # true: error で自動修正 / false: error で修正しない
```

```toml
[[vague]]
word = "破綻"                              # 検出する文字列（活用での誤検知を避けるため前後も含めて登録する）
hint = "何がどう失敗するかを書いてください"  # 書き直しの手がかり
```

辞書の一部の語は [coji/natural-japanese](https://github.com/coji/natural-japanese)（MIT License）の語リストを元にしている。著作権表示は `THIRD_PARTY_NOTICES` にある。

別の辞書を使うときはルールのオプションで `{ "dict": "<パス>" }` を指定する。辞書を読めない・TOML として壊れている・項目が欠けている場合は終了コード 2 になる。

## GitHub への投稿（gh ラッパー）

```sh
prose-guard gh pr create --title "..." --body-file pr.md
prose-guard gh issue comment 12 --body-file - < comment.md
```

- `pr create|edit|comment|review` と `issue create|edit|comment` の `--title` と本文（`--body` / `-b` / `--body-file` / `-F`）を `github` プロファイルで検査し、合格した場合だけ `gh` を実行する
- `gh` には受け取った引数配列をそのまま渡す（シェルを介さない）。終了コードは `gh` のものを返す
- `--body-file -` は標準入力を読んで検査し、同じ内容を `gh` の標準入力へ渡す
- 本文を確定できない `create` / `comment`（本文の指定なし、`--editor` `--web` `--fill` `--template` など）は実行せず終了コード 1
- それ以外のサブコマンドは検査せずそのまま `gh` に渡す

### 保証できる範囲

`prose-guard gh` を経由した投稿だけを検査する。次の方法による投稿は検査されない。

- `gh` を直接実行した場合
- `gh api` による投稿
- ブラウザや他のツールからの投稿

`PROSE_GUARD_GH_BIN` で実行する `gh` を差し替えられる（テスト用）。

## Claude Code のフック

`claude/settings.json` に登録し、`claude/hooks/prose-guard-*.sh` から `~/.claude/bin/prose-guard`（`PROSE_GUARD_BIN` で変更可）を呼ぶ。

```sh
prose-guard hook claude-stop        # Stop。既定プロファイル reply
prose-guard hook claude-pretooluse  # PreToolUse(Bash)。既定プロファイル github
```

### Stop

- 入力の `last_assistant_message`、無ければ `transcript_path` の最後の assistant テキストを検査する
- error があれば `{"decision":"block","reason":...}` を返す。reason は「行・理由・該当箇所」だけ
- 差し戻しは1つの応答につき `maxRetries` 回（reply は1回）まで。回数は `$XDG_STATE_HOME/prose-guard/claude/<session_id>.count` に保存し、`stop_hook_active` が false（新しい応答）なら数え直す。上限に達したら素通しし、ファイルを消す
- 応答はすでに画面に表示されている。差し戻すと、Claude Code が表示する Stop hook のフィードバックと書き直した応答が続けて出る
- warning（過剰な修飾・重複）では差し戻さない

### PreToolUse

- Bash のコマンドに `gh pr|issue create|edit|comment|review` が含まれるときだけ動く
- クォートとエスケープだけの単純なコマンドは引数配列に分解して `--title` と本文を検査し、違反なら deny する
- `$` 展開・コマンド置換・ヒアドキュメント・パイプ・`&&` などの複文・リダイレクト・`--body-file -` では本文を確定できないので deny し、`prose-guard gh ... --body-file <ファイル>` を案内する
- `prose-guard gh ...` は許可する（ラッパーが投稿前に検査する）

### 終了コード

フックでは終了コード2が「ブロック」を意味するため、内部エラー（不正な入力・設定エラー・prose-guard のリンクが無い）は終了コード1（非ブロックのエラー）にする。この場合は検査されずに処理が進む。

## Codex のフック

Codex 0.154 のフックは Claude Code と同じ入力項目（`session_id` `transcript_path` `stop_hook_active` `last_assistant_message` `tool_name` `tool_input.command` `cwd`）と出力形式（Stop の `decision: "block"`、PreToolUse の `hookSpecificOutput.permissionDecision: "deny"`）を使う。処理は共通で、差し戻し回数だけ `$XDG_STATE_HOME/prose-guard/codex/` に分けて数える。

```sh
prose-guard hook codex-stop
prose-guard hook codex-pretooluse
```

設定は `codex/hooks.json`（配置先は `~/.codex/hooks.json`）。`~/.codex/bin/prose-guard` を呼ぶ。

### 制約

- Codex は信頼していないフックを実行しない。配置後に Codex の `/hooks` で確認して信頼する必要がある。内容を変えたら再度信頼が必要
- Codex の Stop の `decision: "block"` は応答を取り消さず、`reason` を次の指示として続きを生成させる
- 公式ドキュメントでは、ツールのフックは「完全な強制境界ではない」とされている。実行中のコマンドへの入力（`write_stdin`）では PreToolUse が再実行されない
- フックの command が `$HOME` を展開するシェル経由で実行されるかは未確認（実際の Codex 上での動作確認は未実施）
- フィールド名は Codex 0.154 のバイナリに含まれる文字列と[公式ドキュメント](https://developers.openai.com/codex/hooks)で確認した

## 開発

```sh
pnpm test        # Vitest
pnpm typecheck   # tsc --noEmit
```
