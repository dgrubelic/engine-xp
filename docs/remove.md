# Remove it

Back to the [README](../README.md). See also: [Build and install](install.md).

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
