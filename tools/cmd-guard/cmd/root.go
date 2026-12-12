// Package cmd は cmd-guard の CLI。hook は Claude Code の PreToolUse(Bash) から、check は手で使う。
package cmd

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"strings"

	"github.com/spf13/cobra"
	"github.com/yyYank/dotfiles/tools/cmd-guard/internal/rules"
)

// ErrViolation は check で違反があったことを表す。main で終了コード 1 にする
var ErrViolation = errors.New("ルールに当たるコマンドがあります")

func NewRoot() *cobra.Command {
	root := &cobra.Command{
		Use:           "cmd-guard",
		Short:         "シェルのコマンドを構文解析し、TOML のルールで止める",
		SilenceUsage:  true,
		SilenceErrors: true,
	}
	root.AddCommand(newHook(), newCheck())
	return root
}

type options struct {
	set   string
	rules string
}

func (o *options) bind(c *cobra.Command) {
	c.Flags().StringVar(&o.set, "set", "", "判定するルールの組（always か permit）")
	c.Flags().StringVar(&o.rules, "rules", "", "同梱のルールの代わりに読む TOML ファイル")
	_ = c.MarkFlagRequired("set")
}

func (o *options) load() (*rules.RuleSet, error) {
	if o.set != "always" && o.set != "permit" {
		return nil, fmt.Errorf("--set は always か permit にしてください: %q", o.set)
	}
	if o.rules == "" {
		return rules.Default()
	}
	data, err := os.ReadFile(o.rules)
	if err != nil {
		return nil, fmt.Errorf("ルールファイルを読めません: %w", err)
	}
	return rules.Parse(data)
}

func newHook() *cobra.Command {
	var o options
	c := &cobra.Command{
		Use:   "hook",
		Short: "PreToolUse の JSON を標準入力から読み、ルールに当たれば deny の JSON を出す",
		RunE: func(c *cobra.Command, _ []string) error {
			rs, err := o.load()
			if err != nil {
				return err
			}
			var in struct {
				ToolInput struct {
					Command string `json:"command"`
				} `json:"tool_input"`
			}
			data, err := io.ReadAll(c.InOrStdin())
			if err != nil {
				return err
			}
			if err := json.Unmarshal(data, &in); err != nil {
				return deny(c.OutOrStdout(), "cmd-guard: フックの入力を JSON として読めません")
			}
			if in.ToolInput.Command == "" {
				return nil
			}
			vs, err := rs.Check(o.set, in.ToolInput.Command)
			if err != nil {
				return deny(c.OutOrStdout(), fmt.Sprintf("cmd-guard: コマンドを構文解析できないため止めました: %v", err))
			}
			if len(vs) == 0 {
				return nil
			}
			return deny(c.OutOrStdout(), messages(vs))
		},
	}
	o.bind(c)
	return c
}

func newCheck() *cobra.Command {
	var o options
	c := &cobra.Command{
		Use:   "check [command]",
		Short: "コマンドを判定し、当たったルールを出す。引数が無ければ標準入力から読む",
		Args:  cobra.MaximumNArgs(1),
		RunE: func(c *cobra.Command, args []string) error {
			rs, err := o.load()
			if err != nil {
				return err
			}
			src := ""
			if len(args) == 1 {
				src = args[0]
			} else {
				data, err := io.ReadAll(c.InOrStdin())
				if err != nil {
					return err
				}
				src = string(data)
			}
			vs, err := rs.Check(o.set, src)
			if err != nil {
				return fmt.Errorf("コマンドを構文解析できません: %w", err)
			}
			for _, v := range vs {
				fmt.Fprintf(c.OutOrStdout(), "%s: %s\n", v.Rule.ID, v.Rule.Message)
			}
			if len(vs) > 0 {
				return ErrViolation
			}
			return nil
		},
	}
	o.bind(c)
	return c
}

// messages は当たったルールのメッセージを、重複を除いて改行でつなぐ
func messages(vs []rules.Violation) string {
	seen := map[string]bool{}
	var out []string
	for _, v := range vs {
		if !seen[v.Rule.Message] {
			seen[v.Rule.Message] = true
			out = append(out, v.Rule.Message)
		}
	}
	return strings.Join(out, "\n")
}

func deny(w io.Writer, reason string) error {
	out := map[string]any{
		"hookSpecificOutput": map[string]string{
			"hookEventName":            "PreToolUse",
			"permissionDecision":       "deny",
			"permissionDecisionReason": reason,
		},
	}
	return json.NewEncoder(w).Encode(out)
}
