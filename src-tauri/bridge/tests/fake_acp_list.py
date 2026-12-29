"""A stand-in for `hermes acp` that pages `session/list` like Hermes 1.1.0.

Hermes (acp_adapter/gateway_server.py) answers at most 50 rows; when there are more it sets
`nextCursor` to the last row's session id and starts the next page after the row with the id
given as `cursor`. This fake holds 60 chats (`s00`..`s59`), answers `initialize` and
`session/list` that way, and appends the params of every `session/list` to `<state>/list.jsonl`.

Usage: fake_acp_list.py <state dir> [-p <profile> acp]
"""
import json
import os
import sys

state = sys.argv[1]
rows = [{"sessionId": f"s{i:02d}", "cwd": "/tmp/xp17test"} for i in range(60)]

for line in sys.stdin:
    msg = json.loads(line)
    method, params = msg.get("method"), msg.get("params") or {}
    if method == "initialize":
        result = {"agentCapabilities": {"loadSession": True}}
    elif method == "session/list":
        with open(os.path.join(state, "list.jsonl"), "a", encoding="utf-8") as f:
            f.write(json.dumps(params) + "\n")
        rest = rows
        cursor = params.get("cursor")
        if cursor is not None:
            ids = [r["sessionId"] for r in rows]
            rest = rows[ids.index(cursor) + 1:] if cursor in ids else []
        page = rest[:50]
        result = {"sessions": page, "nextCursor": page[-1]["sessionId"] if len(rest) > 50 else None}
    else:
        continue
    sys.stdout.write(json.dumps({"jsonrpc": "2.0", "id": msg["id"], "result": result}) + "\n")
    sys.stdout.flush()
