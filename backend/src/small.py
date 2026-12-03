"""The squirrel's weak model (task `quiz`): a short JSON answer from an OpenAI-compatible chat
completions API, the same one the fast score uses (FAST_BASE_URL, FAST_API_KEY). Pure logic, no I/O.

Such APIs differ in what structured output they accept, so none is requested: the schema goes into
the system prompt and the JSON object is cut out of the answer. The frontend validates its shape.
"""

import json
from typing import Any

from config import Settings
from errors import ApiError
from schemas import CompleteRequest

MAX_TOKENS = 700  # three short suggestions or one quiz question


def build_body(req: CompleteRequest, settings: Settings) -> dict[str, Any]:
    ask = ("Reply with one JSON object and nothing else. It must match this JSON schema: "
           + json.dumps(req.output_schema, separators=(",", ":")))
    system = f"{req.system}\n\n{ask}" if req.system else ask
    return {
        "model": settings.model_squirrel,
        "messages": [{"role": "system", "content": system}]
                    + [{"role": m.role, "content": m.content} for m in req.messages],
        "max_tokens": min(MAX_TOKENS, settings.max_tokens_json),
    }


def parse(data: dict[str, Any]) -> Any:
    """The JSON object in the answer. Text around it (a code fence, a lead-in) is ignored.
    502 for a cut-off answer or one without a parseable object."""
    try:
        choice = data["choices"][0]
        text = choice["message"]["content"] or ""
    except (KeyError, IndexError, TypeError):
        raise ApiError(502, "invalid_model_output", "The small model's answer has no text.") from None
    if choice.get("finish_reason") == "length":
        raise ApiError(502, "output_truncated", "The structured answer hit max_tokens and is incomplete.")
    start, end = text.find("{"), text.rfind("}")
    try:
        if start < 0 or end < start:
            raise ValueError
        return json.loads(text[start:end + 1])
    except ValueError:
        raise ApiError(502, "invalid_model_output", "The structured answer was not valid JSON.") from None
