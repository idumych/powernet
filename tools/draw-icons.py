#!/usr/bin/env python3
"""Draw PowerNet's tool bar art: original pixel art in NetPositive's style.

Each button is a full 39x28 slot image with its icon at the same offset as
NetPositive's (measured on BeOS 5), so layout code can't shift it. Icon sizes
match NetPositive's: arrows 15x13, stop 12x12, reload 19x15, home 11x18,
downloads 15x15, the page's proxy icon 16x16, and PowerNet's own\n32x32 icon for the About window.

Usage: draw-icons.py OUTDIR [--preview FILE]
"""
import math
import sys
from PIL import Image, ImageDraw

SLOT = (39, 28)
T = (0, 0, 0, 0)


def rgb(v, a=255):
    return (v, v, v, a) if isinstance(v, int) else (*v, a)


def slot(icon, ox, oy):
    im = Image.new("RGBA", SLOT, T)
    im.alpha_composite(icon, (ox, oy))
    return im


def arrow(left, palette, shadow):
    """Block arrow, 15x13 (16x14 with its shadow). Light from the top left."""
    k, hi, mid, lo = palette
    w, h = 15, 13
    im = Image.new("RGBA", (w + 1, h + 1), T)
    px = im.load()

    def inside(x, y):
        # head: columns 0..6, a triangle with its point at row 6; shaft: rows 3..9
        if x <= 6:
            return abs(y - 6) <= x
        return 3 <= y <= 9

    pts = {(x, y) for x in range(w) for y in range(h) if inside(x, y)}
    if not left:
        pts = {(w - 1 - x, y) for x, y in pts}
    if shadow:
        for x, y in pts:
            if (x + 1, y + 1) not in pts:
                px[x + 1, y + 1] = rgb(shadow)
    for x, y in pts:
        edge = any((x + dx, y + dy) not in pts for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)))
        if edge:
            c = k
        else:
            # shade along the arrow: light at its point, dark at its tail
            t = (x / (w - 1)) if left else (1 - x / (w - 1))
            t = min(1.0, max(0.0, t + (y - 6) * 0.06))
            c = hi if t < 0.3 else mid if t < 0.6 else lo
        px[x, y] = rgb(c)
    return im


def sphere(base, outline):
    im = Image.new("RGBA", (12, 12), T)
    px = im.load()
    for y in range(12):
        for x in range(12):
            d = math.hypot(x - 5.5, y - 5.5)
            if d > 5.9:
                continue
            if d > 4.9:
                px[x, y] = rgb(outline)
                continue
            l = 1.0 - math.hypot(x - 3.5, y - 3.5) / 8.0   # highlight at the top left
            c = tuple(min(255, int(ch * (0.55 + 0.75 * l))) for ch in base)
            px[x, y] = rgb(c)
    return im


def reload_icon():
    im = Image.new("RGBA", (19, 15), T)
    d = ImageDraw.Draw(im)
    d.rectangle((8, 0, 18, 14), fill=rgb(240), outline=rgb(96))       # the page
    d.line((9, 13, 17, 13), fill=rgb(184))
    d.line((17, 1, 17, 13), fill=rgb(184))
    body = [(0, 13), (0, 8), (2, 6), (8, 6), (8, 3), (13, 8), (8, 13), (8, 10), (4, 10), (3, 13)]
    d.polygon(body, fill=rgb((40, 110, 255)), outline=rgb((0, 40, 110)))  # the arrow
    d.line((2, 7, 8, 7), fill=rgb((140, 190, 255)))
    return im


def rocket():
    im = Image.new("RGBA", (11, 18), T)
    d = ImageDraw.Draw(im)
    d.polygon([(0, 12), (3, 9), (3, 15), (0, 16)], fill=rgb((200, 0, 0)), outline=rgb((90, 0, 0)))
    d.polygon([(10, 12), (7, 9), (7, 15), (10, 16)], fill=rgb((200, 0, 0)), outline=rgb((90, 0, 0)))
    d.polygon([(5, 0), (7, 4), (7, 14), (3, 14), (3, 4)], fill=rgb(250), outline=rgb(40))
    d.line((4, 5, 4, 13), fill=rgb(255))
    d.line((6, 5, 6, 13), fill=rgb(190))
    d.point((5, 6), fill=rgb((60, 60, 200)))
    d.line((4, 15, 6, 15), fill=rgb((230, 120, 0)))
    d.point((5, 16), fill=rgb((255, 200, 0)))
    d.point((5, 17), fill=rgb((200, 0, 0)))
    return im


def floppy():
    im = Image.new("RGBA", (15, 15), T)
    d = ImageDraw.Draw(im)
    d.polygon([(0, 0), (13, 0), (14, 1), (14, 14), (0, 14)], fill=rgb((30, 40, 230)), outline=rgb((0, 0, 107)))
    d.rectangle((3, 1, 11, 6), fill=rgb(255), outline=rgb((0, 0, 107)))
    d.line((4, 3, 10, 3), fill=rgb(184))
    d.rectangle((4, 9, 10, 13), fill=rgb(200), outline=rgb((0, 0, 107)))
    d.rectangle((5, 10, 6, 12), fill=rgb((0, 0, 107)))
    return im


def proxy():
    """The page's own icon: a globe on a yellow pad (drag it to make a bookmark)."""
    im = Image.new("RGBA", (16, 16), T)
    d = ImageDraw.Draw(im)
    d.polygon([(0, 12), (7, 9), (15, 12), (8, 15)], fill=rgb((255, 230, 0)), outline=rgb((90, 80, 0)))
    d.line((2, 12, 8, 14), fill=rgb((255, 255, 160)))
    d.ellipse((2, 0, 13, 11), fill=rgb((40, 200, 255)), outline=rgb(0))
    d.polygon([(4, 2), (8, 1), (9, 4), (7, 6), (5, 5)], fill=rgb((0, 160, 40)))
    d.polygon([(9, 6), (12, 5), (12, 8), (10, 10)], fill=rgb((0, 160, 40)))
    d.arc((2, 0, 13, 11), 200, 290, fill=rgb((180, 240, 255)))
    return im


def app_icon():
    """PowerNet's own 32 x 32 icon (the About window): a globe on a yellow pad,
    struck by a red lightning bolt, light from the top left as BeOS icons have it."""
    im = Image.new("RGBA", (32, 32), T)
    d = ImageDraw.Draw(im)
    d.polygon([(1, 24), (15, 18), (31, 24), (17, 31)], fill=rgb((255, 230, 0)), outline=rgb((90, 80, 0)))
    d.line((4, 24, 16, 29), fill=rgb((255, 255, 160)))
    d.ellipse((4, 1, 27, 24), fill=rgb((40, 200, 255)), outline=rgb(0))
    d.polygon([(8, 5), (15, 3), (17, 8), (13, 12), (9, 10)], fill=rgb((0, 160, 40)), outline=rgb((0, 90, 20)))
    d.polygon([(18, 12), (24, 10), (24, 16), (20, 21)], fill=rgb((0, 160, 40)), outline=rgb((0, 90, 20)))
    d.arc((4, 1, 27, 24), 200, 290, fill=rgb((180, 240, 255)))
    d.arc((5, 2, 26, 23), 205, 285, fill=rgb((180, 240, 255)))
    bolt = [(21, 0), (11, 13), (16, 14), (9, 27), (23, 11), (17, 10), (24, 0)]
    d.polygon(bolt, fill=rgb((230, 20, 20)), outline=rgb((100, 0, 0)))
    d.line((20, 2, 14, 10), fill=rgb((255, 150, 150)))
    return im


def scroll_button(direction, line_above):
    """BeOS 5 scroll bar arrow button, 13 x 15: a 14-row bevelled button plus the
    1-row separator (above it for the lower pair, below it for the upper pair)."""
    im = Image.new("RGBA", (13, 15), rgb(216))
    d = ImageDraw.Draw(im)
    top = 1 if line_above else 0
    sep = 0 if line_above else 14
    d.line((0, sep, 12, sep), fill=rgb(152))
    # bevel: white top/left, 198 right, 189 bottom
    d.line((0, top, 12, top), fill=rgb(255))
    d.line((0, top, 0, top + 13), fill=rgb(255))
    d.line((12, top + 1, 12, top + 13), fill=rgb(198))
    d.line((1, top + 13, 12, top + 13), fill=rgb(189))
    # outlined triangle, 7 wide, 6 tall, centred
    cx, cy = 6, top + 7
    if direction == "up":
        tri = [(cx, cy - 4), (cx + 4, cy + 3), (cx - 4, cy + 3)]
    else:
        tri = [(cx, cy + 3), (cx + 4, cy - 4), (cx - 4, cy - 4)]
    d.polygon(tri, fill=rgb(232), outline=rgb(110))
    return im


def grip():
    """The thumb's three square grips, 5 x 19 (5x5 squares, 7 rows apart)."""
    im = Image.new("RGBA", (5, 19), T)
    d = ImageDraw.Draw(im)
    for i in range(3):
        y = i * 7
        d.rectangle((0, y, 4, y + 4), fill=rgb(216))
        d.line((0, y, 3, y), fill=rgb(255))
        d.line((0, y, 0, y + 3), fill=rgb(255))
        d.line((4, y, 4, y + 4), fill=rgb(189))
        d.line((0, y + 4, 4, y + 4), fill=rgb(189))
    return im


def resize_knob():
    """The window's resize knob in the bottom-right corner, 14 x 14: a stair of dots."""
    im = Image.new("RGBA", (14, 14), rgb(216))
    d = ImageDraw.Draw(im)
    d.line((0, 0, 0, 13), fill=rgb(152))
    d.line((1, 0, 1, 13), fill=rgb(255))
    for row in range(4):
        for col in range(4):
            if col + row < 3:
                continue
            x, y = 2 + col * 3, 1 + row * 3
            d.point((x + 1, y + 1), fill=rgb(140))
            d.point((x + 2, y + 2), fill=rgb(255))
    return im


GREY = (82, 214, 181, 148)
GREEN = ((0, 80, 0), (90, 255, 90), (0, 214, 0), (0, 150, 0))


def main():
    out = sys.argv[1]
    icons = {
        "back-off": slot(arrow(True, GREY, None), 12, 7),
        "back": slot(arrow(True, GREEN, 150), 12, 7),
        "forward-off": slot(arrow(False, GREY, None), 11, 7),
        "forward": slot(arrow(False, GREEN, 150), 11, 7),
        "stop-off": slot(sphere((200, 200, 200), 99), 13, 8),
        "stop": slot(sphere((255, 40, 40), (110, 0, 0)), 13, 8),
        "reload": slot(reload_icon(), 10, 7),
        "home": slot(rocket(), 14, 5),
        "downloads": slot(floppy(), 12, 7),
    }
    for name, im in icons.items():
        im.save(f"{out}/{name}.png")
    proxy().save(f"{out}/proxy.png")
    app_icon().save(f"{out}/powernet-32.png")
    scroll_button("up", False).save(f"{out}/sb-up-top.png")
    scroll_button("down", False).save(f"{out}/sb-down-top.png")
    scroll_button("up", True).save(f"{out}/sb-up-bottom.png")
    scroll_button("down", True).save(f"{out}/sb-down-bottom.png")
    grip().save(f"{out}/sb-grip.png")
    resize_knob().save(f"{out}/resize.png")
    if "--preview" in sys.argv:
        sheet = Image.new("RGBA", (SLOT[0] * (len(icons) + 1), SLOT[1]), rgb(216))
        sheet.alpha_composite(proxy(), (7, 6))
        for i, im in enumerate(icons.values()):
            sheet.alpha_composite(im, ((i + 1) * SLOT[0], 0))
        sheet = sheet.resize((sheet.width * 4, sheet.height * 4), Image.NEAREST)
        sheet.save(sys.argv[sys.argv.index("--preview") + 1])


main()
