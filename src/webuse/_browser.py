"""Rendered-page inspection for Harness, using the configured Python runtime."""

import json
import sys
from importlib.metadata import PackageNotFoundError, version
from urllib.parse import urlsplit


def browser_info() -> dict:
    """Report installed packages without starting or unpacking a browser."""
    packages = {}
    for name in ("brimp", "brimp-webkit"):
        try:
            packages[name] = version(name)
        except PackageNotFoundError:
            packages[name] = None
    return {
        "engine": "webkit",
        "installed": sys.platform != "win32" and all(packages.values()),
        "packages": packages,
        "runtime_checked": False,
        **(
            {
                "unavailable": "browser_fetch is unavailable on Windows; use fetch_page for HTTP inspection."
            }
            if sys.platform == "win32"
            else {}
        ),
    }


def browser_fetch(url: str, *, wait_for_selector: str | None = None) -> dict:
    """Fetch rendered HTML in a fresh, short-lived WebKit session.

    HTTP errors and readiness timeouts still return page evidence. Navigation
    failures raise; the Harness subprocess imposes the overall 60-second limit.
    """
    parsed = urlsplit(url)
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        raise ValueError("Only HTTP(S) URLs are supported.")
    if wait_for_selector is not None and not wait_for_selector.strip():
        raise ValueError("wait_for_selector must be a nonempty CSS selector.")
    if sys.platform == "win32":
        raise RuntimeError(browser_info()["unavailable"])
    try:
        import brimp
    except ImportError as error:
        raise RuntimeError(
            "browser_fetch requires brimp with its brimp-webkit dependency in "
            "the configured Python environment. Install or reinstall brimp>=0.1.4."
        ) from error

    with brimp.Session(engine="webkit", timeout=20) as session:
        page = session.get(url)
        wait = {
            "condition": "selector" if wait_for_selector else "network_idle",
            "completed": True,
        }
        try:
            if wait_for_selector:
                page.wait_for_selector(wait_for_selector, state="attached", timeout=5)
            else:
                page.wait_for_network_idle(quiet=0.5, timeout=5)
        except brimp.Timeout:
            wait["completed"] = False

        html = page.html()
        title = str(page.evaluate("document.title") or "")
        result = {
            "engine": "webkit",
            "status": page.status_code,
            "response_url": page.url,
            "url": page.current_url(),
            "title": title[:512],
            "html": html[:20_000],
            "truncated": len(html) > 20_000 or len(title) > 512,
            "wait": wait,
        }
        if not wait["completed"]:
            result["warning"] = (
                "The CSS selector did not appear within 5 seconds; returning the current DOM."
                if wait_for_selector
                else "The page did not become network-idle within 5 seconds; returning the current DOM."
            )
        # Bound serialized JSON too: escaping non-ASCII text can multiply its size.
        while len(json.dumps(result)) > 22_000:
            if not result["html"]:
                raise ValueError("Browser response metadata exceeds the output limit.")
            result["html"] = result["html"][: len(result["html"]) // 2]
            result["truncated"] = True
        return result
