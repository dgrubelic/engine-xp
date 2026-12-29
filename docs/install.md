# Build and install

Back to the [README](../README.md). Check [What you need](../README.md#what-you-need) first.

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

Next: [First start](../README.md#first-start), then [Using the app](using-the-app.md). To take it off your Mac again: [Remove it](remove.md).
