# Development

Back to the [README](../README.md).

Same requirements as in [What you need](../README.md#what-you-need).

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

See also: [Build and install](install.md), and the licence lists in [docs/licenses](licenses/).
