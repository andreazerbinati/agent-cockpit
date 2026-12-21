#!/usr/bin/env bash
# Creates "Agent Cockpit.app" in the repository root: a launcher you can double-click, drag to the
# Dock or move to /Applications. It builds the app and starts it without opening a Terminal window.
# The launcher holds the absolute path of this repository, so run this script again if you move it.
# Output of the last launch is in ~/Library/Logs/Agent Cockpit.log.
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
app="$root/Agent Cockpit.app"

rm -rf "$app"
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources"
cp "$root/build/icon.icns" "$app/Contents/Resources/icon.icns"

cat > "$app/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleName</key><string>Agent Cockpit Launcher</string>
  <key>CFBundleIdentifier</key><string>local.agent-cockpit.launcher</string>
  <key>CFBundleExecutable</key><string>launch</string>
  <key>CFBundleIconFile</key><string>icon.icns</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>LSUIElement</key><true/>
</dict></plist>
PLIST

cat > "$app/Contents/MacOS/launch" <<LAUNCH
#!/bin/zsh -l
# -l loads the login shell, so node and npm are on PATH.
cd "$root" || exit 1
{ [ -d node_modules ] || npm install; npm run build && npm start; } > "\$HOME/Library/Logs/Agent Cockpit.log" 2>&1
LAUNCH
chmod +x "$app/Contents/MacOS/launch"
codesign --force --sign - "$app" >/dev/null 2>&1 || true
echo "Created $app"
