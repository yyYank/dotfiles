package main

import (
	"errors"
	"fmt"
	"os"

	"github.com/yyYank/dotfiles/tools/cmd-guard/cmd"
)

// 終了コード: 0 問題なし / 1 check でルールに当たった / 2 設定・入力・実行のエラー
func main() {
	err := cmd.NewRoot().Execute()
	switch {
	case err == nil:
	case errors.Is(err, cmd.ErrViolation):
		os.Exit(1)
	default:
		fmt.Fprintln(os.Stderr, "cmd-guard:", err)
		os.Exit(2)
	}
}
