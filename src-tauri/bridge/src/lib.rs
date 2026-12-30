//! Bridge between the desktop shell and the user's Hermes.
//!
//! Rules (Chats v1, #15):
//! - Every Hermes call goes through [`hermes::spawn_hermes`] (one-shot, timeout per call) or
//!   [`hermes::start_hermes`] (the long-running `hermes acp`, see [`acp`]): an argv array (never
//!   a shell string), Hermes's stderr passed up unchanged. Both share one spawn site.
//! - Where Hermes is lives in one place: [`connections`] (one "This Mac" entry in v1).
//! - Only CLI / ACP output is used; Hermes's own files are never read, with ONE exception:
//!   the `description:` line of a listed skill's SKILL.md, [`skills::read_description`]
//!   (founder 2026-12-30; removed once Hermes has `skills list --json`).

pub mod acp;
pub mod calls;
pub mod connections;
pub mod files;
pub mod hermes;
pub mod own_folder;
pub mod profiles;
pub mod projects;
pub mod skills;
pub mod watch;
