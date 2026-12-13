"""Guardrail policy evaluation and metadata-only logging."""

from __future__ import annotations

import json
import logging
from dataclasses import dataclass
from typing import Any

from .detectors import Finding, GuardrailError, scan_messages

logger = logging.getLogger("uninet.guardrail")


@dataclass(frozen=True)
class PolicyResult:
    blocked: bool
    findings: tuple[Finding, ...]


def _request_id(request_data: Any) -> str | None:
    if not isinstance(request_data, dict):
        return None
    for key in ("litellm_call_id", "request_id"):
        value = request_data.get(key)
        if isinstance(value, str) and value:
            return value[:64]
    metadata = request_data.get("metadata")
    if isinstance(metadata, dict):
        value = metadata.get("user_api_key_hash")
        if isinstance(value, str) and value:
            return value[:16]
    return None


def log_finding(finding: Finding, request_data: Any = None) -> None:
    """Log rule metadata only. Prompt and tool content never enter the log."""
    payload = {
        "event": (
            "guardrail_injection_logged"
            if finding.action == "log"
            else "guardrail_finding"
        ),
        "rule_id": finding.rule_id,
        "category": finding.category,
        "action": finding.action,
        "role": finding.role,
        "message_index": finding.message_index,
        "request_id": _request_id(request_data),
    }
    logger.warning(json.dumps(payload, sort_keys=True))


def evaluate_messages(
    messages: Any,
    request_data: Any = None,
    *,
    force_error: bool = False,
) -> PolicyResult:
    """Evaluate messages; raise on any evaluation or logging failure.

    The LiteLLM adapter catches exceptions and fails closed. Raising here keeps
    the pure policy testable without importing LiteLLM or FastAPI.
    """
    if force_error:
        raise GuardrailError("forced guardrail failure")

    findings = scan_messages(messages)
    for finding in findings:
        log_finding(finding, request_data)

    return PolicyResult(
        blocked=any(finding.action == "block" for finding in findings),
        findings=tuple(findings),
    )
