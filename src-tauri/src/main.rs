//! Engine XP desktop app: a Tauri window around the React desktop (`../dist`, or the Vite dev
//! server in `npm run tauri dev`). The commands below are thin wrappers over `hermes-bridge`;
//! every Hermes call ends in its one spawn site (`spawn_hermes`, or `start_hermes` for the live
//! chat's `hermes acp`). Each command names a connection (v1: only "this-mac"). Blocking work
//! runs off the main thread. Live chat events go out as the Tauri event `acp`.

use hermes_bridge::acp::{self, AcpAgent};
use hermes_bridge::calls;
use hermes_bridge::connections::{ConnectionInfo, Connections};
use hermes_bridge::files::{self, Roots};
use hermes_bridge::hermes::HermesError;
use hermes_bridge::own_folder::{self, OwnFolder};
use hermes_bridge::profiles::Profile;
use hermes_bridge::projects;
use hermes_bridge::skills::{HubSkill, InstallCheck, InstallResult, Skill, SkillText};
use hermes_bridge::watch::{BoardWatch, WatchEvent};
use serde::Serialize;
use serde_json::Value;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use tauri::ipc::Response;
use tauri::{AppHandle, Emitter, Manager, RunEvent, State};
use tauri_plugin_dialog::DialogExt;

type Shared = Arc<Connections>;

/// Runs `f` with the connection's `hermes` path on a blocking thread.
async fn with_hermes<T: Send + 'static>(
    connections: &Shared,
    id: String,
    f: impl FnOnce(&Connections, &str, PathBuf) -> Result<T, HermesError> + Send + 'static,
) -> Result<T, HermesError> {
    let connections = connections.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let hermes = connections.hermes_path(&id)?;
        f(&connections, &id, hermes)
    })
    .await
    .map_err(|e| HermesError::Spawn {
        command: "hermes".into(),
        message: e.to_string(),
    })?
}

/// The connection list (v1: one "This Mac" entry) with path and version as far as known.
#[tauri::command]
fn connections(connections: State<'_, Shared>) -> Vec<ConnectionInfo> {
    connections.list()
}

/// The user entered a `hermes` path for a connection (`null` = find it automatically).
#[tauri::command]
fn set_hermes_path(
    connections: State<'_, Shared>,
    connection_id: String,
    path: Option<PathBuf>,
) -> Result<ConnectionInfo, String> {
    connections.set_hermes_path(&connection_id, path)
}

/// `hermes --version` (first line); also kept on the connection for later reads.
#[tauri::command]
async fn hermes_version(
    connections: State<'_, Shared>,
    connection_id: String,
) -> Result<String, HermesError> {
    with_hermes(&connections, connection_id, |c, id, hermes| {
        let version = calls::version(&hermes)?;
        c.set_version(id, version.clone());
        Ok(version)
    })
    .await
}

#[tauri::command]
async fn profile_list(
    connections: State<'_, Shared>,
    connection_id: String,
) -> Result<Vec<Profile>, HermesError> {
    with_hermes(&connections, connection_id, |_, _, h| {
        calls::profile_list(&h)
    })
    .await
}

/// One agent's installed skills (#196): `skills list` + `profile show`, with each listed
/// skill's description line (the one file-read exception, `skills::read_description`).
#[tauri::command]
async fn skills_list(
    connections: State<'_, Shared>,
    connection_id: String,
    profile: String,
) -> Result<Vec<Skill>, HermesError> {
    with_hermes(&connections, connection_id, move |_, _, h| {
        calls::skills(&h, &profile)
    })
    .await
}

/// Add New Skills (#198): `hermes -p <profile> skills search --json -- <text>`, results in
/// Hermes's order.
#[tauri::command]
async fn skills_search(
    connections: State<'_, Shared>,
    connection_id: String,
    profile: String,
    text: String,
) -> Result<Vec<HubSkill>, HermesError> {
    with_hermes(&connections, connection_id, move |_, _, h| {
        calls::skills_search(&h, &profile, &text)
    })
    .await
}

/// The install check (#199), only from the user's Add click: ONE consent run of `hermes -p
/// <profile> skills install -- <identifier>` without `--yes` and with no stdin (scans, installs
/// nothing). Returns Hermes's report and disclaimer, its block, or "already installed".
#[tauri::command]
async fn skills_install_check(
    connections: State<'_, Shared>,
    connection_id: String,
    profile: String,
    identifier: String,
) -> Result<InstallCheck, HermesError> {
    with_hermes(&connections, connection_id, move |_, _, h| {
        calls::skill_install_check(&h, &profile, &identifier)
    })
    .await
}

/// Install for ONE agent (#199), only after the user's Install click: `hermes -p <profile>
/// skills install --yes -- <identifier>` (never `--force`). The window calls it once per ticked
/// agent, one after another.
#[tauri::command]
async fn skills_install(
    connections: State<'_, Shared>,
    connection_id: String,
    profile: String,
    identifier: String,
) -> Result<InstallResult, HermesError> {
    with_hermes(&connections, connection_id, move |_, _, h| {
        calls::skill_install(&h, &profile, &identifier)
    })
    .await
}

/// Remove for ONE agent (#200), only after the user's Yes: `hermes -p <profile> skills
/// uninstall --yes -- <name>`. The window calls it once per agent that has the hub skill, one
/// after another. Returns Hermes's `Uninstalled ...` line; a cancelled removal is an error.
#[tauri::command]
async fn skills_uninstall(
    connections: State<'_, Shared>,
    connection_id: String,
    profile: String,
    name: String,
) -> Result<String, HermesError> {
    with_hermes(&connections, connection_id, move |_, _, h| {
        calls::skill_uninstall(&h, &profile, &name)
    })
    .await
}

/// Turn Off / Turn On in the Skills window (#197), only from the user's click: one name in the
/// agent's global `skills.disabled` list (read, change, write, read back). Returns the list as
/// read back.
#[tauri::command]
async fn skills_set_enabled(
    connections: State<'_, Shared>,
    connection_id: String,
    profile: String,
    name: String,
    enabled: bool,
) -> Result<Vec<String>, HermesError> {
    with_hermes(&connections, connection_id, move |_, _, h| {
        calls::skill_set_enabled(&h, &profile, &name, enabled)
    })
    .await
}

/// Properties (#204), General tab of an installed skill: its whole SKILL.md (within the
/// project file's limits, `skills::read_skill_text`), read only when the dialog opens. The path
/// comes from Hermes's `skills list` row with this name and source, read again here. `None` =
/// "Hermes doesn't show this skill's text."
#[tauri::command]
async fn skills_text(
    connections: State<'_, Shared>,
    connection_id: String,
    profile: String,
    name: String,
    source: String,
) -> Result<Option<SkillText>, HermesError> {
    with_hermes(&connections, connection_id, move |_, _, h| {
        calls::skill_text(&h, &profile, &name, &source)
    })
    .await
}

/// Properties (#204), General tab of an Add New Skills result: `hermes -p <profile> skills
/// inspect -- <identifier>` (Hermes shows the first 50 lines). `None` = no text panel.
#[tauri::command]
async fn skills_inspect(
    connections: State<'_, Shared>,
    connection_id: String,
    profile: String,
    identifier: String,
) -> Result<Option<SkillText>, HermesError> {
    with_hermes(&connections, connection_id, move |_, _, h| {
        calls::skill_inspect(&h, &profile, &identifier)
    })
    .await
}

/// Properties (#204), Agents tab: an installed hub skill's identifier from `hermes -p
/// <profile> skills snapshot export -`, for the install check of a newly ticked agent.
#[tauri::command]
async fn skills_identifier(
    connections: State<'_, Shared>,
    connection_id: String,
    profile: String,
    name: String,
    source: String,
) -> Result<Option<String>, HermesError> {
    with_hermes(&connections, connection_id, move |_, _, h| {
        calls::skill_identifier(&h, &profile, &name, &source)
    })
    .await
}

/// `hermes kanban boards list --json` (#128): Hermes's JSON as is (never `--all`).
#[tauri::command]
async fn kanban_boards(
    connections: State<'_, Shared>,
    connection_id: String,
) -> Result<Value, HermesError> {
    with_hermes(&connections, connection_id, |_, _, h| {
        calls::kanban_boards(&h)
    })
    .await
}

/// `hermes kanban --board <slug> list --json`: Hermes's JSON as is.
#[tauri::command]
async fn kanban_list(
    connections: State<'_, Shared>,
    connection_id: String,
    board: String,
    archived: Option<bool>,
) -> Result<Value, HermesError> {
    with_hermes(&connections, connection_id, move |_, _, h| {
        calls::kanban_list(&h, &board, archived.unwrap_or(false))
    })
    .await
}

/// `hermes kanban --board <slug> runs --json <task>` (the log of Wingy (assistant), #31): Hermes's JSON as is.
#[tauri::command]
async fn kanban_runs(
    connections: State<'_, Shared>,
    connection_id: String,
    board: String,
    task_id: String,
) -> Result<Value, HermesError> {
    with_hermes(&connections, connection_id, move |_, _, h| {
        calls::kanban_runs(&h, &board, &task_id)
    })
    .await
}

/// `hermes kanban --board <slug> show --json <task>` (the Board's selected task, #91):
/// Hermes's JSON as is.
#[tauri::command]
async fn kanban_show(
    connections: State<'_, Shared>,
    connection_id: String,
    board: String,
    task_id: String,
) -> Result<Value, HermesError> {
    with_hermes(&connections, connection_id, move |_, _, h| {
        calls::kanban_show(&h, &board, &task_id)
    })
    .await
}

/// Board write (#192): `hermes kanban --board <slug> comment -- <task> <text>`. Only ever from
/// the user's Send in the Answer Task dialog. Returns what Hermes printed.
#[tauri::command]
async fn kanban_comment(
    connections: State<'_, Shared>,
    connection_id: String,
    board: String,
    task_id: String,
    text: String,
) -> Result<String, HermesError> {
    with_hermes(&connections, connection_id, move |_, _, h| {
        calls::kanban_comment(&h, &board, &task_id, &text)
    })
    .await
}

/// Board write (#192): `hermes kanban --board <slug> unblock -- <task>`, right after the
/// answer's comment. Returns what Hermes printed.
#[tauri::command]
async fn kanban_unblock(
    connections: State<'_, Shared>,
    connection_id: String,
    board: String,
    task_id: String,
) -> Result<String, HermesError> {
    with_hermes(&connections, connection_id, move |_, _, h| {
        calls::kanban_unblock(&h, &board, &task_id)
    })
    .await
}

/// Board write (#193): `hermes kanban --board <slug> reassign --reclaim --reason ... -- <task>
/// none`. Only ever from Yes in Confirm Take Off Agent. Returns what Hermes printed.
#[tauri::command]
async fn kanban_take_off(
    connections: State<'_, Shared>,
    connection_id: String,
    board: String,
    task_id: String,
) -> Result<String, HermesError> {
    with_hermes(&connections, connection_id, move |_, _, h| {
        calls::kanban_take_off(&h, &board, &task_id)
    })
    .await
}

/// One chat, read-only (`sessions export --session-id`, #94): the Board's viewer for a live
/// board run's chat, which `session/load` refuses while the worker runs.
#[tauri::command]
async fn session_export(
    connections: State<'_, Shared>,
    connection_id: String,
    profile: String,
    session_id: String,
) -> Result<calls::ChatExport, HermesError> {
    with_hermes(&connections, connection_id, move |_, _, h| {
        calls::session_export(&h, &profile, &session_id)
    })
    .await
}

/// Which desktop folder each board task belongs to (#91), from the projects the UI already
/// holds (`projects` snapshot). No Hermes call.
#[tauri::command]
fn board_places(
    projects: Vec<projects::Project>,
    tasks: Vec<projects::TaskWhere>,
) -> Vec<projects::TaskProject> {
    projects::place_tasks(&projects, &tasks)
}

// ---- Board watch (#31): one `hermes kanban watch` per connection --------------------------

/// The Tauri event every board watch event goes out on (`WatchPayload`).
const WATCH_EVENT: &str = "board-watch";

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct WatchPayload {
    connection_id: String,
    /// The board the watch runs on (its events' task ids belong to it).
    board: String,
    event: WatchEvent,
}

/// Running watches by connection. Started by the desktop (`board_watch`), stopped at quit.
#[derive(Default)]
struct Watches(Mutex<HashMap<String, BoardWatch>>);

impl Watches {
    fn stop_all(&self) {
        for (_, w) in self.0.lock().unwrap_or_else(|e| e.into_inner()).drain() {
            w.stop();
        }
    }
}

/// Make sure `hermes kanban --board <board> watch` runs for the connection (a no-op while it
/// does on that board; started again if it had exited; the old one stopped first when the
/// current board changed, #128). Events arrive as the `board-watch` event.
#[tauri::command]
async fn board_watch(
    app: AppHandle,
    connection_id: String,
    board: String,
) -> Result<(), HermesError> {
    tauri::async_runtime::spawn_blocking(move || {
        let watches = app.state::<Arc<Watches>>();
        let mut map = watches.0.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(old) = map.get(&connection_id) {
            if old.is_running() && old.board() == board {
                return Ok(());
            }
            old.stop();
        }
        let hermes = app.state::<Shared>().hermes_path(&connection_id)?;
        let (emitter, id, slug) = (app.clone(), connection_id.clone(), board.clone());
        let watch = BoardWatch::start(&hermes, &board, move |event| {
            let _ = emitter.emit(
                WATCH_EVENT,
                WatchPayload {
                    connection_id: id.clone(),
                    board: slug.clone(),
                    event,
                },
            );
        })?;
        map.insert(connection_id, watch);
        Ok(())
    })
    .await
    .map_err(|e| HermesError::Spawn {
        command: "hermes kanban watch".into(),
        message: e.to_string(),
    })?
}

/// Projects (desktop folders) and every listed chat with its place, for all profiles (#21).
/// Read on open and on refresh only; never polled (one `sessions export` per profile).
/// A failing `profile list` rejects; a failing profile shows up in `errors`.
/// The snapshot's project folders are kept for the file commands below.
#[tauri::command]
async fn projects(
    connections: State<'_, Shared>,
    roots: State<'_, Arc<Roots>>,
    connection_id: String,
) -> Result<projects::Snapshot, HermesError> {
    let roots = Arc::clone(&roots);
    with_hermes(&connections, connection_id, move |_, id, h| {
        let names: Vec<String> = calls::profile_list(&h)?
            .into_iter()
            .map(|p| p.name)
            .collect();
        let snapshot = projects::load(&h, &names);
        roots.set(id, &snapshot);
        Ok(snapshot)
    })
    .await
}

// ---- Project files (#29): the user's files, not Hermes's ---------------------------------

/// Runs a file job off the main thread.
async fn blocking<T: Send + 'static>(
    command: &str,
    f: impl FnOnce() -> Result<T, HermesError> + Send + 'static,
) -> Result<T, HermesError> {
    let command = command.to_string();
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|e| HermesError::Spawn {
            command,
            message: e.to_string(),
        })?
}

/// One folder of a project's real files (`path` must be inside the desktop folder `folder`).
#[tauri::command]
async fn project_files(
    roots: State<'_, Arc<Roots>>,
    connection_id: String,
    folder: String,
    path: String,
) -> Result<Vec<files::Entry>, HermesError> {
    let roots = Arc::clone(&roots);
    blocking("list folder", move || {
        let dir = roots.inside(&connection_id, &folder, &path, "list folder")?;
        files::list(&dir, &path)
    })
    .await
}

/// THE way to open a project file or folder: macOS `open <path>` (the default app; a folder
/// opens in Finder). `path` must be inside the desktop folder `folder`; one argv entry.
#[tauri::command]
async fn open_path(
    roots: State<'_, Arc<Roots>>,
    connection_id: String,
    folder: String,
    path: String,
) -> Result<(), HermesError> {
    let roots = Arc::clone(&roots);
    blocking("open", move || {
        let real = roots.inside(&connection_id, &folder, &path, "open")?;
        files::open(Path::new(files::OPEN), &real)
    })
    .await
}

/// The full third-party licence texts, shipped as a bundle resource (tauri.conf.json, generated by
/// scripts/third-party-licenses.mjs): `Engine XP.app/Contents/Resources/THIRD-PARTY-LICENSES.txt`.
const LICENCE_TEXTS: &str = "THIRD-PARTY-LICENSES.txt";

/// About > Open licence texts: macOS `open` on that one fixed file (the default text app). No
/// path comes from the web side.
#[tauri::command]
async fn open_licence_texts(app: AppHandle) -> Result<(), HermesError> {
    let file = app
        .path()
        .resource_dir()
        .map_err(|e| HermesError::Spawn {
            command: format!("open {LICENCE_TEXTS}"),
            message: e.to_string(),
        })?
        .join(LICENCE_TEXTS);
    blocking("open", move || files::open(Path::new(files::OPEN), &file)).await
}

/// `sessions rename` of one chat; only from the user's rename.
#[tauri::command]
async fn session_rename(
    connections: State<'_, Shared>,
    connection_id: String,
    profile: String,
    session_id: String,
    title: String,
) -> Result<String, HermesError> {
    with_hermes(&connections, connection_id, move |_, _, h| {
        calls::session_rename(&h, &profile, &session_id, &title)
    })
    .await
}

/// `sessions pin` / `unpin` of one chat; only from the user's click.
#[tauri::command]
async fn session_pin(
    connections: State<'_, Shared>,
    connection_id: String,
    profile: String,
    session_id: String,
    pinned: bool,
) -> Result<String, HermesError> {
    with_hermes(&connections, connection_id, move |_, _, h| {
        calls::session_pin(&h, &profile, &session_id, pinned)
    })
    .await
}

/// `sessions delete --yes` of one chat (#131); only after the user's Yes in Confirm Chat Delete.
#[tauri::command]
async fn session_delete(
    connections: State<'_, Shared>,
    connection_id: String,
    profile: String,
    session_id: String,
) -> Result<String, HermesError> {
    with_hermes(&connections, connection_id, move |_, _, h| {
        calls::session_delete(&h, &profile, &session_id)
    })
    .await
}

/// `project create` for ONE agent (New Project, #61); only from the user's Create. The dialog
/// calls it once per listed agent, in order. Returns what Hermes printed.
#[tauri::command]
async fn project_create(
    connections: State<'_, Shared>,
    connection_id: String,
    profile: String,
    name: String,
    folder: String,
) -> Result<String, HermesError> {
    with_hermes(&connections, connection_id, move |_, _, h| {
        calls::project_create(&h, &profile, &name, &folder)
    })
    .await
}

/// Only ever on the user's click (New Project's Browse...): the Mac folder picker, folders only,
/// opened here, not by the web view. Resolves with the chosen folder, or null on Cancel.
#[tauri::command]
async fn pick_folder(app: AppHandle) -> Result<Option<PathBuf>, HermesError> {
    let failed = |message: String| HermesError::File {
        command: "choose folder".into(),
        message,
    };
    tauri::async_runtime::spawn_blocking(move || {
        let picked = app
            .dialog()
            .file()
            .set_title("Choose the project folder")
            .blocking_pick_folder();
        picked
            .map(|p| p.into_path().map_err(|e| failed(e.to_string())))
            .transpose()
    })
    .await
    .map_err(|e| failed(e.to_string()))?
}

/// `profile create` (Add agent, #27); only from the user's click. `clone_from` null = a bare
/// agent. Returns what Hermes printed.
#[tauri::command]
async fn profile_create(
    connections: State<'_, Shared>,
    connection_id: String,
    name: String,
    description: String,
    clone_from: Option<String>,
) -> Result<String, HermesError> {
    with_hermes(&connections, connection_id, move |_, _, h| {
        calls::profile_create(&h, &name, &description, clone_from.as_deref())
    })
    .await
}

/// Change model (#62): the agent's default model and provider via `config set`; only from the
/// user's OK. Returns what Hermes printed.
#[tauri::command]
async fn set_default_model(
    connections: State<'_, Shared>,
    connection_id: String,
    profile: String,
    model: String,
    provider: String,
) -> Result<String, HermesError> {
    with_hermes(&connections, connection_id, move |_, _, h| {
        calls::set_default_model(&h, &profile, &model, &provider)
    })
    .await
}

/// Hermes's global pause (new work only). The UI calls this only on the user's click.
#[tauri::command]
async fn hermes_pause(
    connections: State<'_, Shared>,
    connection_id: String,
) -> Result<String, HermesError> {
    with_hermes(&connections, connection_id, |_, _, h| calls::pause(&h)).await
}

#[tauri::command]
async fn hermes_resume(
    connections: State<'_, Shared>,
    connection_id: String,
) -> Result<String, HermesError> {
    with_hermes(&connections, connection_id, |_, _, h| calls::resume(&h)).await
}

/// Hermes's pause banner from `hermes status`, or null when Hermes is not paused.
#[tauri::command]
async fn hermes_pause_state(
    connections: State<'_, Shared>,
    connection_id: String,
) -> Result<Option<String>, HermesError> {
    with_hermes(&connections, connection_id, |_, _, h| {
        calls::pause_state(&h)
    })
    .await
}

// ---- Live chat (ACP, #17): one `hermes -p <profile> acp` per open agent ------------------

/// The Tauri event every ACP event goes out on (`AcpPayload`).
const ACP_EVENT: &str = "acp";

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct AcpPayload {
    connection_id: String,
    profile: String,
    event: acp::Event,
}

/// Open agents, keyed by (connection, profile). Started on first use, stopped by `acp_close`
/// or when the app quits.
#[derive(Default)]
struct Agents(Mutex<HashMap<(String, String), Arc<AcpAgent>>>);

impl Agents {
    fn get(
        &self,
        app: &AppHandle,
        connections: &Connections,
        connection_id: &str,
        profile: &str,
    ) -> Result<Arc<AcpAgent>, HermesError> {
        let key = (connection_id.to_string(), profile.to_string());
        let mut map = self.0.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(agent) = map.get(&key) {
            return Ok(agent.clone());
        }
        let hermes = connections.hermes_path(connection_id)?;
        let (app, c, p) = (app.clone(), key.0.clone(), key.1.clone());
        let agent = Arc::new(AcpAgent::new(hermes, profile, move |event| {
            let _ = app.emit(
                ACP_EVENT,
                AcpPayload {
                    connection_id: c.clone(),
                    profile: p.clone(),
                    event,
                },
            );
        })?);
        map.insert(key, agent.clone());
        Ok(agent)
    }

    fn remove(&self, connection_id: &str, profile: &str) -> Option<Arc<AcpAgent>> {
        self.0
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(&(connection_id.to_string(), profile.to_string()))
    }

    /// App quit: end every acp process (in parallel; each takes well under a second).
    fn stop_all(&self) {
        let agents: Vec<_> = self
            .0
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .drain()
            .map(|(_, a)| a)
            .collect();
        let threads: Vec<_> = agents
            .into_iter()
            .map(|a| std::thread::spawn(move || a.stop()))
            .collect();
        for t in threads {
            let _ = t.join();
        }
    }
}

/// Runs `f` with the agent for (connection, profile) on a blocking thread (prompts block until
/// the turn ends).
async fn with_agent<T: Send + 'static>(
    app: AppHandle,
    connection_id: String,
    profile: String,
    f: impl FnOnce(&AcpAgent) -> Result<T, HermesError> + Send + 'static,
) -> Result<T, HermesError> {
    tauri::async_runtime::spawn_blocking(move || {
        let connections = app.state::<Shared>();
        let agent = app
            .state::<Arc<Agents>>()
            .get(&app, &connections, &connection_id, &profile)?;
        f(&agent)
    })
    .await
    .map_err(|e| HermesError::Spawn {
        command: "hermes acp".into(),
        message: e.to_string(),
    })?
}

/// Start the agent's `hermes acp` if needed; Hermes's `initialize` answer.
#[tauri::command]
async fn acp_open(
    app: AppHandle,
    connection_id: String,
    profile: String,
) -> Result<Value, HermesError> {
    with_agent(app, connection_id, profile, |a| a.open()).await
}

#[tauri::command]
async fn acp_new_session(
    app: AppHandle,
    connection_id: String,
    profile: String,
    cwd: String,
) -> Result<String, HermesError> {
    with_agent(app, connection_id, profile, move |a| a.new_session(&cwd)).await
}

/// The models Hermes offers the agent (`models` of a throwaway `session/new`), unchanged.
#[tauri::command]
async fn acp_model_choices(
    app: AppHandle,
    connection_id: String,
    profile: String,
    cwd: String,
) -> Result<Value, HermesError> {
    with_agent(app, connection_id, profile, move |a| a.model_choices(&cwd)).await
}

/// One page of `session/list`; pass Hermes's `nextCursor` back as `cursor` for the next.
#[tauri::command]
async fn acp_list_sessions(
    app: AppHandle,
    connection_id: String,
    profile: String,
    cwd: Option<String>,
    cursor: Option<String>,
) -> Result<Value, HermesError> {
    with_agent(app, connection_id, profile, move |a| {
        a.list_sessions(cwd.as_deref(), cursor.as_deref())
    })
    .await
}

#[tauri::command]
async fn acp_load_session(
    app: AppHandle,
    connection_id: String,
    profile: String,
    session_id: String,
    cwd: String,
) -> Result<Value, HermesError> {
    with_agent(app, connection_id, profile, move |a| {
        a.load_session(&session_id, &cwd)
    })
    .await
}

/// Resolves when the turn ends (`stopReason`); the reply streams meanwhile as `acp` events.
#[tauri::command]
async fn acp_prompt(
    app: AppHandle,
    connection_id: String,
    profile: String,
    session_id: String,
    text: String,
) -> Result<Value, HermesError> {
    with_agent(app, connection_id, profile, move |a| {
        a.prompt(&session_id, &text)
    })
    .await
}

/// The user's Stop on a chat.
#[tauri::command]
async fn acp_cancel(
    app: AppHandle,
    connection_id: String,
    profile: String,
    session_id: String,
) -> Result<(), HermesError> {
    with_agent(app, connection_id, profile, move |a| a.cancel(&session_id)).await
}

/// The user closed a chat's window: Hermes's `session/close`; no reload after a crash.
#[tauri::command]
async fn acp_close_session(
    app: AppHandle,
    connection_id: String,
    profile: String,
    session_id: String,
) -> Result<(), HermesError> {
    with_agent(app, connection_id, profile, move |a| {
        a.close_session(&session_id)
    })
    .await
}

/// Only ever from the user's click on an approval card.
#[tauri::command]
async fn acp_answer_permission(
    app: AppHandle,
    connection_id: String,
    profile: String,
    generation: u64,
    request_id: Value,
    option_id: String,
) -> Result<(), HermesError> {
    with_agent(app, connection_id, profile, move |a| {
        a.answer_permission(generation, &request_id, &option_id)
    })
    .await
}

/// End the agent's `hermes acp` (e.g. its last chat window closed).
#[tauri::command]
async fn acp_close(
    agents: State<'_, Arc<Agents>>,
    connection_id: String,
    profile: String,
) -> Result<(), HermesError> {
    if let Some(agent) = agents.remove(&connection_id, &profile) {
        tauri::async_runtime::spawn_blocking(move || agent.stop())
            .await
            .map_err(|e| HermesError::Spawn {
                command: "hermes acp".into(),
                message: e.to_string(),
            })?;
    }
    Ok(())
}

/// The user's own folders (#68, #106) with their sources; empty when none is chosen.
#[tauri::command]
async fn own_folder(
    own: State<'_, Arc<OwnFolder>>,
) -> Result<Vec<own_folder::Folder>, HermesError> {
    let own = own.inner().clone();
    tauri::async_runtime::spawn_blocking(move || own.folders())
        .await
        .map_err(|e| HermesError::File {
            command: "read own folder".into(),
            message: e.to_string(),
        })
}

/// Only ever on the user's click: the Mac folder picker (opened here, not by the web view).
/// Resolves with the folders now in use (the new one replaces the folder of its source), or
/// null when the user cancelled (the old choice stays).
#[tauri::command]
async fn own_folder_pick(
    app: AppHandle,
    own: State<'_, Arc<OwnFolder>>,
) -> Result<Option<Vec<own_folder::Folder>>, HermesError> {
    let own = own.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut dialog = app
            .dialog()
            .file()
            .set_title("Choose your folder of XP icons and wallpapers");
        if let Some(current) = own.last() {
            dialog = dialog.set_directory(current);
        }
        let Some(picked) = dialog.blocking_pick_folder() else {
            return Ok(None);
        };
        let path = picked.into_path().map_err(|e| HermesError::File {
            command: "choose folder".into(),
            message: e.to_string(),
        })?;
        own.set(&path).map(Some)
    })
    .await
    .map_err(|e| HermesError::File {
        command: "choose folder".into(),
        message: e.to_string(),
    })?
}

/// Reset: forget the folder and the Browse... picture, back to Engine XP's own look.
#[tauri::command]
fn own_folder_reset(own: State<'_, Arc<OwnFolder>>) -> Result<(), HermesError> {
    own.clear()
}

/// Remove: forget only the folder of `source` (the others and the picture stay). Resolves
/// with the folders now in use.
#[tauri::command]
async fn own_folder_remove(
    own: State<'_, Arc<OwnFolder>>,
    source: String,
) -> Result<Vec<own_folder::Folder>, HermesError> {
    let own = own.inner().clone();
    tauri::async_runtime::spawn_blocking(move || own.remove(&source))
        .await
        .map_err(|e| HermesError::File {
            command: "remove own folder".into(),
            message: e.to_string(),
        })?
}

/// Which of the known `names` are present in the folder of `source` (missing ones left out).
#[tauri::command]
async fn own_folder_probe(
    own: State<'_, Arc<OwnFolder>>,
    source: String,
    names: Vec<String>,
) -> Result<Vec<own_folder::Found>, HermesError> {
    let own = own.inner().clone();
    tauri::async_runtime::spawn_blocking(move || own.probe(&source, &names))
        .await
        .map_err(|e| HermesError::File {
            command: "read own folder".into(),
            message: e.to_string(),
        })
}

/// The bytes of one known file in the folder of `source`, as a raw IPC response (no JSON
/// array).
#[tauri::command]
async fn own_folder_read(
    own: State<'_, Arc<OwnFolder>>,
    source: String,
    name: String,
) -> Result<Response, HermesError> {
    let own = own.inner().clone();
    let shown = name.clone();
    tauri::async_runtime::spawn_blocking(move || own.read(&source, &name))
        .await
        .map_err(|e| HermesError::File {
            command: "read own folder".into(),
            message: e.to_string(),
        })?
        .map(Response::new)
        .map_err(|problem| HermesError::File {
            command: format!("read {shown}"),
            message: format!("{problem:?}"),
        })
}

/// The wallpapers lying directly in `dir` of the folder of `source` (#69, #106): `dir` is the
/// collection's wallpapers folder from its root, "" for a pick of that folder, or the
/// `wallpapers` subfolder of any pick; anything else lists nothing.
#[tauri::command]
async fn own_folder_list(
    own: State<'_, Arc<OwnFolder>>,
    source: String,
    dir: String,
) -> Result<Vec<own_folder::Found>, HermesError> {
    let own = own.inner().clone();
    tauri::async_runtime::spawn_blocking(move || own.list(&source, &dir))
        .await
        .map_err(|e| HermesError::File {
            command: "read own folder".into(),
            message: e.to_string(),
        })
}

/// The Browse... picture's file name (Display Properties, #69), or null.
#[tauri::command]
fn wallpaper_picture(own: State<'_, Arc<OwnFolder>>) -> Option<String> {
    own.picture()
}

/// Only ever on the user's click (Display Properties > Browse...): the Mac file picker for one
/// picture, opened here, not by the web view. The chosen path is only kept as pending (nothing
/// saved until OK/Apply, `wallpaper_picture_commit`); returns its file name, or null on Cancel
/// (nothing changes).
#[tauri::command]
async fn wallpaper_browse(
    app: AppHandle,
    own: State<'_, Arc<OwnFolder>>,
) -> Result<Option<String>, HermesError> {
    let own = own.inner().clone();
    let failed = |message: String| HermesError::File {
        command: "choose picture".into(),
        message,
    };
    tauri::async_runtime::spawn_blocking(move || {
        let picked = app
            .dialog()
            .file()
            .set_title("Browse")
            .add_filter("Background Files", &own_folder::PICTURE_TYPES)
            .blocking_pick_file();
        let Some(picked) = picked else {
            return Ok(None);
        };
        let path = picked.into_path().map_err(|e| failed(e.to_string()))?;
        own.browse_picture(&path).map(Some)
    })
    .await
    .map_err(|e| failed(e.to_string()))?
}

/// OK/Apply on the pending Browse... picture: now its path is saved. Returns its file name.
#[tauri::command]
async fn wallpaper_picture_commit(own: State<'_, Arc<OwnFolder>>) -> Result<String, HermesError> {
    let own = own.inner().clone();
    tauri::async_runtime::spawn_blocking(move || own.commit_picture())
        .await
        .map_err(|e| HermesError::File {
            command: "choose picture".into(),
            message: e.to_string(),
        })?
}

/// The bytes of the saved Browse... picture (or, `pending`, the one waiting for OK), as a raw
/// IPC response.
#[tauri::command]
async fn wallpaper_picture_read(
    own: State<'_, Arc<OwnFolder>>,
    pending: Option<bool>,
) -> Result<Response, HermesError> {
    let own = own.inner().clone();
    let pending = pending.unwrap_or(false);
    tauri::async_runtime::spawn_blocking(move || own.read_picture(pending))
        .await
        .map_err(|e| HermesError::File {
            command: "read picture".into(),
            message: e.to_string(),
        })?
        .map(Response::new)
        .map_err(|problem| HermesError::File {
            command: "read picture".into(),
            message: own_folder::problem_text(&problem),
        })
}

fn main() {
    let app = tauri::Builder::default()
        // macOS notifications for Wingy (assistant) (#31); the UI asks for permission first.
        .plugin(tauri_plugin_notification::init())
        // Folder picker for New Project (#61) and the own folder (#68), file picker for Display
        // Properties' Browse... (#69); used from Rust only, so no capability.
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let file = app.path().app_config_dir()?.join("connections.json");
            let connections = Connections::load(file)?;
            app.manage::<Shared>(Arc::new(connections));
            app.manage(Arc::new(Agents::default()));
            app.manage(Arc::new(Roots::default()));
            app.manage(Arc::new(Watches::default()));
            let own = app.path().app_config_dir()?.join("own-folder.json");
            app.manage(Arc::new(OwnFolder::load(own)));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            connections,
            set_hermes_path,
            hermes_version,
            profile_list,
            skills_list,
            skills_search,
            skills_install_check,
            skills_install,
            skills_uninstall,
            skills_set_enabled,
            skills_text,
            skills_inspect,
            skills_identifier,
            kanban_boards,
            kanban_list,
            kanban_runs,
            kanban_show,
            kanban_comment,
            kanban_unblock,
            kanban_take_off,
            session_export,
            board_places,
            board_watch,
            projects,
            project_files,
            open_path,
            open_licence_texts,
            session_rename,
            session_pin,
            session_delete,
            project_create,
            pick_folder,
            profile_create,
            set_default_model,
            hermes_pause,
            hermes_resume,
            hermes_pause_state,
            acp_open,
            acp_new_session,
            acp_model_choices,
            acp_list_sessions,
            acp_load_session,
            acp_prompt,
            acp_cancel,
            acp_close_session,
            acp_answer_permission,
            acp_close,
            own_folder,
            own_folder_pick,
            own_folder_reset,
            own_folder_remove,
            own_folder_probe,
            own_folder_read,
            own_folder_list,
            wallpaper_picture,
            wallpaper_browse,
            wallpaper_picture_commit,
            wallpaper_picture_read
        ])
        .build(tauri::generate_context!())
        .expect("error while building Engine XP");
    app.run(|app, event| {
        // Quit: no `hermes acp` or `kanban watch` stays behind. After a hard crash,
        // `hermes acp` ends because its stdin closes; `kanban watch` does not read stdin, so
        // it lingers until its next event, when writing to the closed pipe ends it.
        if let RunEvent::Exit = event {
            app.state::<Arc<Agents>>().stop_all();
            app.state::<Arc<Watches>>().stop_all();
        }
    });
}
