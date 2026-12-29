//! Live chat with Hermes: a minimal Agent Client Protocol client for `hermes -p <profile> acp`
//! (brought over from the route-test spike, #8).
//!
//! Transport: newline-delimited JSON-RPC 2.0 over the child's stdin/stdout (stderr = logs).
//! We offer NO client capabilities (no fs, no terminal, no elicitation form), so Hermes runs
//! its own tools and only asks us for one thing: `session/request_permission`, which is
//! surfaced as an [`Event::PermissionRequest`] with Hermes's options unchanged and answered ONLY
//! by [`AcpAgent::answer_permission`] (the user's click). Nothing is auto-answered: an
//! unanswered request stays open until Hermes itself settles it.
//!
//! [`AcpAgent`] = one open agent (profile): one `hermes acp` process at a time ([`AcpClient`]).
//! When that process crashes or exits on its own, the agent starts a new one and sends
//! `session/load` for every chat it had open; Hermes replays the history and asks a still
//! pending approval again (as a NEW request: answers to the old process's requests are refused).
//!
//! Process lifetime: no timeout on the acp process. [`AcpAgent::stop`] closes its stdin (ACP's
//! way to end the agent; Hermes 1.1.0 exits within half a second) and kills it if it is still
//! there after [`STOP_GRACE`]. If the app itself dies, the OS closes the pipe, which ends it the
//! same way. The gateway daemon that `hermes acp` may start is Hermes's own (own session,
//! `--idle-exit`, may serve other chats): we never kill it.

use crate::hermes::{start_hermes, valid_profile_name, HermesError};
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap, HashSet, VecDeque};
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::{channel, Receiver, Sender};
use std::sync::{Arc, Mutex, Weak};
use std::thread;
use std::time::{Duration, Instant};

/// How long [`AcpAgent::stop`] waits for `hermes acp` to exit after closing its stdin.
pub const STOP_GRACE: Duration = Duration::from_secs(3);
/// `initialize` can include a cold start of Hermes (and of its gateway).
const INIT_TIMEOUT: Duration = Duration::from_secs(180);
/// `session/new`, `session/list`, `session/load`.
const SESSION_TIMEOUT: Duration = Duration::from_secs(120);
/// No second automatic restart within this time after one (a crash loop fails visibly).
const RESTART_GAP: Duration = Duration::from_secs(30);
/// Lines of Hermes's stderr kept for the exit event.
const STDERR_TAIL: usize = 30;

/// What the UI is told, per agent. Session events carry Hermes's `sessionId`; chunks carry
/// Hermes's `messageId` (shown as Hermes sends them, no de-dup of our own, #13); tool events
/// carry `toolCallId`. `content` / `toolCall` / `update` are Hermes's JSON unchanged.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(
    tag = "type",
    rename_all = "snake_case",
    rename_all_fields = "camelCase"
)]
pub enum Event {
    MessageChunk {
        session_id: String,
        message_id: Option<String>,
        text: String,
    },
    ThoughtChunk {
        session_id: String,
        message_id: Option<String>,
        text: String,
    },
    /// The user's own words, replayed by `session/load`.
    UserChunk {
        session_id: String,
        message_id: Option<String>,
        text: String,
    },
    ToolCall {
        session_id: String,
        tool_call_id: String,
        title: String,
        kind: String,
        status: Option<String>,
        content: Value,
    },
    ToolCallUpdate {
        session_id: String,
        tool_call_id: String,
        title: Option<String>,
        status: Option<String>,
        content: Value,
    },
    /// Hermes asks before running something. Answer with [`AcpAgent::answer_permission`],
    /// passing back `generation` and `requestId`, and one of `options` (exactly as Hermes sent).
    PermissionRequest {
        generation: u64,
        request_id: Value,
        session_id: String,
        tool_call: Value,
        options: Vec<PermissionOption>,
    },
    /// Any other `session/update` (title, usage, commands, config, plan, ...).
    Update {
        session_id: String,
        kind: String,
        update: Value,
    },
    /// The acp process ended. Its open permission requests are void. `restarting` = a new
    /// process is being started and open chats reloaded.
    Exited {
        generation: u64,
        code: Option<i32>,
        stderr: String,
        restarting: bool,
    },
    /// A new acp process is up after a crash; `session/load` follows for each open chat.
    Restarted {
        generation: u64,
    },
    Reloaded {
        session_id: String,
    },
    ReloadFailed {
        session_id: String,
        error: HermesError,
    },
    /// The automatic restart itself failed; the next call tries again.
    RestartFailed {
        error: HermesError,
    },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct PermissionOption {
    #[serde(rename = "optionId")]
    pub id: String,
    pub name: String,
    pub kind: String,
}

type Pending = Arc<Mutex<HashMap<u64, Sender<Result<Value, Value>>>>>;
type Emit = Arc<dyn Fn(Event) + Send + Sync>;
type OnExit = Box<dyn FnOnce(Option<i32>, String) + Send>;

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

/// One `hermes -p <profile> acp` process.
pub struct AcpClient {
    generation: u64,
    command: String,
    child: Arc<Mutex<Child>>,
    /// `None` once closed by [`AcpClient::stop`].
    stdin: Arc<Mutex<Option<ChildStdin>>>,
    next_id: AtomicU64,
    pending: Pending,
    /// Open `session/request_permission` ids (as JSON text), so only real ones get an answer.
    asked: Arc<Mutex<HashSet<String>>>,
    exited: Mutex<Receiver<()>>,
}

impl AcpClient {
    /// Start `hermes -p <profile> acp` through the one spawn site. `on_exit(code, stderr tail)`
    /// runs once, after the process is gone and every waiting request has failed.
    fn start(
        hermes: &Path,
        profile: &str,
        generation: u64,
        emit: Emit,
        on_exit: OnExit,
    ) -> Result<Self, HermesError> {
        let mut live = start_hermes(hermes, &["-p", profile, "acp"])?;
        let stdin = Arc::new(Mutex::new(live.child.stdin.take()));
        let stdout = live.child.stdout.take();
        let stderr = live.child.stderr.take();
        let child = Arc::new(Mutex::new(live.child));
        let pending: Pending = Arc::default();
        let asked: Arc<Mutex<HashSet<String>>> = Arc::default();
        let tail: Arc<Mutex<VecDeque<String>>> = Arc::default();
        let (exit_tx, exited) = channel();

        let tail2 = tail.clone();
        let stderr_thread = thread::spawn(move || {
            if let Some(err) = stderr {
                for line in BufReader::new(err).lines().map_while(Result::ok) {
                    let mut t = lock(&tail2);
                    if t.len() == STDERR_TAIL {
                        t.pop_front();
                    }
                    t.push_back(line);
                }
            }
        });

        let (pending2, stdin2, asked2, child2) =
            (pending.clone(), stdin.clone(), asked.clone(), child.clone());
        thread::spawn(move || {
            if let Some(out) = stdout {
                for line in BufReader::new(out).lines() {
                    let Ok(line) = line else { break };
                    if line.trim().is_empty() {
                        continue;
                    }
                    // Fragile parsing accepted (v1 rule): a non-JSON line is skipped.
                    if let Ok(msg) = serde_json::from_str::<Value>(&line) {
                        route_incoming(msg, generation, &emit, &pending2, &stdin2, &asked2);
                    }
                }
            }
            // Output closed: fail every waiter instead of leaving it hanging.
            for (_, tx) in lock(&pending2).drain() {
                let _ = tx.send(Err(json!({"message": "hermes acp closed its output"})));
            }
            lock(&asked2).clear();
            // Reap the process (stop() kills it if it keeps running without output).
            let code = loop {
                match lock(&child2).try_wait() {
                    Ok(Some(status)) => break status.code(),
                    Ok(None) => thread::sleep(Duration::from_millis(20)),
                    Err(_) => break None,
                }
            };
            let _ = stderr_thread.join();
            let stderr = lock(&tail).iter().cloned().collect::<Vec<_>>().join("\n");
            let _ = exit_tx.send(());
            on_exit(code, stderr);
        });
        Ok(Self {
            generation,
            command: live.command,
            child,
            stdin,
            next_id: AtomicU64::new(1),
            pending,
            asked,
            exited: Mutex::new(exited),
        })
    }

    fn send(&self, msg: &Value) -> Result<(), HermesError> {
        write_line(&self.stdin, &msg.to_string()).map_err(|message| HermesError::Acp {
            command: self.command.clone(),
            message,
            output: String::new(),
        })
    }

    /// Send a request and wait for its response (`None` = wait without limit).
    pub fn request(
        &self,
        method: &str,
        params: Value,
        timeout: Option<Duration>,
    ) -> Result<Value, HermesError> {
        let id = self.next_id.fetch_add(1, Ordering::SeqCst);
        let (tx, rx) = channel();
        lock(&self.pending).insert(id, tx);
        let fail = |message: String, output: String| HermesError::Acp {
            command: method.to_string(),
            message,
            output,
        };
        if let Err(e) =
            self.send(&json!({"jsonrpc": "2.0", "id": id, "method": method, "params": params}))
        {
            lock(&self.pending).remove(&id);
            return Err(e);
        }
        let answer = match timeout {
            Some(t) => rx.recv_timeout(t).map_err(|_| {
                lock(&self.pending).remove(&id);
                fail(format!("no answer within {} s", t.as_secs()), String::new())
            })?,
            None => rx
                .recv()
                .map_err(|_| fail("hermes acp closed its output".into(), String::new()))?,
        };
        answer.map_err(|err| {
            let message = err
                .get("message")
                .and_then(Value::as_str)
                .unwrap_or("Hermes returned an error")
                .to_string();
            fail(message, err.to_string())
        })
    }

    pub fn initialize(&self) -> Result<Value, HermesError> {
        self.request(
            "initialize",
            json!({
                "protocolVersion": 1,
                "clientCapabilities": {"fs": {"readTextFile": false, "writeTextFile": false}, "terminal": false},
                "clientInfo": {"name": "engine-xp", "version": env!("CARGO_PKG_VERSION")}
            }),
            Some(INIT_TIMEOUT),
        )
    }

    pub fn session_cancel(&self, session_id: &str) -> Result<(), HermesError> {
        self.send(&json!({"jsonrpc": "2.0", "method": "session/cancel", "params": {"sessionId": session_id}}))
    }

    /// Answer an open `session/request_permission` with the option the user clicked.
    fn answer_permission(&self, request_id: &Value, option_id: &str) -> Result<(), HermesError> {
        if !lock(&self.asked).remove(&request_id.to_string()) {
            return Err(no_longer_open());
        }
        self.send(&json!({"jsonrpc": "2.0", "id": request_id,
            "result": {"outcome": {"outcome": "selected", "optionId": option_id}}}))
    }

    /// Close stdin (Hermes ends on EOF); kill after [`STOP_GRACE`]. Returns once it is gone.
    fn stop(&self) {
        lock(&self.stdin).take();
        let exited = lock(&self.exited);
        if exited.recv_timeout(STOP_GRACE).is_err() {
            let _ = lock(&self.child).kill();
            let _ = exited.recv_timeout(STOP_GRACE);
        }
    }
}

fn no_longer_open() -> HermesError {
    HermesError::Acp {
        command: "session/request_permission".into(),
        message: "This question is no longer open. If Hermes still needs an answer, it asks again."
            .into(),
        output: String::new(),
    }
}

fn write_line(stdin: &Mutex<Option<ChildStdin>>, line: &str) -> Result<(), String> {
    let mut guard = lock(stdin);
    let w = guard
        .as_mut()
        .ok_or_else(|| "hermes acp is stopped".to_string())?;
    w.write_all(line.as_bytes())
        .and_then(|_| w.write_all(b"\n"))
        .and_then(|_| w.flush())
        .map_err(|e| format!("write to hermes acp failed: {e}"))
}

fn text_of(v: &Value) -> String {
    v.pointer("/content/text")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string()
}

fn s(v: &Value, key: &str) -> String {
    v.get(key)
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string()
}

fn opt(v: &Value, key: &str) -> Option<String> {
    v.get(key).and_then(Value::as_str).map(str::to_string)
}

fn route_incoming(
    msg: Value,
    generation: u64,
    emit: &Emit,
    pending: &Pending,
    stdin: &Mutex<Option<ChildStdin>>,
    asked: &Mutex<HashSet<String>>,
) {
    let method = msg.get("method").and_then(Value::as_str);
    let id = msg.get("id").cloned();
    match (method, id) {
        // Response to one of our requests.
        (None, Some(id)) => {
            let Some(n) = id.as_u64() else { return };
            if let Some(tx) = lock(pending).remove(&n) {
                let _ = tx.send(match msg.get("error") {
                    Some(err) => Err(err.clone()),
                    None => Ok(msg.get("result").cloned().unwrap_or(Value::Null)),
                });
            }
        }
        // Agent -> client request: the only one we take.
        (Some("session/request_permission"), Some(request_id)) => {
            let p = &msg["params"];
            let options = p["options"]
                .as_array()
                .into_iter()
                .flatten()
                .map(|o| PermissionOption {
                    id: s(o, "optionId"),
                    name: s(o, "name"),
                    kind: s(o, "kind"),
                })
                .collect();
            lock(asked).insert(request_id.to_string());
            emit(Event::PermissionRequest {
                generation,
                request_id,
                session_id: s(p, "sessionId"),
                tool_call: p["toolCall"].clone(),
                options,
            });
        }
        (Some(other), Some(request_id)) => {
            // We advertised no fs/terminal/elicitation capability, so refuse anything else.
            let reply = json!({"jsonrpc": "2.0", "id": request_id,
                "error": {"code": -32601, "message": format!("{other} not supported by this client")}});
            let _ = write_line(stdin, &reply.to_string());
        }
        (Some("session/update"), None) => {
            let p = &msg["params"];
            let session_id = s(p, "sessionId");
            let u = &p["update"];
            let kind = s(u, "sessionUpdate");
            let message_id = opt(u, "messageId");
            emit(match kind.as_str() {
                "agent_message_chunk" => Event::MessageChunk {
                    session_id,
                    message_id,
                    text: text_of(u),
                },
                "agent_thought_chunk" => Event::ThoughtChunk {
                    session_id,
                    message_id,
                    text: text_of(u),
                },
                "user_message_chunk" => Event::UserChunk {
                    session_id,
                    message_id,
                    text: text_of(u),
                },
                "tool_call" => Event::ToolCall {
                    session_id,
                    tool_call_id: s(u, "toolCallId"),
                    title: s(u, "title"),
                    kind: s(u, "kind"),
                    status: opt(u, "status"),
                    content: u.get("content").cloned().unwrap_or(Value::Null),
                },
                "tool_call_update" => Event::ToolCallUpdate {
                    session_id,
                    tool_call_id: s(u, "toolCallId"),
                    title: opt(u, "title"),
                    status: opt(u, "status"),
                    content: u.get("content").cloned().unwrap_or(Value::Null),
                },
                _ => Event::Update {
                    session_id,
                    kind,
                    update: u.clone(),
                },
            });
        }
        (Some(_), None) | (None, None) => {}
    }
}

/// One open agent: its `hermes acp` process (started on first use) and the chats opened through
/// it, so they can be reloaded after a crash.
pub struct AcpAgent {
    inner: Arc<Inner>,
}

struct Inner {
    hermes: PathBuf,
    profile: String,
    emit: Emit,
    state: Mutex<State>,
}

#[derive(Default)]
struct State {
    /// Set only after `initialize` succeeded.
    client: Option<Arc<AcpClient>>,
    init: Option<Value>,
    generation: u64,
    /// Chats opened here: session id -> cwd.
    sessions: BTreeMap<String, String>,
    stopping: bool,
    last_restart: Option<Instant>,
}

impl AcpAgent {
    /// No process yet; the first call starts `hermes -p <profile> acp`.
    pub fn new(
        hermes: PathBuf,
        profile: &str,
        on_event: impl Fn(Event) + Send + Sync + 'static,
    ) -> Result<Self, HermesError> {
        if !valid_profile_name(profile) {
            return Err(HermesError::Spawn {
                command: "hermes acp".into(),
                message: format!("invalid profile name {profile:?}"),
            });
        }
        Ok(Self {
            inner: Arc::new(Inner {
                hermes,
                profile: profile.to_string(),
                emit: Arc::new(on_event),
                state: Mutex::default(),
            }),
        })
    }

    /// Start the acp process if needed; returns Hermes's `initialize` answer (capabilities,
    /// agent info, auth methods).
    pub fn open(&self) -> Result<Value, HermesError> {
        let _ = self.inner.client()?;
        Ok(lock(&self.inner.state).init.clone().unwrap_or(Value::Null))
    }

    /// `session/new` in `cwd`; returns the new chat's session id.
    pub fn new_session(&self, cwd: &str) -> Result<String, HermesError> {
        let res = self.inner.client()?.request(
            "session/new",
            json!({"cwd": cwd, "mcpServers": []}),
            Some(SESSION_TIMEOUT),
        )?;
        let id = res
            .get("sessionId")
            .and_then(Value::as_str)
            .map(str::to_string)
            .ok_or_else(|| HermesError::Parse {
                command: "session/new".into(),
                message: "no sessionId in Hermes's answer".into(),
                output: res.to_string(),
            })?;
        lock(&self.inner.state)
            .sessions
            .insert(id.clone(), cwd.into());
        Ok(id)
    }

    /// The models Hermes offers this agent (#62): `models` of a `session/new` answer
    /// (`availableModels` with `provider:model` ids, `currentModelId`), unchanged; `null` when
    /// Hermes sends none. The throwaway chat is closed at once and never reloaded; Hermes keeps
    /// it as an empty session that its `sessions list` (and so Chats) does not show (1.1.0).
    /// Only reads: applying a model is `calls::set_default_model` (a per-chat switch would be
    /// ACP `session/set_model`, not built).
    pub fn model_choices(&self, cwd: &str) -> Result<Value, HermesError> {
        let client = self.inner.client()?;
        let res = client.request(
            "session/new",
            json!({"cwd": cwd, "mcpServers": []}),
            Some(SESSION_TIMEOUT),
        )?;
        if let Some(id) = res.get("sessionId").and_then(Value::as_str) {
            // Best effort: a failed close leaves only an empty, hidden chat in Hermes.
            let _ = client.request(
                "session/close",
                json!({"sessionId": id}),
                Some(SESSION_TIMEOUT),
            );
        }
        Ok(res.get("models").cloned().unwrap_or(Value::Null))
    }

    /// `session/list` (optionally only chats in `cwd`), one page: Hermes's JSON unchanged,
    /// including its `nextCursor`. Pass that back as `cursor` for the next page.
    pub fn list_sessions(
        &self,
        cwd: Option<&str>,
        cursor: Option<&str>,
    ) -> Result<Value, HermesError> {
        let mut params = json!({});
        if let Some(cwd) = cwd {
            params["cwd"] = json!(cwd);
        }
        if let Some(cursor) = cursor {
            params["cursor"] = json!(cursor);
        }
        self.inner
            .client()?
            .request("session/list", params, Some(SESSION_TIMEOUT))
    }

    /// `session/load`: Hermes replays the chat as events, then answers (JSON unchanged).
    pub fn load_session(&self, session_id: &str, cwd: &str) -> Result<Value, HermesError> {
        let client = self.inner.client()?;
        let res = load(&client, session_id, cwd)?;
        lock(&self.inner.state)
            .sessions
            .insert(session_id.into(), cwd.into());
        Ok(res)
    }

    /// `session/prompt` with the user's text; blocks until the turn ends and returns Hermes's
    /// answer (`stopReason`, usage). The reply streams meanwhile as events.
    pub fn prompt(&self, session_id: &str, text: &str) -> Result<Value, HermesError> {
        self.inner.client()?.request(
            "session/prompt",
            json!({"sessionId": session_id, "prompt": [{"type": "text", "text": text}]}),
            None,
        )
    }

    /// `session/cancel` (the user's Stop). Open permission requests stay with the user/Hermes.
    /// Goes to the running process only: with none (not started, crashed, stopped) there is
    /// no turn to stop, so it does nothing and never starts one.
    pub fn cancel(&self, session_id: &str) -> Result<(), HermesError> {
        let client = lock(&self.inner.state).client.clone();
        match client {
            Some(c) => c.session_cancel(session_id),
            None => Ok(()),
        }
    }

    /// `session/close` (the user closed the chat's window): Hermes stops its turn in that chat
    /// and lets go of it; the transcript stays and a later `session/load` opens it again. The
    /// chat is forgotten here first, so a crash restart no longer reloads it. With no process
    /// running there is nothing open in Hermes: it only forgets the chat and never starts one.
    pub fn close_session(&self, session_id: &str) -> Result<(), HermesError> {
        let client = {
            let mut st = lock(&self.inner.state);
            st.sessions.remove(session_id);
            st.client.clone()
        };
        match client {
            Some(c) => c
                .request(
                    "session/close",
                    json!({"sessionId": session_id}),
                    Some(SESSION_TIMEOUT),
                )
                .map(|_| ()),
            None => Ok(()),
        }
    }

    /// The user's click on a permission request. Refused when that request belongs to an
    /// earlier acp process or was already answered: never sent to the wrong question.
    pub fn answer_permission(
        &self,
        generation: u64,
        request_id: &Value,
        option_id: &str,
    ) -> Result<(), HermesError> {
        let client = lock(&self.inner.state).client.clone();
        match client {
            Some(c) if c.generation == generation => c.answer_permission(request_id, option_id),
            _ => Err(no_longer_open()),
        }
    }

    /// End the acp process (closing the agent's chats, or app quit). Final: no restart follows
    /// and every later call that would start a process is refused (`acp_close` drops the
    /// agent, so the next use creates a fresh one).
    pub fn stop(&self) {
        let client = {
            let mut st = lock(&self.inner.state);
            st.stopping = true;
            st.client.take()
        };
        if let Some(c) = client {
            c.stop();
        }
    }
}

impl Drop for AcpAgent {
    fn drop(&mut self) {
        self.stop();
    }
}

fn load(client: &AcpClient, session_id: &str, cwd: &str) -> Result<Value, HermesError> {
    client.request(
        "session/load",
        json!({"sessionId": session_id, "cwd": cwd, "mcpServers": []}),
        Some(SESSION_TIMEOUT),
    )
}

impl Inner {
    /// The running client, or a new process (started + initialized). A new process after an
    /// earlier one died reloads the open chats. Once `stop` has begun it refuses: a restart
    /// or call racing a close must never leave an acp process nobody owns.
    fn client(self: &Arc<Self>) -> Result<Arc<AcpClient>, HermesError> {
        let mut st = lock(&self.state);
        if let Some(c) = &st.client {
            return Ok(c.clone());
        }
        if st.stopping {
            return Err(HermesError::Acp {
                command: "hermes acp".into(),
                message: "This agent's live chat was closed.".into(),
                output: String::new(),
            });
        }
        st.generation += 1;
        let generation = st.generation;
        let weak = Arc::downgrade(self);
        let client = Arc::new(AcpClient::start(
            &self.hermes,
            &self.profile,
            generation,
            self.emit.clone(),
            Box::new(move |code, stderr| on_exit(weak, generation, code, stderr)),
        )?);
        match client.initialize() {
            Ok(init) => st.init = Some(init),
            Err(e) => {
                drop(st);
                client.stop();
                return Err(e);
            }
        }
        st.client = Some(client.clone());
        let reload: Vec<(String, String)> = st
            .sessions
            .iter()
            .map(|(k, v)| (k.clone(), v.clone()))
            .collect();
        drop(st);
        if generation > 1 && !reload.is_empty() {
            (self.emit)(Event::Restarted { generation });
            for (session_id, cwd) in reload {
                (self.emit)(match load(&client, &session_id, &cwd) {
                    Ok(_) => Event::Reloaded { session_id },
                    Err(error) => Event::ReloadFailed { session_id, error },
                });
            }
        }
        Ok(client)
    }
}

/// Runs on the dead process's reader thread.
fn on_exit(inner: Weak<Inner>, generation: u64, code: Option<i32>, stderr: String) {
    let Some(inner) = inner.upgrade() else { return };
    let restart = {
        let mut st = lock(&inner.state);
        let was_live = st
            .client
            .as_ref()
            .is_some_and(|c| c.generation == generation);
        if was_live {
            st.client = None;
        }
        let recent = st.last_restart.is_some_and(|t| t.elapsed() < RESTART_GAP);
        let restart = was_live && !st.stopping && !recent;
        if restart {
            st.last_restart = Some(Instant::now());
        }
        restart
    };
    (inner.emit)(Event::Exited {
        generation,
        code,
        stderr,
        restarting: restart,
    });
    if restart {
        thread::spawn(move || {
            if let Err(error) = inner.client() {
                (inner.emit)(Event::RestartFailed { error });
            }
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::hermes::test_support::{fake_hermes, tmp, TmpDir};
    use std::sync::Condvar;

    const WAIT: Duration = Duration::from_secs(10);
    const CWD: &str = "/tmp/xp17test";

    /// Every event the agent emitted, with a way to wait for one.
    #[derive(Default)]
    struct Seen {
        events: Mutex<Vec<Event>>,
        changed: Condvar,
    }

    impl Seen {
        fn push(&self, e: Event) {
            lock(&self.events).push(e);
            self.changed.notify_all();
        }
        fn all(&self) -> Vec<Event> {
            lock(&self.events).clone()
        }
        /// Waits until `f` matches an event at index >= `from`; returns its index and the event.
        fn wait(&self, from: usize, f: impl Fn(&Event) -> bool) -> (usize, Event) {
            let deadline = Instant::now() + WAIT;
            let mut events = lock(&self.events);
            loop {
                if let Some(i) = (from..events.len()).find(|&i| f(&events[i])) {
                    return (i, events[i].clone());
                }
                let left = deadline.saturating_duration_since(Instant::now());
                assert!(
                    !left.is_zero(),
                    "event not seen; got {:#?}",
                    &events[from..]
                );
                events = self.changed.wait_timeout(events, left).unwrap().0;
            }
        }
    }

    /// A fake `hermes` that replays the recorded transcript (`tests/fake_acp.py`).
    fn replay(name: &str) -> (TmpDir, PathBuf, PathBuf) {
        let dir = tmp(name);
        let state = dir.join("state");
        std::fs::create_dir_all(&state).unwrap();
        let tests = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests");
        let h = fake_hermes(
            &dir.join("bin"),
            &format!(
                "exec python3 -I '{}' '{}' '{}' \"$@\"",
                tests.join("fake_acp.py").display(),
                tests.join("fixtures/acp-transcript.jsonl").display(),
                state.display()
            ),
        );
        (dir, h, state)
    }

    fn agent(h: PathBuf) -> (Arc<AcpAgent>, Arc<Seen>) {
        let seen = Arc::new(Seen::default());
        let s = seen.clone();
        let agent = AcpAgent::new(h, "xptest", move |e| s.push(e)).unwrap();
        (Arc::new(agent), seen)
    }

    fn in_background<T: Send + 'static>(
        f: impl FnOnce() -> T + Send + 'static,
    ) -> mpsc_join::Handle<T> {
        mpsc_join::spawn(f)
    }

    /// A thread whose result can be awaited with a timeout.
    mod mpsc_join {
        use super::*;
        pub struct Handle<T>(Receiver<T>);
        pub fn spawn<T: Send + 'static>(f: impl FnOnce() -> T + Send + 'static) -> Handle<T> {
            let (tx, rx) = channel();
            thread::spawn(move || {
                let _ = tx.send(f());
            });
            Handle(rx)
        }
        impl<T> Handle<T> {
            pub fn join(self) -> T {
                self.0.recv_timeout(WAIT).expect("call did not return")
            }
            pub fn still_running(&self) -> bool {
                matches!(
                    self.0.recv_timeout(Duration::from_millis(400)),
                    Err(std::sync::mpsc::RecvTimeoutError::Timeout)
                )
            }
        }
    }

    fn stop_reason(v: &Value) -> &str {
        v["stopReason"].as_str().unwrap_or_default()
    }

    fn chunks_text(events: &[Event], gen_from: usize) -> (String, HashSet<Option<String>>) {
        let mut text = String::new();
        let mut ids = HashSet::new();
        for e in &events[gen_from..] {
            if let Event::MessageChunk {
                text: t,
                message_id,
                ..
            } = e
            {
                text.push_str(t);
                ids.insert(message_id.clone());
            }
        }
        (text, ids)
    }

    /// The whole recorded session: stream, tool event, permission round-trip, cancel, list,
    /// then a crash while an approval waits, restart + `session/load`, the approval asked again.
    #[test]
    fn recorded_session_end_to_end() {
        let (_dir, h, state) = replay("e2e");
        let (agent, seen) = agent(h);

        let init = agent.open().unwrap();
        assert_eq!(init["agentCapabilities"]["loadSession"], true);
        let sid = agent.new_session(CWD).unwrap();

        // Stream: every chunk as Hermes sent it, one messageId, no de-dup or merging.
        let from = seen.all().len();
        let res = agent.prompt(&sid, "xp17-stream hi").unwrap();
        assert_eq!(stop_reason(&res), "end_turn");
        let events = seen.all();
        let (text, ids) = chunks_text(&events, from);
        assert_eq!(text, "Hello from the xp17 mock model. Streaming works. ");
        assert_eq!(ids.len(), 1);
        assert!(ids.iter().all(Option::is_some));
        let n_chunks = events[from..]
            .iter()
            .filter(|e| matches!(e, Event::MessageChunk { .. }))
            .count();
        assert_eq!(n_chunks, 8);
        assert!(events[from..].iter().any(|e| matches!(e,
            Event::Update { kind, .. } if kind == "usage_update")));

        // Tool event: tool_call then its update, by toolCallId, content as Hermes sent it.
        let from = seen.all().len();
        assert_eq!(
            stop_reason(&agent.prompt(&sid, "xp17-tool please").unwrap()),
            "end_turn"
        );
        let events = seen.all();
        assert!(events[from..].iter().any(|e| matches!(e,
            Event::ToolCall { tool_call_id, kind, title, session_id, content, .. }
                if tool_call_id == "call_t0" && kind == "execute"
                && title == "terminal: echo xp17" && session_id == &sid
                && content[0]["content"]["text"] == "$ echo xp17")));
        assert!(events[from..].iter().any(|e| matches!(e,
            Event::ToolCallUpdate { tool_call_id, status, .. }
                if tool_call_id == "call_t0" && status.as_deref() == Some("completed"))));

        // Permission: the exact options; nothing is sent until the user's click.
        let from = seen.all().len();
        let a = agent.clone();
        let s = sid.clone();
        let turn = in_background(move || a.prompt(&s, "xp17-perm please"));
        let (_, ask) = seen.wait(from, |e| matches!(e, Event::PermissionRequest { .. }));
        let Event::PermissionRequest {
            generation,
            request_id,
            options,
            tool_call,
            session_id,
        } = ask
        else {
            unreachable!()
        };
        assert_eq!(generation, 1);
        assert_eq!(session_id, sid);
        assert_eq!(tool_call["title"], "Approve edit: /tmp/xp17test/note.txt");
        assert_eq!(tool_call["content"][0]["type"], "diff");
        let opt = |id: &str, name: &str, kind: &str| PermissionOption {
            id: id.into(),
            name: name.into(),
            kind: kind.into(),
        };
        assert_eq!(
            options,
            vec![
                opt("allow_once", "Allow once", "allow_once"),
                opt("deny", "Deny", "reject_once")
            ]
        );
        assert!(turn.still_running(), "the turn went on without an answer");
        agent
            .answer_permission(generation, &request_id, "allow_once")
            .unwrap();
        assert_eq!(stop_reason(&turn.join().unwrap()), "end_turn");
        // The same question can't be answered twice.
        assert!(agent
            .answer_permission(generation, &request_id, "allow_once")
            .is_err());

        // Cancel mid-stream.
        let from = seen.all().len();
        let a = agent.clone();
        let s = sid.clone();
        let turn = in_background(move || a.prompt(&s, "xp17-slow please"));
        seen.wait(
            from,
            |e| matches!(e, Event::MessageChunk { text, .. } if text == "word2 "),
        );
        agent.cancel(&sid).unwrap();
        assert_eq!(stop_reason(&turn.join().unwrap()), "cancelled");

        let list = agent.list_sessions(Some(CWD), None).unwrap();
        assert_eq!(list["sessions"][0]["sessionId"], sid.as_str());

        // Crash while an approval waits: restart, session/load, the approval asked again.
        let from = seen.all().len();
        let a = agent.clone();
        let s = sid.clone();
        let turn = in_background(move || a.prompt(&s, "xp17-perm again"));
        let (_, old_ask) = seen.wait(from, |e| matches!(e, Event::PermissionRequest { .. }));
        let Event::PermissionRequest {
            generation: old_gen,
            request_id: old_id,
            ..
        } = old_ask
        else {
            unreachable!()
        };
        let err = turn.join().unwrap_err();
        assert!(
            matches!(&err, HermesError::Acp { message, .. }
            if message == "hermes acp closed its output"),
            "{err:?}"
        );
        let (i, exited) = seen.wait(from, |e| matches!(e, Event::Exited { .. }));
        assert!(
            matches!(exited, Event::Exited { generation: 1, code: None, restarting: true, ref stderr }
            if stderr.contains("crashing as recorded")),
            "{exited:?}"
        );
        seen.wait(i, |e| matches!(e, Event::Restarted { generation: 2 }));
        let (_, again) = seen.wait(i, |e| matches!(e, Event::PermissionRequest { .. }));
        seen.wait(
            i,
            |e| matches!(e, Event::Reloaded { session_id } if session_id == &sid),
        );
        let Event::PermissionRequest {
            generation: new_gen,
            request_id: new_id,
            tool_call,
            ..
        } = again
        else {
            unreachable!()
        };
        assert_eq!(new_gen, 2);
        assert_eq!(tool_call["title"], "Approve edit: /tmp/xp17test/note.txt");
        // The history was replayed (user turns included).
        assert!(seen.all()[i..].iter().any(|e| matches!(e,
            Event::UserChunk { text, .. } if text == "xp17-stream hi")));
        // Hermes reuses request id 0 in the new process: the old card's answer is refused,
        // even though the ids look alike.
        assert!(agent
            .answer_permission(old_gen, &old_id, "allow_once")
            .is_err());
        thread::sleep(Duration::from_millis(300));
        assert!(
            !std::fs::read_to_string(state.join("sent2.jsonl"))
                .unwrap()
                .contains("\"outcome\""),
            "an approval was answered without a click"
        );
        agent
            .answer_permission(new_gen, &new_id, "allow_once")
            .unwrap();
        seen.wait(
            i,
            |e| matches!(e, Event::MessageChunk { text, .. } if text == "\n\ndone "),
        );

        // Stop: stdin closed, Hermes exits on its own, no restart.
        let from = seen.all().len();
        agent.stop();
        assert!(
            state.join("exit2").exists(),
            "acp did not exit on stdin close"
        );
        seen.wait(from, |e| {
            matches!(
                e,
                Event::Exited {
                    generation: 2,
                    restarting: false,
                    code: Some(0),
                    ..
                }
            )
        });
        assert!(!state.join("run3").exists(), "restarted after stop");
    }

    #[test]
    fn stop_kills_an_acp_that_ignores_stdin_close() {
        let dir = tmp("stubborn");
        // Answers initialize, then ignores EOF on stdin and SIGTERM.
        let h = fake_hermes(
            &dir,
            r#"trap '' TERM
read -r line
echo '{"jsonrpc":"2.0","id":1,"result":{"agentCapabilities":{}}}'
exec 0<&-
while :; do sleep 0.1; done"#,
        );
        let (agent, seen) = agent(h);
        agent.open().unwrap();
        let t0 = Instant::now();
        agent.stop();
        assert!(t0.elapsed() < STOP_GRACE + Duration::from_secs(2));
        seen.wait(0, |e| {
            matches!(
                e,
                Event::Exited {
                    generation: 1,
                    restarting: false,
                    code: None,
                    ..
                }
            )
        });
    }

    /// Answers initialize, logs every start to `hermes.calls`, then crashes after a moment.
    fn crashing_after_init(dir: &Path) -> PathBuf {
        fake_hermes(
            dir,
            r#"echo "$@" >> "$0.calls"
read -r line
echo '{"jsonrpc":"2.0","id":1,"result":{"agentCapabilities":{}}}'
sleep 0.2
exit 1"#,
        )
    }

    fn starts(dir: &Path) -> usize {
        std::fs::read_to_string(dir.join("hermes.calls"))
            .map(|s| s.lines().count())
            .unwrap_or(0)
    }

    /// Crash, the restart is decided, then stop (acp_close / app quit) comes before the
    /// restart thread runs: the restart must be refused, no new acp started.
    #[test]
    fn stop_during_a_pending_restart_starts_no_acp() {
        let dir = tmp("pending-restart");
        let h = crashing_after_init(&dir);
        let seen = Arc::new(Seen::default());
        let (hit_tx, hit_rx) = channel::<()>();
        let (go_tx, go_rx) = channel::<()>();
        let (hit_tx, go_rx) = (Mutex::new(hit_tx), Mutex::new(go_rx));
        let s = seen.clone();
        // Holds on_exit (it emits `exited` just before spawning the restart) until released.
        let agent = AcpAgent::new(h, "xptest", move |e| {
            let hold = matches!(
                e,
                Event::Exited {
                    restarting: true,
                    ..
                }
            );
            s.push(e);
            if hold {
                let _ = lock(&hit_tx).send(());
                let _ = lock(&go_rx).recv_timeout(WAIT);
            }
        })
        .unwrap();
        agent.open().unwrap();
        hit_rx.recv_timeout(WAIT).expect("no crash restart decided");
        agent.stop();
        go_tx.send(()).unwrap();
        let (_, failed) = seen.wait(0, |e| matches!(e, Event::RestartFailed { .. }));
        assert!(
            matches!(&failed, Event::RestartFailed { error: HermesError::Acp { message, .. } }
                if message.contains("closed")),
            "{failed:?}"
        );
        thread::sleep(Duration::from_millis(300));
        assert_eq!(starts(&dir), 1, "an acp was started after stop");
        // Any later call is refused too, without starting anything.
        assert!(agent.open().is_err());
        assert!(agent.list_sessions(None, None).is_err());
        assert_eq!(starts(&dir), 1, "an acp was started after stop");
    }

    #[test]
    fn cancel_never_starts_an_acp() {
        let dir = tmp("cancel-idle");
        let h = crashing_after_init(&dir);
        let (agent, seen) = agent(h);
        // Not started yet: nothing to stop, nothing started.
        agent.cancel("s1").unwrap();
        assert_eq!(starts(&dir), 0);
        // Crashed with no process left: gen 1 dies and is restarted, gen 2 dies within
        // RESTART_GAP and is not.
        agent.open().unwrap();
        seen.wait(0, |e| {
            matches!(
                e,
                Event::Exited {
                    generation: 2,
                    restarting: false,
                    ..
                }
            )
        });
        assert_eq!(starts(&dir), 2);
        agent.cancel("s1").unwrap();
        // Stopped.
        agent.stop();
        agent.cancel("s1").unwrap();
        thread::sleep(Duration::from_millis(300));
        assert_eq!(starts(&dir), 2, "cancel started an acp");
    }

    /// Closing a chat window: `session/close` to the running acp, and the chat leaves the
    /// reload list. Before any process exists it starts none.
    #[test]
    fn close_session_tells_hermes_and_drops_the_chat_from_reloads() {
        let dir = tmp("close-session");
        let state = dir.join("state");
        std::fs::create_dir_all(&state).unwrap();
        let fake = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fake_acp_close.py");
        let h = fake_hermes(
            &dir.join("bin"),
            &format!(
                "exec python3 -I '{}' '{}' \"$@\"",
                fake.display(),
                state.display()
            ),
        );
        let (agent, _) = agent(h);
        let starts = || {
            std::fs::read_to_string(state.join("starts"))
                .map(|s| s.lines().count())
                .unwrap_or(0)
        };
        agent.close_session("never-opened").unwrap();
        assert_eq!(starts(), 0, "close started an acp");

        let a = agent.new_session(CWD).unwrap();
        agent.load_session("loaded-1", CWD).unwrap();
        agent.close_session(&a).unwrap();
        let sent: Vec<Value> = std::fs::read_to_string(state.join("close.jsonl"))
            .unwrap()
            .lines()
            .map(|l| serde_json::from_str(l).unwrap())
            .collect();
        assert_eq!(sent, vec![json!({"sessionId": a})]);
        let open: Vec<String> = lock(&agent.inner.state).sessions.keys().cloned().collect();
        assert_eq!(open, vec!["loaded-1".to_string()]);
        assert_eq!(starts(), 1);
        agent.stop();
    }

    /// Restoring the desktop (#82) reconnects each chat with `session/load` only, one after
    /// another on the agent's process: Hermes gets `initialize` and the loads, never a prompt,
    /// and an approval it asks again during a load is passed on, never answered. A chat Hermes
    /// cannot load fails alone; the next load on the same process still works.
    #[test]
    fn a_restore_sends_only_initialize_and_session_load() {
        let dir = tmp("restore");
        let state = dir.join("state");
        std::fs::create_dir_all(&state).unwrap();
        let fake = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fake_acp_restore.py");
        let h = fake_hermes(
            &dir.join("bin"),
            &format!(
                "exec python3 -I '{}' '{}' \"$@\"",
                fake.display(),
                state.display()
            ),
        );
        let (agent, seen) = agent(h);

        agent.load_session("top", CWD).unwrap();
        agent.load_session("pending", CWD).unwrap();
        let err = agent.load_session("gone", CWD).unwrap_err();
        assert!(
            matches!(&err, HermesError::Acp { command, message, output }
                if command == "session/load" && message == "Internal error"
                && output.contains("not_found")),
            "{err:?}"
        );
        agent.load_session("last", CWD).unwrap();

        // The re-asked approval reached the app as a card to show.
        let (_, ask) = seen.wait(0, |e| matches!(e, Event::PermissionRequest { .. }));
        assert!(
            matches!(&ask, Event::PermissionRequest { session_id, tool_call, .. }
                if session_id == "pending" && tool_call["toolCallId"] == "edit-approval-1"),
            "{ask:?}"
        );
        seen.wait(0, |e| {
            matches!(e, Event::MessageChunk { session_id, text, .. }
                if session_id == "last" && text == "history of last")
        });
        thread::sleep(Duration::from_millis(300));

        let sent: Vec<Value> = std::fs::read_to_string(state.join("sent.jsonl"))
            .unwrap()
            .lines()
            .map(|l| serde_json::from_str(l).unwrap())
            .collect();
        let methods: Vec<&str> = sent
            .iter()
            .map(|m| m["method"].as_str().unwrap_or("<answer>"))
            .collect();
        assert_eq!(
            methods,
            vec![
                "initialize",
                "session/load",
                "session/load",
                "session/load",
                "session/load"
            ],
            "a restore sent more than initialize + session/load"
        );
        let loaded: Vec<&str> = sent[1..]
            .iter()
            .map(|m| m["params"]["sessionId"].as_str().unwrap())
            .collect();
        assert_eq!(loaded, vec!["top", "pending", "gone", "last"]);
        // A failed chat is not kept for a crash reload; the loaded ones are.
        let open: Vec<String> = lock(&agent.inner.state).sessions.keys().cloned().collect();
        assert_eq!(open, vec!["last", "pending", "top"]);
        agent.stop();
    }

    /// Change model (#62) reads `models` of a `session/new` and closes that chat at once; it is
    /// never kept for a reload.
    #[test]
    fn model_choices_passes_hermes_models_through_and_closes_the_chat() {
        let dir = tmp("model-choices");
        let state = dir.join("state");
        std::fs::create_dir_all(&state).unwrap();
        let fake = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fake_acp_close.py");
        let h = fake_hermes(
            &dir.join("bin"),
            &format!(
                "exec python3 -I '{}' '{}' \"$@\"",
                fake.display(),
                state.display()
            ),
        );
        let (agent, _) = agent(h);
        let models = agent.model_choices(CWD).unwrap();
        assert_eq!(models["currentModelId"], "custom:mock-a1");
        assert_eq!(
            models["availableModels"][1]["modelId"],
            "custom:mockb:mock-b1"
        );
        let closed = std::fs::read_to_string(state.join("close.jsonl")).unwrap();
        assert_eq!(closed.trim(), r#"{"sessionId": "new-1"}"#);
        assert!(lock(&agent.inner.state).sessions.is_empty());
        agent.stop();
    }

    /// Hermes answers 50 rows plus `nextCursor`; it goes back unchanged as `cursor`, and we
    /// return each page as Hermes sent it (no paging or merging of our own).
    #[test]
    fn list_sessions_pages_with_hermes_cursor() {
        let dir = tmp("list-pages");
        let state = dir.join("state");
        std::fs::create_dir_all(&state).unwrap();
        let fake = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fake_acp_list.py");
        let h = fake_hermes(
            &dir.join("bin"),
            &format!(
                "exec python3 -I '{}' '{}' \"$@\"",
                fake.display(),
                state.display()
            ),
        );
        let (agent, _) = agent(h);
        let first = agent.list_sessions(Some(CWD), None).unwrap();
        assert_eq!(first["sessions"].as_array().unwrap().len(), 50);
        let cursor = first["nextCursor"].as_str().unwrap().to_string();
        assert_eq!(cursor, "s49");
        let second = agent.list_sessions(Some(CWD), Some(&cursor)).unwrap();
        assert_eq!(second["sessions"].as_array().unwrap().len(), 10);
        assert_eq!(second["sessions"][0]["sessionId"], "s50");
        assert_eq!(second["nextCursor"], Value::Null);
        let sent: Vec<Value> = std::fs::read_to_string(state.join("list.jsonl"))
            .unwrap()
            .lines()
            .map(|l| serde_json::from_str(l).unwrap())
            .collect();
        assert_eq!(
            sent,
            vec![json!({"cwd": CWD}), json!({"cwd": CWD, "cursor": "s49"})]
        );
        agent.stop();
    }

    #[test]
    fn a_start_failure_is_shown_and_not_retried_in_a_loop() {
        let dir = tmp("boom");
        let h = fake_hermes(
            &dir,
            r#"echo "$@" >> "$0.calls"; echo 'Error: no such profile' >&2; exit 3"#,
        );
        let (agent, seen) = agent(h.clone());
        let err = agent.open().unwrap_err();
        assert!(matches!(err, HermesError::Acp { .. }), "{err:?}");
        let (_, exited) = seen.wait(0, |e| matches!(e, Event::Exited { .. }));
        assert!(
            matches!(exited, Event::Exited { code: Some(3), restarting: false, ref stderr, .. }
            if stderr == "Error: no such profile"),
            "{exited:?}"
        );
        thread::sleep(Duration::from_millis(300));
        let calls = std::fs::read_to_string(dir.join("hermes.calls")).unwrap();
        assert_eq!(calls, "-p xptest acp\n", "started more than once");
    }

    #[test]
    fn requests_we_did_not_offer_are_refused() {
        let dir = tmp("refuse");
        let h = fake_hermes(
            &dir,
            r#"read -r line
echo '{"jsonrpc":"2.0","id":1,"result":{}}'
echo '{"jsonrpc":"2.0","id":7,"method":"fs/read_text_file","params":{"path":"/etc/hosts"}}'
read -r reply
printf '%s\n' "$reply" > "$0.reply"
cat > /dev/null"#,
        );
        let (agent, _) = agent(h);
        agent.open().unwrap();
        let file = dir.join("hermes.reply");
        let deadline = Instant::now() + WAIT;
        while !file.exists() && Instant::now() < deadline {
            thread::sleep(Duration::from_millis(20));
        }
        let reply: Value = serde_json::from_str(&std::fs::read_to_string(file).unwrap()).unwrap();
        assert_eq!(reply["id"], 7);
        assert_eq!(reply["error"]["code"], -32601);
    }

    #[test]
    fn invalid_profile_names_never_reach_an_argv() {
        assert!(AcpAgent::new(PathBuf::from("/nope/hermes"), "x;rm", |_| {}).is_err());
    }

    #[test]
    fn events_serialize_with_camel_case_fields() {
        let e = Event::PermissionRequest {
            generation: 2,
            request_id: json!(0),
            session_id: "s".into(),
            tool_call: json!({"title": "t"}),
            options: vec![PermissionOption {
                id: "allow_once".into(),
                name: "Allow once".into(),
                kind: "allow_once".into(),
            }],
        };
        assert_eq!(
            serde_json::to_value(e).unwrap(),
            json!({"type": "permission_request", "generation": 2, "requestId": 0, "sessionId": "s",
                "toolCall": {"title": "t"},
                "options": [{"optionId": "allow_once", "name": "Allow once", "kind": "allow_once"}]})
        );
    }
}
