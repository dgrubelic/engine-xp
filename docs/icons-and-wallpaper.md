# Your own icons and wallpaper

Back to the [README](../README.md). See also: [Using the app](using-the-app.md).

Engine XP draws every icon itself, in its own XP-style set, and comes with its own wallpaper. You can replace any icon and add wallpapers from a folder on your Mac.

**No original Microsoft files ship with Engine XP.** If you want the real XP look, you load those files yourself from your own folder; the app only reads them there and never copies them.

## Make your own icon set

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

## Every slot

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
- `question`: question dialogs, 32 px (Confirm Take Off Agent)
- `picture`: a wallpaper in Display Properties' Background list
- `assistant`: Wingy, the assistant: its window (title bar, taskbar, All Programs)
- `board`: the Board app (desktop icon, title bar, taskbar, Start menu)
- `patience`: Wingy's Patience, the card game (desktop icon, Start menu, title bar, taskbar, its About box)
- `skills`: the Skills window (title bar, taskbar, its Control Panel category)
- `skill`: one skill in the Skills window's list
- `skill-essential`: a skill Hermes keeps on for every agent (hermes-agent) in the Skills list
- `skills-add`: Add New Skills in the Skills window's left bar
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

## Known downloads: the high-resolution icon pack and the XP collection

Two free downloads already have the right pictures. Engine XP knows where each slot's file is in them, so you can choose them as they come, without renaming anything. **Those files are Microsoft's property** (the pack's artist credits only their own redrawing work). **They are not part of this project and don't ship with it**; Engine XP only reads them from the folder you chose.

- **Windows XP High Resolution Icon Pack**, the recommended one for icons: [github.com/marchmountain/-Windows-XP-High-Resolution-Icon-Pack](https://github.com/marchmountain/-Windows-XP-High-Resolution-Icon-Pack/releases), release **02** (`Windows.XP.High.Resolution.Icon.Pack.2.zip`). Unzip it and choose the `Windows XP High Resolution Icon Pack` folder (or its `Windows XP Icons` folder). It fills 24 slots. The rest keep Engine XP's own icons: the agent states, chat, new chat, the assistant, Wingy's Patience, Start and your picture have no fitting file there, and no Windows logo is used. Chats uses the pack's MSN Messenger icon.
- **windows-ui-assets**, for XP's wallpapers, and icons as a second choice: steps below. When you choose both, the icon pack wins for each slot it fills.

## XP's own icons and wallpapers from your Mac

1. **Download the collection.** Open [github.com/bartekl1/windows-ui-assets](https://github.com/bartekl1/windows-ui-assets), click the green **Code** button, then **Download ZIP**. Double-click the ZIP in Downloads to unzip it. You get a folder like `windows-ui-assets-main` with `Icons` and `Wallpapers` inside. Leave it there or move it anywhere you like.
2. **Choose the folder once.** In Engine XP: **Start › Control Panel › Appearance and Themes**, then **Choose folder…** (on the page or in the task pane on the left). Pick the unzipped folder itself (`windows-ui-assets-main`), not a folder inside it, and click **Open**. One pick covers icons and wallpapers.
3. **Check the preview.** Under **Preview**, the first row is **wallpaper**: "Found: Bliss.bmp and 19 more" when the wallpapers were found, otherwise "Using ours". Each icon row after it says "Found: …" (point at it for the full path) or "Using ours" (Engine XP's own icon; some slots have no XP file in the collection). A file that's there but can't be used is named in red, with the reason. The status bar says how many icons came from your folder, and the desktop switches to Bliss straight away.
4. **The font.** The **Font** section says which font the desktop uses: the Tahoma that comes with macOS on a normal Mac, or Verdana on a Mac without Tahoma. Engine XP ships no font file of its own for this, and there's nothing to choose.
5. **Change the wallpaper.** Right-click an empty spot on the desktop › **Properties** (or **Change the desktop background** in Control Panel). On the **Desktop** tab, click a name in the **Background** list (the preview monitor shows it), choose a **Position** (Center, Tile or Stretch), then **Apply** or **OK**. **Cancel** leaves everything as it was. The list holds (None), **Engine XP** (our own photo, the default), the pictures in your `wallpapers` folder, and every `.bmp`/`.jpg` in the collection's `Wallpapers/Windows XP/Desktop` folder. **Browse...** takes any picture on your Mac (`.bmp`, `.gif`, `.jpg`, `.png`, up to 32 MB and 50 megapixels) and adds it to the list; it becomes your wallpaper only when you click **Apply** or **OK**. Engine XP remembers your choice. A picture that can't be read shows "This picture could not be read." and the desktop keeps our own photo.
6. **Back to the built-in look.** Control Panel › Appearance and Themes › **Reset**. Engine XP forgets the folder (and any Browse... picture) and goes back to its own icons and wallpaper. Nothing in your folder is changed or deleted.

**If something isn't found.** The mapping was made against the collection at commit [`21970f4`](https://github.com/bartekl1/windows-ui-assets/tree/21970f48b8f66b4d44742cb30388c1454512d681) (2026-02-05). **Download ZIP** gives you the newest version, which may have moved or renamed files. If a row says "Using ours" where you expected an XP file: check that you picked the top folder (step 2), point at the row to see which file it looks for, or download that commit instead (open the commit link, then **Code › Download ZIP**) and choose it again. Anything missing just uses Engine XP's own look.

Engine XP saves only the folder's path (and the path of a Browse... picture), in its settings folder. Nothing from your folder is copied into the app.
