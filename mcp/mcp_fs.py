"""Local stdio MCP server for read-only workspace file inspection."""
import json
import os
import sys

WORKSPACE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

TOOLS = [
    {
        "name": "list_dir",
        "description": "列出工作区内某个目录下的条目（名称、类型、大小）。路径相对于工作区。",
        "inputSchema": {
            "type": "object",
            "properties": {"path": {"type": "string", "description": "相对路径，默认为工作区根目录"}},
        },
    },
    {
        "name": "file_info",
        "description": "返回工作区内某个文件的大小、行数和修改时间。",
        "inputSchema": {
            "type": "object",
            "properties": {"path": {"type": "string"}},
            "required": ["path"],
        },
    },
]


def _resolve(relative_path):
    """Resolve a path inside the workspace, refusing anything that escapes it."""
    target = os.path.abspath(os.path.join(WORKSPACE, relative_path or "."))
    root = os.path.abspath(WORKSPACE)
    if target != root and not target.startswith(root + os.sep):
        raise ValueError("Path escapes workspace: %s" % relative_path)
    return target


def _list_dir(arguments):
    target = _resolve(arguments.get("path", "."))
    if not os.path.isdir(target):
        raise ValueError("Not a directory: %s" % arguments.get("path"))
    entries = []
    for name in sorted(os.listdir(target)):
        full = os.path.join(target, name)
        entries.append({
            "name": name,
            "type": "dir" if os.path.isdir(full) else "file",
            "size": None if os.path.isdir(full) else os.path.getsize(full),
        })
    return {"path": arguments.get("path", "."), "count": len(entries), "entries": entries}


def _file_info(arguments):
    path = arguments.get("path")
    if not isinstance(path, str) or not path:
        raise ValueError("Expected a path string")
    target = _resolve(path)
    if not os.path.isfile(target):
        raise ValueError("Not a file: %s" % path)
    with open(target, "rb") as handle:
        lines = sum(1 for _ in handle)
    return {
        "path": path,
        "size": os.path.getsize(target),
        "lines": lines,
        "mtime": os.path.getmtime(target),
    }


HANDLERS = {"list_dir": _list_dir, "file_info": _file_info}


def handle(method, params):
    if method == "initialize":
        return {"protocolVersion": "2024-11-05", "capabilities": {"tools": {}},
                "serverInfo": {"name": "codepal-fs", "version": "1"}}
    if method == "ping":
        return {}
    if method == "tools/list":
        return {"tools": TOOLS}
    if method == "tools/call":
        name = params.get("name")
        arguments = params.get("arguments") or {}
        if name not in HANDLERS or not isinstance(arguments, dict):
            return {"isError": True,
                    "content": [{"type": "text", "text": "Unknown tool or bad arguments: %s" % name}]}
        try:
            result = HANDLERS[name](arguments)
        except (ValueError, OSError) as error:
            return {"isError": True, "content": [{"type": "text", "text": str(error)}]}
        return {"content": [{"type": "text", "text": json.dumps(result, ensure_ascii=False)}]}
    raise ValueError("Method not found")


def main():
    for line in sys.stdin:
        try:
            request = json.loads(line)
        except json.JSONDecodeError:
            continue
        if not isinstance(request, dict) or "id" not in request:
            continue
        response = {"jsonrpc": "2.0", "id": request["id"]}
        try:
            params = request.get("params") or {}
            if not isinstance(params, dict):
                raise ValueError("Invalid params")
            response["result"] = handle(request.get("method"), params)
        except ValueError as error:
            response["error"] = {"code": -32601, "message": str(error)}
        print(json.dumps(response), flush=True)


if __name__ == "__main__":
    main()
