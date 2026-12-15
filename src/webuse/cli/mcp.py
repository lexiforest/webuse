"""Launch the optional MCP server without importing its SDK for other commands."""

import argparse

from .serve import DEFAULT_PORT, _port


def mcp_command(args: argparse.Namespace) -> int:
    try:
        from ..mcp_server import create_server
    except ModuleNotFoundError as exc:
        if (exc.name or "").partition(".")[0] != "mcp":
            raise
        raise SystemExit(
            "Install the MCP extra with `uv add 'webuse[mcp]'` "
            "or run `uv run --extra mcp webuse mcp` in a Webuse checkout."
        ) from exc
    create_server(port=args.port, read_only=args.read_only).run(transport="stdio")
    return 0


def register(subparsers: argparse._SubParsersAction) -> None:
    description = "Connect an MCP client over stdio to the local Webuse dashboard"
    parser = subparsers.add_parser("mcp", help=description, description=description)
    parser.add_argument(
        "--port",
        type=_port,
        default=DEFAULT_PORT,
        help=f"Port of webuse serve on 127.0.0.1 (default: {DEFAULT_PORT})",
    )
    parser.add_argument(
        "--read-only",
        action="store_true",
        help="Omit project creation and execution controls",
    )
    parser.set_defaults(func=mcp_command)
