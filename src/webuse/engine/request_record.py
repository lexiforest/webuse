"""JSON request records; binary bodies use an explicit base64 encoding."""

import base64
import json
from typing import Any

from ..models import CrawlRequest, RequestOptions


def json_value(value: Any) -> Any:
    if isinstance(value, bytes):
        return {"$bytes": base64.b64encode(value).decode("ascii")}
    if value is None or isinstance(value, (str, int, float, bool)):
        return value
    if isinstance(value, (list, tuple)):
        return [json_value(v) for v in value]
    if isinstance(value, dict) and all(isinstance(k, str) for k in value):
        return {k: json_value(v) for k, v in value.items()}
    raise ValueError(
        f"Cannot persist request value of type {type(value).__name__}; "
        "use JSON-compatible options or disable request dedupe"
    )


def request_json(request: CrawlRequest) -> str:
    return json.dumps(json_value(request.model_dump()), sort_keys=True, allow_nan=False)


def effective_request(request: CrawlRequest, defaults: dict | None) -> CrawlRequest:
    if not defaults:
        return request
    values = {**defaults, **request.options.to_request_kwargs()}
    fields = RequestOptions.model_fields
    options = RequestOptions(
        **{k: v for k, v in values.items() if k in fields},
        extra_kwargs={k: v for k, v in values.items() if k not in fields},
    )
    return request.model_copy(update={"options": options})


def request_from_json(value: str) -> CrawlRequest:
    def decode(value):
        if isinstance(value, dict):
            if set(value) == {"$bytes"}:
                return base64.b64decode(value["$bytes"], validate=True)
            return {key: decode(item) for key, item in value.items()}
        if isinstance(value, list):
            return [decode(item) for item in value]
        return value

    return CrawlRequest.model_validate(decode(json.loads(value)))
