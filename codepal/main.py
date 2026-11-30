"""CodePal entry point: build the app, start the local server, open the UI."""
from __future__ import annotations

import os
import sys
import logging
import threading
import webbrowser
from pathlib import Path

from .server import CodePalApp, make_server


def _setup_logging() -> None:
    if getattr(sys, "frozen", False):
        log_dir = Path(os.environ.get("TEMP", os.path.expanduser("~"))) / "CodePal"
        log_dir.mkdir(parents=True, exist_ok=True)
        logging.basicConfig(
            filename=log_dir / "codepal.log",
            level=logging.INFO,
            format="%(asctime)s %(levelname)s %(message)s",
        )
        # Mirror unexpected tracebacks to the log file.
        sys.stdout = open(log_dir / "stdout.log", "a", encoding="utf-8")
        sys.stderr = open(log_dir / "stderr.log", "a", encoding="utf-8")


def _persist_url(url: str) -> None:
    """Drop a clickable shortcut + a plain-text fallback so the user can always
    reach the UI even if the browser fails to auto-open."""
    try:
        tmp = Path(os.environ.get("TEMP", os.path.expanduser("~"))) / "CodePal"
        tmp.mkdir(parents=True, exist_ok=True)
        (tmp / "last_url.txt").write_text(url, encoding="utf-8")
    except Exception:
        pass
    # Desktop .url shortcut (best-effort; may be blocked by OneDrive redirect).
    try:
        desktop = Path(os.path.expandvars("%USERPROFILE%")) / "Desktop"
        if not desktop.exists():
            desktop = Path.home() / "Desktop"
        if desktop.exists():
            shortcut = desktop / "CodePal 访问地址.url"
            shortcut.write_text(
                "[InternetShortcut]\nURL=" + url + "\n", encoding="utf-8"
            )
    except Exception:
        pass


def _open_browser(url: str) -> bool:
    """Open the URL as reliably as possible; returns True on a successful call.

    On Windows we prefer os.startfile (ShellExecute) which is the most reliable
    way to launch the default http handler from a frozen, console-less process.
    """
    # Retry a few times — the server is already listening, but the default
    # browser may take a moment on first launch.
    for _ in range(3):
        try:
            if sys.platform.startswith("win"):
                os.startfile(url)  # type: ignore[attr-defined]
                return True
        except Exception:
            pass
        try:
            if webbrowser.open(url, new=2):
                return True
        except Exception:
            pass
        threading.Event().wait(1.0)
    return False


def _show_fatal(message: str) -> None:
    """Surface a fatal error to the user even from a --noconsole EXE."""
    try:
        if sys.platform.startswith("win"):
            import ctypes

            ctypes.windll.user32.MessageBoxW(0, message, "CodePal", 0x10)  # MB_ICONERROR
    except Exception:
        pass
    logging.error("FATAL: %s", message)


def _handoff_existing_instance(port: int = 8731) -> None:
    """Keep a single server: ask any older instance to exit, then take over the port.

    Without this, every double-click spawns a new process that falls back to a
    random port while the browser keeps the stale page on the fixed port — the
    reason UI fixes appeared to have no effect.
    """
    import subprocess
    import time as _time
    import urllib.error  # noqa: F401
    import urllib.request

    base = f"http://127.0.0.1:{port}"

    def alive() -> bool:
        try:
            with urllib.request.urlopen(base + "/api/config", timeout=0.6) as r:
                r.read(1)
            return True
        except Exception:
            return False

    if not alive():
        return
    logging.info("Existing CodePal on port %d detected; asking it to exit", port)
    # New versions expose /api/exit — ask repeatedly in case several are stacked.
    for _ in range(15):
        try:
            req = urllib.request.Request(
                base + "/api/exit",
                data=b"{}",
                headers={"Content-Type": "application/json"},
                method="POST",
            )
            with urllib.request.urlopen(req, timeout=1.0) as r:
                r.read(1)
        except Exception:
            pass
        if not alive():
            break
        _time.sleep(0.25)
    # Fallback for old builds without /api/exit: force-stop other CodePal.exe.
    if alive():
        try:
            ps = (
                "$me=%d; $pp=%d; Get-CimInstance Win32_Process -Filter "
                "\"Name='CodePal.exe'\" | Where-Object { $_.ProcessId -ne $me "
                "-and $_.ProcessId -ne $pp } | ForEach-Object { "
                "Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }"
            ) % (os.getpid(), os.getppid())
            subprocess.run(
                ["powershell", "-NoProfile", "-NonInteractive", "-Command", ps],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
                timeout=15,
            )
        except Exception as e:
            logging.warning("force-stop of old instances failed: %s", e)
        for _ in range(12):
            if not alive():
                break
            _time.sleep(0.25)


def main() -> None:
    try:
        _setup_logging()
        _handoff_existing_instance(8731)
        app = CodePalApp()
        # Fixed, memorable port with a fallback to a random one if busy.
        server = make_server(app, "127.0.0.1", 8731)
        try:
            port = server.server_address[1]
        except Exception:
            server = make_server(app, "127.0.0.1", 0)
            port = server.server_address[1]
        url = f"http://127.0.0.1:{port}"
        print(f"CodePal 已启动 -> {url}")
        print(f"工作区: {app.config['workspace']}")
        logging.info("CodePal started on %s (workspace=%s)", url, app.config["workspace"])
        _persist_url(url)

        # Open the browser shortly after startup (retry handled inside).
        threading.Timer(1.2, lambda: _open_browser(url)).start()

        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
        finally:
            app.mcp.disconnect_all()
            server.server_close()
    except Exception as e:  # never die silently in a --noconsole build
        _show_fatal(f"CodePal 启动失败：\n{e}\n\n日志位于 %TEMP%\\CodePal\\codepal.log")
        raise


if __name__ == "__main__":
    main()
