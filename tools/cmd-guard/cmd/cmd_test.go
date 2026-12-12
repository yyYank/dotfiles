package cmd

import (
	"bytes"
	"encoding/json"
	"strings"
	"testing"
)

func run(t *testing.T, stdin string, args ...string) (string, error) {
	t.Helper()
	root := NewRoot()
	var out bytes.Buffer
	root.SetIn(strings.NewReader(stdin))
	root.SetOut(&out)
	root.SetErr(&bytes.Buffer{})
	root.SetArgs(args)
	err := root.Execute()
	return out.String(), err
}

func hookInput(command string) string {
	b, _ := json.Marshal(map[string]any{"tool_name": "Bash", "tool_input": map[string]string{"command": command}})
	return string(b)
}

// deny の JSON から permissionDecision と理由を取り出す
func decision(t *testing.T, out string) (string, string) {
	t.Helper()
	if out == "" {
		return "", ""
	}
	var v struct {
		HookSpecificOutput struct {
			HookEventName            string `json:"hookEventName"`
			PermissionDecision       string `json:"permissionDecision"`
			PermissionDecisionReason string `json:"permissionDecisionReason"`
		} `json:"hookSpecificOutput"`
	}
	if err := json.Unmarshal([]byte(out), &v); err != nil {
		t.Fatalf("JSON として読めない出力: %q", out)
	}
	if v.HookSpecificOutput.HookEventName != "PreToolUse" {
		t.Errorf("hookEventName = %q", v.HookSpecificOutput.HookEventName)
	}
	return v.HookSpecificOutput.PermissionDecision, v.HookSpecificOutput.PermissionDecisionReason
}

func TestHookDeniesMatchingCommand(t *testing.T) {
	// ルールに当たるコマンドは deny の JSON を出す
	out, err := run(t, hookInput("git push --force"), "hook", "--set", "always")
	if err != nil {
		t.Fatal(err)
	}
	if d, reason := decision(t, out); d != "deny" || !strings.Contains(reason, "force push") {
		t.Errorf("decision = %q, reason = %q", d, reason)
	}
}

func TestHookAllowsOtherCommand(t *testing.T) {
	// ルールに当たらないコマンドは何も出さない（通常の権限判定に任せる）
	out, err := run(t, hookInput("grep -rn gh hooks"), "hook", "--set", "permit")
	if err != nil || out != "" {
		t.Errorf("out = %q, err = %v", out, err)
	}
}

func TestHookDeniesUnparsableCommand(t *testing.T) {
	// 構文を解析できないコマンドは、読めないまま通さずに deny する
	out, _ := run(t, hookInput("git push 'x"), "hook", "--set", "always")
	if d, _ := decision(t, out); d != "deny" {
		t.Errorf("decision = %q", d)
	}
}

func TestHookIgnoresEmptyCommand(t *testing.T) {
	// command の無い入力は何もしない
	out, err := run(t, `{"tool_input":{}}`, "hook", "--set", "always")
	if err != nil || out != "" {
		t.Errorf("out = %q, err = %v", out, err)
	}
}

func TestCheckReportsViolations(t *testing.T) {
	// check は当たったルールを「ID: メッセージ」で出し、エラーを返す
	out, err := run(t, "", "check", "--set", "permit", "gh pr create && git commit -m x")
	if err == nil {
		t.Error("違反があるのにエラーになっていない")
	}
	if !strings.Contains(out, "gh-write:") || !strings.Contains(out, "git-write:") {
		t.Errorf("out = %q", out)
	}
}

func TestSetMustBeKnown(t *testing.T) {
	// --set は always か permit だけを受け付ける
	if _, err := run(t, hookInput("ls"), "hook", "--set", "x"); err == nil {
		t.Error("未知の --set がエラーになっていない")
	}
}
