# Engine XP

A Windows XP style desktop app for macOS that is a shell for the [Hermes Agent](https://hermes-agent.nousresearch.com) you already run on your own computer. The desktop is a web app (Vite + React + TypeScript (strict) with [XP.css](https://github.com/botoxparty/XP.css), MIT) inside a [Tauri 2](https://tauri.app) window; the Rust side talks to Hermes through the `hermes` CLI. No server of ours and no secrets.

Engine XP is not affiliated with, endorsed or sponsored by Microsoft. Windows and Windows XP are trademarks of Microsoft Corporation. The project ships none of Microsoft's assets.

Right now it has the desktop shell (boot, welcome, desktop, taskbar, Start menu), the window manager with two apps (About and Notepad) and the Hermes bridge (no Hermes UI yet).

## Build the app (macOS)

You build Engine XP yourself, on your own Mac, with one command. There is no download.

**You need**

- [Hermes Agent](https://hermes-agent.nousresearch.com) already installed on this Mac. Engine XP is only a window onto it.
- Xcode Command Line Tools: `xcode-select --install` (the full Xcode works too, but is not needed).
- Rust 1.97 or newer, installed with [rustup](https://rustup.rs). Already have it? `rustup update stable`.
- Node.js 24 or newer with npm, from [nodejs.org](https://nodejs.org) (or `nvm install`, which reads `.nvmrc`).

No Apple account, no signing certificate, nothing to pay.

**Build it**

```sh
git clone https://github.com/dgrubelic/engine-xp.git
cd engine-xp
npm run build:mac        # same as: bash scripts/build-mac.sh
```

The script checks the list above first and stops with what is missing and how to get it. Then it installs the npm packages and builds the app. The first build takes several minutes (it compiles all the Rust parts); later ones are faster. At the end it prints where the app is: `src-tauri/target/release/bundle/macos/Engine XP.app`.

**Install and open it**

Drag `Engine XP.app` into your Applications folder and open it like any other app.

The app is not signed with an Apple certificate (that needs a paid Apple account). Built on your own Mac, macOS opens it without asking. If you copied it from somewhere else (a download, AirDrop, another Mac) and macOS says it can't be opened, remove the "downloaded" mark once and open it again:

```sh
xattr -dr com.apple.quarantine "/Applications/Engine XP.app"
```

(Or: try to open it, then System Settings > Privacy & Security > "Open Anyway".)

**Update it**: `git pull`, then `npm run build:mac` again and replace the app in Applications.

## Remove it completely

Quit Engine XP, then:

```sh
rm -rf "/Applications/Engine XP.app"
rm -rf ~/Library/Application\ Support/io.github.dgrubelic.enginexp   # the app's settings (connections.json)
rm -rf ~/Library/Caches/io.github.dgrubelic.enginexp ~/Library/WebKit/io.github.dgrubelic.enginexp
rm -f ~/Library/Preferences/io.github.dgrubelic.enginexp.plist
rm -rf ~/Library/Saved\ Application\ State/io.github.dgrubelic.enginexp.savedState
```

Some of these folders may not exist; that is fine. Finally delete the `engine-xp` folder you cloned (the build output inside it is a few GB).

This leaves Hermes as it is: your agents, chats, settings and keys belong to Hermes, not to Engine XP, and stay where they are.

## Develop

Same prerequisites as above.

```sh
npm ci
npm run dev          # the desktop UI in a browser on http://localhost:5173 (no Hermes there)
npm run tauri dev    # the desktop app in its own window, with Hermes
```

`npm run dev` is enough for UI work. Calls to Hermes need the desktop app; in the browser they fail with `no_desktop`.

## Scripts

- `npm run dev`: dev server with hot reload
- `npm run build:mac`: check the prerequisites and build the release app (`scripts/build-mac.sh`)
- `npm run tauri dev` / `npm run tauri build`: the desktop app (Tauri CLI)
- `npm run build`: type-check, then build the web UI into `dist/` (the desktop app loads it)
- `npm run preview`: serve the built `dist/` locally
- `npm run lint`: ESLint and the Prettier check (`npm run format` fixes formatting)
- `npm run typecheck`: TypeScript only
- `npm test`: Vitest + Testing Library
- Rust, in `src-tauri/`: `cargo fmt --all`, `cargo clippy --workspace --all-targets`, `cargo test --workspace` (`cargo test -p hermes-bridge` runs without Tauri's system libraries)

CI (`.github/workflows/ci.yml`, Linux only) runs install, audit, lint, typecheck, test and build of the web UI, and fmt, clippy and tests of the Rust side, on every PR and on pushes to `develop` and `main`.

## Talking to Hermes

- `src-tauri/bridge/` (`hermes-bridge`, plain Rust, no Tauri) is the only code that runs Hermes. Every one-shot call goes through `hermes::spawn_hermes(path, args, timeout)`: args as an array (never a shell string), a timeout per call, Hermes's stdout and stderr passed up unchanged. Only CLI output is used; Hermes's files are never read.
- Where Hermes is lives in `connections.rs`: a list with one "This Mac" entry. The `hermes` path is probed (a Mac app started from Finder does not get your shell's PATH: PATH, `~/.local/bin`, `~/bin`, `/opt/homebrew/bin`, `/usr/local/bin`, then one login-shell lookup) or entered by the user (saved in the app's config folder as `connections.json`). The `hermes --version` text is kept per connection.
- `calls.rs` has the calls: `--version`, `profile list` (Hermes has no JSON for it, so the text table is parsed; it fails visibly when the table changes), `kanban list --json`, `pause`, `resume`, and `status` (read only for its pause line, so a pause made outside Engine XP shows too).
- `acp.rs` is the live chat: one `hermes -p <profile> acp` per open agent, started through `hermes::start_hermes` (same spawn site, no timeout; stopped by closing its stdin, killed after 3 s if still there; a crash restarts it and reloads open chats with `session/load`). Approvals go to the UI with Hermes's exact options and are answered only by the user's click. Its tests replay a recorded transcript (`bridge/tests/fixtures/acp-transcript.jsonl`, throwaway profile + mock model) through `bridge/tests/fake_acp.py` (needs `python3`).
- `src-tauri/src/main.rs` exposes them as Tauri commands (live chat: `acp_*` commands plus the `acp` event), and `src/hermes/bridge.ts` / `src/hermes/acp.ts` are the typed clients the UI uses.

## Stopping work

- **Stop reply** (chat window, shown while the agent replies) sends Hermes's ACP `session/cancel` for that chat: only the reply in progress stops, the chat stays open. How Hermes ended the turn shows as the reply's last line.
- **Closing a chat window while the agent is still replying also stops Hermes's turn for that chat** (the window sends `session/close`). Closing a window is not the same as leaving the agent working in the background.
- **Pause all…** (Chats, at the bottom of the contact list) runs `hermes pause` after a confirm in Hermes's own words (from `hermes pause --help`): new work stops, turns already running finish. While Hermes is paused, Chats says so with Hermes's status line and a **Resume** button (`hermes resume`). Chats reads the state from `hermes status` when it opens and on Refresh.

## Apps and windows

- `src/apps/registry.ts` lists every app (id, name, icon, component, default size, optional min size and `singleInstance`). Adding an app = one entry there plus its component; the shell needs no change.
- `src/wm/windowStore.ts` is the window state: one pure reducer (open, focus/z-order, move, resize, minimise, maximise/restore, close) with unit tests next to it. `src/wm/Window.tsx` draws a window with XP.css and moves/resizes it with pointer events.

## Configuration

There are no environment variables. The app title lives in one constant, `APP_TITLE` in `src/config.ts` (the window title is in `src-tauri/tauri.conf.json`).

## Search engines

`index.html` has `<meta name="robots" content="noindex, nofollow">` and `public/robots.txt` disallows everything, left from when the UI was a website. Remove both only when the founder decides to go public.

## Assets

No original Microsoft assets (wallpaper, icons, logos, sounds, font files) belong in this repo. Use own or openly licensed look-alikes and credit them.

### Default wallpaper

Default wallpaper: 'Rolling green hills under a bright blue sky' by Shibin Joseph on Unsplash (https://unsplash.com/@shibinjoseph), Unsplash License. Resized, compressed and colour-adjusted.

**This one image (`src/shell/wallpaper.jpg`) is under the [Unsplash License](https://unsplash.com/license), not the repository's licence.** See [NOTICE](NOTICE) and the licence copy in [docs/licenses/unsplash-license.md](docs/licenses/unsplash-license.md).

### Make your own icon set

Engine XP draws every icon itself (our own XP-style set), but you can replace any of them with your own pictures: put image files in a folder on your Mac, name each one after the slot it replaces, and choose that folder once in **Start › Control Panel › Appearance and Themes › Choose folder…**. That is all: there is no list file and nothing to install.

**The file name rule.** `<slot>.<type>` (any size) or `<slot>-<size>.<type>` with size `16`, `24`, `32` or `48`. Slot names are lowercase with hyphens, exactly as in the list below (`nav-back.png`, `folder-16.ico`, `chats.svg`).

**Formats.** `.png`, `.ico` (Engine XP picks the best frame inside by the same size rule) and `.svg` (scales to any size). Up to 1 MB per file; a `.png` up to 1024 × 1024 px (an `.ico` frame up to 256). An SVG is only ever drawn as an image, never put into the page, so a script or link inside it does nothing.

**The size rule.** For an icon shown at N px: `<slot>-N` if it is there; otherwise the plain `<slot>` file; otherwise the nearest larger sized file; otherwise the nearest smaller one. The chosen picture is scaled to N px. When the same name exists in several formats: `.svg`, then `.png`, then `.ico`.

**Fallback.** Per slot: your file, then a known download's file (below), then Engine XP's own icon. A missing or broken file falls back for that slot only, without an error; Control Panel's preview says per slot what was found and where it came from. Files with other names are ignored and never read: Engine XP only asks for the names in this rule (it never lists the folder).

**Wallpapers.** Put pictures (`.jpg`, `.jpeg`, `.png`, `.bmp`) in a `wallpapers` folder inside your folder. They appear in **Display Properties › Desktop › Background** by file name (without the extension). Pictures at the top of your folder are not wallpapers, and folders inside `wallpapers` are not read.

**One folder per kind.** Engine XP keeps up to one folder of each kind: your own set, the high-resolution icon pack and the XP icon collection (both below). Choosing a folder of a kind you already chose replaces it; **Reset** forgets them all. Your own files come first wherever they are.

**The names are stable.** New slots may be added; existing names are never renamed or removed (if one ever has to change, the old name keeps working). Example folder, using names only:

```
My icons/
  folder.svg            every size of the folder icon
  folder-16.png         ...but this one at 16 px
  nav-back-24.png       Back button (toolbar, 24 px; 16 px uses it too)
  chats.ico             Chats, best frame per size
  wallpapers/
    Green hills.jpg
```

Our own built-in set is a worked example of the slots: `src/icons/line/<slot>-16.svg` / `<slot>-32.svg` (toolbar slots `-16`/`-24`) and `src/icons/shell/<slot>.svg` follow the same names.

**Every slot** (a test keeps this list and `src/icons/own-folder.json` the same). Files named after the old slot names `clippy` and `clippy-figure` (before Wingy) still work, as `assistant` and `assistant-figure`; a file with the new name wins.

<!-- slots:start -->

- `chats`: the Chats app (desktop icon, title bar, taskbar, Start menu)
- `folder`: a project folder (desktop, My Computer, folder windows)
- `folder-open`: an open folder (drawn in the set; kept for open-folder views)
- `my-computer`: My Computer (desktop, Start menu, title bar)
- `network`: network places (drawn in the set; kept for later machine windows)
- `control-panel`: Control Panel (Start menu, title bar, Address bar)
- `chat`: one chat (chat windows, chat rows in folders and agent windows)
- `file`: a file in a project folder; also the fallback for an unknown icon
- `agent`: an agent (agent windows, New Project's agent list, Board)
- `agent-online`: an agent that is online (Chats contact list)
- `agent-working`: an agent that is working (Chats contact list)
- `agent-needs-you`: an agent that needs you (Chats contact list)
- `about`: About Engine XP (desktop icon, Start menu, Help menus, About window)
- `notepad`: Notepad (desktop icon, Start menu, title bar, taskbar)
- `error`: error dialogs and error rows
- `warning`: the Confirm Chat Delete dialog
- `assistant`: Wingy, the assistant: its window (title bar, taskbar, All Programs)
- `board`: the Board app (desktop icon, title bar, taskbar, Start menu)
- `patience`: Wingy's Patience, the card game (desktop icon, Start menu, title bar, taskbar, its About box)
- `desktop`: the Desktop place (Address bar, Other Places) and the wallpaper row in Control Panel
- `system-info`: View system information (My Computer task pane)
- `new-chat`: New chat (task panes, agent window toolbar)
- `show-in-finder`: Show in Finder (project folder task pane)
- `nav-back`: Back button in Explorer-style toolbars
- `nav-forward`: Forward button in Explorer-style toolbars
- `nav-up`: Up button in Explorer-style toolbars
- `nav-refresh`: Refresh button in Explorer-style toolbars (project folders, My Computer, Board; also F5)
- `views`: Views button in Explorer-style toolbars
- `go`: Go button next to the Address bar
- `start`: the Start button's mark
- `log-off`: Log Off (Start menu)
- `power`: Turn Off Computer (Start menu)
- `user-picture`: your user picture (Start menu, Welcome screen)
- `assistant-figure`: Wingy's figure on the desktop (48 x 72)
- `assistant-figure-announcing`: Wingy's figure while a balloon is open (48 x 72; without this file the `assistant-figure` file is used)

<!-- slots:end -->

### Known downloads: the high-resolution icon pack and the XP collection

Two free downloads already have the right pictures; Engine XP knows where each slot's file is in them, so you can choose them as they come, without renaming anything. **Those files are Microsoft's property (the pack's artist credits only their own redrawing work). They are not part of this project and are not shipped with it**; Engine XP only reads them from the folder you chose.

- **Windows XP High Resolution Icon Pack** (the recommended one for icons): [github.com/marchmountain/-Windows-XP-High-Resolution-Icon-Pack](https://github.com/marchmountain/-Windows-XP-High-Resolution-Icon-Pack/releases), release **02** (`Windows.XP.High.Resolution.Icon.Pack.2.zip`). Unzip it and choose the `Windows XP High Resolution Icon Pack` folder (or its `Windows XP Icons` folder). It fills 22 slots; the others keep Engine XP's own icons (agent states, chat, new chat, the assistant, Start and your picture have no fitting file there, and no Windows logo is used; Chats uses its MSN Messenger icon). The table is `packs.marchmountain` in `src/icons/own-folder.json`, pinned to the recorded file list of that release in `src/icons/fixtures/marchmountain-02.tsv`.
- **windows-ui-assets** (XP's wallpapers, and icons as a second choice): see the next section. When both are chosen, the pack's icon wins per slot (the order and any per-slot exceptions are data: `order` and `exceptions` in the same file).

### XP's own icons and wallpapers from your Mac (how to)

Engine XP can show the real Windows XP icons and wallpapers if you have them on your Mac. You download them yourself, once; the app only reads them from that folder.

**Those files are Microsoft's property. They are not part of this project and are not shipped with it** (the collection's own README says the same). The font is the Tahoma that already comes with macOS; Engine XP has no font file of its own.

1. **Download the collection.** Open [github.com/bartekl1/windows-ui-assets](https://github.com/bartekl1/windows-ui-assets), click the green **Code** button, then **Download ZIP**. Double-click the ZIP in your Downloads folder to unzip it. You get a folder like `windows-ui-assets-main` with `Icons` and `Wallpapers` inside. Keep it where it is (or move it anywhere you like, then choose it from there).
2. **Choose the folder once.** In Engine XP: **Start › Control Panel › Appearance and Themes**, then **Choose folder…** (on the page or in the task pane on the left). Pick the unzipped folder itself (`windows-ui-assets-main`), not a folder inside it, and click **Open**. One pick covers icons and wallpapers.
3. **Check the preview.** Under **Preview**, the first row is **wallpaper**: "Found: Bliss.bmp and 19 more" when the wallpapers were found, else "Using ours". Every icon row after it says "Found: …" (the file it uses; point at it for the full path) or "Using ours" (Engine XP's own icon for that slot; some slots have no XP file in the collection and always use ours). A file that is there but can't be used is named in red with the reason. The status bar says how many icons came from your folder. The desktop switches to Bliss straight away.
4. **The font.** The **Font** section says which font the desktop is drawn in: "Tahoma (the Tahoma that comes with macOS)" on a normal Mac. A Mac without Tahoma uses Verdana, and the line says so. There is nothing to choose.
5. **Change the wallpaper.** Right-click an empty spot on the desktop › **Properties** (or **Change the desktop background** in Control Panel). On the **Desktop** tab, click a name in the **Background** list (the preview monitor shows it), choose a **Position** (Center, Tile or Stretch), then **Apply** or **OK**. **Cancel** leaves everything as it was. The list holds (None), **Engine XP** (our own photo, the default when no folder is chosen) and every `.bmp`/`.jpg` in the collection's `Wallpapers/Windows XP/Desktop` folder. **Browse...** takes any picture on your Mac (`.bmp`, `.gif`, `.jpg`, `.png`, up to 32 MB and 50 megapixels), adds it to the list and selects it there; it becomes your wallpaper only with **Apply** or **OK** (then it replaces an earlier Browse... picture). Engine XP remembers your choice. A picture that can't be read shows "This picture could not be read." and the desktop keeps our own photo.
6. **Back to the built-in look.** Control Panel › Appearance and Themes › **Reset**. The folder is forgotten (and a Browse... picture too): our own icons, our own wallpaper. Nothing in your folder is changed or deleted.

**If something is not found.** The mapping was made against the collection at commit [`21970f4`](https://github.com/bartekl1/windows-ui-assets/tree/21970f48b8f66b4d44742cb30388c1454512d681) (2026-02-05); **Download ZIP** gives you the newest version, which may have moved or renamed files. If a row says "Using ours" although you expected an XP file: check you picked the top folder (step 2); point at the row to see which file it looks for and check that file is in your folder; or download that commit instead (open the commit link above, then **Code › Download ZIP**) and choose it again. Anything missing simply uses Engine XP's own look, nothing breaks.

#### How it works (developers)

Nothing from the folder is copied into the app or this repo; only the folder's path (and the path of a Browse... picture) is saved, in `own-folder.json` in the app's config folder. Rust (`src-tauri/bridge/src/own_folder.rs`) opens the pickers and does every read; the web view never names a path.

- The mapping is `src/icons/own-folder.json`: each icon slot with its file in the layout of the [windows-ui-assets](https://github.com/bartekl1/windows-ui-assets) collection, `Icons/Windows XP/ico/<source file>/ICON<n>_1.ico` (for example Chats = `shell32.dll/ICON282_1.ico`), as a path from the collection's root. The paths were checked against that repo at commit `21970f4` (2026-02-05); a test pins them to the recorded file list in `src/icons/fixtures/`.
- Either folder works as the pick: the collection's root (the whole repo, downloaded or cloned) or its `Icons/Windows XP` folder. Engine XP tells them apart by looking for the mapped file names; it never reads above the picked folder.
- Any slot also takes the slot-name files of [Make your own icon set](#make-your-own-icon-set) in the picked folder (and in any other chosen folder); they win over the collection's file.
- Wallpapers: the `wallpapers` kind in the same mapping (`Wallpapers/Windows XP/Desktop`, slot `bliss` = the preselected one). Rust lists only that folder and reads only `.bmp`/`.jpg`/`.jpeg` files lying directly in it (bare names directly in the pick only when the pick IS that folder, found by Bliss being there; never in the collection root or the icons folder). Caps: 1 MB per icon (SVG too, #106), 32 MB per wallpaper or Browse... picture (a 4K 24-bit BMP is ~25 MB); the web view also refuses any picture whose header claims more than 50 megapixels before decoding it. A Browse... picture stays pending in Rust's memory until OK/Apply; only then is its path saved. The choice (file name and Position) is kept in the web view's localStorage (`engine-xp.wallpaper`), never the picture.
- The Control Panel text names no collection on purpose.

## Licence

Engine XP is licensed under the MIT License, see [LICENSE](LICENSE). Copyright (c) 2026 Davor Grubelić.

Third-party material: see [NOTICE](NOTICE). Not covered by the MIT licence:

- the default wallpaper (`src/shell/wallpaper.jpg`): Unsplash License, see [docs/licenses/unsplash-license.md](docs/licenses/unsplash-license.md);
- third-party code under its own licences, for example [XP.css](https://github.com/botoxparty/XP.css) (MIT) and the pixel fonts it bundles (two under CC BY-SA 3.0, one free to use per its author; details in NOTICE). Every npm and Rust package that ends up in the app is listed with its licence in [docs/licenses/third-party.md](docs/licenses/third-party.md), generated by `node scripts/third-party-licenses.mjs` (re-run it after dependency changes);
- no Microsoft assets are part of the project. Icons and wallpapers you load from your own folder stay yours and are never shipped.
