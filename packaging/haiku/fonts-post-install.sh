#!/bin/sh
# Installed as boot/post-install/powernet-fonts.sh: refresh fontconfig's cache of
# the system's OpenType fonts so web pages see the TeX Gyre fonts this package
# adds. fontconfig trusts a folder's cache while the folder's modification time
# is unchanged, and packagefs doesn't change otfonts' when a package adds the
# PowerNet folder in it. (Removing the package needs nothing: fontconfig skips
# a cached subfolder that is gone.)
fc-cache -f /boot/system/data/fonts/otfonts >/dev/null 2>&1 || true
