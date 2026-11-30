"""Configuration loading / saving for CodePal.

Runtime config lives in the user's home directory so it stays writable even
when the app is distributed as a frozen one-file executable.
"""
from __future__ import annotations

import json
import os
import sys
from pathlib import Path
from typing import Any, Dict


DEFAULT_CONFIG: Dict[str, Any] = {
    "llm": {
        # OpenAI-compatible endpoint. Defaults to DeepSeek (per assignment path).
        "base_url": "https://api.deepseek.com/v1",
        "api_key": "",
        "model": "deepseek-chat",
        "temperature": 0.3,
        "max_tokens": 2048,
    },
    # Working directory the agent operates in. Empty => current directory.
    "workspace": "",
    # MCP servers to auto-connect on startup. Each: {"name","command","args","env"}.
    "mcp_servers": [],
    # GitHub 更新插件配置。Token 只存本地，所有接口返回时脱敏。
    "github": {
        "token": "",
        "owner": "",
        "repo": "",
        "branch": "main",
        "release": False,
        "version": "",
        "exe_path": "dist/CodePal.exe",
    },
}


def config_path() -> Path:
    """Where the runtime config file is stored."""
    if os.environ.get("CODEPAL_CONFIG"):
        return Path(os.environ["CODEPAL_CONFIG"])
    appdata = os.environ.get("APPDATA") or os.path.expanduser("~")
    p = Path(appdata) / "CodePal" / "config.json"
    return p


def load_config(path: Path | None = None) -> Dict[str, Any]:
    path = path or config_path()
    cfg = json.loads(json.dumps(DEFAULT_CONFIG))  # deep copy
    if path.exists():
        try:
            with open(path, "r", encoding="utf-8") as f:
                user = json.load(f)
            _deep_update(cfg, user)
        except Exception:
            pass
    # Normalise workspace
    if not cfg.get("workspace"):
        cfg["workspace"] = os.getcwd()
    cfg["workspace"] = os.path.abspath(os.path.expanduser(cfg["workspace"]))
    # 目录被改名/移动后，旧路径会失效导致「目录不存在」。自动回退到 exe/项目所在目录，
    # 并把新路径写回配置，避免每次启动都报错。
    if not os.path.isdir(cfg["workspace"]):
        fallback = os.path.dirname(sys.executable) if getattr(sys, "frozen", False) else os.getcwd()
        cfg["workspace"] = os.path.abspath(fallback)
        try:
            save_config(cfg, path)
        except Exception:
            pass
    return cfg


def save_config(cfg: Dict[str, Any], path: Path | None = None) -> None:
    path = path or config_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        json.dump(cfg, f, ensure_ascii=False, indent=2)


def mask_config(cfg: Dict[str, Any]) -> Dict[str, Any]:
    """Return a copy safe to send to the UI (hides the API key)."""
    out = json.loads(json.dumps(cfg))
    if out.get("llm", {}).get("api_key"):
        out["llm"]["api_key"] = "********"
    gh = out.get("github")
    if isinstance(gh, dict) and gh.get("token"):
        gh["token"] = "********"
    return out


def _deep_update(base: Dict[str, Any], override: Dict[str, Any]) -> None:
    for k, v in override.items():
        if isinstance(v, dict) and isinstance(base.get(k), dict):
            _deep_update(base[k], v)
        else:
            base[k] = v
