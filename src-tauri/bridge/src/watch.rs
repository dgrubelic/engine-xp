//! "Agent finished" for board tasks (#31): one long-running `hermes kanban --board <slug>
//! watch` per connection, on the CURRENT board (#128: named explicitly, so a `boards switch` in
//! Hermes never tags new-board events with the old board; the UI restarts it on the new slug),
//! started through [`start_hermes`] (the same single spawn site as every other Hermes call).
//! Each event line Hermes prints is handed on; what the task did is then read with `kanban
//! runs --json` (see `calls`), never from Hermes's files.
//!
//! Hermes 1.1.0 prints one line per event:
//! `[2026-12-29 07:41] t_e5a68fe0 completed          (@hamon-dev) {'summary': '...'}`
//! (time, task id, event kind, `@assignee` or `@-`, then the payload as Python text). Only the
//! first three fields are read. Fragile by nature: a line we cannot read is handed on as is.

use crate::calls::{valid_board_slug, valid_task_id};
use crate::hermes::{start_hermes, HermesError};
use serde::Serialize;
use std::io::{BufRead, BufReader, Read};
use std::path::Path;
use std::process::Child;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::thread;
use std::time::Duration;

/// The event kinds that mean "the agent stopped working on this task".
pub const KINDS: &str = "completed,blocked,gave_up,crashed,timed_out";

/// How long to wait for Hermes's stderr once the watch ended.
const STDERR_GRACE: Duration = Duration::from_secs(1);

/// What the watch reports, sent to the UI as is (`type` tag, camelCase fields).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(
    tag = "type",
    rename_all = "snake_case",
    rename_all_fields = "camelCase"
)]
pub enum WatchEvent {
    /// One task event Hermes printed. `line` is the whole line, unchanged.
    Task {
        task_id: String,
        kind: String,
        assignee: Option<String>,
        line: String,
    },
    /// A line that looks like an event but could not be read; unchanged.
    Unreadable { line: String },
    /// `hermes kanban watch` exited on its own (not stopped by us): its exit code and stderr,
    /// unchanged. Nothing restarts it; the next app start does.
    Ended {
        command: String,
        code: Option<i32>,
        stderr: String,
    },
}

/// One event line, if it has the shape above. Anything else (the "Watching kanban events"
/// header, blank lines) gives `None`.
pub fn parse_line(line: &str) -> Option<WatchEvent> {
    let rest = line.strip_prefix('[')?;
    let unreadable = || {
        Some(WatchEvent::Unreadable {
            line: line.to_string(),
        })
    };
    let Some((_, fields)) = rest.split_once("] ") else {
        return unreadable();
    };
    let mut parts = fields.split_whitespace();
    let (Some(task_id), Some(kind), Some(who)) = (parts.next(), parts.next(), parts.next()) else {
        return unreadable();
    };
    let Some(who) = who.strip_prefix("(@").and_then(|w| w.strip_suffix(')')) else {
        return unreadable();
    };
    if !valid_task_id(task_id) {
        return unreadable();
    }
    Some(WatchEvent::Task {
        task_id: task_id.to_string(),
        kind: kind.to_string(),
        assignee: (who != "-").then(|| who.to_string()),
        line: line.to_string(),
    })
}

/// A running `hermes kanban watch`. Dropping it does not stop it; call [`BoardWatch::stop`].
pub struct BoardWatch {
    board: String,
    child: Arc<Mutex<Option<Child>>>,
    stopped: Arc<AtomicBool>,
    running: Arc<AtomicBool>,
}

impl BoardWatch {
    /// Start `hermes kanban --board <board> watch --kinds <KINDS>` (the slug is checked first;
    /// a bad one never reaches argv); every event goes to `emit` (from a reader thread), and
    /// [`WatchEvent::Ended`] once if Hermes exits on its own.
    pub fn start(
        hermes: &Path,
        board: &str,
        emit: impl Fn(WatchEvent) + Send + 'static,
    ) -> Result<Self, HermesError> {
        if !valid_board_slug(board) {
            return Err(HermesError::Spawn {
                command: "hermes kanban watch".into(),
                message: format!("not a board name Hermes uses: {board:?}"),
            });
        }
        let args = ["kanban", "--board", board, "watch", "--kinds", KINDS];
        let live = start_hermes(hermes, &args)?;
        let command = live.command;
        let mut child = live.child;
        let stdout = child.stdout.take();
        let stderr = read_all(child.stderr.take());
        let child = Arc::new(Mutex::new(Some(child)));
        let stopped = Arc::new(AtomicBool::new(false));
        let running = Arc::new(AtomicBool::new(true));
        let (c, s, r) = (child.clone(), stopped.clone(), running.clone());
        thread::spawn(move || {
            if let Some(pipe) = stdout {
                for line in BufReader::new(pipe).lines() {
                    let Ok(line) = line else { break };
                    if let Some(event) = parse_line(line.trim_end()) {
                        emit(event);
                    }
                }
            }
            // End of output: Hermes exited (or was stopped). Take the child out first, so a
            // `stop` meanwhile never waits on this thread.
            let taken = c.lock().unwrap_or_else(|e| e.into_inner()).take();
            let code = taken
                .and_then(|mut ch| ch.wait().ok())
                .and_then(|st| st.code());
            r.store(false, Ordering::SeqCst);
            if !s.load(Ordering::SeqCst) {
                let stderr = stderr.recv_timeout(STDERR_GRACE).unwrap_or_default();
                emit(WatchEvent::Ended {
                    command,
                    code,
                    stderr,
                });
            }
        });
        Ok(Self {
            board: board.to_string(),
            child,
            stopped,
            running,
        })
    }

    /// The board it watches.
    pub fn board(&self) -> &str {
        &self.board
    }

    /// Still watching (Hermes has not exited).
    pub fn is_running(&self) -> bool {
        self.running.load(Ordering::SeqCst)
    }

    /// End the watch (app quit). No `Ended` event follows.
    pub fn stop(&self) {
        self.stopped.store(true, Ordering::SeqCst);
        let taken = self.child.lock().unwrap_or_else(|e| e.into_inner()).take();
        if let Some(mut child) = taken {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
}

/// A pipe read to its end on its own thread; the text arrives on the channel.
fn read_all(pipe: Option<impl Read + Send + 'static>) -> mpsc::Receiver<String> {
    let (tx, rx) = mpsc::channel();
    thread::spawn(move || {
        let mut buf = Vec::new();
        if let Some(mut pipe) = pipe {
            let _ = pipe.read_to_end(&mut buf);
        }
        let _ = tx.send(String::from_utf8_lossy(&buf).into_owned());
    });
    rx
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::hermes::test_support::{fake_hermes, tmp};
    use std::time::Instant;

    const LINE: &str =
        "[2026-12-29 07:41] t_e5a68fe0 completed          (@hamon-dev) {'summary': 'PR #53'}";

    #[test]
    fn reads_task_id_kind_and_assignee() {
        assert_eq!(
            parse_line(LINE),
            Some(WatchEvent::Task {
                task_id: "t_e5a68fe0".into(),
                kind: "completed".into(),
                assignee: Some("hamon-dev".into()),
                line: LINE.into(),
            })
        );
        let none = "[2026-12-29 07:41] t_1        gave_up            (@-)";
        assert!(matches!(
            parse_line(none),
            Some(WatchEvent::Task { assignee: None, .. })
        ));
    }

    /// Recorded from Hermes 1.1.0 (throwaway HOME, a made-up task blocked, then completed).
    #[test]
    fn reads_lines_recorded_from_hermes_1_1_0() {
        let blocked = "[2026-12-29 06:42] t_eb85f9a0 blocked            (@nobody-xp31) {'reason': 'need a decision', 'kind': None, 'recurrences': 1, 'source_status': 'ready'}";
        let done = "[2026-12-29 06:42] t_eb85f9a0 completed          (@nobody-xp31) {'result_len': 0, 'summary': 'Live check done: watch line seen.'}";
        for (line, kind) in [(blocked, "blocked"), (done, "completed")] {
            assert_eq!(
                parse_line(line),
                Some(WatchEvent::Task {
                    task_id: "t_eb85f9a0".into(),
                    kind: kind.into(),
                    assignee: Some("nobody-xp31".into()),
                    line: line.into(),
                })
            );
        }
    }

    #[test]
    fn header_is_skipped_and_odd_lines_are_handed_on_unchanged() {
        let header = "Watching kanban events (initial board 'default'). Ctrl-C to stop.";
        assert_eq!(parse_line(header), None);
        assert_eq!(parse_line(""), None);
        for odd in [
            "[2026-12-29 07:41]",
            "[2026-12-29 07:41] t_1 completed hamon-dev",
            "[2026-12-29 07:41] -h completed (@x)",
        ] {
            assert_eq!(
                parse_line(odd),
                Some(WatchEvent::Unreadable { line: odd.into() }),
                "{odd:?}"
            );
        }
    }

    fn collect(rx: &mpsc::Receiver<WatchEvent>, until_ended: bool) -> Vec<WatchEvent> {
        let mut out = Vec::new();
        while let Ok(e) = rx.recv_timeout(Duration::from_secs(5)) {
            let ended = matches!(e, WatchEvent::Ended { .. });
            out.push(e);
            if ended || (!until_ended && out.len() == 1) {
                break;
            }
        }
        out
    }

    #[test]
    fn streams_events_then_reports_hermes_exit_with_its_stderr() {
        let h = fake_hermes(
            &tmp("watch"),
            &format!(
                r#"echo "$*" >> "$0.argv"
echo "Watching kanban events (initial board 'default'). Ctrl-C to stop."
echo "{LINE}"
echo "[x] ???"
echo "kanban: board 'default' is gone" >&2
exit 3"#
            ),
        );
        let (tx, rx) = mpsc::channel();
        let watch = BoardWatch::start(&h, "site-2", move |e| {
            let _ = tx.send(e);
        })
        .unwrap();
        assert_eq!(watch.board(), "site-2");
        let events = collect(&rx, true);
        assert_eq!(events.len(), 3, "{events:?}");
        assert!(matches!(&events[0], WatchEvent::Task { task_id, .. } if task_id == "t_e5a68fe0"));
        assert!(matches!(&events[1], WatchEvent::Unreadable { line } if line == "[x] ???"));
        assert_eq!(
            events[2],
            WatchEvent::Ended {
                command: format!("hermes kanban --board site-2 watch --kinds {KINDS}"),
                code: Some(3),
                stderr: "kanban: board 'default' is gone\n".into(),
            }
        );
        assert!(!watch.is_running());
        assert_eq!(
            std::fs::read_to_string(h.with_extension("argv")).unwrap(),
            format!("kanban --board site-2 watch --kinds {KINDS}\n")
        );
    }

    #[test]
    fn a_bad_board_slug_never_starts_a_watch() {
        let h = fake_hermes(&tmp("watchbad"), "echo \"$*\" >> \"$0.argv\"");
        for bad in ["", "-h", "Default", "a b", "--all"] {
            assert!(
                matches!(
                    BoardWatch::start(&h, bad, |_| {}),
                    Err(HermesError::Spawn { .. })
                ),
                "{bad:?}"
            );
        }
        assert!(!h.with_extension("argv").exists());
    }

    #[test]
    fn stop_ends_the_watch_without_an_ended_event() {
        let h = fake_hermes(
            &tmp("watchstop"),
            &format!("echo \"{LINE}\"\nexec sleep 30"),
        );
        let (tx, rx) = mpsc::channel();
        let watch = BoardWatch::start(&h, "default", move |e| {
            let _ = tx.send(e);
        })
        .unwrap();
        assert_eq!(collect(&rx, false).len(), 1);
        assert!(watch.is_running());
        let t = Instant::now();
        watch.stop();
        assert!(t.elapsed() < Duration::from_secs(3));
        assert!(rx.recv_timeout(Duration::from_millis(500)).is_err());
        let deadline = Instant::now() + Duration::from_secs(3);
        while watch.is_running() && Instant::now() < deadline {
            thread::sleep(Duration::from_millis(20));
        }
        assert!(!watch.is_running());
    }
}
