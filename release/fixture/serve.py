#!/usr/bin/env python3
"""Test fixture for release/test-plan.md: a tiny HTTP server on the host.

    python3 -I release/fixture/serve.py PORT LOGFILE PLATFORM

Serves:
  /            "PowerNet test page <PLATFORM>": a form, links, and three requests
               that EasyList/EasyPrivacy block (Shields' count)
  /submit?q=   logs "q=<value>" to LOGFILE and echoes it
  /sample.zip  a small zip file (download, BEOS:TYPE)
  /long        a page whose title is 120 Japanese characters (bookmark names)
  /find        a page with "needle" three times (Find, Find Again)
Every request is logged to LOGFILE.
"""
import html
import http.server
import io
import sys
import urllib.parse
import zipfile

PORT, LOG, PLATFORM = int(sys.argv[1]), sys.argv[2], sys.argv[3]


def log(line):
    with open(LOG, "a") as f:
        f.write(line + "\n")


def sample_zip():
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr("hello.txt", "hello from the PowerNet fixture\n")
    return buf.getvalue()


def page(title, body):
    return ("<!DOCTYPE html><html><head><meta charset='utf-8'><title>%s</title></head>"
            "<body>%s</body></html>" % (html.escape(title), body)).encode()


class Handler(http.server.BaseHTTPRequestHandler):
    def send(self, body, ctype="text/html; charset=utf-8", extra=()):
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        for k, v in extra:
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        log("GET " + self.path)
        u = urllib.parse.urlparse(self.path)
        q = urllib.parse.parse_qs(u.query)
        if u.path == "/":
            self.send(page("PowerNet test page " + PLATFORM,
                "<h1>PowerNet test page %s</h1>"
                "<form action='/submit'><input name='q' id='q' size='30'>"
                "<input type='submit' value='Send'></form>"
                "<p><a href='/sample.zip'>sample.zip</a> &middot; <a href='/long'>long title</a>"
                " &middot; <a href='/find'>find page</a></p>"
                "<script src='https://www.googletagmanager.com/gtag/js?id=G-TEST'></script>"
                "<script src='https://securepubads.g.doubleclick.net/tag/js/gpt.js'></script>"
                "<img src='https://www.google-analytics.com/collect?v=1' width=1 height=1>"
                % html.escape(PLATFORM)))
        elif u.path == "/submit":
            value = q.get("q", [""])[0]
            log("q=" + urllib.parse.quote_plus(value))
            self.send(page("Got", "<p>Got: %s</p>" % html.escape(value)))
        elif u.path == "/sample.zip":
            self.send(sample_zip(), "application/zip",
                      [("Content-Disposition", "attachment; filename=sample.zip")])
        elif u.path == "/long":
            self.send(page("日本語のページタイトル" * 11, "<p>A page with a long Japanese title.</p>"))
        elif u.path == "/find":
            self.send(page("Find test", "<p>one needle</p><p>two needle</p><p>three needle</p>"))
        else:
            self.send_error(404)

    def log_message(self, *a):
        pass


http.server.ThreadingHTTPServer(("0.0.0.0", PORT), Handler).serve_forever()
