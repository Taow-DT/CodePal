"""Local stdio MCP server for small text statistics."""
import json
import re
import sys

TOOL = {
    "name": "text_stats",
    "description": "统计给定文本的字符数、行数、空白分隔词数和汉字数。无需网络。",
    "inputSchema": {"type": "object", "properties": {"text": {"type": "string"}},
                    "required": ["text"]},
}


def handle(method, params):
    if method == "initialize":
        return {"protocolVersion": "2024-11-05", "capabilities": {"tools": {}},
                "serverInfo": {"name": "codepal-text", "version": "1"}}
    if method == "ping":
        return {}
    if method == "tools/list":
        return {"tools": [TOOL]}
    if method == "tools/call":
        arguments = params.get("arguments", {})
        text = arguments.get("text") if isinstance(arguments, dict) else None
        if params.get("name") != TOOL["name"] or not isinstance(text, str):
            return {"isError": True, "content": [{"type": "text", "text": "Expected text_stats with a text string"}]}
        stats = {"characters": len(text), "lines": len(text.splitlines()), "words": len(text.split()),
                 "han_characters": len(re.findall(r"[\u3400-\u4dbf\u4e00-\u9fff]", text))}
        return {"content": [{"type": "text", "text": json.dumps(stats)}]}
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
