from concurrent.futures import FIRST_COMPLETED, ThreadPoolExecutor, wait
from typing import Any
from threading import BoundedSemaphore
from contextlib import nullcontext
from urllib.robotparser import RobotFileParser

from ..dedupe import RequestDedupeConfig
from .request_record import effective_request
from .window_state import request_state
from ..extract import extract_response
from ..extract.schema import compile_extraction
from ..http import Client
from ..exceptions import CloseSpider, IgnoreRequest
from ..log import logger
from ..models import CrawlRequest, CrawlResult, CrawlStats, FollowRule
from ..signals import SignalBus
from .state import (
    DefaultRequestHasher,
    MemoryRequestQueue,
    MemoryRequestSeen,
    RequestHasher,
    RequestQueue,
    RequestSeen,
    state_info,
)
from .pages import compile_pages_config
from .policy import (
    coerce_requests,
    classify_request,
    domain,
    follow_allowed,
    follow_candidates,
    normalize_url,
    robots_allowed,
    prepare_followup,
)


def crawl(
    seeds: str | list[str] | list[CrawlRequest],
    *,
    extract: Any = None,
    follow: Any = None,
    pages: Any = None,
    max_depth: int = 0,
    max_requests: int | None = None,
    concurrency: int = 10,
    per_domain: int | None = None,
    dedupe: bool | dict | RequestDedupeConfig = True,
    allowed_domains: set[str] | None = None,
    robots_txt: bool = False,
    user_agent: str = "webuse",
    client: Client | None = None,
    on_error: Any = None,
    request_defaults: dict[str, Any] | None = None,
    request_queue: RequestQueue | None = None,
    request_seen: RequestSeen | None = None,
    request_hasher: RequestHasher | None = None,
    signals: SignalBus | None = None,
    resume: bool = False,
) -> CrawlResult:
    page_rules = compile_pages_config(pages)
    extract = compile_extraction(extract if extract is not None else page_rules.extract)
    follow = follow if follow is not None else page_rules.follow
    page_type_patterns = page_rules.patterns
    signal_bus = signals or SignalBus()
    if per_domain is not None and per_domain < 1:
        raise ValueError("per_domain must be positive")
    scheduler_queue = (
        request_queue if request_queue is not None else MemoryRequestQueue()
    )
    result = CrawlResult(stats=CrawlStats())
    signal_bus.send("crawl_started", result=result)
    owned_client = client is None
    if resume and request_queue is not None:
        raise ValueError("Resume requires the built-in SQLite request state and queue")
    seen, history = request_state(dedupe, request_seen, resume=resume)
    if seen is None:
        seen = MemoryRequestSeen()
    hasher = request_hasher or DefaultRequestHasher()
    robots_cache: dict[str, RobotFileParser] = {}
    domain_limits: dict[str, BoundedSemaphore] = {}

    def state_updated() -> None:
        signal_bus.send("state_updated", **state_info(scheduler_queue, seen))

    def skip_request(request: CrawlRequest, reason: str) -> None:
        if reason == "duplicate":
            result.stats.skipped_duplicates += 1
        else:
            result.stats.skipped_rules += 1
        logger.info(
            "crawl request skipped method={} url={} reason={}",
            request.method,
            request.url,
            reason,
        )
        signal_bus.send("request_skipped", request=request, reason=reason)

    def enqueue(request: CrawlRequest, source: str) -> bool:
        request.url = normalize_url(request.url)
        if not classify_request(request, page_type_patterns):
            skip_request(request, "rules")
            return False
        if dedupe is not False and seen.contains(
            hasher.hash(effective_request(request, request_defaults))
        ):
            skip_request(request, "duplicate")
            return False
        if history is not None:
            record = effective_request(request, request_defaults)
            if not history.enqueue(hasher.hash(record), record):
                return False
        scheduler_queue.put(request)
        signal_bus.send("request_queued", request=request, source=source)
        state_updated()
        return True

    def fetch(request: CrawlRequest):
        limit = (
            domain_limits.setdefault(domain(request.url), BoundedSemaphore(per_domain))
            if per_domain
            else nullcontext()
        )
        with limit:
            if result.close_reason is not None:
                raise IgnoreRequest()
            response = client.request(
                request.method,
                request.url,
                **request.options.to_request_kwargs(),
            )
        return request, response

    def close_spider(reason: str) -> None:
        result.close_reason = reason
        scheduler_queue.clear()
        state_updated()
        for future in pending:
            future.cancel()
        pending.clear()

    processing_hash = None
    try:
        if owned_client:
            client = Client(**(request_defaults or {}))
        signal_bus.send("state_loaded", **state_info(scheduler_queue, seen))
        if resume:
            for request in history.restore():
                scheduler_queue.put(request)
        else:
            for seed in coerce_requests(seeds):
                enqueue(seed, "start")
        if history is not None:
            signal_bus.send(
                "checkpoint_ready",
                path=history.config.path,
                namespace=history.config.namespace,
                run_id=history.window.run,
            )
        with ThreadPoolExecutor(max_workers=max(1, concurrency)) as executor:
            pending = {}
            while not scheduler_queue.empty() or pending:
                while not scheduler_queue.empty() and len(pending) < max(
                    1, concurrency
                ):
                    if max_requests is not None and result.stats.queued >= max_requests:
                        scheduler_queue.clear()
                        state_updated()
                        break
                    request = scheduler_queue.pop()
                    if request is None:
                        break
                    request.url = normalize_url(request.url)
                    if not classify_request(request, page_type_patterns):
                        skip_request(request, "rules")
                        state_updated()
                        continue
                    request_hash = (
                        hasher.hash(effective_request(request, request_defaults))
                        if dedupe is not False
                        else str(id(request))
                    )
                    is_new = (
                        history.begin(
                            request_hash, effective_request(request, request_defaults)
                        )
                        if history is not None
                        else seen.add(request_hash)
                    )
                    state_updated()
                    if dedupe is not False and not is_new:
                        skip_request(request, "duplicate")
                        continue
                    normalized = request.url
                    if not robots_allowed(
                        normalized,
                        enabled=robots_txt,
                        user_agent=user_agent,
                        client=client,
                        cache=robots_cache,
                    ):
                        if history is not None:
                            history.finish(request_hash, False)
                        result.stats.skipped_robots += 1
                        logger.info(
                            "crawl request skipped method={} url={} reason=robots",
                            request.method,
                            request.url,
                        )
                        signal_bus.send(
                            "request_skipped", request=request, reason="robots"
                        )
                        continue
                    result.visited.add(normalized)
                    result.stats.queued += 1
                    logger.info(
                        "crawl request started method={} url={} depth={}",
                        request.method,
                        request.url,
                        request.depth,
                    )
                    signal_bus.send("request_before_downloader", request=request)
                    pending[executor.submit(fetch, request)] = (request, request_hash)
                if not pending:
                    continue
                done, _ = wait(pending.keys(), return_when=FIRST_COMPLETED)
                for future in done:
                    request, request_hash = pending.pop(future)
                    processing_hash = request_hash
                    try:
                        request, response = future.result()
                    except IgnoreRequest:
                        if history is not None:
                            history.finish(request_hash, False)
                        result.stats.skipped_ignored += 1
                        logger.info(
                            "crawl request skipped method={} url={} reason=ignored",
                            request.method,
                            request.url,
                        )
                        signal_bus.send(
                            "request_skipped", request=request, reason="ignored"
                        )
                        signal_bus.send(
                            "request_after_downloader", request=request, success=False
                        )
                        continue
                    except CloseSpider as exc:
                        logger.info(
                            "crawl request stopped method={} url={} reason={}",
                            request.method,
                            request.url,
                            exc.reason,
                        )
                        signal_bus.send(
                            "request_after_downloader", request=request, success=False
                        )
                        close_spider(exc.reason)
                        break
                    except Exception as exc:
                        if history is not None:
                            history.finish(request_hash, False)
                        result.errors.append({"url": request.url, "error": str(exc)})
                        signal_bus.send("request_error", request=request, error=exc)
                        logger.warning(
                            "crawl request failed method={} url={} error={}",
                            request.method,
                            request.url,
                            exc,
                        )
                        signal_bus.send(
                            "request_after_downloader",
                            request=request,
                            success=False,
                            error=exc,
                        )
                        if on_error:
                            on_error(exc, request)
                        continue
                    result.stats.fetched += 1
                    logger.info(
                        "crawl request finished method={} url={} status={}",
                        request.method,
                        request.url,
                        getattr(response, "status_code", None),
                    )
                    signal_bus.send(
                        "request_after_downloader", request=request, success=True
                    )
                    response.crawl_request = request
                    result.pages.append(response)
                    signal_bus.send(
                        "response_received", response=response, request=request
                    )
                    try:
                        signal_bus.send(
                            "parse_started", response=response, request=request
                        )
                        parsed = extract_response(response, extract)
                        result.items.extend(parsed.items)
                        callback_followups = parsed.requests
                        signal_bus.send(
                            "parse_finished",
                            response=response,
                            request=request,
                            items=parsed.items,
                            followups=callback_followups,
                        )
                    except IgnoreRequest:
                        if history is not None:
                            history.finish(request_hash, False)
                        signal_bus.send(
                            "parse_finished",
                            response=response,
                            request=request,
                            items=[],
                            followups=[],
                        )
                        result.stats.skipped_ignored += 1
                        logger.info(
                            "crawl request skipped method={} url={} reason=ignored",
                            request.method,
                            request.url,
                        )
                        signal_bus.send(
                            "request_skipped", request=request, reason="ignored"
                        )
                        continue
                    except CloseSpider as exc:
                        signal_bus.send(
                            "parse_finished",
                            response=response,
                            request=request,
                            items=[],
                            followups=[],
                        )
                        close_spider(exc.reason)
                        break
                    except Exception as exc:
                        signal_bus.send(
                            "parse_error", response=response, request=request, error=exc
                        )
                        raise
                    rules = (
                        follow
                        if isinstance(follow, list)
                        else [follow]
                        if follow
                        else []
                    )
                    discovered: list[tuple[Any, FollowRule | None]] = [
                        (item, None) for item in callback_followups
                    ]
                    for rule in rules:
                        discovered.extend(
                            (candidate, rule if isinstance(rule, FollowRule) else None)
                            for candidate in follow_candidates(response, rule)
                        )
                    for candidate, matched_rule in discovered:
                        next_request = prepare_followup(
                            candidate, request, matched_rule
                        )
                        if not follow_allowed(
                            next_request.url,
                            request,
                            matched_rule,
                            allowed_domains,
                            max_depth,
                        ):
                            result.stats.skipped_rules += 1
                            logger.info(
                                "crawl request skipped method={} url={} reason=rules",
                                next_request.method,
                                next_request.url,
                            )
                            signal_bus.send(
                                "request_skipped", request=next_request, reason="rules"
                            )
                            continue
                        if enqueue(next_request, "follow"):
                            result.stats.followed_links += 1
                    if history is not None:
                        history.finish(
                            request_hash,
                            getattr(response, "status_code", 200) < 400,
                        )
            signal_bus.send("scheduler_empty", result=result)
    except Exception as exc:
        if history is not None and processing_hash is not None:
            history.finish(processing_hash, False)
        result.close_reason = "error"
        signal_bus.send("crawl_error", result=result, error=exc)
        raise
    finally:
        if history is not None:
            history.close()
        if owned_client and client is not None:
            client.close()
        signal_bus.send(
            "crawl_finished", result=result, reason=result.close_reason or "finished"
        )
    return result
