# PowerNet

![PowerNet: NetPositive, back on the web. Screenshots of the Preferences, PowerNet on Renku OS arm64, Find and the Shields panel on Haiku](docs/hero.png)

**PowerNet** is a web browser for [Haiku](https://www.haiku-os.org/) and
[Renku OS](https://github.com/RenkuOS/Source) that looks and works like NetPositive, the
browser of BeOS 5. It runs on UXP, the Unified XUL Platform, with the Haiku engine work
from [idumych/uxp-haiku](https://github.com/idumych/uxp-haiku).

> **[Download PowerNet 0.1.1](https://github.com/idumych/powernet/releases/tag/v0.1.1)**
> for Haiku R1/beta6 and Renku OS x86_64: `pkgman install ./powernet-0.1.1-1-x86_64.hpkg`;
> for Renku OS arm64: `pkgman install ./powernet-0.1.1-1-arm64.hpkg`.
> PowerNet then appears in the Deskbar's Applications menu. See [Status](#status).

PowerNet is an independent community project. It isn't affiliated with Be, Inc., its
successors, or any other browser project.

## Features

- **NetPositive's browser window**, menus and shortcuts, with Find, Open Location,
  Downloads, Preferences and About windows, drawn with Haiku's own controls.
- **Shields** blocks ads and trackers (EasyList, EasyPrivacy, uBlock filters), with a count
  and a per-site switch. New in 0.1.1: it **removes YouTube's ads** (pre-roll and in-video
  ads), with the lists' scriptlet filters.
- **Bookmarks are Tracker files**, as in NetPositive; downloads go straight to the Downloads
  folder.
- `powernet ADDRESS-OR-FILE` opens pages, also in an already running PowerNet.
- Faster than 0.1.0: built with -O3, and on x86_64 with the mimalloc allocator (about a
  quarter faster on Speedometer and MotionMark in a VM).

## Screenshots

![PowerNet on Haiku R1/beta6](docs/screenshots/haiku-window.png)

PowerNet 0.1.0 on Haiku R1/beta6: NetPositive's layout with Haiku's controls.

![The Shields panel](docs/screenshots/haiku-shields.png)

Shields on a test page: three trackers blocked, listed in its panel.

![Preferences](docs/screenshots/haiku-preferences.png)

Preferences, with NetPositive's five panes.

![Find](docs/screenshots/haiku-find.png)

Find (Alt+F) highlights a match on the page; Find Again (Alt+G) goes on to the next.

![A bookmark with a long Japanese title](docs/screenshots/haiku-bookmark.png)

Add to Bookmarks (Alt+B) on a page with a long Japanese title: the bookmark is a Tracker file.

![Downloads](docs/screenshots/haiku-downloads.png)

A download is saved straight to the Downloads folder, and the Downloads window shows it.

![PowerNet on Renku OS arm64](docs/screenshots/renku-arm64.png)

PowerNet on Renku OS arm64 (in QEMU), started from Terminal with an address.

## Status

Early work (0.1.1). The browser window, its other windows, bookmarks, Shields and the
packages work; see the [release notes](https://github.com/idumych/powernet/releases/tag/v0.1.1)
for what was tested where.

| Package | Tested on |
|---|---|
| `powernet-0.1.1-1-x86_64.hpkg` | Haiku R1/beta6 and Renku OS x86_64, in QEMU/KVM |
| `powernet-0.1.1-1-arm64.hpkg` | Renku OS arm64, in QEMU (emulated; not on arm64 hardware) |

Known limits: Haiku draws Find with a normal title tab; some Preferences fields sit further
right than in NetPositive (Haiku's larger system font); YouTube's ads are removed by filter
lists that YouTube keeps working around, so a change on YouTube's side can bring them back
until the lists are updated (Shields refreshes them by itself).

## NetPositive's layout, Haiku's controls

PowerNet keeps NetPositive's layout, measured on NetPositive running on BeOS 5 at
1024x768: its menus (names, order, trigger letters, shortcuts); the page's proxy icon, a
URL field that stretches with the window, and the buttons in even 39 px slots (Back,
Forward, Stop, Reload, Home, Downloads); the vertical scroll bar always shown; the status
strip with the link under the pointer. The controls themselves are Haiku's: the menu bar,
menus, text field, buttons, check boxes and scroll bars are drawn by Haiku's control look
with the system fonts and colours, so PowerNet follows your appearance settings.

The icons are PowerNet's own, drawn in NetPositive's style by
[`tools/draw-icons.py`](tools/draw-icons.py); no Be artwork is included.

## The other windows

Find (and Find Again), Open Location, Downloads, Preferences and About have NetPositive's
layout and sizes too ([`tools/compare-windows.py`](tools/compare-windows.py) checks them
against measurements of NetPositive). As NetPositive did, a file the browser can't show is
saved straight to the download folder, and the Downloads window opens by itself.
Preferences has NetPositive's five panes; options UXP can't honour (days of Go menu
history, background images, Haiku error messages, the Security options) are shown but
turned off. Haiku's system font is larger than BeOS's, so in Preferences some fields sit
further right than in NetPositive.

## Bookmarks

As in NetPositive, bookmarks are files: Bookmarks > Add to Bookmarks writes one to
`~/config/settings/PowerNet/Bookmarks` with the type `application/x-vnd.Be-bookmark` and
the `META:url` and `META:title` attributes, so Tracker shows, sorts and queries them.
Show Bookmarks opens that folder; folders in it become submenus. Bookmark files made by
NetPositive, WebPositive or Tracker work too.

## Shields

[Shields](https://github.com/idumych/basilisk-shields) blocks ads and trackers with
EasyList, EasyPrivacy and the uBlock filters lists, skips AMP pages and tracking
redirects, and hides leftover ad boxes. It also runs the lists' scriptlet filters, small
scripts that take ads out of a page's own data before its scripts see it: that is what
removes YouTube's ads, which come from the same servers as its videos. Its shield is the
last tool bar button: the badge counts what was blocked on the page, and its panel turns
Shields off for a site and opens its settings. Shields' core is copied into
`powernet/shields` by `tools/sync-shields.sh`, with the scriptlet support added in
PowerNet so far (see `powernet/shields/PROVENANCE`); PowerNet has its own front end for
it (`chrome/content/shields-ui.js`).

NetPositive used Bitstream's Swis721 and Dutch801, which can't be redistributed.
PowerNet uses them when they're installed and otherwise ships TeX Gyre Heros, Termes and
Cursor, free fonts of the same designs (GUST Font License).

Where NetPositive and the Haiku Human Interface Guidelines disagree, PowerNet keeps
NetPositive's way: menu items are in title case ("Open Location…", "Select All") as
NetPositive has them, where the guidelines ask for sentence case.

On Renku OS arm64 in QEMU, set the guest's clock first (`date -u MMDDhhmmYYYY`): Renku's
arm64 image boots at 1970-01-01, and HTTPS (and so Shields' list downloads) can't work with
that date.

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

which gives `dist/powernet-0.1.1-1-x86_64.hpkg`. It installs PowerNet in `apps/PowerNet`,
the `powernet` command, a Deskbar entry, and the TeX Gyre fonts as system fonts
(`data/fonts/otfonts/PowerNet`), so web pages can use them as well as the browser window.

The Renku OS arm64 package (`powernet-0.1.1-1-arm64.hpkg`) is cross-built on an x86_64 Linux
host: see [packaging/haiku/arm64/README.md](packaging/haiku/arm64/README.md).

The application's build files are in `powernet/` next to the chrome
(`powernet/jar.mn`). After changing chrome, `./mach build` rebuilds in under a minute;
run `../obj/dist/bin/powernet` from the build without packaging.

## Opening addresses and files

`powernet ADDRESS-OR-FILE...` opens each one in a window; with PowerNet already
running, Haiku hands the arguments to it. Tracker offers PowerNet for HTML files and
bookmark files (a bookmark opens its address).

## Tests

    node test/run.js        # bookmark file names and addresses
    node test/shields-test.js   # Shields' scriptlet filters and scriptlets

## Licence

PowerNet's code and Shields are under the [Mozilla Public License 2.0](LICENSE). The TeX Gyre fonts in
`powernet/chrome/skin/fonts` are under the
[GUST Font License](powernet/chrome/skin/fonts/GUST-FONT-LICENSE.txt).
