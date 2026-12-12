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

func TestExtractSyntaxError(t *testing.T) {
	// 構文として読めない文字列はエラーにする（呼び出し側で拒否する）
	if _, err := Extract("git push 'unterminated"); err == nil {
		t.Error("構文エラーがエラーになっていない")
	}
}
