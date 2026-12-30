//! Finding and running the `hermes` executable.
//!
//! [`spawn_hermes`] (one-shot calls), [`stream_hermes`] (one-shot calls whose output is read as
//! a stream) and [`start_hermes`] (long-running `hermes acp`) are the ONLY ways the app runs
//! Hermes. The only other process this crate starts is the login-shell
//! probe in [`find_hermes`] (a fixed command, no user input). All of them go through the same
//! private [`spawn_child`], so there is a single spawn site.

use serde::Serialize;
use std::ffi::OsString;
use std::io::{BufRead, BufReader, Read};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::{mpsc, Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

/// Shown when no `hermes` executable can be found.
pub const NOT_FOUND: &str = "Hermes not found. Looked in PATH, ~/.local/bin, ~/bin, \
/opt/homebrew/bin, /usr/local/bin and your login shell. Install Hermes (the installer puts it \
in ~/.local/bin), then try again.";

/// Usual install places, after `$PATH`. `~/...` entries are relative to `$HOME`.
const USUAL_DIRS: [&str; 4] = [
    "~/.local/bin",
    "~/bin",
    "/opt/homebrew/bin",
    "/usr/local/bin",
];

/// Max time for the one login-shell lookup (a slow shell rc must not freeze the app).
const SHELL_LOOKUP_TIMEOUT: Duration = Duration::from_secs(5);

/// How long to wait for the output pipes after the process ended or was killed (a grandchild
/// that keeps a pipe open must not hang the call).
const PIPE_GRACE: Duration = Duration::from_secs(1);

/// errno "Text file busy" (26 on macOS and Linux).
const ETXTBSY: i32 = 26;

/// What a finished Hermes call printed. Text is decoded lossily as UTF-8, otherwise unchanged.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Output {
    pub stdout: String,
    pub stderr: String,
}

/// Why a Hermes call failed. Sent to the UI as is (`kind` tag); `stderr` is Hermes's own text,
/// unchanged, so the UI can show what Hermes said.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum HermesError {
    /// No usable `hermes` executable for this connection.
    NotFound { message: String },
    /// The process could not be started (e.g. permission denied).
    Spawn { command: String, message: String },
    /// The call ran longer than its timeout and was killed.
    Timeout {
        command: String,
        seconds: u64,
        stderr: String,
    },
    /// Hermes exited with a non-zero status (`code` is `None` when killed by a signal).
    Exit {
        command: String,
        code: Option<i32>,
        stdout: String,
        stderr: String,
    },
    /// Hermes answered, but not in a shape we understand (e.g. the profile table changed).
    Parse {
        command: String,
        message: String,
        output: String,
    },
    /// A live chat call (`hermes acp`) failed: Hermes answered with a JSON-RPC error (its
    /// message as is, the whole error object in `output`), or the process went away.
    Acp {
        command: String,
        message: String,
        output: String,
    },
    /// A project file could not be listed or opened (#29): not inside the project, or the
    /// system's own error text. Not a Hermes call.
    File { command: String, message: String },
    /// Hermes reported success, but reading the value back shows nothing changed (#197: a
    /// `config set` the list does not reflect), or exited 0 without doing it (#200: a
    /// cancelled `skills uninstall`). `output` is what Hermes printed.
    Unchanged {
        command: String,
        message: String,
        output: String,
    },
}

impl std::fmt::Display for HermesError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::NotFound { message } => write!(f, "{message}"),
            Self::Spawn { command, message } => write!(f, "could not run {command}: {message}"),
            Self::Timeout {
                command, seconds, ..
            } => write!(f, "{command} did not finish within {seconds} s"),
            Self::Exit {
                command,
                code,
                stderr,
                ..
            } => match code {
                Some(c) => write!(f, "{command} exited with {c}: {stderr}"),
                None => write!(f, "{command} was stopped by a signal: {stderr}"),
            },
            Self::Parse {
                command, message, ..
            }
            | Self::Acp {
                command, message, ..
            }
            | Self::Unchanged {
                command, message, ..
            }
            | Self::File { command, message } => write!(f, "{command}: {message}"),
        }
    }
}

impl std::error::Error for HermesError {}

/// Run `hermes <args>` and wait for it, at most `timeout`.
///
/// - `args` go to the process as an argv array; nothing is ever passed through a shell.
/// - The caller's `HERMES_*` variables are removed, so a profile is chosen only by an explicit
///   `-p <name>` (an inherited `HERMES_HOME` would point at another profile).
/// - On timeout the process is killed and [`HermesError::Timeout`] returned.
/// - A non-zero exit gives [`HermesError::Exit`] with Hermes's stdout and stderr unchanged.
pub fn spawn_hermes(
    hermes: &Path,
    args: &[&str],
    timeout: Duration,
) -> Result<Output, HermesError> {
    spawn_hermes_columns(hermes, args, timeout, COLUMNS)
}

/// [`spawn_hermes`] with another table width than [`COLUMNS`]: `skills inspect` (#204) draws the
/// skill text inside a rich panel, and a text line longer than the panel wraps into two lines
/// that can't be told from a real line break, so that call asks for a wider panel.
pub fn spawn_hermes_columns(
    hermes: &Path,
    args: &[&str],
    timeout: Duration,
    columns: u16,
) -> Result<Output, HermesError> {
    let (status, out) = run_process(hermes, args, timeout, columns)?;
    if status.success() {
        Ok(out)
    } else {
        Err(HermesError::Exit {
            command: display_command(hermes, args),
            code: status.code(),
            stdout: out.stdout,
            stderr: out.stderr,
        })
    }
}

/// A long-running `hermes <args>` with its stdin and stdout as pipes (e.g. `hermes acp`).
/// No timeout: the caller owns the process and ends it (see `acp`). stderr is piped too.
pub struct LiveProcess {
    pub child: Child,
    /// `hermes acp` style text for messages.
    pub command: String,
}

/// Start `hermes <args>` and leave it running, with stdin, stdout and stderr piped. Same rules
/// as [`spawn_hermes`] (argv array, `HERMES_*` dropped), same single spawn site; only the
/// waiting differs: none here. Ending it is the caller's job (`acp` closes stdin, then kills).
pub fn start_hermes(hermes: &Path, args: &[&str]) -> Result<LiveProcess, HermesError> {
    let child = spawn_child(hermes, args, Run::Live)?;
    Ok(LiveProcess {
        child,
        command: display_command(hermes, args),
    })
}

/// How a child runs: a one-shot call (stdin null, waited for; its `COLUMNS`) or a live process
/// (stdin piped, e.g. `hermes acp`).
#[derive(Clone, Copy, PartialEq, Eq)]
enum Run {
    OneShot(u16),
    Live,
}

/// The table width of one-shot calls (see [`spawn_child`]).
pub const COLUMNS: u16 = 500;

/// The single process spawn of the crate: argv array, piped output, `HERMES_*` dropped,
/// `NO_COLOR` set.
///
/// One-shot calls also get `COLUMNS=500`: without a terminal, Hermes's tables (rich) are drawn
/// 80 columns wide and long cells are cut with `…` (`skills list` cut 2 of 38 bundled names,
/// #196); 500 columns cut nothing, and a table only takes the width its cells need. Live
/// processes do NOT get it: `hermes acp` runs the agents, and their terminal commands would
/// inherit it.
fn spawn_child(program: &Path, args: &[&str], run: Run) -> Result<Child, HermesError> {
    let mut cmd = Command::new(program);
    cmd.args(args)
        .stdin(match run {
            Run::OneShot(_) => Stdio::null(),
            Run::Live => Stdio::piped(),
        })
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .env("NO_COLOR", "1");
    if let Run::OneShot(columns) = run {
        cmd.env("COLUMNS", columns.to_string());
    }
    for (key, _) in std::env::vars_os() {
        if key.to_string_lossy().starts_with("HERMES_") {
            cmd.env_remove(&key);
        }
    }
    // "Text file busy" (ETXTBSY) means the file is still open for writing somewhere, e.g.
    // Hermes updating itself or, in tests, a script written a moment ago: retry briefly.
    let mut tries = 0;
    loop {
        match cmd.spawn() {
            Err(e) if e.raw_os_error() == Some(ETXTBSY) && tries < 10 => {
                tries += 1;
                thread::sleep(Duration::from_millis(50));
            }
            other => {
                return other.map_err(|e| HermesError::Spawn {
                    command: display_command(program, args),
                    message: e.to_string(),
                })
            }
        }
    }
}

/// What a [`stream_hermes`] reader could not use.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Unreadable {
    /// Not the expected format at all: Hermes's own text (e.g. an `Error: ...` line it printed
    /// on stdout), its first line only, unchanged.
    Text(String),
    /// The format is right but the shape is not. Never carries the output (it may hold
    /// transcripts).
    Shape(String),
}

/// Run `hermes <args>` like [`spawn_hermes`], but hand its stdout to `read` as a stream instead
/// of collecting it. For output too big to hold, e.g. `sessions export` (whole transcripts):
/// `read` keeps only what it needs. Whatever `read` leaves unread is drained and dropped, so
/// Hermes never blocks on a full pipe.
/// - A non-zero exit gives [`HermesError::Exit`] with Hermes's stderr unchanged; its `stdout`
///   is the reader's [`Unreadable::Text`] (Hermes prints some errors on stdout), else empty
///   (streamed output is not kept).
/// - Exit 0 with output the reader could not use gives [`HermesError::Parse`] (`output` = the
///   [`Unreadable::Text`], empty for [`Unreadable::Shape`]).
pub fn stream_hermes<T: Send + 'static>(
    hermes: &Path,
    args: &[&str],
    timeout: Duration,
    read: impl FnOnce(&mut dyn BufRead) -> Result<T, Unreadable> + Send + 'static,
) -> Result<T, HermesError> {
    let command = display_command(hermes, args);
    let mut child = spawn_child(hermes, args, Run::OneShot(COLUMNS))?;
    let (tx, rx) = mpsc::channel();
    if let Some(pipe) = child.stdout.take() {
        thread::spawn(move || {
            let mut reader = BufReader::new(pipe);
            let value = read(&mut reader);
            let _ = std::io::copy(&mut reader, &mut std::io::sink());
            let _ = tx.send(value);
        });
    }
    let stderr = read_in_background(child.stderr.take());
    let status = wait_for(&mut child, &command, timeout, &stderr)?;
    let value = rx.recv_timeout(PIPE_GRACE);
    if !status.success() {
        return Err(HermesError::Exit {
            command,
            code: status.code(),
            stdout: match value {
                Ok(Err(Unreadable::Text(text))) => text,
                _ => String::new(),
            },
            stderr: collect(&stderr),
        });
    }
    let parse = |message: String, output: String| HermesError::Parse {
        command: command.clone(),
        message,
        output,
    };
    match value {
        Ok(Ok(v)) => Ok(v),
        Ok(Err(Unreadable::Text(text))) => Err(parse("unexpected output".into(), text)),
        Ok(Err(Unreadable::Shape(message))) => Err(parse(message, String::new())),
        Err(_) => Err(parse(
            "Hermes finished, but its output did not end".into(),
            String::new(),
        )),
    }
}

/// A one-shot call: no stdin, piped output, hard timeout.
fn run_process(
    program: &Path,
    args: &[&str],
    timeout: Duration,
    columns: u16,
) -> Result<(std::process::ExitStatus, Output), HermesError> {
    let command = display_command(program, args);
    let mut child = spawn_child(program, args, Run::OneShot(columns))?;
    let stdout = read_in_background(child.stdout.take());
    let stderr = read_in_background(child.stderr.take());
    let status = wait_for(&mut child, &command, timeout, &stderr)?;
    Ok((
        status,
        Output {
            stdout: collect(&stdout),
            stderr: collect(&stderr),
        },
    ))
}

/// Wait for a one-shot child, at most `timeout`; past it the child is killed and
/// [`HermesError::Timeout`] returned (with the stderr read so far).
fn wait_for(
    child: &mut Child,
    command: &str,
    timeout: Duration,
    stderr: &Reader,
) -> Result<std::process::ExitStatus, HermesError> {
    let deadline = Instant::now() + timeout;
    loop {
        match child.try_wait() {
            Ok(Some(status)) => return Ok(status),
            Ok(None) if Instant::now() < deadline => thread::sleep(Duration::from_millis(20)),
            Ok(None) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(HermesError::Timeout {
                    command: command.to_string(),
                    seconds: timeout.as_secs(),
                    stderr: collect(stderr),
                });
            }
            Err(e) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(HermesError::Spawn {
                    command: command.to_string(),
                    message: e.to_string(),
                });
            }
        }
    }
}

/// A pipe read on its own thread: bytes so far, plus a signal at end of file.
struct Reader {
    buf: Arc<Mutex<Vec<u8>>>,
    done: mpsc::Receiver<()>,
}

fn read_in_background(pipe: Option<impl Read + Send + 'static>) -> Reader {
    let buf = Arc::new(Mutex::new(Vec::new()));
    let (tx, done) = mpsc::channel();
    if let Some(mut pipe) = pipe {
        let buf = buf.clone();
        thread::spawn(move || {
            let mut chunk = [0u8; 8192];
            while let Ok(n @ 1..) = pipe.read(&mut chunk) {
                buf.lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .extend_from_slice(&chunk[..n]);
            }
            let _ = tx.send(());
        });
    }
    Reader { buf, done }
}

/// Everything read so far, after waiting a moment for end of file (keeps partial output when
/// a grandchild still holds the pipe open).
fn collect(reader: &Reader) -> String {
    let _ = reader.done.recv_timeout(PIPE_GRACE);
    let buf = reader.buf.lock().unwrap_or_else(|e| e.into_inner());
    String::from_utf8_lossy(&buf).into_owned()
}

/// `hermes profile list` style text for messages (the program's file name, then the args).
fn display_command(program: &Path, args: &[&str]) -> String {
    let name = program
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| program.display().to_string());
    std::iter::once(name.as_str())
        .chain(args.iter().copied())
        .collect::<Vec<_>>()
        .join(" ")
}

/// Locate `hermes`. A macOS app started from Finder gets a minimal PATH
/// (`/usr/bin:/bin:/usr/sbin:/sbin`), so a bare `hermes` is not found there. Order:
/// 1. `$PATH`, 2. the usual install places (`USUAL_DIRS`), 3. one lookup in the user's login
///    shell (`$SHELL -ilc 'command -v hermes'`, fixed string, no user input, 5 s limit).
///
/// The caller stores the result as data (see `connections`); nothing looks Hermes up by name
/// at call time.
pub fn find_hermes() -> Option<PathBuf> {
    let home = std::env::var_os("HOME").map(PathBuf::from);
    search(std::env::var_os("PATH"), home.as_deref()).or_else(login_shell_lookup)
}

/// Steps 1 and 2 of `find_hermes`, with the environment passed in (testable).
fn search(path_var: Option<OsString>, home: Option<&Path>) -> Option<PathBuf> {
    let from_path = path_var
        .map(|p| std::env::split_paths(&p).collect::<Vec<_>>())
        .unwrap_or_default();
    let usual = USUAL_DIRS
        .iter()
        .filter_map(|d| match d.strip_prefix("~/") {
            Some(rest) => home.map(|h| h.join(rest)),
            None => Some(PathBuf::from(d)),
        });
    from_path
        .into_iter()
        .chain(usual)
        .map(|dir| dir.join("hermes"))
        .find(|p| is_executable(p))
}

/// Step 3: ask the user's login + interactive shell once, so PATH set in `.zprofile` or
/// `.zshrc` counts. The command string is a constant; only an absolute path that exists is used.
fn login_shell_lookup() -> Option<PathBuf> {
    let shell = std::env::var_os("SHELL")
        .map(PathBuf::from)
        .filter(|s| s.is_absolute() && is_executable(s))
        .unwrap_or_else(|| PathBuf::from("/bin/zsh"));
    let (_, out) = run_process(
        &shell,
        &["-i", "-l", "-c", "command -v hermes"],
        SHELL_LOOKUP_TIMEOUT,
        COLUMNS,
    )
    .ok()?;
    pick_shell_answer(&out.stdout)
}

/// The last line of the shell's answer that is an absolute path to an executable
/// (rc files may print other text first; an alias answer is ignored).
fn pick_shell_answer(out: &str) -> Option<PathBuf> {
    out.lines()
        .rev()
        .map(str::trim)
        .filter(|l| l.starts_with('/'))
        .map(PathBuf::from)
        .find(|p| is_executable(p))
}

/// macOS only (Unix): a regular file with an execute bit.
pub fn is_executable(path: &Path) -> bool {
    use std::os::unix::fs::PermissionsExt;
    std::fs::metadata(path).is_ok_and(|m| m.is_file() && m.permissions().mode() & 0o111 != 0)
}

/// A profile id as Hermes accepts it: lowercase letters, digits, `-` and `_`, starting with a
/// letter or digit, at most 64 chars. Checked before a name ever reaches an argv.
pub fn valid_profile_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 64
        && name.bytes().enumerate().all(|(i, b)| {
            b.is_ascii_lowercase() || b.is_ascii_digit() || (i > 0 && (b == b'-' || b == b'_'))
        })
}

#[cfg(test)]
pub(crate) mod test_support {
    use std::ops::Deref;
    use std::os::unix::fs::PermissionsExt;
    use std::path::{Path, PathBuf};

    /// A test's temp dir `temp_dir()/<prefix>-<pid>-<name>`: emptied and created on `new`, removed
    /// with everything in it when the guard is dropped, so also when the test fails (panics unwind).
    /// Keep it in a local for as long as the test uses the folder.
    pub struct TmpDir(PathBuf);

    impl TmpDir {
        pub fn new(prefix: &str, name: &str) -> Self {
            let dir = std::env::temp_dir().join(format!("{prefix}-{}-{name}", std::process::id()));
            let _ = std::fs::remove_dir_all(&dir);
            std::fs::create_dir_all(&dir).unwrap();
            TmpDir(dir)
        }

        /// Like `new`, but the guard holds the canonical path (no symlinks, e.g. macOS `/var`).
        pub fn canonical(prefix: &str, name: &str) -> Self {
            let dir = TmpDir::new(prefix, name);
            let real = std::fs::canonicalize(&dir.0).unwrap();
            // Same folder, so `dir` must not remove it: hand its path over to the new guard.
            std::mem::forget(dir);
            TmpDir(real)
        }
    }

    impl Deref for TmpDir {
        type Target = Path;
        fn deref(&self) -> &Path {
            &self.0
        }
    }

    impl AsRef<Path> for TmpDir {
        fn as_ref(&self) -> &Path {
            &self.0
        }
    }

    impl Drop for TmpDir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    /// A fresh temp dir per test name, removed when the returned guard is dropped.
    pub fn tmp(name: &str) -> TmpDir {
        TmpDir::new("hermes-bridge", name)
    }

    /// `tmp(name)` with its canonical path (no symlinks), removed when the guard is dropped.
    pub fn canonical_tmp(name: &str) -> TmpDir {
        TmpDir::canonical("hermes-bridge", name)
    }

    /// Writes an executable `hermes` shell script into `dir` (a fake Hermes for tests).
    pub fn fake_hermes(dir: &Path, script: &str) -> PathBuf {
        std::fs::create_dir_all(dir).unwrap();
        let file = dir.join("hermes");
        std::fs::write(&file, format!("#!/bin/sh\n{script}\n")).unwrap();
        std::fs::set_permissions(&file, std::fs::Permissions::from_mode(0o755)).unwrap();
        file
    }

    /// A fake Hermes in its own temp dir (`tmp(name)`); derefs to the `hermes` file's path and
    /// removes the dir when dropped.
    pub struct FakeHermes {
        file: PathBuf,
        _dir: TmpDir,
    }

    impl Deref for FakeHermes {
        type Target = Path;
        fn deref(&self) -> &Path {
            &self.file
        }
    }

    impl AsRef<Path> for FakeHermes {
        fn as_ref(&self) -> &Path {
            &self.file
        }
    }

    /// `fake_hermes_in(name, script)` that keeps the temp dir alive as long as the result.
    pub fn fake_hermes_in(name: &str, script: &str) -> FakeHermes {
        let dir = tmp(name);
        FakeHermes {
            file: fake_hermes(&dir, script),
            _dir: dir,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::test_support::{fake_hermes, fake_hermes_in, tmp};
    use super::*;
    use std::os::unix::fs::PermissionsExt;

    fn put(dir: &Path, mode: u32) -> PathBuf {
        let file = fake_hermes(dir, "");
        std::fs::set_permissions(&file, std::fs::Permissions::from_mode(mode)).unwrap();
        file
    }

    const T: Duration = Duration::from_secs(5);

    #[test]
    fn args_arrive_as_one_argv_entry_each_never_through_a_shell() {
        let h = fake_hermes_in("argv", r#"for a in "$@"; do printf '[%s]\n' "$a"; done"#);
        let out = spawn_hermes(
            &h,
            &["profile", "a b", "$(touch x); rm", "*", "--x=\"y\""],
            T,
        )
        .unwrap();
        assert_eq!(
            out.stdout,
            "[profile]\n[a b]\n[$(touch x); rm]\n[*]\n[--x=\"y\"]\n"
        );
        assert!(!h.parent().unwrap().join("x").exists());
    }

    #[test]
    fn stderr_is_passed_up_unchanged_on_success_and_failure() {
        let h = fake_hermes_in(
            "stderr",
            r#"printf 'out\n'; printf '  Error: Claude login expired ⚠\n\n' >&2; exit "$1""#,
        );
        let ok = spawn_hermes(&h, &["0"], T).unwrap();
        assert_eq!(ok.stderr, "  Error: Claude login expired ⚠\n\n");
        let err = spawn_hermes(&h, &["3"], T).unwrap_err();
        assert_eq!(
            err,
            HermesError::Exit {
                command: "hermes 3".into(),
                code: Some(3),
                stdout: "out\n".into(),
                stderr: "  Error: Claude login expired ⚠\n\n".into(),
            }
        );
    }

    #[test]
    fn a_call_past_its_timeout_is_killed() {
        let dir = tmp("timeout");
        let h = fake_hermes(&dir, r#"echo started >&2; sleep 3; touch "$0.finished""#);
        let t0 = Instant::now();
        let err = spawn_hermes(&h, &["kanban", "list"], Duration::from_millis(300)).unwrap_err();
        assert!(
            t0.elapsed() < Duration::from_millis(2500),
            "{:?}",
            t0.elapsed()
        );
        match err {
            HermesError::Timeout {
                command, stderr, ..
            } => {
                assert_eq!(command, "hermes kanban list");
                assert_eq!(stderr, "started\n");
            }
            other => panic!("{other:?}"),
        }
        thread::sleep(Duration::from_secs(4));
        assert!(
            !dir.join("hermes.finished").exists(),
            "process was not killed"
        );
    }

    #[test]
    fn streamed_output_goes_to_the_reader_not_into_a_buffer() {
        let h = fake_hermes_in("stream", r#"printf 'a\nb\n'; printf 'warn\n' >&2"#);
        let lines = stream_hermes(&h, &["sessions", "export"], T, |r| {
            Ok(r.lines().map(|l| l.unwrap()).collect::<Vec<_>>())
        })
        .unwrap();
        assert_eq!(lines, ["a", "b"]);
    }

    #[test]
    fn a_reader_that_stops_early_does_not_block_hermes() {
        // 1 MB of output, far more than a pipe holds: the rest must be drained, not left.
        let h = fake_hermes_in(
            "drain",
            r#"head -c 1048576 /dev/zero | tr '\0' 'x'; echo; echo done >&2"#,
        );
        let first = stream_hermes(&h, &[], T, |r| {
            let mut b = [0u8; 4];
            r.read_exact(&mut b)
                .map(|_| b)
                .map_err(|e| Unreadable::Shape(e.to_string()))
        })
        .unwrap();
        assert_eq!(&first, b"xxxx");
    }

    #[test]
    fn a_failed_stream_keeps_stderr_and_drops_stdout() {
        let h = fake_hermes_in(
            "streamfail",
            r#"printf '{"messages":["private"]}\n'; printf 'Error: no such profile\n' >&2; exit 2"#,
        );
        let err = stream_hermes(&h, &["x"], T, |_| Ok(())).unwrap_err();
        assert_eq!(
            err,
            HermesError::Exit {
                command: "hermes x".into(),
                code: Some(2),
                stdout: String::new(),
                stderr: "Error: no such profile\n".into(),
            }
        );
    }

    #[test]
    fn an_error_hermes_prints_on_stdout_reaches_the_exit_error() {
        // Hermes prints export errors on stdout and exits 1 (e.g. its max_export_messages guard).
        let h = fake_hermes_in(
            "streamstdout",
            r#"printf 'Error: made-up session is too large to export\n'; exit 1"#,
        );
        let read = |r: &mut dyn BufRead| -> Result<(), Unreadable> {
            let mut line = String::new();
            r.read_line(&mut line).unwrap();
            Err(Unreadable::Text(line.trim_end().into()))
        };
        assert_eq!(
            stream_hermes(&h, &["x"], T, read).unwrap_err(),
            HermesError::Exit {
                command: "hermes x".into(),
                code: Some(1),
                stdout: "Error: made-up session is too large to export".into(),
                stderr: String::new(),
            }
        );
        let ok = fake_hermes_in("streamtext0", "printf 'Something else\\n'");
        assert!(matches!(
            stream_hermes(&ok, &["x"], T, read).unwrap_err(),
            HermesError::Parse { output, .. } if output == "Something else"
        ));
    }

    #[test]
    fn columns_500_only_for_one_shot_calls_never_for_live_processes() {
        use std::io::Read;
        let h = fake_hermes_in("columns", r#"printf '%s\n' "${COLUMNS-unset}""#);
        assert_eq!(spawn_hermes(&h, &["x"], T).unwrap().stdout, "500\n");
        assert_eq!(
            spawn_hermes_columns(&h, &["x"], T, 1000).unwrap().stdout,
            "1000\n"
        );
        let streamed = stream_hermes(&h, &["x"], T, |r| {
            let mut s = String::new();
            r.read_to_string(&mut s)
                .map_err(|e| Unreadable::Shape(e.to_string()))?;
            Ok(s)
        });
        assert_eq!(streamed.unwrap(), "500\n");
        // `hermes acp` runs the agents: its children must not inherit our table width.
        let mut live = start_hermes(&h, &["acp"]).unwrap();
        let mut out = String::new();
        live.child
            .stdout
            .take()
            .unwrap()
            .read_to_string(&mut out)
            .unwrap();
        live.child.wait().unwrap();
        assert_ne!(out, "500\n");
    }

    #[test]
    fn a_stream_past_its_timeout_is_killed() {
        let h = fake_hermes_in("streamslow", "printf 'a\\n'; sleep 3");
        let err = stream_hermes(&h, &["x"], Duration::from_millis(300), |_| Ok(())).unwrap_err();
        assert!(matches!(err, HermesError::Timeout { ref command, .. } if command == "hermes x"));
    }

    #[test]
    fn inherited_hermes_variables_are_dropped() {
        std::env::set_var("HERMES_HOME", "/somewhere/else");
        let h = fake_hermes_in("env", r#"echo "home=${HERMES_HOME-unset} color=$NO_COLOR""#);
        let out = spawn_hermes(&h, &[], T).unwrap();
        assert_eq!(out.stdout, "home=unset color=1\n");
    }

    #[test]
    fn a_missing_or_unusable_program_is_a_spawn_error() {
        let err = spawn_hermes(Path::new("/nope/hermes"), &["--version"], T).unwrap_err();
        assert!(
            matches!(err, HermesError::Spawn { ref command, .. } if command == "hermes --version")
        );
    }

    #[test]
    fn finder_path_falls_back_to_local_bin() {
        let home = tmp("home");
        let want = put(&home.join(".local/bin"), 0o755);
        let finder = Some("/usr/bin:/bin:/usr/sbin:/sbin".into());
        assert_eq!(search(finder, Some(&home)), Some(want));
    }

    #[test]
    fn path_wins_and_non_executables_are_skipped() {
        let home = tmp("order");
        put(&home.join("noexec"), 0o644);
        let on_path = put(&home.join("onpath"), 0o755);
        put(&home.join(".local/bin"), 0o755);
        let path = std::env::join_paths([home.join("noexec"), home.join("onpath")]).unwrap();
        assert_eq!(search(Some(path), Some(&home)), Some(on_path));
    }

    #[test]
    fn shell_answer_takes_last_absolute_executable() {
        let dir = tmp("shell");
        let exe = put(&dir, 0o755);
        let out = format!("Welcome!\nalias hermes=foo\n{}\n", exe.display());
        assert_eq!(pick_shell_answer(&out), Some(exe));
        assert_eq!(pick_shell_answer("hermes not found\n/nope/hermes\n"), None);
    }

    #[test]
    fn profile_names() {
        for ok in ["xptest", "coder", "a", "p_2"] {
            assert!(valid_profile_name(ok), "{ok}");
        }
        for bad in [
            "",
            "-x",
            "Xp",
            "x y",
            "x;rm",
            "../x",
            "x/y",
            &"a".repeat(65),
        ] {
            assert!(!valid_profile_name(bad), "{bad}");
        }
    }
}
