#!/usr/bin/env python3
"""Measure NetPositive (reference) and PowerNet window tops the same way.

compare-chrome.py REF.png PN.png   (both cropped to the window's content: x 0 = content left)
Prints menu title spans, text rows, tool bar element boxes, and row-by-row background
colours down a column, side by side.
"""
import sys
from PIL import Image

def words(im, y0, y1, gap=6, thresh=100):
    xs = [x for x in range(im.width) if any(sum(im.getpixel((x, y))[:3]) < thresh * 3 for y in range(y0, y1))]
    out = []
    if not xs:
        return out
    s = p = xs[0]
    for x in xs[1:]:
        if x - p > gap:
            out.append((s, p)); s = x
        p = x
    out.append((s, p))
    return out

def rows_with_ink(im, x0, x1, y0, y1, thresh=60):
    ys = [y for y in range(y0, y1) if any(sum(im.getpixel((x, y))[:3]) < thresh * 3 for x in range(x0, x1))]
    return (ys[0], ys[-1]) if ys else None

def boxes(im, y0, y1):
    bg = im.getpixel((im.width // 2 + 40, y0 + 1))
    cols = [x for x in range(im.width) if any(im.getpixel((x, y)) != bg for y in range(y0 + 1, y1 - 1))]
    cl = []
    if not cols:
        return cl
    s = p = cols[0]
    for x in cols[1:]:
        if x != p + 1:
            cl.append((s, p)); s = x
        p = x
    cl.append((s, p))
    res = []
    for a, b in cl:
        ys = [y for y in range(y0, y1) if any(im.getpixel((x, y)) != bg for x in range(a, b + 1))]
        res.append(((a, b), (ys[0] - y0, ys[-1] - y0)))
    return res

def column(im, x, y0, y1):
    out = []
    prev = None
    for y in range(y0, y1):
        p = im.getpixel((x, y))[:3]
        if p != prev:
            out.append(f"{y}:{p[0]}")
            prev = p
    return " ".join(out)

ref, pn = (Image.open(p).convert("RGB") for p in sys.argv[1:3])
for name, im in (("ref", ref), ("pn ", pn)):
    print(name, "menu words ", words(im, 2, 18))
    print(name, "menu ink rows", rows_with_ink(im, 0, 300, 0, 19))
    print(name, "toolbar     ", boxes(im, 20, 48))
    print(name, "column x=300", column(im, 300, 0, 48))
