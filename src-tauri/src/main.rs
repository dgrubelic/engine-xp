//! Engine XP desktop app: a Tauri window around the React desktop (`../dist`, or the Vite dev
//! server in `npm run tauri dev`). The commands below are thin wrappers over `hermes-bridge`;
//! every Hermes call ends in its one `spawn_hermes`. Each command names a connection (v1: only
//! "this-mac"). Blocking work runs off the main thread.

use hermes_bridge::calls;
use hermes_bridge::connections::{ConnectionInfo, Connections};
use hermes_bridge::hermes::HermesError;
use hermes_bridge::profiles::Profile;
use serde_json::Value;
use std::path::PathBuf;
use std::sync::Arc;
use tauri::{Manager, State};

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

#[tauri::command]
async fn kanban_list(
    connections: State<'_, Shared>,
    connection_id: String,
) -> Result<Value, HermesError> {
    with_hermes(&connections, connection_id, |_, _, h| {
        calls::kanban_list(&h)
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

fn main() {
    tauri::Builder::default()
        .setup(|app| {
            let file = app.path().app_config_dir()?.join("connections.json");
            let connections = Connections::load(file)?;
            app.manage::<Shared>(Arc::new(connections));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            connections,
            set_hermes_path,
            hermes_version,
            profile_list,
            kanban_list,
            hermes_pause,
            hermes_resume
        ])
        .run(tauri::generate_context!())
        .expect("error while running Engine XP");
}
