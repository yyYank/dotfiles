---
name: flush
description: 直前の回答をHTMLで説明し直すスキル。ユーザーが「は？」「何言ってるの？」「どういうこと？」「意味不明」「htmlで説明して」など直前の回答が伝わっていない反応を返したとき、またはユーザーが /flush と打ったときに必ず実行する。質問し返さず、箇所ごとにコメントを書ける説明HTMLを ~/Desktop に出力して open で開く。
---

# flush

目的: 伝わらなかった直前の回答を、読みやすいHTMLで説明し直す。
ユーザーはHTML上で箇所ごとにコメントを書き、引用付きでプロンプトへ貼り戻す。

## トリガー

- 「は？」「何言ってるの？」「どういうこと？」「意味不明」など、直前の回答が伝わっていない反応
- 「htmlで説明して」
- `/flush`

## 手順

1. 質問し返さない。原因の確認や選択肢の提示もしない。
2. ユーザーの元の依頼と直前の回答を読み直し、伝えるべき内容を節に分ける。
   - 1節に1つの話題だけを書く
   - 先頭の節は「結論」とし、何をどうする話なのかを2〜3文で書く
   - 必要な節だけ作る（目安 3〜7節）
3. 下の「HTMLの雛形」を使い、`~/Desktop/flush-<YYYYMMDD-HHMMSS>.html` に出力する。
   既存ファイルを上書きしない。
4. `open ~/Desktop/flush-<YYYYMMDD-HHMMSS>.html` で開く。
5. チャットには出力したファイルのパスだけを1行で伝える。説明をチャットに重ねて書かない。

## 書き方の規則

- この会話を読んでいない人に通じる言葉で書く
- 会話中に生まれた呼び名・略語・ラベルを使わない。必要な専門用語にはその場で一言の説明を付ける
- 完全な文で書く。主語と対象を省略しない。記号や矢印で文を代用しない
- 確認していないことは「推測」と明記する。分からないことは「分からない」と書く
- 図や表が文章より分かりやすい箇所は、図（インラインSVG）や表を使う
- 直前の回答の文面をそのまま貼らない。伝わらなかった文面の言い換えではなく、内容から組み立て直す

## HTMLの要件

- 単体ファイルで動く。外部のCSS・JS・フォント・画像を読み込まない
- 節は `<section class="block">` で書き、節ごとにコメント欄（`textarea`）を1つ持つ
- 節の本文は `<div class="body">` に入れる。コピー時の引用はこの本文から作る
- 「コメントをコピー」ボタンで、コメントを書いた節だけを次の形式でクリップボードへコピーする
  コメントが空の節は含めない

```
> ## 節の見出し
> 節の本文

コメント本文
```

## HTMLの雛形

`{{...}}` の箇所だけを埋める。`<script>` は変更しない。

```html
<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{{タイトル}}</title>
<style>
  :root { --bg:#fafafa; --fg:#1f2328; --sub:#59636e; --card:#fff; --line:#d1d9e0; --accent:#0969da; }
  @media (prefers-color-scheme: dark) {
    :root { --bg:#0d1117; --fg:#e6edf3; --sub:#9198a1; --card:#161b22; --line:#30363d; --accent:#4493f8; }
  }
  * { box-sizing: border-box; }
  body { margin:0; padding:24px 16px 96px; background:var(--bg); color:var(--fg);
         font:16px/1.8 -apple-system, "Hiragino Sans", sans-serif; }
  main { max-width:820px; margin:0 auto; }
  h1 { font-size:1.5rem; margin:0 0 4px; }
  .lead { color:var(--sub); margin:0 0 24px; }
  .block { background:var(--card); border:1px solid var(--line); border-radius:8px;
           padding:16px 20px; margin-bottom:16px; }
  .block h2 { font-size:1.1rem; margin:0 0 8px; }
  .body table { border-collapse:collapse; }
  .body th, .body td { border:1px solid var(--line); padding:4px 10px; }
  .body code { background:var(--bg); padding:1px 4px; border-radius:4px; }
  textarea { width:100%; min-height:56px; margin-top:12px; padding:8px; resize:vertical;
             font:inherit; font-size:.9rem; color:var(--fg); background:var(--bg);
             border:1px solid var(--line); border-radius:6px; }
  .bar { position:fixed; left:0; right:0; bottom:0; padding:12px 16px; text-align:center;
         background:var(--card); border-top:1px solid var(--line); }
  button { font:inherit; padding:8px 20px; color:#fff; background:var(--accent);
           border:0; border-radius:6px; cursor:pointer; }
  #status { margin-left:12px; color:var(--sub); font-size:.9rem; }
</style>
</head>
<body>
<main>
  <h1>{{タイトル}}</h1>
  <p class="lead">{{何についての説明かを1文で}}</p>

  <!-- 節ごとにこの section を繰り返す -->
  <section class="block">
    <h2>{{節の見出し}}</h2>
    <div class="body">{{節の本文}}</div>
    <textarea placeholder="この箇所へのコメント"></textarea>
  </section>
</main>

<div class="bar">
  <button id="copy">コメントをコピー</button><span id="status"></span>
</div>

<script>
  const status = document.getElementById('status');
  const quote = (text) => text.split('\n').map((l) => ('> ' + l).trimEnd()).join('\n');

  function build() {
    return [...document.querySelectorAll('.block')]
      .map((b) => ({
        title: b.querySelector('h2').innerText.trim(),
        body: b.querySelector('.body').innerText.trim(),
        comment: b.querySelector('textarea').value.trim(),
      }))
      .filter((x) => x.comment)
      .map((x) => quote('## ' + x.title + '\n' + x.body) + '\n\n' + x.comment)
      .join('\n\n---\n\n');
  }

  async function copy(text) {
    try {
      await navigator.clipboard.writeText(text);
    } catch (e) {
      const t = document.createElement('textarea');
      t.value = text;
      document.body.appendChild(t);
      t.select();
      document.execCommand('copy');
      t.remove();
    }
  }

  document.getElementById('copy').addEventListener('click', async () => {
    const text = build();
    if (!text) { status.textContent = 'コメントがありません'; return; }
    await copy(text);
    status.textContent = 'コピーしました';
  });
</script>
</body>
</html>
```

## コメントが貼り戻されたとき

- 引用された節とコメントを対応づけ、コメントされた箇所だけに答える
- 再度トリガーに当たる反応が返ったら、同じ手順で新しいHTMLを出力する

## 禁止

- 質問し返すこと、原因の選択肢を出すこと
- HTMLを出さずにチャット上の言い換えだけで済ませること
- 直前の回答の文面・構成の使い回し
