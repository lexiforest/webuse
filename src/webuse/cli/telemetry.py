import argparse
import json

from .. import telemetry


def telemetry_command(args):
    if args.action in ("enable", "disable"):
        telemetry.set_consent(args.action == "enable")
    print(json.dumps(telemetry.preview(), indent=2))
    return 0


def register(subparsers: argparse._SubParsersAction):
    parser = subparsers.add_parser(
        "telemetry", help="view or change optional anonymous usage telemetry"
    )
    parser.add_argument(
        "action",
        choices=("status", "enable", "disable", "preview"),
        default="status",
        nargs="?",
    )
    parser.set_defaults(func=telemetry_command)
