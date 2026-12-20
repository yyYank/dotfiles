package rules

import (
	"reflect"
	"testing"
)

// 同梱のルールで src を判定し、当たったルールの ID を返す
func ids(t *testing.T, set, src string) []string {
	t.Helper()
	rs, err := Default()
	if err != nil {
		t.Fatal(err)
	}
	vs, err := rs.Check(set, src)
	if err != nil {
		t.Fatalf("Check(%q) error: %v", src, err)
	}
	out := []string{}
	for _, v := range vs {
		out = append(out, v.Rule.ID)
	}
	return out
}

func TestAlwaysRules(t *testing.T) {
	cases := []struct {
		src  string
		want []string
	}{
		// 破壊的な git 操作は、許可の有無に関係なく止める
		{"git reset --hard HEAD~1", []string{"git-reset-hard"}},
		{"git push --force origin feature/x", []string{"git-force-push"}},
		// フラグの順番を入れ替えても止める
		{"git push origin feature/x -f", []string{"git-force-push"}},
		{"git -C ../repo push --force-with-lease origin feature/x", []string{"git-force-push"}},
		{"git branch -D feature", []string{"git-branch-force-delete"}},
		{"git clean -fd", []string{"git-clean-force"}},
		{"git worktree remove ../wt", []string{"git-worktree-remove"}},
		{"git checkout -- .", []string{"git-checkout-dot"}},
		// bash -c や変数で包んでも止める
		{`bash -c 'git reset --hard'`, []string{"git-reset-hard"}},
		// クォートのない変数は「push -f」のように複数の語に展開され得るので、サブコマンドにもフラグにも当たる
		{"git $SUB --hard", []string{"git-reset-hard", "git-force-push", "git-push-no-refspec", "git-push-protected", "git-push-plus-refspec", "git-branch-force-delete", "git-clean-force", "git-checkout-dot"}},
		// commit メッセージに Claude 系の文言があれば止める（ヒアドキュメントも見る）
		{"git commit -m 'Co-Authored-By: Claude'", []string{"commit-attribution"}},
		{"git commit -F - <<'EOF'\nGenerated with Claude Code\nEOF", []string{"commit-attribution"}},
		// 起票先を --repo / -R で指定しない issue / PR の作成は止める（カレントディレクトリの remote に投稿されるため）
		{"gh issue create --title x", []string{"gh-create-without-repo"}},
		{"gh pr create --title x", []string{"gh-create-without-repo"}},
		{"~/.claude/bin/prose-guard gh issue create --title x", []string{"gh-create-without-repo"}},
		{"prose-guard gh pr create -t x", []string{"gh-create-without-repo"}},
		// 起票先を指定していれば止めない
		{"gh issue create --repo o/r --title x", nil},
		{"gh issue create --repo=o/r --title x", nil},
		{"gh pr create -R o/r --title x", nil},
		{"prose-guard gh issue create --repo o/r --title x", nil},
		{"gh issue list", nil},
		// 破壊的でない操作と、文字列に語が入っているだけのコマンドは止めない
		{"git push origin feature/x", nil},
		{"grep -rn 'reset --hard' hooks", nil},
		{"git commit -m 'fix' && cat CLAUDE.md", nil},
	}
	for _, c := range cases {
		got := ids(t, "always", c.src)
		want := c.want
		if want == nil {
			want = []string{}
		}
		if !reflect.DeepEqual(got, want) {
			t.Errorf("%q = %v, want %v", c.src, got, want)
		}
	}
}

func TestPushRules(t *testing.T) {
	cases := []struct {
		src  string
		want []string
	}{
		// リモートとブランチを明記しない push は止める（送り先が現在のブランチと設定で決まり、判定できないため）
		{"git push", []string{"git-push-no-refspec"}},
		{"git push origin", []string{"git-push-no-refspec"}},
		{"git push -u origin", []string{"git-push-no-refspec"}},
		// main / master 宛ての push は、書き方を変えても止める
		{"git push origin main", []string{"git-push-protected"}},
		{"git push origin master", []string{"git-push-protected"}},
		{"git push origin HEAD:main", []string{"git-push-protected"}},
		{"git push origin feature/x:refs/heads/main", []string{"git-push-protected"}},
		{"git push origin refs/heads/master", []string{"git-push-protected"}},
		{"git -C ../repo push origin main", []string{"git-push-protected"}},
		// main / master を消す push も止める
		{"git push origin :main", []string{"git-push-protected"}},
		{"git push origin --delete main", []string{"git-push-protected"}},
		// 送り先に main / master が入り得る書き方は止める
		{"git push origin HEAD", []string{"git-push-protected"}},
		{"git push --all origin", []string{"git-push-protected"}},
		{"git push --mirror origin", []string{"git-push-protected"}},
		{"git push origin 'refs/heads/*:refs/heads/*'", []string{"git-push-protected"}},
		// + 付きの refspec は force push と同じなので止める
		{"git push origin +feature/x", []string{"git-push-plus-refspec"}},
		{"git push origin +main", []string{"git-push-protected", "git-push-plus-refspec"}},
		// 静的に読めない引数は、どの条件にも当たるものとして止める
		{"git push origin $BRANCH", []string{"git-force-push", "git-push-no-refspec", "git-push-protected", "git-push-plus-refspec"}},
		// ブランチ名を明記した push は止めない
		{"git push origin feature/x", nil},
		{"git push -u origin feature/x", nil},
		{"git push origin feature/x:feature/x", nil},
		{"git push origin HEAD:feature/x", nil},
		{"git push origin feature/main-fix", nil},
		// 値を取るフラグの値をリモートと取り違えない
		{"git push -o ci.skip origin feature/x", nil},
		// タグだけの push は止めない
		{"git push origin --tags", nil},
	}
	for _, c := range cases {
		got := ids(t, "always", c.src)
		want := c.want
		if want == nil {
			want = []string{}
		}
		if !reflect.DeepEqual(got, want) {
			t.Errorf("%q = %v, want %v", c.src, got, want)
		}
	}
}

func TestPermitRules(t *testing.T) {
	cases := []struct {
		src  string
		want []string
	}{
		// gh の読み取り系は通す
		{"gh pr list", nil},
		{"gh pr view 12 --json title", nil},
		{"gh auth status", nil},
		{"gh --version", nil},
		{"gh pr create --help", nil},
		// gh の書き込み系は止める
		{"gh pr create --title x", []string{"gh-write"}},
		{"gh auth login", []string{"gh-auth-write"}},
		// gh api は GET だけ通す
		{"gh api repos/o/r/pulls", nil},
		{"gh api -X GET search/issues -f q=x", nil},
		{"gh api repos/o/r/issues -f title=x", []string{"gh-api-write"}},
		{"gh api --method DELETE repos/o/r", []string{"gh-api-write"}},
		{"gh api graphql -f query='query { viewer { login } }'", nil},
		{"gh api graphql -f query='mutation { x }'", []string{"gh-api-write"}},
		// git の書き込み系は止め、読み取り系は通す
		{"git status && git log --oneline", nil},
		{"git commit -m x", []string{"git-write"}},
		{"git stash", []string{"git-stash-write"}},
		{"git stash list", nil},
		{"git branch -m old new", []string{"git-branch-write"}},
		{"git branch", nil},
		{"git remote add origin x", []string{"git-remote-write"}},
		{"git remote -v", nil},
		// 引数に gh や git が入っているだけのコマンドは止めない
		{"grep -rn gh claude/hooks", nil},
		{"rg 'git push' docs", nil},
		// リダイレクトでのファイル書き込みは止める（/dev/null と fd の複製は通す）
		{"gh pr view 1 > /tmp/body.md", []string{"write-redirect"}},
		{"cat <<'EOF' > a.md\nx\nEOF", []string{"write-redirect"}},
		{"git log 2>/dev/null | head", nil},
		{"ls 2>&1", nil},
		// sed と perl はその場での書き換えだけ止める
		{"sed -n 1,10p f", nil},
		{"sed -i '' 's/a/b/' f", []string{"sed-in-place"}},
		{"sed -i.bak 's/a/b/' f", []string{"sed-in-place"}},
		{"sed --in-place 's/a/b/' f", []string{"sed-in-place"}},
		{"perl -pi -e 's/a/b/' f", []string{"perl-in-place"}},
		// ファイルを書き換えるコマンドは止める
		{"echo x | tee f", []string{"tee"}},
		{"cp a b", []string{"cp"}},
		{"mv a b", []string{"mv"}},
		{"rm f", []string{"rm"}},
		// python と node は、バージョンとヘルプの表示以外を止める（-c、-e、スクリプト、標準入力のどれでも書き込めるため）
		{"python3 -c 'print(1)'", []string{"python3"}},
		{"python3 script.py", []string{"python3"}},
		{"python3 - <<'EOF'\nopen('f','w')\nEOF", []string{"python3"}},
		{"python -c 'x'", []string{"python"}},
		{"node -e 'x'", []string{"node"}},
		{"python3 --version", nil},
		{"node --version", nil},
	}
	for _, c := range cases {
		got := ids(t, "permit", c.src)
		want := c.want
		if want == nil {
			want = []string{}
		}
		if !reflect.DeepEqual(got, want) {
			t.Errorf("%q = %v, want %v", c.src, got, want)
		}
	}
}

func TestParseErrorIsError(t *testing.T) {
	// 構文として読めないコマンドはエラーにする（呼び出し側で拒否する）
	rs, _ := Default()
	if _, err := rs.Check("permit", "git push 'x"); err == nil {
		t.Error("構文エラーがエラーになっていない")
	}
}

func TestLoadRejectsUnknownPredicate(t *testing.T) {
	// 知らない predicate を書いた TOML は読み込みエラーにする
	_, err := Parse([]byte("[[rule]]\nid = \"x\"\nset = \"always\"\ncmd = \"git\"\npredicate = \"nope\"\nmessage = \"m\"\n"))
	if err == nil {
		t.Error("未知の predicate がエラーになっていない")
	}
}
