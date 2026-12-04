#!/usr/bin/env python3
"""Check PowerNet's secondary windows against NetPositive's measurements.

compare-windows.py RUN.LOG

RUN.LOG is PowerNet's output with the pref powernet.debug.layout set: every
window then prints "LAYOUT <window> <id> x y w h" for its elements (relative to
the window's content area). Open the windows with powernet.debug.open (e.g.
"find,openLocation,showDownloads,about,preferences"); the Preferences panes
are all laid out at once, so one run measures them all.

REF holds NetPositive's boxes, measured on BeOS 5 (NetPositive 2.2.1, 1024x768)
from screen captures, as outer boxes (frames included) in content pixels.
Controls are Haiku's own in PowerNet, so heights differ where Haiku's control
look needs more room than BeOS's; positions should be within a few px.
None means "not compared".
"""
import sys

REF = {
    "pn-find-window": {
        "window": (None, None, 201, 80),
        "find-text": (10, 10, 181, 21),
        "find-button": (118, 39, 73, 31),          # with its default frame
    },
    "pn-location-window": {
        "window": (None, None, 281, 81),
        "location-text": (7, 7, 267, 37),
        "location-open": (187, 49, 87, 31),        # with its default frame
    },
    "pn-downloads-window": {
        "window": (None, None, 315, 201),
        "dl-menubar": (0, 0, 315, 20),
        "dl-list": (0, 20, 315, 167),              # list and its vertical scroll bar
        "dl-strip": (0, 187, 315, 14),             # horizontal scroll bar + knob
    },
    "pn-about-window": {
        "window": (None, None, 526, 316),
        "about-page": (0, 0, 526, 316),
    },
    "pn-prefs-window": {
        "window": (None, None, 401, 301),
        "tab-general": (7, 10, None, None),
        "prefs-panels": (0, 30, 401, 226),
        "prefs-cancel": (231, 266, 74, 23),
        "prefs-ok": (312, 262, 81, 31),            # with its default frame
        # General
        "p-home": (171, 41, 215, 19),
        "p-search": (171, 66, 215, 19),
        "p-dldir": (171, 91, 215, 19),
        "p-newwin": (172, 119, 119, 19),
        "p-cookie": (172, 146, 54, 19),
        "general-sep": (10, 183, 380, None),
        "p-autolaunch": (18, 198, None, None),
        "p-godays": (233, 222, 83, 19),
        # Display
        "p-encoding": (103, 45, 58, 18),
        "p-propfont": (103, 70, 93, 18),
        "p-propsize": (250, 70, 28, 18),
        "p-minsize": (344, 70, 24, 18),
        "p-fixedfont": (103, 95, 79, 18),
        "p-fixedsize": (250, 95, 28, 18),
        "p-fixedmin": (344, 95, 24, 18),
        "display-sep": (10, 122, 380, None),
        "p-images": (18, 128, None, None),
        "p-haiku": (18, 208, None, None),
        "p-docfonts": (213, 128, None, None),
        "p-flicker": (213, 208, None, None),
        # Connections
        "proxy-group": (16, 51, 370, 82),
        "p-http": (67, 68, 214, 18),
        "p-httpport": (322, 68, 50, 18),
        "p-ftp": (67, 98, 214, 18),
        "p-maxconn": (239, 141, 53, 19),
        # Cache
        "p-cachedir": (99, 41, 287, 19),
        "p-refresh": (100, 69, 99, 18),
        "p-cachesize": (99, 95, 287, 19),
        "p-clearcache": (100, 122, 74, 23),
        # Security
        "p-insecureform": (202, 46, 53, 18),
        "p-entersecure": (18, 65, None, None),
        "p-leavesecure": (18, 85, None, None),
    },
}


def main():
    got = {}
    for line in open(sys.argv[1], errors="replace"):
        if not line.startswith("LAYOUT "):
            continue
        f = line.split()
        if f[2] == "window":
            w, h = map(int, f[3].split("x"))
            got.setdefault(f[1], {})["window"] = (None, None, w, h)
        elif len(f) == 7:
            got.setdefault(f[1], {})[f[2]] = tuple(map(int, f[3:7]))
    worst = 0
    for win, ref in REF.items():
        print(win)
        for el, r in ref.items():
            g = got.get(win, {}).get(el)
            if g is None:
                print(f"  {el:16} missing")
                continue
            d = [None if a is None else b - a for a, b in zip(r, g)]
            pos = max(abs(v) for v in d[:2] if v is not None) if any(v is not None for v in d[:2]) else 0
            worst = max(worst, pos)
            show = " ".join("  ." if v is None else f"{v:+3d}" for v in d)
            print(f"  {el:16} ref {fmt(r):22} pn {fmt(g):22} dx dy dw dh {show}")
    print(f"largest position difference: {worst} px")


def fmt(box):
    return " ".join("-" if v is None else str(v) for v in box)


main()
