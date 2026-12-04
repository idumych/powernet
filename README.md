# PowerNet

**PowerNet** is a web browser for [Haiku](https://www.haiku-os.org/) and
[Renku OS](https://github.com/RenkuOS/Source) that looks and works like NetPositive, the
browser of BeOS 5. It runs on UXP, the Unified XUL Platform, with the Haiku engine work
from [idumych/uxp-haiku](https://github.com/idumych/uxp-haiku).

PowerNet is an independent community project. It isn't affiliated with Be, Inc., its
successors, or any other browser project.

**Status:** early work. The browser window matches NetPositive's at the pixel level
(menu bar, tool bar, scroll bars, status strip); the other windows are in progress.

## Faithful to NetPositive

Every size in the window was measured on NetPositive running on BeOS 5 at 1024x768, and
checked against PowerNet with [`tools/compare-chrome.py`](tools/compare-chrome.py):

- menus with NetPositive's names, order, trigger letters and shortcuts;
- the proxy icon, a URL field that stretches with the window, and six buttons in 39 px
  slots: Back, Forward, Stop, Reload, Home, Downloads;
- BeOS 5's scroll bars, always shown, with arrows at both ends;
- the 15 px status strip with the link under the pointer, and the resize knob.

The art is PowerNet's own, drawn in NetPositive's style by
[`tools/draw-icons.py`](tools/draw-icons.py); no Be artwork is included.

NetPositive used Bitstream's Swis721 and Dutch801, which can't be redistributed.
PowerNet uses them when they're installed and otherwise ships TeX Gyre Heros, Termes and
Cursor, free fonts of the same designs (GUST Font License).

Where faithfulness and the Haiku Human Interface Guidelines disagree, PowerNet keeps
NetPositive's way: menu items are in title case ("Open Location…", "Select All") as
NetPositive has them, where the guidelines ask for sentence case.

## Building

PowerNet is a UXP application of its own (`--enable-application=powernet`): a
`powernet` binary on UXP's toolkit, with no other browser's front-end. UXP comes in as the
`platform` submodule, [idumych/uxp-haiku](https://github.com/idumych/uxp-haiku) branch
`haiku-all`. On Haiku R1/beta6 x86_64, with the `_devel` packages listed in
`haiku-app.env` (`HPKG_BUILD_DEPS`) installed:

    git submodule update --init
    export MOZCONFIG=$PWD/mozconfig-haiku     # or a copy with your MOZ_OBJDIR
    ./mach build
    make -C ../obj package MOZ_DISABLE_PRECOMPILED_STARTUPCACHE=1
    packaging/haiku/build-hpkg.sh ../obj dist

which gives `dist/powernet-0.1.0-1-x86_64.hpkg`. It installs PowerNet in `apps/PowerNet`,
the `powernet` command, a Deskbar entry, and the TeX Gyre fonts as system fonts
(`data/fonts/otfonts/PowerNet`), so web pages can use them as well as the browser window.

The application's build files are in `powernet/` next to the chrome: `powernet/jar.mn`
packages `powernet/chrome` from where it is, so the `-app` way below keeps working.

## Running it during development

PowerNet's chrome can run on an installed UXP browser's engine:

    basilisk -app /path/to/powernet/powernet/application.ini -profile /tmp/pn -no-remote

## Licence

PowerNet's code is under the [Mozilla Public License 2.0](LICENSE). The TeX Gyre fonts in
`powernet/chrome/skin/fonts` are under the
[GUST Font License](powernet/chrome/skin/fonts/GUST-FONT-LICENSE.txt).
