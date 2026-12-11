# Test plan: PowerNet

Primary target: **Haiku R1/beta6 x86_64** (the `.hpkg` built in a beta6 VM), installed on a
fresh R1/beta6 (`haiku-b6-test`), with no TeX Gyre fonts installed by hand. Also:
**Renku OS x86_64** (the same `.hpkg`) and **Renku OS arm64** (the arm64 `.hpkg`, in Renku's
arm64 image under QEMU; emulated).

`{p}` below is the platform name (`haiku`, `renku`, `haiku-arm64`); type it literally so
each platform's evidence differs. UI elements are named by their labels.

## Fixtures

- **HTTP fixture** on the host (`release/fixture/serve.py`):

      HOSTIP=$(ip route get 1.1.1.1 | grep -oP 'src \K\S+')
      python3 -I release/fixture/serve.py 8765 dist/$V/evidence/{p}-form.log {p} &

  Guest URL: `http://$HOSTIP:8765/`. Prove it first from the host:
  `curl -s "http://$HOSTIP:8765/submit?q=probe"`, then `grep 'q=probe' dist/$V/evidence/{p}-form.log`.
- **HTTPS**: `https://example.com/` (needs the guest's network).

## Fresh state

Before each run, quit PowerNet and remove its profile, settings and the package:

    rm -rf /boot/home/config/settings/PowerNet
    pkgman uninstall -y powernet 2>/dev/null; pkgman install -y ./powernet-$V-1-<arch>.hpkg

## Standard checks (release-test.md)

install, attrs (`catattr BEOS:APP_SIG /boot/system/apps/PowerNet/powernet` ->
`application/x-vnd.PowerNet`, Tracker shows the vector icon), launch from the Deskbar entry
"PowerNet", log-clean (no crash dialog, no `debug_server` report), quit with Command+Q.

## Feature checks

### page-load
Steps: launch; type `http://$HOSTIP:8765/` in the address field, press Enter.
PASS when: OCR shows "PowerNet test page {p}" (`{p}-page-load.txt`) and the window title is
"PowerNet test page {p}".

### https
Steps: open `https://example.com/`.
PASS when: OCR shows "Example Domain" (`{p}-https.txt`), no certificate error page.

### form-input
Steps: on the fixture page click the text field, type `hello from {p}`, click "Send".
PASS when: `{p}-form.log` has `q=hello+from+{p}` and the page shows "Got: hello from {p}".

### fonts
Steps: right after installing (no reboot), launch PowerNet and open the fixture page.
PASS when: `fc-list | grep -c "TeX Gyre"` in the guest is at least 3 and the page text is in
TeX Gyre Termes (`{p}-fonts.txt`: the fc-list lines, and the screenshot's crop of the text).

### shields
Steps: fresh profile, network on: launch with the fixture page as the address
(`powernet http://$HOSTIP:8765/`), wait for it to load.
PASS when: on that first load the Shields button shows a count of at least 2, and its
panel lists googletagmanager.com / doubleclick.net / google-analytics.com
(`{p}-shields.txt`); `{p}-form.log` has no request to those hosts (they're not the fixture's,
but the guest's own log of blocked hosts is the panel).

### shortcuts
Steps: Command+N (new window), Command+W (close it), Command+L (Open Location window),
Command+F (Find window; find "needle" on /find), Command+G (Find Again moves to the next),
Command+R (reload), Command+H (home), Command+B (Add to Bookmarks).
PASS when: each does what it says; write `PASS new-window PASS close …` to
`{p}-shortcuts.txt` only after seeing each on screen.

### bookmarks
Steps: open `/long` (120-character Japanese title), Bookmarks > Add to Bookmarks; open
Bookmarks > Show Bookmarks.
PASS when: the status strip says "Added …", Tracker shows the bookmark file in
`~/config/settings/PowerNet/Bookmarks`, `catattr META:url <file>` prints the `/long` URL, and
choosing it in the Bookmarks menu loads `/long` (`{p}-bookmarks.txt`).

### download
Steps: on the fixture page click "sample.zip".
PASS when: the file is in `/boot/home/Downloads` without a question, the Downloads window
opens and lists it, it is NOT opened in another app (Auto Launch is off by default), and
`catattr BEOS:TYPE` prints `application/zip` (`{p}-download.txt`).

### command-line
Steps: with PowerNet not running: `powernet http://$HOSTIP:8765/find` in Terminal. Then, with
it running: `powernet http://$HOSTIP:8765/` and `open /boot/home/config/settings/PowerNet/Bookmarks/<the bookmark>`.
PASS when: the first opens /find (not the home page); the second and third open new windows
in the running PowerNet, and `ps | grep -c /powernet` shows one team (`{p}-command-line.txt`).

### second-instance
Steps: with PowerNet running, `powernet -no-remote -profile /tmp/pn2 about:blank`.
PASS when: a second PowerNet runs alongside (two teams), each with its own window
(`{p}-second-instance.txt`).

### youtube
Steps: guest clock set; fresh profile; open `https://www.youtube.com/` once so Shields'
lists are downloaded (the panel's settings page shows them with a date). Open the Error
Console (`powernet -jsconsole`, part of UXP's toolkit) and evaluate
`Components.utils.import("file:///boot/home/yt-probe.jsm")`: the release's test-only probe
(kept with the release evidence, not in the package) logs, once a second, whether
YouTube's player is showing an ad (`ad-showing` on `#movie_player`), the ad entries
(`adPlacements`, `playerAds`, `adSlots`) in its player data, and the video's time, to
`/boot/home/yt-probe.log`. Then:
1. Shields off for youtube.com (the panel's switch): open the same list of public watch
   pages, about 40 s each, and click a related video on some (YouTube's own navigation).
2. Shields on for youtube.com: the same pages.

No account, no sign-in.
PASS when: with Shields off, the player data has ad entries on at least one page (proof
that ads were served to this VM); with Shields on, no page has ad entries or shows an ad,
and every video's time advances (it plays). `{p}-youtube.txt` holds the per-page counts,
with the line `shields-on pages=N ad-pages=0 playing=N`; the screenshots show an ad (off)
and the playing video (on). If YouTube serves no ads to the VM even with Shields off, the
check is FAIL (nothing proven), not PASS.

## Further checks (record the result in the notes; not gated)

- Save As (File > Save As…) saves the page; File > Print shows Haiku's print dialog.
- Preferences: change the home page, OK, Command+H goes there.
- Window: resize, Zoom, minimize; menus and controls look like Haiku's.
- Renku x86_64: install the same `.hpkg`, repeat page-load, https and shields.
