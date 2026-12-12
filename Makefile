.PHONY: deploy codex claude

REPO_ROOT := $(CURDIR)
CODEX_SRC := $(REPO_ROOT)/codex
CLAUDE_SRC := $(REPO_ROOT)/claude
CODEX_DST := $(HOME)/.codex
CLAUDE_DST := $(HOME)/.claude
PROSE_GUARD := $(REPO_ROOT)/tools/prose-guard
CMD_GUARD := $(REPO_ROOT)/tools/cmd-guard

deploy: $(filter codex claude,$(MAKECMDGOALS))
	@if [ -z "$(filter codex claude,$(MAKECMDGOALS))" ]; then \
		echo "usage: make deploy codex | make deploy claude" >&2; \
		exit 1; \
	fi

codex:
	@set -eu; \
	test -f "$(CODEX_SRC)/AGENTS.md" || { echo "missing: $(CODEX_SRC)/AGENTS.md" >&2; exit 1; }; \
	mkdir -p "$(CODEX_DST)" "$(CODEX_DST)/rules" "$(CODEX_DST)/skills"; \
	echo "== diff: $(CODEX_SRC)/AGENTS.md -> $(CODEX_DST)/AGENTS.md =="; \
	diff -u "$(CODEX_DST)/AGENTS.md" "$(CODEX_SRC)/AGENTS.md" || true; \
	echo "== diff: $(CODEX_SRC)/hooks.json -> $(CODEX_DST)/hooks.json =="; \
	diff -u "$(CODEX_DST)/hooks.json" "$(CODEX_SRC)/hooks.json" || true; \
	echo "== link: $(CODEX_DST)/bin/prose-guard -> $(PROSE_GUARD)/bin/prose-guard (pnpm install も実行) =="; \
	if [ -d "$(CODEX_SRC)/rules" ]; then \
		echo "== diff: $(CODEX_SRC)/rules -> $(CODEX_DST)/rules =="; \
		diff -ruN "$(CODEX_DST)/rules" "$(CODEX_SRC)/rules" || true; \
	fi; \
	if [ -d "$(CODEX_SRC)/skills" ]; then \
		echo "== diff: $(CODEX_SRC)/skills -> $(CODEX_DST)/skills =="; \
		diff -ruN "$(CODEX_DST)/skills" "$(CODEX_SRC)/skills" || true; \
	fi; \
	printf "Proceed with deploy to $(CODEX_DST)? [yes/no] "; \
	read answer; \
	case "$$answer" in yes) ;; *) echo "Canceled."; exit 1 ;; esac; \
	cp -f "$(CODEX_SRC)/AGENTS.md" "$(CODEX_SRC)/hooks.json" "$(CODEX_DST)/"; \
	mise trust "$(PROSE_GUARD)/mise.toml"; \
	mise -C "$(PROSE_GUARD)" exec -- pnpm --dir "$(PROSE_GUARD)" install --frozen-lockfile --silent; \
	mkdir -p "$(CODEX_DST)/bin"; \
	ln -sfn "$(PROSE_GUARD)/bin/prose-guard" "$(CODEX_DST)/bin/prose-guard"; \
	if [ -d "$(CODEX_SRC)/rules" ]; then cp -R "$(CODEX_SRC)/rules/." "$(CODEX_DST)/rules/"; fi; \
	if [ -d "$(CODEX_SRC)/skills" ]; then cp -R "$(CODEX_SRC)/skills/." "$(CODEX_DST)/skills/"; fi; \
	echo "Deployed Codex config to $(CODEX_DST)"

claude:
	@set -eu; \
	test -f "$(CLAUDE_SRC)/CLAUDE.md" || { echo "missing: $(CLAUDE_SRC)/CLAUDE.md" >&2; exit 1; }; \
	mkdir -p "$(CLAUDE_DST)" "$(CLAUDE_DST)/commands" "$(CLAUDE_DST)/hooks" "$(CLAUDE_DST)/rules" "$(CLAUDE_DST)/skills"; \
	if [ -n "$(DIFF)" ]; then \
	echo "== diff: $(CLAUDE_SRC)/CLAUDE.md -> $(CLAUDE_DST)/CLAUDE.md =="; \
	diff -u "$(CLAUDE_DST)/CLAUDE.md" "$(CLAUDE_SRC)/CLAUDE.md" || true; \
	echo "== diff: $(CLAUDE_SRC)/settings.json -> $(CLAUDE_DST)/settings.json =="; \
	diff -u "$(CLAUDE_DST)/settings.json" "$(CLAUDE_SRC)/settings.json" || true; \
	echo "== diff: $(CLAUDE_SRC)/statusline-command.sh -> $(CLAUDE_DST)/statusline-command.sh =="; \
	diff -u "$(CLAUDE_DST)/statusline-command.sh" "$(CLAUDE_SRC)/statusline-command.sh" || true; \
	echo "== diff: $(CLAUDE_SRC)/guardrail_prompt.txt -> $(CLAUDE_DST)/guardrail_prompt.txt =="; \
	diff -u "$(CLAUDE_DST)/guardrail_prompt.txt" "$(CLAUDE_SRC)/guardrail_prompt.txt" || true; \
	echo "== diff: $(CLAUDE_SRC)/response-format.toml -> $(CLAUDE_DST)/response-format.toml =="; \
	diff -u "$(CLAUDE_DST)/response-format.toml" "$(CLAUDE_SRC)/response-format.toml" || true; \
	if [ -d "$(CLAUDE_SRC)/commands" ]; then \
		echo "== diff: $(CLAUDE_SRC)/commands -> $(CLAUDE_DST)/commands =="; \
		diff -ruN "$(CLAUDE_DST)/commands" "$(CLAUDE_SRC)/commands" || true; \
	fi; \
	if [ -d "$(CLAUDE_SRC)/hooks" ]; then \
		echo "== diff: $(CLAUDE_SRC)/hooks -> $(CLAUDE_DST)/hooks =="; \
		diff -ruN "$(CLAUDE_DST)/hooks" "$(CLAUDE_SRC)/hooks" || true; \
	fi; \
	if [ -d "$(CLAUDE_SRC)/rules" ]; then \
		echo "== diff: $(CLAUDE_SRC)/rules -> $(CLAUDE_DST)/rules =="; \
		diff -ruN "$(CLAUDE_DST)/rules" "$(CLAUDE_SRC)/rules" || true; \
	fi; \
	if [ -d "$(CLAUDE_SRC)/skills" ]; then \
		echo "== diff: $(CLAUDE_SRC)/skills -> $(CLAUDE_DST)/skills =="; \
		diff -ruN "$(CLAUDE_DST)/skills" "$(CLAUDE_SRC)/skills" || true; \
	fi; \
	fi; \
	echo "== 変更サマリ: $(CLAUDE_SRC) -> $(CLAUDE_DST) =="; \
	warn=$$(mktemp); \
	for f in CLAUDE.md settings.json statusline-command.sh guardrail_prompt.txt response-format.toml; do \
		src="$(CLAUDE_SRC)/$$f"; dst="$(CLAUDE_DST)/$$f"; \
		[ -f "$$src" ] || continue; \
		if [ ! -f "$$dst" ]; then echo "  新規 $$f"; \
		elif ! cmp -s "$$dst" "$$src"; then \
			if [ "$$dst" -nt "$$src" ]; then echo "  [巻き戻し注意] $$f (配置先が新しい)"; echo "$$f" >> "$$warn"; \
			else echo "  更新 $$f"; fi; \
		fi; \
	done; \
	for d in commands hooks rules skills; do \
		[ -d "$(CLAUDE_SRC)/$$d" ] || continue; \
		find "$(CLAUDE_SRC)/$$d" -type f -not -path "*/synced/*" | sort | while read -r src; do \
			rel=$${src#$(CLAUDE_SRC)/}; dst="$(CLAUDE_DST)/$$rel"; \
			if [ ! -f "$$dst" ]; then echo "  新規 $$rel"; \
			elif ! cmp -s "$$dst" "$$src"; then \
				if [ "$$dst" -nt "$$src" ]; then echo "  [巻き戻し注意] $$rel (配置先が新しい)"; echo "$$rel" >> "$$warn"; \
				else echo "  更新 $$rel"; fi; \
			fi; \
		done; \
	done; \
	if [ -s "$$warn" ]; then echo "!! 配置先の方が新しいファイルが $$(wc -l < "$$warn" | tr -d " ") 件。上書きで失われます"; fi; \
	rm -f "$$warn"; \
	echo "  リンク bin/prose-guard -> $(PROSE_GUARD)/bin/prose-guard (pnpm install も実行)"; \
	echo "  ビルド bin/cmd-guard <- $(CMD_GUARD) (go build)"; \
	echo "(全文 diff: make deploy claude DIFF=1)"; \
	printf "Proceed with deploy to $(CLAUDE_DST)? [yes/no] "; \
	read answer; \
	case "$$answer" in yes) ;; *) echo "Canceled."; exit 1 ;; esac; \
	echo "  cmd-guard をビルド（フックより先。失敗したら配置しない）"; \
	mkdir -p "$(CLAUDE_DST)/bin"; \
	mise trust "$(CMD_GUARD)/mise.toml"; \
	mise -C "$(CMD_GUARD)" exec -- go -C "$(CMD_GUARD)" build -o "$(CLAUDE_DST)/bin/cmd-guard" .; \
	cp -f "$(CLAUDE_SRC)/CLAUDE.md" "$(CLAUDE_SRC)/settings.json" "$(CLAUDE_SRC)/statusline-command.sh" "$(CLAUDE_SRC)/guardrail_prompt.txt" "$(CLAUDE_SRC)/response-format.toml" "$(CLAUDE_DST)/"; \
	if [ -d "$(CLAUDE_SRC)/commands" ]; then cp -R "$(CLAUDE_SRC)/commands/." "$(CLAUDE_DST)/commands/"; fi; \
	if [ -d "$(CLAUDE_SRC)/hooks" ]; then cp -R "$(CLAUDE_SRC)/hooks/." "$(CLAUDE_DST)/hooks/"; fi; \
	if [ -d "$(CLAUDE_SRC)/rules" ]; then cp -R "$(CLAUDE_SRC)/rules/." "$(CLAUDE_DST)/rules/"; fi; \
	if [ -d "$(CLAUDE_SRC)/skills" ]; then cp -R "$(CLAUDE_SRC)/skills/." "$(CLAUDE_DST)/skills/"; fi; \
	mise trust "$(PROSE_GUARD)/mise.toml"; \
	mise -C "$(PROSE_GUARD)" exec -- pnpm --dir "$(PROSE_GUARD)" install --frozen-lockfile --silent; \
	mkdir -p "$(CLAUDE_DST)/bin"; \
	ln -sfn "$(PROSE_GUARD)/bin/prose-guard" "$(CLAUDE_DST)/bin/prose-guard"; \
	echo "Deployed Claude config to $(CLAUDE_DST)"; \
	echo "== post-deploy check: $(CLAUDE_DST) 側にだけ在るファイル =="; \
	stale=0; \
	for d in commands hooks rules; do \
		if [ -d "$(CLAUDE_SRC)/$$d" ]; then \
			out=$$(diff -rq "$(CLAUDE_DST)/$$d" "$(CLAUDE_SRC)/$$d" 2>/dev/null | grep "^Only in $(CLAUDE_DST)/$$d" || true); \
			if [ -n "$$out" ]; then echo "$$out"; stale=1; fi; \
		fi; \
	done; \
	if [ "$$stale" = "1" ]; then \
		echo "(repo に無い残置ファイルです。不要なら手動で削除してください)"; \
	else \
		echo "残置ファイルなし"; \
	fi
