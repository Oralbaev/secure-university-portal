"""LiteLLM custom guardrail adapter.

The pure detectors live in ``detectors.py`` and the logging/evaluation policy
lives in ``policy.py``. This module only adapts LiteLLM inputs to that policy
and maps every failure to a block (HTTP 500) so a detector or logger error can
never fail open.

Deployed as ``uninet_guardrails.uninet_guardrail.UninetAgentGuardrail``.
"""

from __future__ import annotations

import logging
import os
from typing import Any, Literal

from fastapi import HTTPException
from litellm.integrations.custom_guardrail import CustomGuardrail

from .policy import evaluate_messages

logger = logging.getLogger("uninet.guardrail")


class UninetAgentGuardrail(CustomGuardrail):
    async def apply_guardrail(
        self,
        inputs: Any,
        request_data: Any,
        input_type: Literal["request", "response"],
        logging_obj: Any = None,
    ) -> Any:
        try:
            if input_type != "request":
                raise RuntimeError("unsupported guardrail input type")
            if not isinstance(inputs, dict):
                raise RuntimeError("guardrail inputs are malformed")

            messages = inputs.get("structured_messages")
            if not isinstance(messages, list) or not messages:
                if isinstance(request_data, dict):
                    messages = request_data.get("messages")
            if not isinstance(messages, list) or not messages:
                texts = inputs.get("texts")
                if isinstance(texts, list):
                    messages = [
                        {"role": "user", "content": text}
                        for text in texts
                        if isinstance(text, str)
                    ]
            if isinstance(request_data, dict) and request_data.get("system") is not None:
                messages = [
                    {"role": "system", "content": request_data["system"]},
                    *messages,
                ]

            result = evaluate_messages(
                messages,
                request_data=request_data,
                force_error=os.getenv("UNINET_GUARDRAIL_FORCE_ERROR") == "1",
            )
            if result.blocked:
                raise HTTPException(
                    status_code=403,
                    detail="Request blocked by security policy",
                )
            return inputs
        except HTTPException:
            raise
        except Exception as error:
            # Never include prompt content or the exception text in the log.
            logger.error("guardrail failed closed: %s", type(error).__name__)
            raise HTTPException(
                status_code=500,
                detail="Request blocked: guardrail evaluation failed",
            ) from None
