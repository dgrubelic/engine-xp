# Engine XP

Engine XP is a Windows XP style desktop for your Mac that runs your real [Hermes Agent](https://hermes-agent.nousresearch.com): your agents are contacts you chat with, their approvals pop up as dialogs, and your Hermes boards open as a task list, all through the Hermes already installed on your machine. The XP recreations you may have seen are look-alikes in a browser tab; this one is a working desktop app for real agents, with no server in between.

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

When it's done, the app is in `src-tauri/target/release/bundle/macos/Engine XP.app`. Drag it into your Applications folder.

What the script checks, how to open the app if macOS won't, and how to update: [Build and install](docs/install.md).

## First start

Engine XP boots like XP did: a boot screen, then the Welcome screen. Click **Guest** to log in (there are no accounts and no password). You land on the desktop with My Computer, Chats, the Board and the other apps as icons, one folder for each of your Hermes projects, and Wingy in the bottom-right corner.

The tray icon next to the clock shows whether Engine XP found Hermes: green when it did, red when it didn't. A Mac app started from Finder doesn't see your Terminal's PATH, so Engine XP looks in the usual places (`~/.local/bin`, `~/bin`, `/opt/homebrew/bin`, `/usr/local/bin` and your login shell). If it still can't find `hermes`, Chats lets you enter the path.

Opening Engine XP changes nothing in your Hermes. It reads your agents, chats, projects, boards and skills through the `hermes` command. Something changes only when you click to do it: send a message, answer an approval, add an agent, create a project, change a model, turn a skill on or off, delete a chat or pause Hermes.

## What's inside

- **Chats.** Every Hermes agent (profile) is a contact; every chat opens in its own Messenger-style window, with live replies and tool activity. [More](docs/using-the-app.md#chats)
- **Board.** A read-only view of your Hermes boards, in an Outlook-style task list with a reading pane. [More](docs/using-the-app.md#board)
- **Skills.** Which skills each agent has, turn them on or off, and search the Hermes skills hub, in an Add or Remove Programs style window (Control Panel > Skills). [More](docs/using-the-app.md#skills)
- **Wingy.** The assistant on your desktop. When an agent needs you, Wingy says so in a balloon. [More](docs/using-the-app.md#wingy)
- **Wingy's Patience.** A card game for while your agents work: our own game on Klondike rules, with our own cards. [More](docs/using-the-app.md#wingys-patience)

## Your own icons and wallpaper

Engine XP draws every icon itself, and no original Microsoft files ship with it. For the real XP look, load an icon pack and wallpapers from your own folder: [Your own icons and wallpaper](docs/icons-and-wallpaper.md).

## More

- [Using the app](docs/using-the-app.md): Chats, Board, Wingy, Wingy's Patience
- [Your own icons and wallpaper](docs/icons-and-wallpaper.md)
- [Build and install](docs/install.md)
- [Remove it](docs/remove.md)
- [Development](docs/development.md)

## Licence

Engine XP is under the MIT License, see [LICENSE](LICENSE). Copyright (c) 2026 Davor Grubelić.

[NOTICE](NOTICE) lists what the MIT License doesn't cover, each under its own licence:

- the default wallpaper (`src/shell/wallpaper.jpg`), "Rolling green hills under a bright blue sky" by Shibin Joseph on [Unsplash](https://unsplash.com/@shibinjoseph), under the [Unsplash License](https://unsplash.com/license) (copy in [docs/licenses/unsplash-license.md](docs/licenses/unsplash-license.md));
- [XP.css](https://github.com/botoxparty/XP.css) (MIT) and the pixel fonts it bundles;
- the Perfect DOS VGA 437 font by Zeh Fernando;
- every npm and Rust package in the app, listed with its licence in [docs/licenses/third-party.md](docs/licenses/third-party.md).

No Microsoft assets are part of this project. Icons and wallpapers you load from your own folder stay yours and are never shipped.

Engine XP is not affiliated with or endorsed by Microsoft or Nous Research. Windows and Windows XP are trademarks of Microsoft Corporation.
