#!/bin/sh
# Usage: attach-resources.sh <file.rsrc> <executable>
# Called by rules.mk as $(MOZ_POST_PROGRAM_COMMAND) right after linking.
set -e
rsrc=$(cd "$(dirname "$1")" && pwd)/$(basename "$1")
exe=$(cd "$(dirname "$2")" && pwd)/$(basename "$2")
xres -o "$exe" "$rsrc"
mimeset -f "$exe"
