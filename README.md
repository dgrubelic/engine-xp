# Engine XP

A Windows XP style desktop app for macOS that is a shell for the [Hermes Agent](https://hermes-agent.nousresearch.com) you already run on your own computer. The desktop is a web app (Vite + React + TypeScript (strict) with [XP.css](https://github.com/botoxparty/XP.css), MIT) inside a [Tauri 2](https://tauri.app) window; the Rust side talks to Hermes through the `hermes` CLI. No server of ours and no secrets.

Right now it has the desktop shell (boot, welcome, desktop, taskbar, Start menu), the window manager with two apps (About and Notepad) and the Hermes bridge (no Hermes UI yet).

## Prerequisites

- Node.js 24 (see `.nvmrc`) and npm 11.
- For the desktop app: Rust (stable, via [rustup](https://rustup.rs)) and the Xcode Command Line Tools (`xcode-select --install`). A one-command Mac build comes later (#16).

## Run locally

```sh
npm ci
npm run dev          # the desktop UI in a browser on http://localhost:5173 (no Hermes there)
npm run tauri dev    # the desktop app in its own window, with Hermes
```

`npm run dev` is enough for UI work. Calls to Hermes need the desktop app; in the browser they fail with `no_desktop`.

## Scripts

- `npm run dev`: dev server with hot reload
- `npm run tauri dev` / `npm run tauri build`: the desktop app (Tauri CLI)
- `npm run build`: type-check, then build the web UI into `dist/` (the desktop app loads it)
- `npm run preview`: serve the built `dist/` locally
- `npm run lint`: ESLint and the Prettier check (`npm run format` fixes formatting)
- `npm run typecheck`: TypeScript only
- `npm test`: Vitest + Testing Library
- Rust, in `src-tauri/`: `cargo fmt --all`, `cargo clippy --workspace --all-targets`, `cargo test --workspace` (`cargo test -p hermes-bridge` runs without Tauri's system libraries)

CI (`.github/workflows/ci.yml`, Linux only) runs install, audit, lint, typecheck, test and build of the web UI, and fmt, clippy and tests of the Rust side, on every PR and on pushes to `develop` and `main`.

## Talking to Hermes

- `src-tauri/bridge/` (`hermes-bridge`, plain Rust, no Tauri) is the only code that runs Hermes. Every call goes through `hermes::spawn_hermes(path, args, timeout)`: args as an array (never a shell string), a timeout per call, Hermes's stdout and stderr passed up unchanged. Only CLI output is used; Hermes's files are never read.
- Where Hermes is lives in `connections.rs`: a list with one "This Mac" entry. The `hermes` path is probed (a Mac app started from Finder does not get your shell's PATH: PATH, `~/.local/bin`, `~/bin`, `/opt/homebrew/bin`, `/usr/local/bin`, then one login-shell lookup) or entered by the user (saved in the app's config folder as `connections.json`). The `hermes --version` text is kept per connection.
- `calls.rs` has the calls: `--version`, `profile list` (Hermes has no JSON for it, so the text table is parsed; it fails visibly when the table changes), `kanban list --json`, `pause`, `resume`.
- `src-tauri/src/main.rs` exposes them as Tauri commands, and `src/hermes/bridge.ts` is the typed client the UI uses.

## Apps and windows

- `src/apps/registry.ts` lists every app (id, name, icon, component, default size, optional min size and `singleInstance`). Adding an app = one entry there plus its component; the shell needs no change.
- `src/wm/windowStore.ts` is the window state: one pure reducer (open, focus/z-order, move, resize, minimise, maximise/restore, close) with unit tests next to it. `src/wm/Window.tsx` draws a window with XP.css and moves/resizes it with pointer events.

## Configuration

There are no environment variables. The app title lives in one constant, `APP_TITLE` in `src/config.ts` (the window title is in `src-tauri/tauri.conf.json`).

## Search engines

`index.html` has `<meta name="robots" content="noindex, nofollow">` and `public/robots.txt` disallows everything, left from when the UI was a website. Remove both only when the founder decides to go public.

## Assets

No original Microsoft assets (wallpaper, icons, logos, sounds, font files) belong in this repo. Use own or openly licensed look-alikes and credit them.
