/* Preferences: NetPositive's five panes, kept in UXP's prefs.
 *
 * Every control reads its pref when the window opens; OK writes them all back
 * (and the browser applies them at once, as prefs do), Cancel drops the edits.
 *
 * NetPositive options UXP can't honour stay in the window, turned off:
 *   General  - Number of days to keep links in the Go menu (PowerNet's Go menu
 *              lists the window's own history, not days of it)
 *   Display  - Show background images, Haiku error messages, Flicker-free
 *              drawing (always on in UXP, so shown ticked)
 *   Security - all three: UXP has no warnings on entering or leaving secure
 *              sites or on sending a form unencrypted
 * Use background colors and Use foreground colors are one pref in UXP
 * (browser.display.document_color_use), so the two boxes move together.
 */
"use strict";

const ENCODINGS = [
  ["Western", "x-western"],
  ["Central European", "x-central-euro"],
  ["Cyrillic", "x-cyrillic"],
  ["Greek", "el"],
  ["Turkish", "tr"],
  ["Baltic", "x-baltic"],
  ["Hebrew", "he"],
  ["Arabic", "ar"],
  ["Thai", "th"],
  ["Japanese", "ja"],
  ["Simplified Chinese", "zh-CN"],
  ["Traditional Chinese", "zh-TW"],
  ["Korean", "ko"],
  ["Unicode", "x-unicode"],
];
const SIZES = [9, 10, 11, 12, 13, 14, 16, 18, 20, 24, 28, 36];
const MIN_SIZES = [0, 6, 7, 8, 9, 10, 11, 12, 14, 16];

const OFF = ["p-godays", "p-bgimages", "p-haiku", "p-flicker",
             "p-insecureform", "p-entersecure", "p-leavesecure"];

var Prefs = {
  $(id) { return document.getElementById(id); },
  pref(name, fallback) { return PNDialog.pref(name, fallback); },

  // Simple bindings: control id -> [pref, read(pref value) -> control, write]
  get bindings() {
    let bool = name => [name, v => v, c => c];
    return {
      "p-home":       ["powernet.homepage", v => v, c => c],
      "p-search":     ["powernet.searchpage", v => v, c => c],
      "p-dldir":      ["browser.download.dir", v => v, c => c],
      "p-newwin":     ["powernet.newwindow", v => String(v), c => Number(c)],
      "p-autolaunch": bool("powernet.download.autolaunch"),
      "p-images":     ["permissions.default.image", v => v != 2, c => c ? 1 : 2],
      "p-animations": ["image.animation_mode", v => v != "none", c => c ? "normal" : "none"],
      "p-underline":  bool("browser.underline_anchors"),
      "p-docfonts":   ["browser.display.use_document_fonts", v => v != 0, c => c ? 1 : 0],
      "p-fgcolors":   ["browser.display.document_color_use", v => v != 2, c => c ? 0 : 2],
      "p-sounds":     bool("media.autoplay.enabled"),
      "p-http":       ["network.proxy.http", v => v, c => c],
      "p-httpport":   ["network.proxy.http_port", v => v ? String(v) : "", c => parseInt(c) || 0],
      "p-ftp":        ["network.proxy.ftp", v => v, c => c],
      "p-ftpport":    ["network.proxy.ftp_port", v => v ? String(v) : "", c => parseInt(c) || 0],
      "p-maxconn":    ["network.http.max-persistent-connections-per-server",
                       v => String(v), c => Math.max(1, Math.min(255, parseInt(c) || 6))],
      "p-refresh":    ["browser.cache.check_doc_frequency", v => String(v), c => Number(c)],
      "p-cachesize":  ["browser.cache.disk.capacity", v => String(Math.round(v / 1024)),
                       c => Math.max(0, parseInt(c) || 0) * 1024],
    };
  },

  init() {
    let b = this.bindings;
    for (let id in b) {
      let [name, read] = b[id];
      let v = this.pref(name, undefined);
      if (v === undefined)
        continue;
      this.setControl(this.$(id), read(v));
    }
    this.$("p-bgcolors").checked = this.$("p-fgcolors").checked;

    // cookies: Accept / Reject / Ask
    let behaviour = this.pref("network.cookie.cookieBehavior", 0);
    let ask = this.pref("network.cookie.lifetimePolicy", 0) == 1;
    this.$("p-cookie").value = behaviour == 2 ? "reject" : ask ? "ask" : "accept";

    this.$("p-proxy").checked = this.pref("network.proxy.type", 0) == 1;
    this.updateProxies();

    this.$("p-cachedir").value = this.cacheDir();

    // Display: fonts per encoding (UXP's language groups)
    let enc = this.$("p-encoding");
    for (let [label, group] of ENCODINGS)
      enc.appendItem(label, group);
    enc.value = "x-western";
    this.fonts = {};
    this.showFonts();

    // what UXP can't do
    for (let id of OFF)
      this.$(id).disabled = true;
    this.$("p-godays").value = "1";
    this.$("p-bgimages").checked = true;
    this.$("p-haiku").checked = false;
    this.$("p-flicker").checked = true;
    this.$("p-insecureform").value = "never";
    this.$("p-entersecure").checked = false;
    this.$("p-leavesecure").checked = false;
  },

  setControl(el, v) {
    if (el.localName == "checkbox")
      el.checked = !!v;
    else
      el.value = v;
  },

  controlValue(el) {
    return el.localName == "checkbox" ? el.checked : el.value;
  },

  cacheDir() {
    let dir = this.pref("browser.cache.disk.parent_directory", "");
    if (dir)
      return dir;
    try {
      return Services.dirsvc.get("ProfLD", Ci.nsIFile).path + "/cache2";
    } catch (e) {
      return "";
    }
  },

  updateProxies() {
    let on = this.$("p-proxy").checked;
    for (let el of document.querySelectorAll(".pn-proxy"))
      el.disabled = !on;
  },

  linkColors(box) {
    this.$("p-bgcolors").checked = this.$("p-fgcolors").checked = box.checked;
  },

  // ---- fonts ----
  fontList(group, generic) {
    let fe = Cc["@mozilla.org/gfx/fontenumerator;1"].getService(Ci.nsIFontEnumerator);
    let list = fe.EnumerateFonts(group, generic, {});
    return list.length ? list : fe.EnumerateAllFonts({});
  },

  // Remember the shown group's choices, then show another group's.
  showFonts() {
    if (this.group)
      this.fonts[this.group] = this.readFonts();
    let g = this.group = this.$("p-encoding").value;
    let f = this.fonts[g] || {
      prop: this.pref("font.name.serif." + g, "") || this.firstOf("font.name-list.serif." + g),
      fixed: this.pref("font.name.monospace." + g, "") || this.firstOf("font.name-list.monospace." + g),
      propsize: this.pref("font.size.variable." + g, 16),
      fixedsize: this.pref("font.size.fixed." + g, 13),
      minsize: this.pref("font.minimum-size." + g, 0),
    };
    this.fill(this.$("p-propfont"), this.fontList(g, "serif").concat(this.fontList(g, "sans-serif")), f.prop);
    this.fill(this.$("p-fixedfont"), this.fontList(g, "monospace"), f.fixed);
    this.fill(this.$("p-propsize"), SIZES, f.propsize);
    this.fill(this.$("p-fixedsize"), SIZES, f.fixedsize);
    this.fill(this.$("p-minsize"), MIN_SIZES, f.minsize);
    // NetPositive has a Min. size beside each font; UXP has one per encoding
    this.fill(this.$("p-fixedmin"), MIN_SIZES, f.minsize);
    this.$("p-fixedmin").disabled = true;
  },

  firstOf(listPref) {
    let installed = new Set(this.fontList("", ""));
    for (let name of this.pref(listPref, "").split(",").map(s => s.trim()))
      if (installed.has(name))
        return name;
    return "";
  },

  fill(menulist, values, current) {
    menulist.removeAllItems();
    let seen = new Set();
    for (let v of values) {
      if (seen.has(String(v)))
        continue;
      seen.add(String(v));
      menulist.appendItem(String(v), String(v));
    }
    if (current !== "" && !seen.has(String(current)))
      menulist.appendItem(String(current), String(current));
    menulist.value = String(current);
    if (menulist.selectedIndex < 0)
      menulist.selectedIndex = 0;
  },

  readFonts() {
    return {
      prop: this.$("p-propfont").value,
      fixed: this.$("p-fixedfont").value,
      propsize: Number(this.$("p-propsize").value),
      fixedsize: Number(this.$("p-fixedsize").value),
      minsize: Number(this.$("p-minsize").value),
    };
  },

  // ---- OK ----
  save() {
    let set = (name, v) => {
      if (this.pref(name, undefined) !== v)
        PNDialog.setPref(name, v);
    };
    let b = this.bindings;
    for (let id in b) {
      let [name, , write] = b[id];
      set(name, write(this.controlValue(this.$(id))));
    }
    set("browser.download.folderList", 2);
    set("browser.download.useDownloadDir", true);
    set("browser.cache.disk.smart_size.enabled", false);

    let cookie = this.$("p-cookie").value;
    set("network.cookie.cookieBehavior", cookie == "reject" ? 2 : 0);
    set("network.cookie.lifetimePolicy", cookie == "ask" ? 1 : 0);

    // on: manual proxies; off: none, but only if they were on (else keep UXP's
    // own setting, e.g. the system's proxies)
    if (this.$("p-proxy").checked)
      set("network.proxy.type", 1);
    else if (this.pref("network.proxy.type", 0) == 1)
      set("network.proxy.type", 0);

    let dir = this.$("p-cachedir").value.trim();
    if (dir && dir != this.cacheDir())
      set("browser.cache.disk.parent_directory", dir);

    this.fonts[this.group] = this.readFonts();
    for (let g in this.fonts) {
      let f = this.fonts[g];
      if (f.prop) {
        set("font.name.serif." + g, f.prop);
        set("font.default." + g, "serif");   // the proportional font is the default one
      }
      if (f.fixed)
        set("font.name.monospace." + g, f.fixed);
      set("font.size.variable." + g, f.propsize);
      set("font.size.fixed." + g, f.fixedsize);
      set("font.minimum-size." + g, f.minsize);
    }
    Services.prefs.savePrefFile(null);
  },

  clearCache() {
    try {
      Services.cache2.clear();
    } catch (e) {
      Cu.reportError(e);
    }
  },
};
