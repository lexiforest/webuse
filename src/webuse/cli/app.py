import argparse
import asyncio
import importlib
import sys
import time

from ..llm import configure_openai_defaults
from ..log import configure_logger
from .. import telemetry


_COMMAND_MODULES = [
    "webuse.cli.create",
    "webuse.cli.gen",
    "webuse.cli.fetch",
    "webuse.cli.crawl",
    "webuse.cli.websocket",
    "webuse.cli.serve",
    "webuse.cli.telemetry",
]


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="webuse")
    subparsers = parser.add_subparsers(dest="command", required=True)
    for module_name in _COMMAND_MODULES:
        importlib.import_module(module_name).register(subparsers)
    return parser


def main(argv: list[str] | None = None) -> int:
    configure_logger()
    parser = build_parser()
    args = parser.parse_args(argv)
    if args.command not in ("serve", "telemetry"):
        configure_openai_defaults()
    if (
        args.command != "telemetry"
        and sys.stdin.isatty()
        and sys.stderr.isatty()
        and telemetry.status()["consent"] is None
        and not telemetry.status()["forcedOff"]
    ):
        print(
            "Share anonymous usage counts and failure categories? No prompts, code, URLs, or identifiers. [y/N] ",
            end="",
            file=sys.stderr,
            flush=True,
        )
        try:
            telemetry.set_consent(input().strip().lower() in ("y", "yes"))
        except (EOFError, OSError):
            pass
    started = time.monotonic()
    if args.command == "crawl":
        telemetry.record("crawl_started", {"workflow": "cli", "kind": "manual"})
    outcome, error = "failed", "other"
    try:
        result = (
            asyncio.run(args.async_func(args))
            if getattr(args, "use_async", False)
            else args.func(args)
        )
        outcome, error = ("succeeded", "none") if result == 0 else ("failed", "other")
        if args.command == "create" and result == 0:
            telemetry.record("project_created", {"workflow": "cli"})
        return result
    except BaseException as cause:
        outcome = "cancelled" if isinstance(cause, KeyboardInterrupt) else "failed"
        error = telemetry.error_category(cause)
        raise
    finally:
        if args.command == "crawl":
            telemetry.record(
                "crawl_completed",
                {
                    "workflow": "cli",
                    "kind": "manual",
                    "outcome": outcome,
                    "duration": telemetry.duration_bucket(time.monotonic() - started),
                    "records": getattr(args, "_telemetry_records", "unknown"),
                },
            )
        telemetry.record(
            "command_completed",
            {
                "feature": args.command,
                "outcome": outcome,
                "duration": telemetry.duration_bucket(time.monotonic() - started),
                "error": error,
            },
        )
        telemetry.finish()
