#!/bin/sh
# Build powernet-<VERSION>-<REVISION>-<arch>.hpkg from a packaged objdir.
#
#   make -C OBJDIR package MOZ_DISABLE_PRECOMPILED_STARTUPCACHE=1  # stages OBJDIR/dist/powernet
#   packaging/haiku/build-hpkg.sh [OBJDIR] [OUTDIR] [ARCH]
#
# ARCH is x86_64 (default; run on Haiku, needs package and mimeset) or arm64
# (Renku OS; run on the Linux build host with the cross tools' package and
# addattr on PATH, see packaging/haiku/arm64/README.md). Installs to apps/PowerNet with a
# Deskbar link and bin/powernet, the TeX Gyre fonts as system fonts in
# data/fonts/otfonts/PowerNet (page content can't use chrome's @font-face
# fonts), and the licence texts. Version and requirements come from haiku-app.env.
set -e

here=$(cd "$(dirname "$0")" && pwd)
top=$(cd "$here/../.." && pwd)
. "$top/haiku-app.env"
objdir=${1:-${MOZ_OBJDIR:-$top/../obj}}
outdir=${2:-.}
arch=${3:-x86_64}
appdir="$objdir/dist/powernet"
requires=$HPKG_REQUIRES_EXTRA
[ "$arch" = arm64 ] && requires=${HPKG_REQUIRES_ARM64-$HPKG_REQUIRES_EXTRA}
fonts="$top/powernet/chrome/skin/fonts"

if [ ! -x "$appdir/powernet" ]; then
	echo "build-hpkg.sh: $appdir/powernet not found; run make package first" >&2
	exit 1
fi

stage=$(mktemp -d "${TMPDIR:-/tmp}/powernet-hpkg.XXXXXX")
trap 'rm -rf "$stage"' EXIT

mkdir -p "$stage/apps/PowerNet" "$stage/bin" "$stage/data/deskbar/menu/Applications" \
	"$stage/data/fonts/otfonts/PowerNet" "$stage/data/licenses"
cp -a "$appdir/." "$stage/apps/PowerNet/"
ln -s ../../../../apps/PowerNet/powernet "$stage/data/deskbar/menu/Applications/PowerNet"
ln -s ../apps/PowerNet/powernet "$stage/bin/powernet"

# Licences: next to the app, and the font licence where Haiku looks for the
# licences a package names.
cp "$top/LICENSE" "$stage/apps/PowerNet/LICENSE"
cp "$fonts/GUST-FONT-LICENSE.txt" "$stage/apps/PowerNet/GUST-FONT-LICENSE.txt"
cp "$fonts/GUST-FONT-LICENSE.txt" "$stage/data/licenses/GUST Font License"
cp "$top/powernet/shields/PROVENANCE" "$stage/apps/PowerNet/SHIELDS-PROVENANCE.txt"

# The fonts, for web pages too.
cp "$fonts"/*.otf "$fonts/GUST-FONT-LICENSE.txt" "$stage/data/fonts/otfonts/PowerNet/"

# fontconfig's cache of otfonts doesn't notice the new folder by itself.
mkdir -p "$stage/boot/post-install"
cp "$here/fonts-post-install.sh" "$stage/boot/post-install/powernet-fonts.sh"
chmod +x "$stage/boot/post-install/powernet-fonts.sh"

if [ "$arch" = x86_64 ]; then
	# Tracker reads the signature and icon attached at link time.
	mimeset -f "$stage/apps/PowerNet/powernet" 2>/dev/null || true
else
	# Renku arm64 has no NSPR, NSS or libevent packages: ship the ones
	# packaging/haiku/arm64/build-deps.sh cross-built. runtime_loader looks in
	# the app's lib folder; Gecko loads the root certificates from its own.
	bundle=${POWERNET_ARM64_BUNDLE:-$HOME/.cache/powernet-arm64/bundle}
	[ -s "$bundle/libnss3.so" ] || { echo "build-hpkg.sh: no $bundle/libnss3.so (run build-deps.sh)" >&2; exit 1; }
	mkdir -p "$stage/apps/PowerNet/lib"
	cp "$bundle"/lib* "$stage/apps/PowerNet/lib/"
	cp "$bundle/libnssckbi.so" "$stage/apps/PowerNet/"
	# The host's mimeset doesn't know arm64 binaries: write the attributes.
	addattr -t mime BEOS:TYPE application/x-vnd.Be-elfexecutable "$stage/apps/PowerNet/powernet"
	addattr -t mime BEOS:APP_SIG "$APP_SIG" "$stage/apps/PowerNet/powernet"
fi

# Description: one paragraph; quotes and sed specials escaped.
description=$(tr '\n' ' ' < "$here/description.txt" | sed -e 's/ *$//' \
	-e 's/["\\]/\\\\\\&/g' -e 's/[&|]/\\&/g')
req=$(for r in $requires; do printf '\t%s\\n' "$r"; done)
sed -e "s/@VERSION@/$VERSION/g" -e "s/@REVISION@/$REVISION/g" -e "s/@ARCH@/$arch/" \
	-e "s|@DESCRIPTION@|$description|" -e "s|^@REQUIRES@\$|$req|" \
	"$here/PackageInfo.in" > "$stage/.PackageInfo"

mkdir -p "$outdir"
outdir=$(cd "$outdir" && pwd)
out="$outdir/$APP_CMD-$VERSION-$REVISION-$arch.hpkg"
rm -f "$out"
package create -C "$stage" -i "$stage/.PackageInfo" "$out"
echo "$out"
