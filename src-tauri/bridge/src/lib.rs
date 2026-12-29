//! Bridge between the desktop shell and the user's Hermes.
//!
//! Rules (Chats v1, #15):
//! - Every Hermes call goes through [`hermes::spawn_hermes`]: an argv array (never a shell
//!   string), a timeout per call, Hermes's stderr passed up unchanged.
//! - Where Hermes is lives in one place: [`connections`] (one "This Mac" entry in v1).
//! - Only CLI output is used; Hermes's own files are never read.

pub mod calls;
pub mod connections;
pub mod hermes;
pub mod profiles;
