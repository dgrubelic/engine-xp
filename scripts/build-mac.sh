#!/usr/bin/env bash
# Builds the Engine XP app for this Mac from source, in one go:
#   1. checks the prerequisites and says what is missing and how to get it,
#   2. installs the npm packages (npm ci),
#   3. builds the release app (npm run tauri build) and prints where it is.
# Usage: bash scripts/build-mac.sh   (or: npm run build:mac)
#
# Written for the bash 3.2 that ships with macOS: no associative arrays, no mapfile.
set -euo pipefail

cd "$(dirname "$0")/.."

# Oldest Rust that builds our locked crates (Cargo.lock: cargo-platform 0.3.5, used by
# tauri-build, needs 1.97). Raise it when an update needs a newer one.
MIN_RUST_MAJOR=1
MIN_RUST_MINOR=97
# Node major version from .nvmrc (the one the project is tested with).
MIN_NODE=$(tr -dc '0-9' <.nvmrc)
APP_NAME="Engine XP"
APP_PATH="src-tauri/target/release/bundle/macos/$APP_NAME.app"

problems=""
missing() {
  # $1 = what is wrong, $2 = how to fix it
  problems="$problems
  - $1
    $2"
}

has() { command -v "$1" >/dev/null 2>&1; }

# The major and minor number of a version string such as "rustc 1.97.0 (...)" or "v24.3.0".
version_part() {
  printf '%s\n' "$1" | sed -E 's/^[^0-9]*([0-9]+)\.([0-9]+).*$/\1 \2/'
}

echo "Checking what the build needs..."

if [ "$(uname -s)" != "Darwin" ]; then
  missing "This is not a Mac." \
    "Engine XP is a macOS app: run this script on a Mac."
fi

# Xcode Command Line Tools (compiler, linker, codesign). Don't call clang or git before this
# check: on a Mac without the tools they only open an install dialog.
if ! has xcode-select || ! xcode-select -p >/dev/null 2>&1; then
  missing "Xcode Command Line Tools are not installed." \
    "Run: xcode-select --install   (then run this script again)"
fi

if ! has cargo || ! has rustc; then
  if [ -x "$HOME/.cargo/bin/cargo" ]; then
    missing "Rust is installed but not on this Terminal's PATH." \
      "Open a new Terminal window (or run: source \"\$HOME/.cargo/env\") and run this script again."
  else
    missing "Rust is not installed." \
      "Install it with rustup: https://rustup.rs (then open a new Terminal window)."
  fi
else
  read -r rust_major rust_minor <<EOF
$(version_part "$(rustc --version)")
EOF
  if [ "$rust_major" -lt "$MIN_RUST_MAJOR" ] ||
    { [ "$rust_major" -eq "$MIN_RUST_MAJOR" ] && [ "$rust_minor" -lt "$MIN_RUST_MINOR" ]; }; then
    missing "Rust $rust_major.$rust_minor is too old (needs $MIN_RUST_MAJOR.$MIN_RUST_MINOR or newer)." \
      "Run: rustup update stable"
  fi
fi

if ! has node || ! has npm; then
  missing "Node.js $MIN_NODE (with npm) is not installed." \
    "Install Node.js $MIN_NODE or newer from https://nodejs.org (or with nvm: nvm install)."
else
  read -r node_major _ <<EOF
$(version_part "$(node --version)")
EOF
  if [ "$node_major" -lt "$MIN_NODE" ]; then
    missing "Node.js $node_major is too old (needs $MIN_NODE or newer)." \
      "Install Node.js $MIN_NODE from https://nodejs.org (or with nvm: nvm install)."
  fi
fi

if [ -n "$problems" ]; then
  echo
  echo "Can't build yet. Missing or too old:$problems"
  echo
  echo "Fix these, then run this script again. Details: README.md, \"Build the app\"."
  exit 1
fi

echo "All there. Installing npm packages..."
npm ci

echo
echo "Building the app (the first build compiles every Rust crate: several minutes)..."
npm run tauri build -- --bundles app

if [ ! -d "$APP_PATH" ]; then
  echo
  echo "The build finished, but $APP_PATH is not there. Look at the output above." >&2
  exit 1
fi

echo
echo "Done. Your app: $PWD/$APP_PATH"
echo "Install it: drag it into Applications in Finder (open -R \"$APP_PATH\" shows it), or run"
echo "  ditto \"$APP_PATH\" \"/Applications/$APP_NAME.app\""
echo "Engine XP needs Hermes already installed on this Mac."
