package shell

import (
	"reflect"
	"strings"
	"testing"
)

// 取り出したコマンドを「名前 引数…」の文字列にする。静的に読めない語は「?」にする
func render(cmds []Command) [][]string {
	out := [][]string{}
	for _, c := range cmds {
		row := []string{tok(c.Name)}
		for _, a := range c.Args {
			row = append(row, tok(a))
		}
		out = append(out, row)
	}
	return out
}

func tok(t Token) string {
	if t.Dynamic {
		return "?"
	}
	return t.Value
}

func TestExtract(t *testing.T) {
	cases := []struct {
		name string
		src  string
		want [][]string
	}{
		// パイプ、&&、; でつないだコマンドをすべて取り出す
		{"複文", "git status && gh pr list | cat; ls", [][]string{{"git", "status"}, {"gh", "pr", "list"}, {"cat"}, {"ls"}}},
		// コマンド置換の中のコマンドも取り出す
		{"コマンド置換", "echo $(git push)", [][]string{{"echo", "?"}, {"git", "push"}}},
		// 別のコマンドの引数に出てくる語は、そのコマンドの引数のまま
		{"引数の中の gh", "grep -rn gh hooks", [][]string{{"grep", "-rn", "gh", "hooks"}}},
		// クォートは外して値にする
		{"クォート", `git "push" '--force'`, [][]string{{"git", "push", "--force"}}},
		// バックスラッシュのエスケープも外す
		{"エスケープ", `git push \-\-force`, [][]string{{"git", "push", "--force"}}},
		// 変数、ブレース展開、グロブは静的に読めない
		{"変数", "git $sub --hard", [][]string{{"git", "?", "--hard"}}},
		{"ブレース展開", "git push --{force,x}", [][]string{{"git", "push", "?"}}},
		{"変数のコマンド名", "$GIT push", [][]string{{"?", "push"}}},
		// env、command、sudo、xargs などのラッパーを外す
		{"ラッパー", "FOO=1 env BAR=2 command sudo -u root git push", [][]string{{"git", "push"}}},
		{"xargs", "echo x | xargs -n 1 git push", [][]string{{"echo", "x"}, {"git", "push"}}},
		// git のグローバルオプションを外す
		{"git -C", "git -C dir -c core.pager=cat --no-pager push -f", [][]string{{"git", "push", "-f"}}},
		// bash -c と eval の文字列は、中身を解析する
		{"bash -c", `bash -lc 'git reset --hard'`, [][]string{{"git", "reset", "--hard"}}},
		{"eval", `eval "git push --force"`, [][]string{{"git", "push", "--force"}}},
		// 中身が静的に読めない bash -c は、コマンド名を読めないものとして扱う
		{"動的な bash -c", `bash -c "$CMD"`, [][]string{{"?"}}},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			cmds, err := Extract(c.src)
			if err != nil {
				t.Fatalf("Extract(%q) error: %v", c.src, err)
			}
			if got := render(cmds); !reflect.DeepEqual(got, c.want) {
				t.Errorf("Extract(%q) = %v, want %v", c.src, got, c.want)
			}
		})
	}
}

func TestExtractRaw(t *testing.T) {
	// Raw はそのコマンドの文とヒアドキュメントの本文だけ。&& でつないだ別の文は含めない（commit メッセージの検査に使う）
	src := "git commit -F - <<'EOF'\nfeat: x\nEOF\ncat NOTES.md && ls"
	cmds, err := Extract(src)
	if err != nil {
		t.Fatal(err)
	}
	if len(cmds) != 3 {
		t.Fatalf("len = %d, want 3", len(cmds))
	}
	raw := cmds[0].Raw
	if !strings.Contains(raw, "git commit") || !strings.Contains(raw, "feat: x") || strings.Contains(raw, "NOTES") {
		t.Errorf("Raw = %q", raw)
	}
}

func TestExtractWrites(t *testing.T) {
	cases := []struct {
		name string
		src  string
		want [][]string
	}{
		// > と >> の書き込み先を取り出す
		{"上書き", "echo x > out.txt", [][]string{{"out.txt"}}},
		{"追記", "echo x >> log", [][]string{{"log"}}},
		{"&>", "make &> build.log", [][]string{{"build.log"}}},
		// ヒアドキュメントをファイルに書き出す形も取り出す
		{"ヒアドキュメント", "cat <<'EOF' > a.md\nx\nEOF", [][]string{{"a.md"}}},
		// /dev/null やファイル記述子の複製は書き込みではない
		{"/dev/null", "ls 2>/dev/null", [][]string{nil}},
		{"fd の複製", "ls 2>&1", [][]string{nil}},
		{"入力", "cat < in.txt", [][]string{nil}},
		// { } で囲んだ文の書き込みは、中の各コマンドの書き込みにする
		{"ブロック", "{ echo x; echo y; } > f", [][]string{{"f"}, {"f"}}},
		// bash -c の中の書き込みも取り出す
		{"bash -c", `bash -c 'echo x > f'`, [][]string{{"f"}}},
		// 書き込み先が静的に読めなければ「?」にする
		{"変数", `echo x > "$OUT"`, [][]string{{"?"}}},
		// コマンドのない書き込みも取り出す
		{"コマンドなし", "> f", [][]string{{"f"}}},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			cmds, err := Extract(c.src)
			if err != nil {
				t.Fatalf("Extract(%q) error: %v", c.src, err)
			}
			got := [][]string{}
			for _, cmd := range cmds {
				var row []string
				for _, w := range cmd.Writes {
					row = append(row, tok(w))
				}
				got = append(got, row)
			}
			if !reflect.DeepEqual(got, c.want) {
				t.Errorf("Extract(%q) writes = %v, want %v", c.src, got, c.want)
			}
		})
	}
}

func TestExtractSyntaxError(t *testing.T) {
	// 構文として読めない文字列はエラーにする（呼び出し側で拒否する）
	if _, err := Extract("git push 'unterminated"); err == nil {
		t.Error("構文エラーがエラーになっていない")
	}
}
