#!/bin/sh
# tools/sync-shields.sh [SHIELDS_REPO]: copy Shields' core (engine, lists, request
# policy, De-AMP/redirect skipping, settings page, strings) into powernet/shields/.
# PowerNet has its own front end (chrome/content/shields-ui.js) instead of
# Shields' ShieldsUI.jsm and bootstrap.js, which are written for Basilisk's window.
set -eu
src=${1:-$HOME/Projects/basilisk-shields}
dst=$(cd "$(dirname "$0")/.." && pwd)/powernet/shields
rev=$(git -C "$src" rev-parse --short HEAD)
ver=$(sed -n 's:.*<em\:version>\(.*\)</em\:version>.*:\1:p' "$src/install.rdf")
rm -rf "$dst"
mkdir -p "$dst/modules" "$dst/skin"
# ShieldsScriptlets started in PowerNet: syncing from a Shields without it stops here.
for m in Shields ShieldsPolicy ShieldsEngine ShieldsDebounce ShieldsScriptlets; do
	cp "$src/modules/$m.jsm" "$dst/modules/"
done
cp "$src/modules/debounce-rules.json" "$dst/modules/"
cp -r "$src/content" "$src/locale" "$dst/"
cp "$src/skin/options.css" "$dst/skin/"
cp "$src/LICENSE" "$dst/LICENSE"
cat > "$dst/PROVENANCE" <<P
Shields $ver, from https://github.com/idumych/basilisk-shields at $rev
(copied unchanged by tools/sync-shields.sh; MPL-2.0, see LICENSE and the
Ported-from notes in modules/). Not copied: bootstrap.js and ShieldsUI.jsm
(Basilisk's window); PowerNet's front end is chrome/content/shields-ui.js.
P
echo "copied Shields $ver ($rev) to $dst"
