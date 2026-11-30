"""GitHub 更新插件：通过 GitHub REST API 把工作区内容提交到仓库并可选发布 Release。

设计要点
--------
* 只依赖标准库（urllib / base64 / json / threading），与 CodePal 的零依赖原则一致。
* 不使用 `git push`：本地环境常常只允许 api.github.com 出站，而 github.com:443 不可达；
  通过 Git Data API 创建 blob/tree/commit 再更新 ref，效果等价于一次提交推送。
* 后台线程执行 + 事件轮询，避免上传 8MB 安装包时阻塞 UI。
* Token 只保存在 %APPDATA%/CodePal/config.json，所有对外接口都做脱敏。
"""
from __future__ import annotations

import base64
import json
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional

API_ROOT = "https://api.github.com"
UPLOAD_ROOT = "https://uploads.github.com"

EXCLUDE_DIRS = {
    ".git", "__pycache__", ".venv", "venv", "node_modules",
    "dist", "build", ".idea", ".vscode", ".workbuddy", "temp", "tmp",
}
EXCLUDE_SUFFIX = (".pyc", ".pyo", ".exe", ".log", ".bak", ".swp", ".DS_Store")
EXCLUDE_NAMES = {"config.json", "Thumbs.db", ".env"}
MAX_FILE_BYTES = 2_000_000


class GitHubError(Exception):
    """GitHub API 调用失败。"""


class SyncSession:
    """一次同步任务的事件流。"""

    def __init__(self, sid: str) -> None:
        self.sid = sid
        self.events: List[Dict[str, Any]] = []
        self.lock = threading.Lock()
        self.ended = False

    def log(self, message: str, kind: str = "log", **extra: Any) -> None:
        with self.lock:
            self.events.append({
                "type": kind,
                "message": message,
                "time": round(time.time(), 3),
                **extra,
            })


class GitHubPlugin:
    """可插拔的 GitHub 同步插件。

    ``config_get`` / ``config_set`` 由宿主注入，用来读写 CodePal 配置；
    ``workspace_get`` 返回当前工作区路径。
    """

    def __init__(
        self,
        config_get: Callable[[], Dict[str, Any]],
        config_set: Callable[[Dict[str, Any]], None],
        workspace_get: Callable[[], str],
    ) -> None:
        self._config_get = config_get
        self._config_set = config_set
        self._workspace_get = workspace_get
        self._sessions: Dict[str, SyncSession] = {}
        self._seq = 0

    # -- 配置 --------------------------------------------------------------
    def _gh_cfg(self) -> Dict[str, Any]:
        cfg = self._config_get()
        gh = cfg.get("github")
        if not isinstance(gh, dict):
            gh = {}
        return gh

    def status(self) -> Dict[str, Any]:
        gh = self._gh_cfg()
        token = gh.get("token", "")
        ready = bool(token and gh.get("owner") and gh.get("repo"))
        return {
            "ok": True,
            "configured": ready,
            "owner": gh.get("owner", ""),
            "repo": gh.get("repo", ""),
            "branch": gh.get("branch", "main"),
            "token_set": bool(token),
            "token_masked": "********" if token else "",
            "token_hint": token[:4] + "…" + token[-4:] if token else "",
            "release": bool(gh.get("release", False)),
            "version": gh.get("version", ""),
            "exe_path": gh.get("exe_path", "dist/CodePal.exe"),
            "workspace": self._workspace_get(),
        }

    def configure(self, data: Dict[str, Any]) -> Dict[str, Any]:
        cfg = self._config_get()
        gh = cfg.setdefault("github", {})
        for key in ("token", "owner", "repo", "branch", "release", "version", "exe_path"):
            if key not in data:
                continue
            value = data[key]
            # "********" 是脱敏回显，表示不修改原值
            if key == "token" and (value == "********" or value == ""):
                continue
            gh[key] = value
        self._config_set(cfg)
        return self.status()

    # -- 远程检查 ----------------------------------------------------------
    def check(self) -> Dict[str, Any]:
        gh = self._gh_cfg()
        if not (gh.get("token") and gh.get("owner") and gh.get("repo")):
            return {"ok": False, "error": "请先填写 Token、仓库所有者与仓库名"}
        try:
            info = self._api("GET", f"/repos/{gh['owner']}/{gh['repo']}")
            branch = gh.get("branch") or info.get("default_branch") or "main"
            ref = self._api("GET", f"/repos/{gh['owner']}/{gh['repo']}/git/ref/heads/{branch}")
            return {
                "ok": True,
                "private": info.get("private"),
                "default_branch": info.get("default_branch"),
                "branch": branch,
                "head": ref["object"]["sha"][:8],
                "full_name": info.get("full_name"),
            }
        except Exception as e:
            return {"ok": False, "error": str(e)}

    # -- API 底层 ----------------------------------------------------------
    def _api(self, method: str, path: str, payload: Optional[Dict[str, Any]] = None,
             raw: Optional[bytes] = None, content_type: str = "application/json",
             root: str = API_ROOT, timeout: int = 60) -> Dict[str, Any]:
        token = self._gh_cfg().get("token", "")
        data = raw if raw is not None else (
            json.dumps(payload).encode("utf-8") if payload is not None else None
        )
        req = urllib.request.Request(
            root + path, data=data, method=method,
            headers={
                "Authorization": f"Bearer {token}",
                "Accept": "application/vnd.github+json",
                "User-Agent": "CodePal-GitHub-Plugin",
                "Content-Type": content_type,
            },
        )
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                return json.load(resp)
        except urllib.error.HTTPError as e:
            detail = e.read().decode("utf-8", "replace")[:300]
            raise GitHubError(f"HTTP {e.code}: {detail}")
        except Exception as e:
            raise GitHubError(f"{type(e).__name__}: {e}")

    # -- 文件收集 ----------------------------------------------------------
    def _collect(self, session: SyncSession) -> List[Path]:
        root = Path(self._workspace_get()).resolve()
        files: List[Path] = []
        for path in root.rglob("*"):
            if not path.is_file():
                continue
            rel = path.relative_to(root)
            if any(part in EXCLUDE_DIRS for part in rel.parts[:-1]):
                continue
            if path.name in EXCLUDE_NAMES or path.name.endswith(EXCLUDE_SUFFIX):
                continue
            try:
                if path.stat().st_size > MAX_FILE_BYTES:
                    session.log(f"跳过超大文件：{rel}（超过 2MB）", "warn")
                    continue
                path.read_bytes()
            except Exception as e:
                session.log(f"跳过不可读文件：{rel}（{e}）", "warn")
                continue
            files.append(path)
        return sorted(files)

    # -- 同步任务 ----------------------------------------------------------
    def start(self, message: str, release: bool = False, version: str = "") -> Dict[str, Any]:
        self._seq += 1
        sid = f"gh{self._seq}"
        session = SyncSession(sid)
        self._sessions[sid] = session
        session.log("开始同步到 GitHub…", "log")
        threading.Thread(
            target=self._run, args=(session, message, release, version), daemon=True
        ).start()
        return {"ok": True, "session": sid}

    def events(self, sid: str, after: int = -1) -> Dict[str, Any]:
        session = self._sessions.get(sid)
        if not session:
            return {"ok": False, "error": "未知的同步会话"}
        with session.lock:
            return {
                "ok": True,
                "events": session.events[after + 1:],
                "ended": session.ended,
                "cursor": len(session.events) - 1,
            }

    def _run(self, session: SyncSession, message: str, release: bool, version: str) -> None:
        gh = self._gh_cfg()
        owner, repo = gh.get("owner", ""), gh.get("repo", "")
        branch = gh.get("branch") or "main"
        base = f"/repos/{owner}/{repo}"
        try:
            if not (gh.get("token") and owner and repo):
                raise GitHubError("配置不完整：需要 Token / owner / repo")

            session.log(f"连接 {owner}/{repo}（分支 {branch}）…")
            ref = self._api("GET", base + f"/git/ref/heads/{branch}")
            head_sha = ref["object"]["sha"]
            head_commit = self._api("GET", base + f"/git/commits/{head_sha}")
            tree_sha = head_commit["tree"]["sha"]
            session.log(f"远程 HEAD：{head_sha[:8]}", "log", sha=head_sha[:8])

            root = Path(self._workspace_get()).resolve()
            files = self._collect(session)
            if not files:
                raise GitHubError("工作区没有可提交的文件")
            session.log(f"收集到 {len(files)} 个文件，准备上传…")

            tree_entries: List[Dict[str, Any]] = []
            for idx, path in enumerate(files, 1):
                rel = path.relative_to(root).as_posix()
                content = path.read_bytes()
                blob = self._api("POST", base + "/git/blobs", {
                    "content": base64.b64encode(content).decode("ascii"),
                    "encoding": "base64",
                })
                tree_entries.append({
                    "path": rel, "mode": "100644", "type": "blob", "sha": blob["sha"],
                })
                if idx % 10 == 0 or idx == len(files):
                    session.log(f"已处理 {idx}/{len(files)} 个文件")

            session.log("创建树对象…")
            tree = self._api("POST", base + "/git/trees", {
                "base_tree": tree_sha, "tree": tree_entries,
            })
            session.log("创建提交…")
            new_commit = self._api("POST", base + "/git/commits", {
                "message": message or "chore: 从 CodePal 更新代码",
                "tree": tree["sha"],
                "parents": [head_sha],
            })
            commit_sha = new_commit["sha"]
            self._api("PATCH", base + f"/git/refs/heads/{branch}", {
                "sha": commit_sha, "force": False,
            })
            session.log(f"分支已更新：{commit_sha[:8]}", "ok", sha=commit_sha[:8])

            if release:
                tag = version or gh.get("version") or ""
                if not tag:
                    raise GitHubError("发布模式需要填写版本号，例如 v1.0.3")
                session.log(f"创建标签 {tag} 并发布…")
                try:
                    self._api("POST", base + "/git/refs", {
                        "ref": f"refs/tags/{tag}", "sha": commit_sha,
                    })
                except GitHubError as e:
                    if "already exists" not in str(e):
                        raise
                    session.log(f"标签 {tag} 已存在，将更新对应 Release", "warn")

                body = (
                    "由 CodePal GitHub 更新插件自动发布。\n\n"
                    f"- 源码提交：`{commit_sha[:8]}`\n"
                    "- 单文件可执行程序 CodePal.exe，双击即用，无需安装 Python。"
                )
                try:
                    rel = self._api("GET", base + f"/releases/tags/{tag}")
                    rel = self._api("PATCH", base + f"/releases/{rel['id']}", {"body": body})
                except GitHubError:
                    rel = self._api("POST", base + "/releases", {
                        "tag_name": tag, "name": tag, "body": body,
                        "draft": False, "prerelease": False,
                    })
                session.log(f"Release {tag} 已就绪", "ok")

                exe_rel = gh.get("exe_path") or "dist/CodePal.exe"
                exe = Path(exe_rel)
                if not exe.is_absolute():
                    # 优先工作区内，其次项目根目录（插件模块的上级）
                    candidate = root / exe
                    if not candidate.exists():
                        candidate = Path(__file__).resolve().parent.parent / exe
                    exe = candidate
                if not exe.is_file():
                    raise GitHubError(f"找不到安装包：{exe}（发布模式需要 exe）")
                for asset in rel.get("assets", []):
                    if asset["name"] == exe.name:
                        self._api("DELETE", base + f"/releases/assets/{asset['id']}")
                session.log(f"上传安装包 {exe.name}（{exe.stat().st_size} 字节）…")
                # GitHub 资产上传要求 multipart/form-data；裸 octet-stream 会被
                # 拒绝并返回 400 Multipart form data required。
                boundary = "----CodePalUploadBoundary"
                head = (
                    f"--{boundary}\r\n"
                    f'Content-Disposition: form-data; name="file"; filename="{exe.name}"\r\n'
                    "Content-Type: application/octet-stream\r\n\r\n"
                ).encode("utf-8")
                tail = f"\r\n--{boundary}--\r\n".encode("utf-8")
                asset = self._api(
                    "POST", f"/releases/{rel['id']}/assets?name={exe.name}",
                    raw=head + exe.read_bytes() + tail,
                    content_type=f"multipart/form-data; boundary={boundary}",
                    root=UPLOAD_ROOT, timeout=300,
                )
                session.log(f"安装包已上传：{asset['browser_download_url']}", "ok")

            session.log("全部完成。", "done", sha=commit_sha[:8])
        except Exception as e:
            session.log(f"失败：{e}", "error")
            session.log("同步中断。", "done")
        finally:
            with session.lock:
                session.ended = True
