"""A stand-in for `hermes acp` for the desktop restore (engine-xp #82).

Every line the client sends is logged to `<state>/sent.jsonl` as it came. It answers:

- `initialize`;
- `session/load` of `gone`: Hermes 1.1.0's answer for an unknown session id (measured for
  #82): JSON-RPC error -32603 "Internal error" with `{"details": "not_found"}`;
- `session/load` of `pending`: replays a user message, then asks a permission again (as Hermes
  does for a chat whose approval was still open), then answers the load;
- any other `session/load`: replays one agent message, then answers `{}`.

It never sends anything unasked except these replays, and waits for stdin to close.

Usage: fake_acp_restore.py <state dir> [-p <profile> acp]
"""
import json
import os
import sys

state = sys.argv[1]
sent = open(os.path.join(state, "sent.jsonl"), "a", encoding="utf-8")


def out(msg):
    sys.stdout.write(json.dumps(msg) + "\n")
    sys.stdout.flush()


def update(session_id, kind, text):
    out({"jsonrpc": "2.0", "method": "session/update", "params": {
        "sessionId": session_id,
        "update": {"sessionUpdate": kind, "content": {"type": "text", "text": text}},
    }})


for line in sys.stdin:
    sent.write(line)
    sent.flush()
    msg = json.loads(line)
    method, params = msg.get("method"), msg.get("params") or {}
    if method == "initialize":
        out({"jsonrpc": "2.0", "id": msg["id"], "result": {"agentCapabilities": {"loadSession": True}}})
    elif method == "session/load":
        sid = params.get("sessionId")
        if sid == "gone":
            out({"jsonrpc": "2.0", "id": msg["id"],
                 "error": {"code": -32603, "message": "Internal error", "data": {"details": "not_found"}}})
            continue
        if sid == "pending":
            update(sid, "user_message_chunk", "please edit the note")
            out({"jsonrpc": "2.0", "id": 900, "method": "session/request_permission", "params": {
                "sessionId": sid,
                "toolCall": {"toolCallId": "edit-approval-1", "title": "Approve edit: /tmp/xp82/note.txt"},
                "options": [
                    {"optionId": "allow_once", "name": "Allow once", "kind": "allow_once"},
                    {"optionId": "deny", "name": "Deny", "kind": "reject_once"},
                ],
            }})
        else:
            update(sid, "agent_message_chunk", f"history of {sid}")
        out({"jsonrpc": "2.0", "id": msg["id"], "result": {}})
