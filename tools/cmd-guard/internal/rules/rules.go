// Package rules は TOML に書いたルールで、構文解析したコマンドを判定する。
// 静的に読めない語（変数、コマンド置換など）は、どの条件にも当たるものとして扱い、止める側で判定する。
package rules

import (
	_ "embed"
	"fmt"
	"path"
	"regexp"
	"strings"

	"github.com/BurntSushi/toml"
	"github.com/yyYank/dotfiles/tools/cmd-guard/internal/shell"
)

//go:embed rules.toml
var bundled []byte

type Rule struct {
	ID            string   `toml:"id"`
	Set           string   `toml:"set"`
	Cmd           string   `toml:"cmd"`
	Subcommand    []string `toml:"subcommand"`
	SubcommandNot []string `toml:"subcommand_not"`
	Action        []string `toml:"action"`
	ActionNot     []string `toml:"action_not"`
	AnyFlag       []string `toml:"any_flag"`
	AnyArg        []string `toml:"any_arg"`
	RawPattern    string   `toml:"raw_pattern"`
	RedirectWrite bool     `toml:"redirect_write"`
	UnlessFlag    []string `toml:"unless_flag"`
	Predicate     string   `toml:"predicate"`
	Message       string   `toml:"message"`

	raw *regexp.Regexp
}

type RuleSet struct {
	Rules []*Rule `toml:"rule"`
}

type Violation struct {
	Rule    *Rule
	Command shell.Command
}

var predicates = map[string]func(args []shell.Token) bool{
	"gh-api-write":          ghAPIWrite,
	"git-push-no-refspec":   gitPushNoRefspec,
	"git-push-protected":    gitPushProtected,
	"git-push-plus-refspec": gitPushPlusRefspec,
}

// Default は同梱の rules.toml を読む
func Default() (*RuleSet, error) { return Parse(bundled) }

// Parse は TOML のルールを読み、書き方の誤りをエラーにする
func Parse(data []byte) (*RuleSet, error) {
	var rs RuleSet
	md, err := toml.Decode(string(data), &rs)
	if err != nil {
		return nil, fmt.Errorf("ルールの TOML を読めません: %w", err)
	}
	if keys := md.Undecoded(); len(keys) > 0 {
		return nil, fmt.Errorf("ルールに知らないキーがあります: %v", keys)
	}
	for i, r := range rs.Rules {
		if r.ID == "" || r.Cmd == "" || r.Message == "" {
			return nil, fmt.Errorf("%d 件目のルールに id・cmd・message が必要です", i+1)
		}
		if r.Set != "always" && r.Set != "permit" {
			return nil, fmt.Errorf("ルール %s の set は always か permit にしてください", r.ID)
		}
		if r.Predicate != "" && predicates[r.Predicate] == nil {
			return nil, fmt.Errorf("ルール %s の predicate %q は知りません", r.ID, r.Predicate)
		}
		if r.RawPattern != "" {
			if r.raw, err = regexp.Compile(r.RawPattern); err != nil {
				return nil, fmt.Errorf("ルール %s の raw_pattern が正規表現として読めません: %w", r.ID, err)
			}
		}
	}
	return &rs, nil
}

// Check は src を構文解析し、set のルールに当たったものを返す。構文として読めなければエラーを返す
func (rs *RuleSet) Check(set, src string) ([]Violation, error) {
	cmds, err := shell.Extract(src)
	if err != nil {
		return nil, err
	}
	var out []Violation
	for _, c := range cmds {
		for _, r := range rs.Rules {
			if r.Set == set && r.matches(c) {
				out = append(out, Violation{Rule: r, Command: c})
			}
		}
	}
	return out, nil
}

func (r *Rule) matches(c shell.Command) bool {
	if r.Cmd != "*" && !c.Name.Dynamic && path.Base(c.Name.Value) != r.Cmd {
		return false
	}
	if r.RedirectWrite && len(c.Writes) == 0 {
		return false
	}
	var pos []shell.Token
	for _, a := range c.Args {
		if a.Dynamic || !strings.HasPrefix(a.Value, "-") {
			pos = append(pos, a)
		}
	}
	at := func(i int) (shell.Token, bool) {
		if i < len(pos) {
			return pos[i], true
		}
		return shell.Token{}, false
	}
	if p, ok := at(0); len(r.Subcommand) > 0 && !(ok && (p.Dynamic || contains(r.Subcommand, p.Value))) {
		return false
	}
	if p, ok := at(0); len(r.SubcommandNot) > 0 && !(ok && (p.Dynamic || !contains(r.SubcommandNot, p.Value))) {
		return false
	}
	if p, ok := at(1); len(r.Action) > 0 && !(ok && (p.Dynamic || contains(r.Action, p.Value))) {
		return false
	}
	if p, ok := at(1); len(r.ActionNot) > 0 && ok && !p.Dynamic && contains(r.ActionNot, p.Value) {
		return false
	}
	if len(r.AnyFlag) > 0 && !anyArg(c.Args, func(a string) bool { return hasFlag(a, r.AnyFlag) }) {
		return false
	}
	if len(r.AnyArg) > 0 && !anyArg(c.Args, func(a string) bool { return contains(r.AnyArg, a) }) {
		return false
	}
	if r.raw != nil && !r.raw.MatchString(c.Raw) {
		return false
	}
	for _, a := range c.Args {
		if !a.Dynamic && hasUnlessFlag(a.Value, r.UnlessFlag) {
			return false
		}
	}
	if r.Predicate != "" && !predicates[r.Predicate](c.Args) {
		return false
	}
	return true
}

// anyArg は、静的に読めない引数があるか、test に当たる引数があれば true
func anyArg(args []shell.Token, test func(string) bool) bool {
	for _, a := range args {
		if a.Dynamic || test(a.Value) {
			return true
		}
	}
	return false
}

// hasFlag は arg が flags のどれかか。長いフラグは --x=値 にも、1字の短いフラグは -xyz のまとめた形にも当たる
func hasFlag(arg string, flags []string) bool {
	for _, f := range flags {
		switch {
		case arg == f:
			return true
		case strings.HasPrefix(f, "--") && strings.HasPrefix(arg, f+"="):
			return true
		case len(f) == 2 && f[0] == '-' && len(arg) > 2 && arg[0] == '-' && arg[1] != '-' && strings.ContainsRune(arg[1:], rune(f[1])):
			return true
		}
	}
	return false
}

// hasUnlessFlag は arg が flags のどれかか。長いフラグは --x=値 にも当たる。
// 短いフラグのまとめた形には当てない（-R値 の値に h があるだけで -h 扱いになり、止めるべきものを通すため）
func hasUnlessFlag(arg string, flags []string) bool {
	for _, f := range flags {
		if arg == f || (strings.HasPrefix(f, "--") && strings.HasPrefix(arg, f+"=")) {
			return true
		}
	}
	return false
}

func contains(list []string, s string) bool {
	for _, x := range list {
		if x == s {
			return true
		}
	}
	return false
}

// ghAPIWrite は gh api が GET 以外を送るか。gh は -f/-F/--input があると、-X GET の指定がない限り POST にする。
// graphql は常に POST なので、query に mutation があれば書き込みとする
func ghAPIWrite(args []shell.Token) bool {
	method := ""
	hasFields, graphql := false, false
	for i, a := range args {
		if a.Dynamic {
			return true
		}
		v := a.Value
		switch {
		case v == "-X" || v == "--method":
			if i+1 >= len(args) || args[i+1].Dynamic {
				return true
			}
			method = strings.ToUpper(args[i+1].Value)
		case strings.HasPrefix(v, "--method="):
			method = strings.ToUpper(strings.TrimPrefix(v, "--method="))
		case strings.HasPrefix(v, "-X") && len(v) > 2:
			method = strings.ToUpper(v[2:])
		case v == "-f" || v == "-F" || v == "--field" || v == "--raw-field" || v == "--input" ||
			strings.HasPrefix(v, "--field=") || strings.HasPrefix(v, "--raw-field=") || strings.HasPrefix(v, "--input="):
			hasFields = true
		case v == "graphql":
			graphql = true
		}
	}
	if graphql {
		for _, a := range args {
			if strings.Contains(strings.ToLower(a.Value), "mutation") {
				return true
			}
		}
		return false
	}
	if method != "" {
		return method != "GET"
	}
	return hasFields
}

// 値を取る git push のフラグ
var pushValueFlags = map[string]bool{"-o": true, "--push-option": true, "--repo": true, "--receive-pack": true, "--exec": true}

// ブランチをまとめて送る git push のフラグ
var pushAllFlags = []string{"--all", "--branches", "--mirror"}

// 直接 push させないブランチ
var protectedBranches = []string{"main", "master"}

// pushArgs は git push の引数をフラグと refspec に分ける（リモートは捨てる）。静的に読めない引数があれば ok は false
func pushArgs(args []shell.Token) (flags, refspecs []string, ok bool) {
	seenPush, seenRemote := false, false
	for i := 0; i < len(args); i++ {
		if args[i].Dynamic {
			return nil, nil, false
		}
		v := args[i].Value
		switch {
		case strings.HasPrefix(v, "-"):
			if seenPush {
				flags = append(flags, v)
				if pushValueFlags[v] {
					i++
				}
			}
		case !seenPush:
			seenPush = true
		case !seenRemote:
			seenRemote = true
		default:
			refspecs = append(refspecs, v)
		}
	}
	return flags, refspecs, true
}

// gitPushNoRefspec は git push がリモートとブランチを明記していないか。
// 明記しない push の送り先は現在のブランチと設定で決まり、引数からは判定できない。タグだけを送る --tags は除く
func gitPushNoRefspec(args []shell.Token) bool {
	flags, refspecs, ok := pushArgs(args)
	if !ok {
		return true
	}
	if len(refspecs) > 0 {
		return false
	}
	for _, f := range flags {
		if hasFlag(f, pushAllFlags) || f == "--tags" {
			return false
		}
	}
	return true
}

// gitPushProtected は git push の送り先に protectedBranches が入り得るか。
// HEAD・ワイルドカード・ブランチをまとめて送るフラグは、送り先を判定できないので入り得るものとする
func gitPushProtected(args []shell.Token) bool {
	flags, refspecs, ok := pushArgs(args)
	if !ok {
		return true
	}
	for _, f := range flags {
		if hasFlag(f, pushAllFlags) {
			return true
		}
	}
	for _, r := range refspecs {
		dst := strings.TrimPrefix(r, "+")
		if i := strings.LastIndex(dst, ":"); i >= 0 {
			dst = dst[i+1:]
		}
		dst = strings.TrimPrefix(dst, "refs/heads/")
		if dst == "" || dst == "HEAD" || dst == "@" || strings.Contains(dst, "*") || contains(protectedBranches, dst) {
			return true
		}
	}
	return false
}

// gitPushPlusRefspec は git push に + 付きの refspec があるか。+ は --force と同じく送り先を上書きする
func gitPushPlusRefspec(args []shell.Token) bool {
	_, refspecs, ok := pushArgs(args)
	if !ok {
		return true
	}
	for _, r := range refspecs {
		if strings.HasPrefix(r, "+") {
			return true
		}
	}
	return false
}
