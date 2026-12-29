# Engine XP

Engine XP is a Windows XP style desktop for your Mac that runs your real [Hermes Agent](https://hermes-agent.nousresearch.com): your agents are contacts you chat with, their approvals pop up as dialogs, and your Hermes boards open as a task list, all through the Hermes already installed on your machine. The XP recreations you may have seen are look-alikes in a browser tab; this one is a working desktop app for real agents, with no server in between.

<!-- SCREENSHOTS: added by the founder from his Mac before launch -->

## What you need

- **A Mac.** Tried on Macs with an Apple chip. The build script makes the app for the Mac you run it on, so an Intel Mac should work too, but nobody has tried one yet.
- **Hermes Agent**, installed on the same Mac and set up with a model that works: `hermes chat` in Terminal should get you a reply. Install: [hermes-agent.nousresearch.com](https://hermes-agent.nousresearch.com). If the model doesn't answer, fix it in Hermes first (`hermes model`); Engine XP only shows what Hermes says.
- **Xcode Command Line Tools**: `xcode-select --install` (full Xcode works too, but you don't need it).
- **Rust 1.97 or newer**, from [rustup.rs](https://rustup.rs). Already have it? `rustup update stable`.
- **Node.js 24 or newer**, with npm, from [nodejs.org](https://nodejs.org). With nvm, `nvm install` reads the version from `.nvmrc`.

No Apple account, no signing certificate, nothing to pay.

## Build the app

There is no download. You build Engine XP on your own Mac with one command:

```sh
git clone https://github.com/dgrubelic/engine-xp.git
cd engine-xp
npm run build:mac
```

(`npm run build:mac` runs `bash scripts/build-mac.sh`.)

The script first checks the tools above (Xcode Command Line Tools, Rust, Node.js). If something is missing or too old, it stops and tells you how to fix it. Then it installs the npm packages and builds the app. The first build takes several minutes because it compiles all the Rust parts; later builds are faster. When it's done, it prints where the app is:

```
src-tauri/target/release/bundle/macos/Engine XP.app
```

**Install it.** Drag `Engine XP.app` into your Applications folder (`open -R "src-tauri/target/release/bundle/macos/Engine XP.app"` shows it in Finder), or copy it from Terminal:

```sh
ditto "src-tauri/target/release/bundle/macos/Engine XP.app" "/Applications/Engine XP.app"
```

**Open it.** The app isn't signed with an Apple certificate (that needs a paid Apple account). An app you built on your own Mac opens without a question. If you copied it from somewhere else (a download, AirDrop, another Mac) and macOS says it can't be opened, remove the "downloaded" mark once and try again:

```sh
xattr -dr com.apple.quarantine "/Applications/Engine XP.app"
```

Or try to open it, then go to System Settings › Privacy & Security and click **Open Anyway**.

**Update it.** `git pull`, run `npm run build:mac` again and replace the app in Applications.

## First start

Engine XP boots like XP did: a boot screen, then the Welcome screen. Click **Guest** to log in (there are no accounts and no password). You land on the desktop with My Computer, Chats, the Board and the other apps as icons, one folder for each of your Hermes projects, and Wingy in the bottom-right corner.

The tray icon next to the clock shows whether Engine XP found Hermes: green when it did, red when it didn't. A Mac app started from Finder doesn't see your Terminal's PATH, so Engine XP looks in the usual places (`~/.local/bin`, `~/bin`, `/opt/homebrew/bin`, `/usr/local/bin` and your login shell). If it still can't find `hermes`, Chats lets you enter the path.

Opening Engine XP changes nothing in your Hermes. It reads your agents, chats, projects and boards through the `hermes` command. Something changes only when you click to do it: send a message, answer an approval, add an agent, create a project, change a model, delete a chat or pause Hermes.

## What's inside

### Chats

Every Hermes agent (profile) is a contact, sorted into Needs you, Working and Online. Double-click one to open its window with its chats, grouped by project; every chat opens in its own Messenger-style window, with live replies and tool activity. **Add an agent** puts a new one in Hermes, and **Change model** sets an agent's default model.

When an agent asks for permission, you get a dialog with Hermes's exact options. Only your click answers it; Engine XP never answers on its own.

Stopping work:

- **Stop reply** stops the reply in progress. The chat stays open.
- Closing a chat window while the agent is replying also stops that turn.
- **Pause all agents…**, at the bottom of the contact list, runs `hermes pause` after you confirm: new work stops, turns already running finish. While Hermes is paused, Chats says so and offers **Resume**.

Your Hermes projects are folders on the desktop. Open one to see its chats grouped by agent, plus the project's real files (they open in your Mac's default app). **New Project** creates a project in Hermes.

### Board

A read-only view of your Hermes boards, in an Outlook-style task list with a reading pane. It shows the tasks from every board, done ones included, and you can open the chat of the agent working on a task. You can't change tasks from here; use Hermes for that.

### Wingy

Wingy is the assistant on your desktop. When an agent needs you, Wingy says so in a balloon, with a button that takes you to that chat. Wingy also tells you when an agent has finished, keeps a log, and sends a macOS notification when Engine XP isn't in front. Click Wingy to see everything that's waiting. Wingy never answers anything for you.

### Wingy's Patience

A card game for while your agents work: our own game on Klondike rules, with our own cards. The status bar shows "N agents working" (running Board tasks), and Wingy still pops up over the game when an agent needs you.

## Your own icons and wallpaper

Engine XP draws every icon itself, in its own XP-style set, and comes with its own wallpaper. You can replace any icon and add wallpapers from a folder on your Mac.

**No original Microsoft files ship with Engine XP.** If you want the real XP look, you load those files yourself from your own folder; the app only reads them there and never copies them.

### Make your own icon set

Put image files in a folder, name each one after the slot it replaces, and choose that folder once in **Start › Control Panel › Appearance and Themes › Choose folder…**. That's all: no list file, nothing to install.

**File names.** `<slot>.<type>` (any size) or `<slot>-<size>.<type>` with size `16`, `24`, `32` or `48`. Slot names are lowercase with hyphens, exactly as in the list below, for example `nav-back.png`, `folder-16.ico`, `chats.svg`.

**Formats.** `.png`, `.ico` (Engine XP picks the best frame inside by the size rule) and `.svg` (scales to any size). Up to 1 MB per file; a `.png` up to 1024 × 1024 px, an `.ico` frame up to 256. An SVG is only ever drawn as an image, so a script or link inside it does nothing.

**Which file is used.** For an icon shown at N px: `<slot>-N` if it's there; otherwise the plain `<slot>` file; otherwise the nearest larger sized file; otherwise the nearest smaller one. The picture is scaled to N px. If the same name exists in several formats, `.svg` wins, then `.png`, then `.ico`.

**Fallback.** For each slot: your file, then a known download's file (see below), then Engine XP's own icon. A missing or broken file falls back for that slot only, without an error. Control Panel's preview shows, slot by slot, what was found and where it came from. Files with other names are ignored and never read: Engine XP asks only for the names in this rule and never lists the folder.

**Wallpapers.** Put pictures (`.jpg`, `.jpeg`, `.png`, `.bmp`) in a `wallpapers` folder inside your folder. They appear in **Display Properties › Desktop › Background** by file name, without the extension. Pictures at the top of your folder aren't wallpapers, and folders inside `wallpapers` aren't read.

**One folder per kind.** Engine XP keeps up to one folder of each kind: your own set, the high-resolution icon pack and the XP collection (both below). Choosing a folder of a kind you already chose replaces it; **Reset** forgets them all. Your own files always come first.

Example:

```
My icons/
  folder.svg            every size of the folder icon
  folder-16.png         ...but this one at 16 px
  nav-back-24.png       Back button (toolbar, 24 px; 16 px uses it too)
  chats.ico             Chats, best frame per size
  wallpapers/
    Green hills.jpg
```

The built-in set in the repo follows the same names: `src/icons/line/<slot>-16.svg` / `<slot>-32.svg` (toolbar slots `-16`/`-24`) and `src/icons/shell/<slot>.svg`.

### Every slot

The slot names are stable. New slots may be added; existing names are never renamed or removed (if one ever has to change, the old name keeps working).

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
- `warning`: warning dialogs, 32 px (Confirm Chat Delete, Pause all)
- `picture`: a wallpaper in Display Properties' Background list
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

Two free downloads already have the right pictures. Engine XP knows where each slot's file is in them, so you can choose them as they come, without renaming anything. **Those files are Microsoft's property** (the pack's artist credits only their own redrawing work). **They are not part of this project and don't ship with it**; Engine XP only reads them from the folder you chose.

- **Windows XP High Resolution Icon Pack**, the recommended one for icons: [github.com/marchmountain/-Windows-XP-High-Resolution-Icon-Pack](https://github.com/marchmountain/-Windows-XP-High-Resolution-Icon-Pack/releases), release **02** (`Windows.XP.High.Resolution.Icon.Pack.2.zip`). Unzip it and choose the `Windows XP High Resolution Icon Pack` folder (or its `Windows XP Icons` folder). It fills 24 slots. The rest keep Engine XP's own icons: the agent states, chat, new chat, the assistant, Wingy's Patience, Start and your picture have no fitting file there, and no Windows logo is used. Chats uses the pack's MSN Messenger icon.
- **windows-ui-assets**, for XP's wallpapers, and icons as a second choice: steps below. When you choose both, the icon pack wins for each slot it fills.

### XP's own icons and wallpapers from your Mac

1. **Download the collection.** Open [github.com/bartekl1/windows-ui-assets](https://github.com/bartekl1/windows-ui-assets), click the green **Code** button, then **Download ZIP**. Double-click the ZIP in Downloads to unzip it. You get a folder like `windows-ui-assets-main` with `Icons` and `Wallpapers` inside. Leave it there or move it anywhere you like.
2. **Choose the folder once.** In Engine XP: **Start › Control Panel › Appearance and Themes**, then **Choose folder…** (on the page or in the task pane on the left). Pick the unzipped folder itself (`windows-ui-assets-main`), not a folder inside it, and click **Open**. One pick covers icons and wallpapers.
3. **Check the preview.** Under **Preview**, the first row is **wallpaper**: "Found: Bliss.bmp and 19 more" when the wallpapers were found, otherwise "Using ours". Each icon row after it says "Found: …" (point at it for the full path) or "Using ours" (Engine XP's own icon; some slots have no XP file in the collection). A file that's there but can't be used is named in red, with the reason. The status bar says how many icons came from your folder, and the desktop switches to Bliss straight away.
4. **The font.** The **Font** section says which font the desktop uses: the Tahoma that comes with macOS on a normal Mac, or Verdana on a Mac without Tahoma. Engine XP ships no font file of its own for this, and there's nothing to choose.
5. **Change the wallpaper.** Right-click an empty spot on the desktop › **Properties** (or **Change the desktop background** in Control Panel). On the **Desktop** tab, click a name in the **Background** list (the preview monitor shows it), choose a **Position** (Center, Tile or Stretch), then **Apply** or **OK**. **Cancel** leaves everything as it was. The list holds (None), **Engine XP** (our own photo, the default), the pictures in your `wallpapers` folder, and every `.bmp`/`.jpg` in the collection's `Wallpapers/Windows XP/Desktop` folder. **Browse...** takes any picture on your Mac (`.bmp`, `.gif`, `.jpg`, `.png`, up to 32 MB and 50 megapixels) and adds it to the list; it becomes your wallpaper only when you click **Apply** or **OK**. Engine XP remembers your choice. A picture that can't be read shows "This picture could not be read." and the desktop keeps our own photo.
6. **Back to the built-in look.** Control Panel › Appearance and Themes › **Reset**. Engine XP forgets the folder (and any Browse... picture) and goes back to its own icons and wallpaper. Nothing in your folder is changed or deleted.

**If something isn't found.** The mapping was made against the collection at commit [`21970f4`](https://github.com/bartekl1/windows-ui-assets/tree/21970f48b8f66b4d44742cb30388c1454512d681) (2026-02-05). **Download ZIP** gives you the newest version, which may have moved or renamed files. If a row says "Using ours" where you expected an XP file: check that you picked the top folder (step 2), point at the row to see which file it looks for, or download that commit instead (open the commit link, then **Code › Download ZIP**) and choose it again. Anything missing just uses Engine XP's own look.

Engine XP saves only the folder's path (and the path of a Browse... picture), in its settings folder. Nothing from your folder is copied into the app.

## Remove it

Quit Engine XP, then:

```sh
rm -rf "/Applications/Engine XP.app"
rm -rf ~/Library/Application\ Support/io.github.dgrubelic.enginexp   # the app's settings
rm -rf ~/Library/Caches/io.github.dgrubelic.enginexp ~/Library/WebKit/io.github.dgrubelic.enginexp
rm -f ~/Library/Preferences/io.github.dgrubelic.enginexp.plist
rm -rf ~/Library/Saved\ Application\ State/io.github.dgrubelic.enginexp.savedState
```

Some of these may not exist; that's fine. Then delete the `engine-xp` folder you cloned (the build output inside it takes a few GB).

There's nothing to undo in Hermes. Your agents, chats, settings and keys belong to Hermes and stay where they are.

## Development

Same requirements as above.

```sh
npm ci
npm run dev          # the desktop in a browser at http://localhost:5173 (no Hermes there)
npm run tauri dev    # the desktop app in its own window, with Hermes
```

`npm run dev` is enough for UI work. Calls to Hermes need the desktop app; in the browser an error dialog says "Hermes is reachable only from the desktop app (npm run tauri dev)."

The checks to run before a pull request:

```sh
# web, in the repo root
npm ci && npm audit --audit-level=high && npm run lint && npm run typecheck && npm test && npm run build

# Rust, in src-tauri/
mkdir -p ../dist
cargo fmt --all --check && cargo clippy --workspace --all-targets --locked -- -D warnings && cargo test --workspace --locked
```

`npm run format` fixes formatting. The bridge's chat tests need `python3`.

When dependencies change, re-run `node scripts/third-party-licenses.mjs` to update the third-party licence list.

## Licence

Engine XP is under the MIT License, see [LICENSE](LICENSE). Copyright (c) 2026 Davor Grubelić.

[NOTICE](NOTICE) lists what the MIT License doesn't cover, each under its own licence:

- the default wallpaper (`src/shell/wallpaper.jpg`), "Rolling green hills under a bright blue sky" by Shibin Joseph on [Unsplash](https://unsplash.com/@shibinjoseph), under the [Unsplash License](https://unsplash.com/license) (copy in [docs/licenses/unsplash-license.md](docs/licenses/unsplash-license.md));
- [XP.css](https://github.com/botoxparty/XP.css) (MIT) and the pixel fonts it bundles;
- the Perfect DOS VGA 437 font by Zeh Fernando;
- every npm and Rust package in the app, listed with its licence in [docs/licenses/third-party.md](docs/licenses/third-party.md).

No Microsoft assets are part of this project. Icons and wallpapers you load from your own folder stay yours and are never shipped.

Engine XP is not affiliated with or endorsed by Microsoft or Nous Research. Windows and Windows XP are trademarks of Microsoft Corporation.
