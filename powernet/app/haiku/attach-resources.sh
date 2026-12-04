#!/bin/sh
# Usage: attach-resources.sh <file.rsrc> <executable>
# Called by rules.mk as $(MOZ_POST_PROGRAM_COMMAND) right after linking.
set -e
# Absolute paths: the xres built for a Linux host (arm64 cross builds) turns a relative
# output path into a new file holding only the resources.
rsrc=$(cd "$(dirname "$1")" && pwd)/$(basename "$1")
exe=$(cd "$(dirname "$2")" && pwd)/$(basename "$2")
xres -o "$exe" "$rsrc"
# Cross builds (arm64 on Linux) have no mimeset that understands the target's
# binaries; packaging/haiku/build-hpkg.sh writes the attributes there.
if [ "$(uname -s)" = Haiku ]; then
	mimeset -f "$exe"
fi
