import os
import subprocess
import sys
import time
import traceback
import urllib.request
from pathlib import Path

import psutil


PYTHON = r"C:\Users\Jemo ren\AppData\Local\Programs\Python\Python312\python.exe"
PROJECT_DIR = r"G:\jemma-projects\annotator"
PORT = 8000
URL = f"http://localhost:{PORT}"
ERROR_LOG = Path.home() / "Desktop" / "annotator-error.log"
EDGE_USER_DATA_DIR = str(Path(PROJECT_DIR) / "data" / "edge-profile")


def log_error(message: str) -> None:
    ERROR_LOG.write_text(message, encoding="utf-8")


def find_edge() -> str:
    candidates = [
        r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
        str(Path(os.environ.get("LOCALAPPDATA", "")) / "Microsoft" / "Edge" / "Application" / "msedge.exe"),
    ]
    for candidate in candidates:
        if candidate and Path(candidate).exists():
            return candidate
    raise FileNotFoundError("Microsoft Edge executable was not found.")


def kill_port(port: int) -> None:
    for conn in psutil.net_connections(kind="inet"):
        if conn.laddr and conn.laddr.port == port and conn.pid:
            try:
                proc = psutil.Process(conn.pid)
                proc.terminate()
                try:
                    proc.wait(timeout=3)
                except psutil.TimeoutExpired:
                    proc.kill()
            except (psutil.NoSuchProcess, psutil.AccessDenied):
                continue


def wait_for_server() -> None:
    for _ in range(20):
        try:
            with urllib.request.urlopen(URL, timeout=1) as response:
                if response.status == 200:
                    return
        except Exception:
            time.sleep(0.5)
    raise TimeoutError(f"Server did not start within 10 seconds: {URL}")


def terminate_process_tree(proc: subprocess.Popen) -> None:
    try:
        parent = psutil.Process(proc.pid)
        children = parent.children(recursive=True)
        for child in children:
            child.terminate()
        parent.terminate()
        _, alive = psutil.wait_procs(children + [parent], timeout=5)
        for item in alive:
            item.kill()
    except psutil.NoSuchProcess:
        return


def launch() -> None:
    edge_path = find_edge()
    kill_port(PORT)

    creationflags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    uvicorn_proc = subprocess.Popen(
        [
            PYTHON,
            "-m",
            "uvicorn",
            "main:app",
            "--host",
            "127.0.0.1",
            "--port",
            str(PORT),
        ],
        cwd=PROJECT_DIR,
        creationflags=creationflags,
    )

    try:
        wait_for_server()
        edge_proc = subprocess.Popen(
            [
                edge_path,
                f"--app={URL}",
                "--profile-directory=Default",
                f"--user-data-dir={EDGE_USER_DATA_DIR}",
            ],
            creationflags=creationflags,
        )

        while edge_proc.poll() is None:
            time.sleep(1)
    finally:
        terminate_process_tree(uvicorn_proc)


if __name__ == "__main__":
    try:
        launch()
    except Exception:
        log_error(traceback.format_exc())
        sys.exit(1)
