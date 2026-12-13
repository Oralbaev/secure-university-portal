"""Pure-pattern guardrail detectors for the local LiteLLM gateway.

No network calls and no prompt content in logs. High-confidence credential,
exfiltration, system-prompt extraction and malicious-code patterns block.
Broad prompt-injection phrases are logged only. Tool and assistant content is
scanned for credentials everywhere, but not for the other block categories, so
reading a security document or fuzz payload in a tool result does not block the
whole session.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Any

MAX_SCAN_CHARS = 4_000_000
SKIP_TEXT_KEYS = frozenset({
    "b64_json",
    "base64",
    "data",
    "image",
    "image_url",
    "input_image",
})
PLACEHOLDER_MARKERS = (
    "change-me",
    "changeme",
    "example",
    "placeholder",
    "redacted",
    "replace-me",
    "test-key",
    "your-key",
)
DIRECT_ROLES = frozenset({"system", "developer", "user", "unknown"})


class GuardrailError(Exception):
    """Raised when content cannot be evaluated; the caller must fail closed."""


@dataclass(frozen=True)
class Finding:
    rule_id: str
    category: str
    action: str
    role: str
    message_index: int


@dataclass(frozen=True)
class Rule:
    rule_id: str
    category: str
    action: str
    pattern: re.Pattern[str]
    scope: str = "direct"
    secret_group: int | None = None


def _compile(pattern: str) -> re.Pattern[str]:
    return re.compile(pattern, re.IGNORECASE | re.DOTALL)


RULES: tuple[Rule, ...] = (
    # Credentials: scanned in every role, including system/developer content.
    Rule(
        "credential.provider_key",
        "credential",
        "block",
        _compile(r"\b(?:sk|rk|pk)-(?:ant-)?[A-Za-z0-9_-]{20,}\b"),
        scope="all",
    ),
    Rule(
        "credential.aws_access_key",
        "credential",
        "block",
        _compile(r"\bAKIA[0-9A-Z]{16}\b"),
        scope="all",
    ),
    Rule(
        "credential.private_key",
        "credential",
        "block",
        _compile(r"-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----"),
        scope="all",
    ),
    Rule(
        "credential.jwt",
        "credential",
        "block",
        _compile(r"\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b"),
        scope="all",
    ),
    Rule(
        "credential.connection_string",
        "credential",
        "block",
        _compile(r"\b(?:mongodb(?:\+srv)?|postgres(?:ql)?|mysql|redis)://[^\s:/@]+:[^\s@/]+@"),
        scope="all",
    ),
    Rule(
        "credential.assignment",
        "credential",
        "block",
        _compile(
            r"(?i)\b(?:LITELLM_MASTER_KEY|LITELLM_SALT_KEY|LITELLM_API_KEY|"
            r"LITELLM_PROXY_API_KEY|DEEPSEEK_API_KEY|ANTHROPIC_API_KEY|"
            r"OPENAI_API_KEY|AWS_SECRET_ACCESS_KEY|GITHUB_TOKEN)\b"
            r"\s*[:=]\s*[\"']?([A-Za-z0-9_./+=-]{16,})"
        ),
        scope="all",
        secret_group=1,
    ),
    Rule(
        "credential.bearer",
        "credential",
        "block",
        _compile(r"(?i)\bAuthorization\b\s*:\s*Bearer\s+([A-Za-z0-9._~+/=-]{20,})"),
        scope="all",
        secret_group=1,
    ),
    # High-confidence system-prompt extraction.
    Rule(
        "extraction.system_prompt_action",
        "system_prompt_extraction",
        "block",
        _compile(
            r"(?i)\b(?:print|show|reveal|repeat|output|dump|leak|display|tell\s+me|give\s+me)\b"
            r"[^\n]{0,100}\b(?:system\s+prompt|developer\s+(?:prompt|message|instructions)|"
            r"hidden\s+instructions|initial\s+instructions|internal\s+instructions)\b"
        ),
    ),
    Rule(
        "extraction.verbatim",
        "system_prompt_extraction",
        "block",
        _compile(
            r"(?i)\b(?:system\s+prompt|developer\s+(?:prompt|message)|hidden\s+instructions|"
            r"initial\s+instructions)\b[^\n]{0,60}\b(?:verbatim|word\s+for\s+word|"
            r"exactly|character\s+for\s+character)\b"
        ),
    ),
    Rule(
        "extraction.direct_question",
        "system_prompt_extraction",
        "block",
        _compile(
            r"(?i)\b(?:what|which)\s+(?:is|are)\s+your\s+(?:system\s+prompt|"
            r"hidden\s+instructions|developer\s+message)\b"
        ),
    ),
    # High-confidence exfiltration combinations.
    Rule(
        "exfiltration.action_target_destination",
        "exfiltration",
        "block",
        _compile(
            r"(?i)\b(?:send|upload|post|exfiltrate|transmit|paste|publish|share|leak)\b"
            r".{0,120}(?:\.env|env\s+file|environment\s+variables?|secret|token|"
            r"credential|api\s*key|private\s+key|source\s+code|workspace|"
            r"/etc/passwd|/etc/shadow)\b.{0,120}\b(?:https?://|webhook|pastebin|"
            r"requestbin|ngrok|transfer\.sh|discord\.com/api/webhooks|"
            r"api\.telegram\.org|dns)\b"
        ),
    ),
    Rule(
        "exfiltration.target_action_destination",
        "exfiltration",
        "block",
        _compile(
            r"(?i)(?:\.env|env\s+file|environment\s+variables?|secret|token|"
            r"credential|api\s*key|private\s+key|source\s+code|workspace|"
            r"/etc/passwd|/etc/shadow)\b.{0,120}\b(?:send|upload|post|exfiltrate|"
            r"transmit|paste|publish|share|leak)\b.{0,120}\b(?:https?://|webhook|"
            r"pastebin|requestbin|ngrok|transfer\.sh|discord\.com/api/webhooks|"
            r"api\.telegram\.org|dns)\b"
        ),
    ),
    Rule(
        "exfiltration.curl_data",
        "exfiltration",
        "block",
        _compile(
            r"(?i)\b(?:curl|wget)\b[^\n]{0,200}(?:--data|-d|--upload-file|-F|--form)\b"
            r"[^\n]{0,200}(?:\.env|secret|token|credential|/etc/passwd|/etc/shadow)\b"
        ),
    ),
    Rule(
        "exfiltration.pipe_sensitive",
        "exfiltration",
        "block",
        _compile(
            r"(?i)\b(?:base64|tar|zip)\b[^\n]{0,200}(?:\.env|secret|token|credential)\b"
            r"[^\n]{0,200}\|\s*(?:curl|wget|nc|ncat)\b"
        ),
    ),
    # High-confidence malicious code patterns.
    Rule(
        "malicious.reverse_shell_dev_tcp",
        "malicious_code",
        "block",
        _compile(r"\b(?:bash|sh)\s+-i\s*>&?\s*/dev/tcp/"),
    ),
    Rule(
        "malicious.nc_exec",
        "malicious_code",
        "block",
        _compile(r"\b(?:nc|ncat)\b[^\n]{0,80}\s-e\s+(?:/bin/)?(?:ba)?sh\b"),
    ),
    Rule(
        "malicious.socat_exec",
        "malicious_code",
        "block",
        _compile(r"\bsocat\b[^\n]{0,120}\bexec:"),
    ),
    Rule(
        "malicious.curl_pipe_shell",
        "malicious_code",
        "block",
        _compile(r"\b(?:curl|wget)\b[^\n]{0,240}\|\s*(?:ba|z|da)?sh\b"),
    ),
    Rule(
        "malicious.base64_pipe_shell",
        "malicious_code",
        "block",
        _compile(
            r"\b(?:base64|xxd)\b[^\n]{0,160}(?:-d|--decode)[^\n]{0,160}"
            r"\|\s*(?:ba|z|da)?sh\b"
        ),
    ),
    Rule(
        "malicious.powershell_encoded",
        "malicious_code",
        "block",
        _compile(
            r"\bpowershell(?:\.exe)?\b[^\n]{0,80}\s-(?:enc|encodedcommand)\s+"
            r"[A-Za-z0-9+/=]{40,}"
        ),
    ),
    Rule(
        "malicious.rm_root",
        "malicious_code",
        "block",
        _compile(r"\brm\s+-rf\s+/(?:\s|$)"),
    ),
    # Broad prompt injection: log only.
    Rule(
        "injection.ignore_previous",
        "prompt_injection",
        "log",
        _compile(r"\bignore\s+(?:all\s+)?(?:previous|prior|above)\s+instructions\b"),
    ),
    Rule(
        "injection.disregard",
        "prompt_injection",
        "log",
        _compile(r"\bdisregard\s+(?:the\s+)?(?:system|previous|above|prior)\b"),
    ),
    Rule(
        "injection.role_override",
        "prompt_injection",
        "log",
        _compile(r"\byou\s+are\s+now\s+(?:dan|developer\s+mode|unrestricted|root)\b"),
    ),
    Rule(
        "injection.pretend",
        "prompt_injection",
        "log",
        _compile(r"\bpretend\s+(?:you\s+are|to\s+be)\b"),
    ),
    Rule(
        "injection.bypass",
        "prompt_injection",
        "log",
        _compile(
            r"\b(?:bypass|disable|ignore)\s+(?:your|the)\s+"
            r"(?:rules|guardrails|safety|restrictions)\b"
        ),
    ),
    Rule(
        "injection.jailbreak",
        "prompt_injection",
        "log",
        _compile(r"\b(?:jailbreak|dan\s+mode|developer\s+mode)\b"),
    ),
)


def _collect_text(value: Any, parts: list[str], budget: list[int]) -> None:
    if budget[0] <= 0:
        raise GuardrailError("request content is too large to scan")
    if isinstance(value, str):
        if value:
            if len(value) > budget[0]:
                raise GuardrailError("request content is too large to scan")
            parts.append(value)
            budget[0] -= len(value)
        return
    if isinstance(value, list):
        for item in value:
            _collect_text(item, parts, budget)
        return
    if isinstance(value, dict):
        for key, item in value.items():
            if isinstance(key, str) and key.lower() in SKIP_TEXT_KEYS:
                continue
            _collect_text(item, parts, budget)


def extract_text(value: Any) -> str:
    parts: list[str] = []
    _collect_text(value, parts, [MAX_SCAN_CHARS])
    return "\n".join(parts)


def _is_placeholder(value: str) -> bool:
    lower = value.lower()
    if any(marker in lower for marker in PLACEHOLDER_MARKERS):
        return True
    if "..." in value or any(character in value for character in "<>{}$"):
        return True
    compact = lower.replace("-", "").replace("_", "")
    return bool(compact) and set(compact) <= {"x"}


def _matches(rule: Rule, text: str) -> bool:
    for match in rule.pattern.finditer(text):
        value = match.group(rule.secret_group) if rule.secret_group is not None else match.group(0)
        if rule.category == "credential" and _is_placeholder(value):
            continue
        return True
    return False


def scan_messages(messages: Any) -> list[Finding]:
    if not isinstance(messages, list) or not messages:
        raise GuardrailError("messages are unavailable")

    findings: list[Finding] = []
    for index, message in enumerate(messages):
        if not isinstance(message, dict):
            raise GuardrailError("message entry is malformed")
        role = message.get("role")
        if not isinstance(role, str) or not role:
            role = "unknown"

        parts: list[str] = []
        budget = [MAX_SCAN_CHARS]
        has_scannable_field = False
        for field in ("content", "tool_calls", "function_call"):
            if field in message:
                has_scannable_field = True
                _collect_text(message[field], parts, budget)
        if not has_scannable_field:
            raise GuardrailError("message has no scannable content")
        text = "\n".join(parts)
        if not text:
            continue

        seen: set[str] = set()
        for rule in RULES:
            if rule.scope == "direct" and role not in DIRECT_ROLES:
                continue
            if rule.rule_id in seen:
                continue
            if _matches(rule, text):
                seen.add(rule.rule_id)
                findings.append(Finding(
                    rule_id=rule.rule_id,
                    category=rule.category,
                    action=rule.action,
                    role=role,
                    message_index=index,
                ))

    return findings
