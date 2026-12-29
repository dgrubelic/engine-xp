"""A stand-in for `hermes acp` that opens and closes chats like Hermes 1.1.0.

Answers `initialize`, `session/new` (ids `new-1`, `new-2`, ...), `session/load` and
`session/close` (Hermes answers `{}`: acp_adapter/gateway_server.py `close_session`). Every
start appends a line to `<state>/starts`; the params of every `session/close` go to
`<state>/close.jsonl`.

Usage: fake_acp_close.py <state dir> [-p <profile> acp]
"""
import json
import os
import sys

state = sys.argv[1]
with open(os.path.join(state, "starts"), "a", encoding="utf-8") as f:
    f.write("start\n")
created = 0

for line in sys.stdin:
    msg = json.loads(line)
    method, params = msg.get("method"), msg.get("params") or {}
    if method == "initialize":
        result = {"agentCapabilities": {"loadSession": True, "sessionCapabilities": {"close": {}}}}
    elif method == "session/new":
        created += 1
        # `models` as Hermes 1.1.0 sends it (live, engine-xp #62; acp_adapter/model_catalog.py).
        result = {"sessionId": f"new-{created}", "models": {
            "availableModels": [
                {"modelId": "custom:mock-a1", "name": "Custom endpoint · mock-a1",
                 "description": "Provider: Custom endpoint • current"},
                {"modelId": "custom:mockb:mock-b1", "name": "mock-b1", "description": "Provider: Mock B"},
            ],
            "currentModelId": "custom:mock-a1",
        }}
    elif method == "session/load":
        result = {}
    elif method == "session/close":
        with open(os.path.join(state, "close.jsonl"), "a", encoding="utf-8") as f:
            f.write(json.dumps(params) + "\n")
        result = {}
    else:
        continue
    sys.stdout.write(json.dumps({"jsonrpc": "2.0", "id": msg["id"], "result": result}) + "\n")
    sys.stdout.flush()
