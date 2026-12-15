"""Launch the compiled Node control plane shipped in the Python package."""

import argparse
import os
import re
import shutil
import signal
import socket
import subprocess
import sys
import time
import webbrowser
from pathlib import Path


DEFAULT_PORT = 2951


def _bundle_entrypoint() -> Path:
    root = Path(__file__).resolve().parents[1] / "_ui"
    entrypoint = root / "server" / "index.mjs"
    if not entrypoint.is_file() or not (root / "public").is_dir():
        raise SystemExit(
            "The compiled UI is missing. Install a released webuse package, or "
            "run `uv build` from a source checkout with Node.js 22.19+ and npm. "
            "For UI development, run `npm run dev` in ui/."
        )
    return entrypoint


def _node_command() -> str:
    command = shutil.which("node")
    if not command:
        raise SystemExit(
            "webuse serve requires Node.js 22.19+ on PATH. npm is not required to run the packaged UI."
        )
    try:
        result = subprocess.run(
            [command, "--version"], capture_output=True, text=True, check=True
        )
    except (OSError, subprocess.CalledProcessError) as error:
        raise SystemExit(f"Could not run Node.js: {error}") from error
    version = re.fullmatch(r"v?(\d+)\.(\d+)\.(\d+)", result.stdout.strip())
    if version is None or tuple(map(int, version.groups())) < (22, 19, 0):
        raise SystemExit(
            f"webuse serve requires Node.js 22.19+; found {result.stdout.strip()!r}."
        )
    return command


def _port(value: str) -> int:
    try:
        port = int(value)
    except ValueError as error:
        raise argparse.ArgumentTypeError("port must be an integer") from error
    if not 1 <= port <= 65535:
        raise argparse.ArgumentTypeError("port must be between 1 and 65535")
    return port


def _url(host: str, port: int) -> tuple[str, str]:
    connect_host = {"0.0.0.0": "127.0.0.1", "::": "::1"}.get(host, host)
    url_host = f"[{connect_host}]" if ":" in connect_host else connect_host
    return connect_host, f"http://{url_host}:{port}/"


def _ensure_port_available(host: str, port: int) -> None:
    try:
        addresses = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
        for family, kind, protocol, _, address in addresses:
            with socket.socket(family, kind, protocol) as probe:
                probe.bind(address)
    except OSError as error:
        raise SystemExit(
            f"Cannot listen on {host}:{port}: {error}. Choose another --port or --host."
        ) from error


def _wait_ready(process: subprocess.Popen, host: str, port: int) -> None:
    deadline = time.monotonic() + 30
    while time.monotonic() < deadline:
        if process.poll() is not None:
            raise SystemExit(
                f"The UI server exited during startup (status {process.returncode})."
            )
        try:
            with socket.create_connection((host, port), timeout=0.2):
                return
        except OSError:
            time.sleep(0.1)
    raise SystemExit(
        "The UI server did not start within 30 seconds. See the server output above."
    )


def _stop(process: subprocess.Popen, signum: int = signal.SIGTERM) -> None:
    if process.poll() is not None:
        return
    # Node forwards the signal to its separately grouped crawler workers and
    # awaits their cleanup. This group contains the server, not those workers.
    try:
        if os.name == "posix":
            os.killpg(process.pid, signum)
        else:
            process.terminate()
        process.wait(timeout=5)
    except ProcessLookupError:
        pass
    except subprocess.TimeoutExpired:
        if os.name == "posix":
            os.killpg(process.pid, signal.SIGKILL)
        else:
            process.kill()
        process.wait()


def serve_command(args: argparse.Namespace) -> int:
    entrypoint = _bundle_entrypoint()
    node = _node_command()
    host = args.host
    port = args.port
    _ensure_port_available(host, port)
    directory = Path(args.data_dir).expanduser().resolve()
    directory.mkdir(parents=True, exist_ok=True)
    env = dict(os.environ)
    from .. import __version__

    env["WEBUSE_VERSION"] = __version__
    env.update(HOST=host, PORT=str(port), NITRO_HOST=host, NITRO_PORT=str(port))
    env.setdefault("WEBUSE_PYTHON_COMMAND", sys.executable)
    if env.get("WEBUSE_CONFIG_PATH"):
        env["WEBUSE_CONFIG_PATH"] = str(
            Path(env["WEBUSE_CONFIG_PATH"]).expanduser().resolve()
        )
    # Resolve an old override only for the server's one-time state migration.
    if env.get("WEBUSE_WORK_DIR"):
        env["WEBUSE_WORK_DIR"] = str(
            Path(env["WEBUSE_WORK_DIR"]).expanduser().resolve()
        )
    for name, default in (
        ("WEBUSE_DB_PATH", directory / "webuse.db"),
        ("WEBUSE_WORKSPACE_DIR", Path.home() / "webuse-projects"),
    ):
        env[name] = str(Path(env.get(name) or default).expanduser().resolve())
    connect_host, url = _url(host, port)
    try:
        process = subprocess.Popen(
            [node, str(entrypoint)],
            cwd=directory,
            env=env,
            start_new_session=os.name == "posix",
        )
    except OSError as error:
        raise SystemExit(f"Could not start the UI server: {error}") from error

    stop_signal = signal.SIGTERM

    def terminate(signum, _frame):
        nonlocal stop_signal
        stop_signal = signum
        raise SystemExit(128 + signum)

    previous_term = signal.signal(signal.SIGTERM, terminate)
    try:
        _wait_ready(process, connect_host, port)
        print(
            f"Webuse UI: {url}\nData directory: {directory}\nPress Ctrl+C to stop.",
            flush=True,
        )
        if not args.no_open:
            try:
                webbrowser.open(url)
            except webbrowser.Error:
                print(
                    f"Could not open a browser. Open {url} manually.", file=sys.stderr
                )
        return process.wait()
    except KeyboardInterrupt:
        stop_signal = signal.SIGINT
        return 0
    finally:
        try:
            _stop(process, stop_signal)
        finally:
            signal.signal(signal.SIGTERM, previous_term)


def register(subparsers: argparse._SubParsersAction) -> None:
    description = "Start the local service: UI, Webuse Agent, scheduler, and crawler process management"
    parser = subparsers.add_parser("serve", help=description, description=description)
    parser.add_argument(
        "--host", default="127.0.0.1", help="Bind address (default: 127.0.0.1)"
    )
    parser.add_argument(
        "--port", type=_port, default=DEFAULT_PORT, help="Listen port (default: 2951)"
    )
    parser.add_argument("--no-open", action="store_true", help="Do not open a browser")
    parser.add_argument(
        "--data-dir",
        default=os.environ.get("WEBUSE_UI_DATA_DIR") or str(Path.home() / ".webuse"),
        help="Writable data directory (default: ~/.webuse, or WEBUSE_UI_DATA_DIR)",
    )
    parser.set_defaults(func=serve_command)
