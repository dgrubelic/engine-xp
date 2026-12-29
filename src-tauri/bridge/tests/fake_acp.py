"""A stand-in for `hermes acp` in tests: replays a recorded ACP transcript.

The transcript (`fixtures/acp-transcript.jsonl`) was recorded from a real `hermes -p xptest acp`
(Hermes 1.1.0, throwaway HOME and profile, a scripted mock model, no keys). Each line is
`{"proc": "p1"|"p2", "dir": "out"|"in", "line": <JSON-RPC text>}`: "out" = what the client sent,
"in" = what Hermes answered. Run N of this script plays process `pN`:

- "in" lines are written to stdout as recorded (response ids mapped to the client's own ids);
- for each "out" line it reads one line from stdin and checks it: same method, and for an answer
  to a permission request the same id and outcome. A mismatch exits 2 with the reason on stderr,
  so a test that sends the wrong thing (or answers on its own) fails.
- End of `p1` = the recorded crash: the process kills itself (SIGKILL), as in the recording.
- End of the last run: waits for stdin to close, then exits 0, like Hermes.
- stdin closed early: exits 0.

Everything the client sent goes to `<state>/sent<N>.jsonl`; `<state>/run<N>` holds the pid and
`<state>/exit<N>` appears on a clean exit.

Usage: fake_acp.py <transcript> <state dir> [-p <profile> acp]
"""
import json
import os
import signal
import sys

transcript, state = sys.argv[1], sys.argv[2]
n = 1 + sum(1 for f in os.listdir(state) if f.startswith("run"))
with open(os.path.join(state, f"run{n}"), "w") as f:
    f.write(str(os.getpid()))
proc = f"p{n}"
steps = [json.loads(line) for line in open(transcript, encoding="utf-8")]
mine = [s for s in steps if s["proc"] == proc]
last = max(int(s["proc"][1:]) for s in steps)
sent = open(os.path.join(state, f"sent{n}.jsonl"), "w", encoding="utf-8")
ids = {}


def fail(reason):
    sys.stderr.write(f"fake acp: {reason}\n")
    sys.stderr.flush()
    sys.exit(2)


def clean_exit():
    open(os.path.join(state, f"exit{n}"), "w").close()
    sys.exit(0)


for step in mine:
    msg = json.loads(step["line"])
    if step["dir"] == "out":
        line = sys.stdin.readline()
        if not line:
            clean_exit()
        sent.write(line)
        sent.flush()
        got = json.loads(line)
        want = msg.get("method")
        if got.get("method") != want:
            fail(f"expected {want or 'a permission answer'}, got {got.get('method') or got}")
        if want is None:
            if got.get("id") != msg.get("id") or got.get("result") != msg.get("result"):
                fail(f"expected answer {msg.get('id')} {msg.get('result')}, got {got}")
        elif "id" in msg:
            ids[msg["id"]] = got["id"]
    else:
        if "method" not in msg and "id" in msg:
            msg["id"] = ids.get(msg["id"], msg["id"])
        sys.stdout.write(json.dumps(msg, ensure_ascii=False) + "\n")
        sys.stdout.flush()

if n < last:
    sys.stderr.write("fake acp: crashing as recorded\n")
    sys.stderr.flush()
    os.kill(os.getpid(), signal.SIGKILL)
while sys.stdin.readline():
    pass
clean_exit()
