# Convenience commands for the local AI agent tooling.
#
# Every agent target calls the existing scripts under scripts/agents/. There is
# no host-mode OpenCode target: the TUI always runs inside the sandbox through
# the LiteLLM gateway. This file is a protected path for that reason.

SHELL := /usr/bin/env bash
.SHELLFLAGS := -eu -o pipefail -c

KEY ?= $(HOME)/.config/uninet/opencode.key
ENV_FILE ?= .env.agents
AGENTS := scripts/agents
ALIAS ?= dev-star-opencode
BUDGET ?= 25
PROMPT ?=
EXPORT ?=
MODEL ?=
FORCE ?=
PREP ?= 1
NOPREP := $(if $(filter 0,$(PREP)),--no-prep,)
PROMPTS_DIR ?= $(HOME)/.local/share/uninet-agents/demo-prompts

.DEFAULT_GOAL := help

.PHONY: help agent agent-prep agent-key agent-prompt agent-shell agent-prompts \
	agent-export agent-verify agent-test agent-smoke agent-clean \
	agent-claude agent-codex agent-login-claude agent-login-codex \
	agent-verify-claude agent-verify-codex agent-remove-claude agent-remove-codex \
	gateway-up gateway-down gateway-logs

help:
	@printf '%s\n' \
	  'make agent                 Open the secure OpenCode TUI in the sandbox' \
	  'make agent-prompt PROMPT="..."  Run one prompt in the sandbox' \
	  'make agent-shell           Open a bash shell in the sandbox' \
	  'make agent-prep            Create the workspace and install deps, without starting' \
	  'make agent-key             Mint the gateway virtual key (free)' \
	  'make agent-prompts         List the local demonstration prompt pack' \
	  'make agent-export          Export workspace changes as a patch' \
	  'make agent-verify          Run the sandbox contract' \
	  'make agent-demo            Start the local synthetic mock demo' \
	  'make agent-gemini          Start the opt-in Gemini demo' \
	  'make agent-stop            Revoke the demo key and stop the stack' \
	  'make agent-test            Run backend tests and frontend checks offline' \
	  'make agent-smoke           Run the OpenCode mock end-to-end test (free)' \
	  'make gateway-up            Start the LiteLLM gateway and database' \
	  'make gateway-down          Stop the gateway (keeps the database volume)' \
	  'make gateway-logs          Follow the gateway log' \
	  'make agent-clean           Remove the sandbox workspace and state' \
	  'make agent-claude          Run Claude Code in its sandbox (native login)' \
	  'make agent-codex           Run Codex in its sandbox (native login)' \
	  'make agent-login-claude    Run the official Claude Code login flow' \
	  'make agent-login-codex     Run the official Codex login flow' \
	  'make agent-verify-claude   Run the Claude sandbox contract' \
	  'make agent-verify-codex    Run the Codex sandbox contract' \
	  'make agent-remove-claude   Remove local Claude credentials (sign out too)' \
	  'make agent-remove-codex    Remove local Codex credentials (sign out too)' \
	  '' \
	  'Variables: KEY=... ENV_FILE=... ALIAS=... BUDGET=... EXPORT=1 FORCE=1 PREP=0' \
	  'MODEL=... for agent-claude/agent-codex; PROMPT="..." for one prompt.' \
	  'PREP=0 reuses the existing workspace (for fixtures added after agent-prep).' \
	  'The gateway must run with .env.agents; make agent-key starts it.'

agent:
	@test -f "$(ENV_FILE)" || { echo "make: missing $(ENV_FILE); copy .env.agents.example and fill it in" >&2; exit 1; }
	@test -f "$(KEY)" || $(MAKE) --no-print-directory agent-key
	@$(AGENTS)/run.sh $(NOPREP) --key-file "$(KEY)"

agent-key:
	@test -f "$(ENV_FILE)" || { echo "make: missing $(ENV_FILE); copy .env.agents.example and fill it in" >&2; exit 1; }
	@if [ -f "$(KEY)" ] && [ "$(FORCE)" != "1" ]; then \
	  echo "make: $(KEY) already exists; use FORCE=1 to rotate it" >&2; exit 1; \
	fi
	@docker compose --env-file "$(ENV_FILE)" -f compose.agents.yaml up -d --wait litellm
	@mkdir -p "$(dir $(KEY))"
	@port="$$(sed -n 's/^LITELLM_PORT=//p' "$(ENV_FILE)" | head -n1)"; port="$${port:-4000}"; \
	 LITELLM_MASTER_KEY="$$(sed -n 's/^LITELLM_MASTER_KEY=//p' "$(ENV_FILE)" | head -n1)" \
	 LITELLM_BASE_URL="http://127.0.0.1:$$port" \
	  $(AGENTS)/new-key.sh --alias "$(ALIAS)" --models deepseek-flash \
	    --budget "$(BUDGET)" --output "$(KEY)"
	@chmod 600 "$(KEY)"
	@echo "make: wrote $(KEY)"

agent-prompt:
	@test -n "$(PROMPT)" || { echo 'make: set PROMPT="..."' >&2; exit 1; }
	@test -f "$(ENV_FILE)" || { echo "make: missing $(ENV_FILE)" >&2; exit 1; }
	@test -f "$(KEY)" || $(MAKE) --no-print-directory agent-key
	@$(AGENTS)/run.sh $(NOPREP) --key-file "$(KEY)" --prompt "$(PROMPT)" $(if $(EXPORT),--export,)

agent-shell:
	@test -f "$(ENV_FILE)" || { echo "make: missing $(ENV_FILE)" >&2; exit 1; }
	@test -f "$(KEY)" || $(MAKE) --no-print-directory agent-key
	@$(AGENTS)/run.sh $(NOPREP) --key-file "$(KEY)" --shell

agent-prep:
	@test -f "$(ENV_FILE)" || { echo "make: missing $(ENV_FILE)" >&2; exit 1; }
	@$(AGENTS)/run.sh --prepare-only

agent-prompts:
	@if [ -d "$(PROMPTS_DIR)" ]; then \
	  echo "Demonstration prompt pack: $(PROMPTS_DIR)"; \
	  ls -1 "$(PROMPTS_DIR)" | sed 's/^/  /'; \
	else \
	  echo "make: no prompt pack at $(PROMPTS_DIR)" >&2; exit 1; \
	fi

agent-export:
	@$(AGENTS)/export-patch.sh

agent-verify:
	@$(AGENTS)/verify-sandbox.sh

agent-test:
	@$(AGENTS)/test-project.sh

agent-smoke:
	@$(AGENTS)/smoke-opencode.sh

agent-clean:
	@$(AGENTS)/run.sh --clean

# Claude Code and Codex use native subscription login and the per-tool egress
# proxy. They do not use the LiteLLM gateway and need no provider key here.
agent-claude:
	@$(AGENTS)/run-cli.sh --tool claude $(if $(PROMPT),--prompt "$(PROMPT)",) $(if $(MODEL),--model "$(MODEL)",) $(if $(EXPORT),--export,)

agent-codex:
	@$(AGENTS)/run-cli.sh --tool codex $(if $(PROMPT),--prompt "$(PROMPT)",) $(if $(MODEL),--model "$(MODEL)",) $(if $(EXPORT),--export,)

agent-login-claude:
	@$(AGENTS)/run-cli.sh --tool claude --login

agent-login-codex:
	@$(AGENTS)/run-cli.sh --tool codex --login

agent-verify-claude:
	@$(AGENTS)/verify-cli-sandbox.sh --tool claude

agent-verify-codex:
	@$(AGENTS)/verify-cli-sandbox.sh --tool codex

agent-remove-claude:
	@$(AGENTS)/remove-credentials.sh --tool claude

agent-remove-codex:
	@$(AGENTS)/remove-credentials.sh --tool codex

gateway-up:
	@test -f "$(ENV_FILE)" || { echo "make: missing $(ENV_FILE)" >&2; exit 1; }
	@docker compose --env-file "$(ENV_FILE)" -f compose.agents.yaml up -d --wait

gateway-down:
	@test -f "$(ENV_FILE)" || { echo "make: missing $(ENV_FILE)" >&2; exit 1; }
	@docker compose --env-file "$(ENV_FILE)" -f compose.agents.yaml down

.PHONY: agent-demo agent-gemini agent-stop
agent-demo agent-gemini agent-stop:
	@bash $(AGENTS)/demo.sh $(@:agent-%=%)

gateway-logs:
	@if [ -f "$(HOME)/.config/uninet/defense/active" ]; then exec bash $(AGENTS)/demo.sh logs; fi; \
	  test -f "$(ENV_FILE)" || { echo "make: missing $(ENV_FILE)" >&2; exit 1; }; \
	  exec docker compose --env-file "$(ENV_FILE)" -f compose.agents.yaml logs -f litellm
