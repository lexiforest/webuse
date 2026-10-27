"""Bounded, advisory response diagnostics for control-plane executions.

These observations never retry requests, change parsing, or establish data quality.
Only recognized body markers are saved, not surrounding HTML or arbitrary errors.
"""

import json
import os
import re
import threading
import time
from contextlib import contextmanager
from pathlib import Path
from urllib.parse import urlsplit, urlunsplit

from .signals import SignalBus

MAX_SAMPLES = 8
BODY_LIMIT = 32_768
MAX_FILE_BYTES = 65_536
ADVICE = {
    "challenge": "Inspect the challenge. Discover available browsers or solvers before testing a bounded recovery; preserve the required session identity.",
    "authentication": "Check the site's authentication requirements and configured session or credentials. Supply secrets through runtime configuration.",
    "signature": "Check the documented signing contract, timestamp, and exact request bytes. Supply any required private key through runtime configuration.",
    "rate_limit": "Honor Retry-After when present and reduce request concurrency or frequency before a bounded test.",
    "proxy_authentication": "Check the configured proxy credentials and provider requirements.",
    "access_denied": "The cause is unknown. Inspect authentication, session, and response evidence before testing an available proxy; a 403 alone does not establish an IP block.",
    "http_error": "Inspect the endpoint and server response. This status alone does not establish blocking.",
}


def diagnostic_url(value):
    """Omit URL credentials, query values, and fragments; retain bounded paths."""
    try:
        parts = urlsplit(str(value))
        if parts.scheme not in {"http", "https"} or not parts.hostname:
            return "[unavailable]"
        host = parts.hostname
        if ":" in host:
            host = f"[{host}]"
        if parts.port:
            host += f":{parts.port}"
        # Omit long opaque path segments, which commonly contain access tokens.
        path = re.sub(r"[^/]{32,}", "[redacted]", parts.path)
        return urlunsplit((parts.scheme, host, path, "", ""))[:256]
    except ValueError:
        return "[unavailable]"


def diagnose_response(response, request):
    """Return a conservative finding, or None when no known signal is present."""
    status = response.status_code
    headers = response.headers
    body = (response.content or b"")[:BODY_LIMIT].decode("utf-8", "replace")
    category = None
    confidence = "high"
    evidence = [f"HTTP {status}"]
    excerpt = None
    captured_headers = {}

    if headers.get("cf-mitigated", "").lower() == "challenge":
        category = "challenge"
        captured_headers["cf-mitigated"] = "challenge"
        evidence.append("Provider explicitly marked this response as a challenge.")
    else:
        # Match interstitial titles, not a CAPTCHA widget on an otherwise valid page.
        title = re.search(
            r"<title[^>]*>\s*(just a moment(?:\.{3})?|attention required!?\s*\|\s*cloudflare|verify you are human)\s*</title>",
            body,
            re.I,
        )
        signature = re.search(
            r'"(?:code|error|message)"\s*:\s*"(SignatureDoesNotMatch|InvalidSignatureException|invalid signature|signature expired|missing signature)"',
            body,
            re.I,
        )
        if title:
            category, confidence = "challenge", "medium"
            excerpt = " ".join(title[1].split())[:128]
            evidence.append("The page title resembles a challenge interstitial.")
        elif signature and status >= 400:
            category, confidence = "signature", "medium"
            excerpt = signature[1]
            evidence.append("A response error field reports a signature problem.")
        elif status == 401:
            category = "authentication"
        elif status == 407:
            category = "proxy_authentication"
        elif status == 429:
            category = "rate_limit"
        elif status == 403:
            category, confidence = "access_denied", "unknown"
        elif status >= 400:
            category, confidence = "http_error", "unknown"

    if category is None:
        return None
    # Accept only the standard numeric/date shapes; never copy arbitrary headers.
    retry_after = headers.get("retry-after", "")
    if re.fullmatch(
        r"\d{1,10}|(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun), \d{2} (?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{4} \d{2}:\d{2}:\d{2} GMT",
        retry_after,
    ):
        captured_headers["retry-after"] = retry_after
    return {
        "category": category,
        "confidence": confidence,
        "status": status,
        "url": diagnostic_url(request.url),
        "finalUrl": diagnostic_url(response.url),
        "headers": captured_headers,
        "bodyExcerpt": excerpt,
        "evidence": evidence,
        "recommendation": ADVICE[category],
    }


class ExecutionDiagnostics:
    def __init__(self, path, spider):
        self.path = Path(path)
        self.spider = spider[:128]
        self.lock = threading.Lock()
        self.last_saved = 0.0
        self.summary = {
            "version": 1,
            "responses": 0,
            "counts": {},
            "samples": [],
            "omittedSamples": 0,
        }
        try:
            if self.path.stat().st_size <= MAX_FILE_BYTES:
                saved = json.loads(self.path.read_text())
                if (
                    saved.get("version") == 1
                    and isinstance(saved.get("responses"), int)
                    and isinstance(saved.get("counts"), dict)
                    and isinstance(saved.get("samples"), list)
                    and len(saved["samples"]) <= MAX_SAMPLES
                    and isinstance(saved.get("omittedSamples"), int)
                ):
                    self.summary = saved
        except (OSError, ValueError, AttributeError):
            pass

    def save(self):
        self.last_saved = time.monotonic()
        try:
            # Atomic replacement keeps cancellation and concurrent UI reads safe.
            temporary = self.path.with_suffix(".tmp")
            temporary.write_text(json.dumps(self.summary), encoding="utf-8")
            temporary.replace(self.path)
        except OSError:
            pass  # Diagnostics must not make an otherwise usable crawl fail.

    def response_received(self, response, request):
        try:
            finding = diagnose_response(response, request)
            with self.lock:
                self.summary["responses"] += 1
                new_sample = False
                if finding:
                    category = finding["category"]
                    counts = self.summary["counts"]
                    counts[category] = counts.get(category, 0) + 1
                    samples = self.summary["samples"]
                    if len(samples) < MAX_SAMPLES and not any(
                        sample["category"] == category for sample in samples
                    ):
                        samples.append({**finding, "spider": self.spider})
                        new_sample = True
                    else:
                        self.summary["omittedSamples"] += 1
                if new_sample or time.monotonic() - self.last_saved >= 1:
                    self.save()
        except Exception:
            # Custom response objects or unavailable diagnostic storage are advisory.
            pass


@contextmanager
def execution_diagnostics(spider, name):
    path = os.environ.get("WEBUSE_DIAGNOSTICS_PATH")
    if not path:
        yield
        return
    collector = ExecutionDiagnostics(path, name)
    original = spider.signals
    signals = original or SignalBus()
    spider.signals = signals
    signals.connect("response_received", collector.response_received)
    collector.save()
    try:
        yield
    finally:
        signals.disconnect("response_received", collector.response_received)
        spider.signals = original
        collector.save()
