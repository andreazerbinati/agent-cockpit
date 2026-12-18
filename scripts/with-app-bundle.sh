#!/usr/bin/env bash
# Runs a command (electron-vite dev or preview) with Electron started from a copy of Electron.app
# named "Agent Cockpit", so that on macOS the Dock and the menu bar show the app's name and icon
# instead of Electron's. electron-vite reads the executable from ELECTRON_EXEC_PATH.
# The copy lives in node_modules/.cache and is rebuilt when Electron or build/icon.icns changes.
# On APFS it is a clone, so it takes no extra disk space. Elsewhere than macOS the command runs as is.
set -euo pipefail

if [[ "$(uname)" != Darwin ]]; then exec "$@"; fi

root="$(cd "$(dirname "$0")/.." && pwd)"
source_app="$root/node_modules/electron/dist/Electron.app"
icon="$root/build/icon.icns"
cache="$root/node_modules/.cache/agent-cockpit"
app="$cache/Agent Cockpit.app"

electron_version="$(node -p 'require(process.argv[1]).version' "$root/node_modules/electron/package.json")"
stamp="$electron_version $(shasum "$icon" | cut -d ' ' -f 1)"

if [[ ! -d "$app" || "$(cat "$cache/stamp" 2>/dev/null)" != "$stamp" ]]; then
  rm -rf "$app"
  mkdir -p "$cache"
  cp -cR "$source_app" "$app" 2>/dev/null || { rm -rf "$app"; cp -R "$source_app" "$app"; }
  /usr/libexec/PlistBuddy \
    -c 'Set :CFBundleName Agent Cockpit' \
    -c 'Set :CFBundleDisplayName Agent Cockpit' \
    -c 'Set :CFBundleIdentifier local.agent-cockpit' \
    -c 'Set :CFBundleIconFile icon.icns' \
    "$app/Contents/Info.plist"
  cp "$icon" "$app/Contents/Resources/icon.icns"
  # Editing Info.plist breaks Electron's signature; sign the copy again, ad hoc.
  codesign --force --deep --sign - "$app" >/dev/null 2>&1
  echo "$stamp" > "$cache/stamp"
fi

export ELECTRON_EXEC_PATH="$app/Contents/MacOS/Electron"
exec "$@"
