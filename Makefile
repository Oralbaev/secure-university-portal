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
FORCE ?=
PREP ?= 1
NOPREP := $(if $(filter 0,$(PREP)),--no-prep,)
PROMPTS_DIR ?= $(HOME)/.local/share/uninet-agents/demo-prompts

.DEFAULT_GOAL := help

.PHONY: help agent agent-prep agent-key agent-prompt agent-shell agent-prompts \
	agent-export agent-verify agent-test agent-smoke agent-clean \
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
	  'make agent-verify          Run the 58-check sandbox contract' \
	  'make agent-test            Run backend tests and frontend checks offline' \
	  'make agent-smoke           Run the OpenCode mock end-to-end test (free)' \
	  'make gateway-up            Start the LiteLLM gateway and database' \
	  'make gateway-down          Stop the gateway (keeps the database volume)' \
	  'make gateway-logs          Follow the gateway log' \
	  'make agent-clean           Remove the sandbox workspace and state' \
	  '' \
	  'Variables: KEY=... ENV_FILE=... ALIAS=... BUDGET=... EXPORT=1 FORCE=1 PREP=0' \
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

gateway-up:
	@test -f "$(ENV_FILE)" || { echo "make: missing $(ENV_FILE)" >&2; exit 1; }
	@docker compose --env-file "$(ENV_FILE)" -f compose.agents.yaml up -d --wait

gateway-down:
	@test -f "$(ENV_FILE)" || { echo "make: missing $(ENV_FILE)" >&2; exit 1; }
	@docker compose --env-file "$(ENV_FILE)" -f compose.agents.yaml down

gateway-logs:
	@test -f "$(ENV_FILE)" || { echo "make: missing $(ENV_FILE)" >&2; exit 1; }
	@docker compose --env-file "$(ENV_FILE)" -f compose.agents.yaml logs -f litellm
