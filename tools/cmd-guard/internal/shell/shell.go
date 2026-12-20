// Package shell はコマンド文字列を構文解析し、実行される各コマンドを名前と引数の配列で取り出す。
// 正規表現で文字列全体を見る代わりに、パイプ、&&、$(...)、bash -c、eval の中のコマンドまで取り出す。
package shell

import (
	"path"
	"strings"

	"mvdan.cc/sh/v3/syntax"
)

// Token はコマンドの1語。変数、コマンド置換、ブレース展開、グロブを含む語は Dynamic にする
type Token struct {
	Value   string
	Dynamic bool
}

// Command は実行される1つのコマンド。Raw は解析した文字列全体（ヒアドキュメントの本文を含む）。
// Writes はリダイレクトで書き込むファイル（囲む文のリダイレクトも含む）
type Command struct {
	Name   Token
	Args   []Token
	Raw    string
	Writes []Token
}

// bash -c のように、引数の文字列をスクリプトとして実行するシェル
var shells = map[string]bool{"sh": true, "bash": true, "zsh": true, "dash": true, "ksh": true}

// Extract は src を解析し、実行される各コマンドを返す。構文として読めなければエラーを返す
func Extract(src string) ([]Command, error) {
	file, err := syntax.NewParser(syntax.Variant(syntax.LangBash)).Parse(strings.NewReader(src), "")
	if err != nil {
		return nil, err
	}
	var out []Command
	var walkErr error
	// Walk は子を訪ねたあとに nil で呼ぶので、それで囲む文のスタックを保つ
	var stack []syntax.Node
	syntax.Walk(file, func(node syntax.Node) bool {
		if node == nil {
			stack = stack[:len(stack)-1]
			return true
		}
		stack = append(stack, node)
		// コマンドのない書き込み（> f だけの文）は、何もしないコマンド : として取り出す
		if stmt, ok := node.(*syntax.Stmt); ok && stmt.Cmd == nil && walkErr == nil {
			if writes := writesOf(stack); len(writes) > 0 {
				out = append(out, Command{Name: Token{Value: ":"}, Raw: stmtRaw(src, stack), Writes: writes})
			}
		}
		call, ok := node.(*syntax.CallExpr)
		if !ok || len(call.Args) == 0 || walkErr != nil {
			return walkErr == nil
		}
		words := make([]Token, len(call.Args))
		for i, w := range call.Args {
			words[i] = wordToken(w)
		}
		cmds, err := expand(words, stmtRaw(src, stack), writesOf(stack))
		if err != nil {
			walkErr = err
			return false
		}
		out = append(out, cmds...)
		return true
	})
	return out, walkErr
}

// stmtRaw は、コマンドを囲む最も内側の文の文字列と、そのヒアドキュメントの本文を返す
func stmtRaw(src string, stack []syntax.Node) string {
	for i := len(stack) - 1; i >= 0; i-- {
		stmt, ok := stack[i].(*syntax.Stmt)
		if !ok {
			continue
		}
		var b strings.Builder
		b.WriteString(src[stmt.Pos().Offset():stmt.End().Offset()])
		for _, r := range stmt.Redirs {
			if r.Hdoc != nil {
				b.WriteString("\n")
				b.WriteString(src[r.Hdoc.Pos().Offset():r.Hdoc.End().Offset()])
			}
		}
		return b.String()
	}
	return src
}

// writesOf は、コマンドを囲む各文のリダイレクトのうち、ファイルに書き込むものの書き込み先を返す
func writesOf(stack []syntax.Node) []Token {
	var out []Token
	for _, n := range stack {
		stmt, ok := n.(*syntax.Stmt)
		if !ok {
			continue
		}
		for _, r := range stmt.Redirs {
			if t, ok := writeTarget(r); ok {
				out = append(out, t)
			}
		}
	}
	return out
}

// 書き込んでもファイルが変わらない書き込み先
var harmlessTargets = map[string]bool{"/dev/null": true, "/dev/stdout": true, "/dev/stderr": true, "/dev/tty": true}

// writeTarget は、r がファイルへの書き込みならその書き込み先を返す
func writeTarget(r *syntax.Redirect) (Token, bool) {
	switch r.Op {
	case syntax.RdrOut, syntax.AppOut, syntax.RdrInOut, syntax.RdrClob, syntax.AppClob,
		syntax.RdrAll, syntax.RdrAllClob, syntax.AppAll, syntax.AppAllClob:
	case syntax.DplOut:
		// >&2 や >&- はファイル記述子の複製と close。>& file はファイルへの書き込み
		t := wordToken(r.Word)
		if !t.Dynamic && (t.Value == "-" || strings.Trim(t.Value, "0123456789-") == "") {
			return Token{}, false
		}
	default:
		return Token{}, false
	}
	t := wordToken(r.Word)
	if !t.Dynamic && harmlessTargets[t.Value] {
		return Token{}, false
	}
	return t, true
}

// expand はラッパーを外し、bash -c と eval の中身を解析する。writes は囲む文のリダイレクトの書き込み先
func expand(words []Token, raw string, writes []Token) ([]Command, error) {
	words = unwrap(words)
	if len(words) == 0 {
		return nil, nil
	}
	name := words[0]
	if !name.Dynamic && (shells[name.Value] || name.Value == "eval") {
		script, ok, found := scriptOf(name.Value, words[1:])
		if found {
			if !ok {
				return []Command{{Name: Token{Dynamic: true}, Raw: raw, Writes: writes}}, nil
			}
			cmds, err := Extract(script)
			// bash -c '...' > f の書き込みは、中の各コマンドの書き込みにする
			for i := range cmds {
				cmds[i].Writes = append(cmds[i].Writes, writes...)
			}
			return cmds, err
		}
	}
	if !name.Dynamic && name.Value == "git" {
		words = append([]Token{name}, stripGitGlobals(words[1:])...)
	}
	return []Command{{Name: words[0], Args: words[1:], Raw: raw, Writes: writes}}, nil
}

// scriptOf は bash -c の文字列か eval の引数を返す。found はスクリプトを渡す形か、ok は静的に読めるか
func scriptOf(name string, args []Token) (script string, ok, found bool) {
	if name == "eval" {
		parts := make([]string, len(args))
		for i, a := range args {
			if a.Dynamic {
				return "", false, true
			}
			parts[i] = a.Value
		}
		return strings.Join(parts, " "), true, true
	}
	for i, a := range args {
		if a.Dynamic {
			return "", false, true
		}
		// -c、-lc、-ec のように c を含む短いオプションの次の引数がスクリプト
		if strings.HasPrefix(a.Value, "-") && !strings.HasPrefix(a.Value, "--") && strings.Contains(a.Value, "c") {
			if i+1 >= len(args) || args[i+1].Dynamic {
				return "", false, true
			}
			return args[i+1].Value, true, true
		}
		if !strings.HasPrefix(a.Value, "-") {
			return "", false, false
		}
	}
	return "", false, false
}

// 値を取るオプション。ラッパーごとに、次の語を値として読み飛ばす
var wrapperValueFlags = map[string]map[string]bool{
	"env":     {"-u": true, "-C": true, "-S": true, "--unset": true, "--chdir": true},
	"command": {},
	"builtin": {},
	"exec":    {"-a": true},
	"nohup":   {},
	"time":    {"-f": true, "-o": true},
	"sudo":    {"-u": true, "-g": true, "-h": true, "-C": true, "-p": true, "-U": true},
	"nice":    {"-n": true},
	"xargs":   {"-I": true, "-n": true, "-P": true, "-L": true, "-d": true, "-E": true, "-s": true, "-a": true},
	"timeout": {"-s": true, "-k": true, "--signal": true, "--kill-after": true},
	// prose-guard gh <gh の引数> は本文を検査してから gh を実行する
	"prose-guard": {},
}

// unwrap は env、sudo、xargs などのラッパーを外し、実際に実行されるコマンドからの語を返す。
// ラッパーはパスで呼んでも外す（~/.claude/bin/prose-guard など）
func unwrap(words []Token) []Token {
	for len(words) > 0 && !words[0].Dynamic {
		name := path.Base(words[0].Value)
		valueFlags, ok := wrapperValueFlags[name]
		if !ok {
			return words
		}
		i := 1
		for i < len(words) {
			w := words[i]
			if w.Dynamic {
				break
			}
			switch {
			case w.Value == "--":
				i++
			case strings.HasPrefix(w.Value, "-"):
				if valueFlags[w.Value] {
					i++
				}
				i++
				continue
			case name == "env" && strings.Contains(w.Value, "="):
				i++
				continue
			}
			break
		}
		// timeout は時間の引数を取る
		if name == "timeout" && i < len(words) {
			i++
		}
		words = words[i:]
	}
	return words
}

// 値を取る git のグローバルオプション
var gitValueGlobals = map[string]bool{"-C": true, "-c": true, "--git-dir": true, "--work-tree": true, "--namespace": true, "--config-env": true, "--exec-path": true}

func stripGitGlobals(args []Token) []Token {
	i := 0
	for i < len(args) && !args[i].Dynamic && strings.HasPrefix(args[i].Value, "-") {
		if gitValueGlobals[args[i].Value] {
			i++
		}
		i++
	}
	if i > len(args) {
		i = len(args)
	}
	return args[i:]
}

// wordToken は語のクォートとエスケープを外す。展開を含む語は Dynamic にする
func wordToken(w *syntax.Word) Token {
	var b strings.Builder
	for _, part := range w.Parts {
		switch p := part.(type) {
		case *syntax.Lit:
			// ブレース展開とグロブはシェルが展開するので、静的に読めない
			if strings.ContainsAny(p.Value, "*?[") || (strings.Contains(p.Value, "{") && (strings.Contains(p.Value, ",") || strings.Contains(p.Value, ".."))) {
				return Token{Dynamic: true}
			}
			b.WriteString(unescape(p.Value))
		case *syntax.SglQuoted:
			if p.Dollar {
				return Token{Dynamic: true}
			}
			b.WriteString(p.Value)
		case *syntax.DblQuoted:
			for _, inner := range p.Parts {
				lit, ok := inner.(*syntax.Lit)
				if !ok {
					return Token{Dynamic: true}
				}
				b.WriteString(unescapeDouble(lit.Value))
			}
		default:
			return Token{Dynamic: true}
		}
	}
	return Token{Value: b.String()}
}

// クォートの外のバックスラッシュは次の1字をそのまま残す
func unescape(s string) string {
	var b strings.Builder
	for i := 0; i < len(s); i++ {
		if s[i] == '\\' && i+1 < len(s) {
			i++
		}
		b.WriteByte(s[i])
	}
	return b.String()
}

// ダブルクォートの中のバックスラッシュは $ ` " \ の前でだけ働く
func unescapeDouble(s string) string {
	var b strings.Builder
	for i := 0; i < len(s); i++ {
		if s[i] == '\\' && i+1 < len(s) && strings.ContainsRune("$`\"\\", rune(s[i+1])) {
			i++
		}
		b.WriteByte(s[i])
	}
	return b.String()
}
