/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/.
 * Copyright 2026, Ian Dumych, idumych@gmail.com. */

// The Shields service: filter lists (download, cache), settings, per-site switches,
// blocked counts per page, the cosmetic stylesheets and the scriptlets.

"use strict";

var EXPORTED_SYMBOLS = ["Shields"];

var { classes: Cc, interfaces: Ci, utils: Cu } = Components;
Cu.import("resource://gre/modules/Services.jsm");
Cu.import("resource://gre/modules/XPCOMUtils.jsm");
Cu.import("resource://gre/modules/osfile.jsm");
Cu.importGlobalProperties(["XMLHttpRequest"]);
Cu.import("resource://shields/ShieldsEngine.jsm");
Cu.import("resource://shields/ShieldsDebounce.jsm");
Cu.import("resource://shields/ShieldsScriptlets.jsm");

XPCOMUtils.defineLazyServiceGetter(this, "gStyleSheets",
  "@mozilla.org/content/style-sheet-service;1", "nsIStyleSheetService");

const PREFS = "extensions.shields.";
// Bump when the engine's serialised form changes, so old caches are rebuilt.
const ENGINE_FORMAT = 2;
// Lists are fetched again after this long (EasyList's own "Expires" is 4 days),
// or sooner when a list's "! Expires:" line asks for it (not below an hour).
const LIST_MAX_AGE_MS = 4 * 24 * 3600 * 1000;
const LIST_MIN_AGE_MS = 3600 * 1000;
const UPDATE_CHECK_MS = 6 * 3600 * 1000;
const FIRST_CHECK_MS = 60 * 1000;
const HOST_SHEET_CACHE = 200;

const DEFAULT_LISTS = [
  { id: "easylist", title: "EasyList",
    url: "https://easylist.to/easylist/easylist.txt", enabled: true },
  { id: "easyprivacy", title: "EasyPrivacy",
    url: "https://easylist.to/easylist/easyprivacy.txt", enabled: true },
  { id: "peterlowe", title: "Peter Lowe's ad and tracking server list",
    url: "https://pgl.yoyo.org/adservers/serverlist.php?hostformat=adblockplus&showintro=1&mimetype=plaintext",
    enabled: false },
  { id: "fanboy-annoyance", title: "Fanboy's Annoyance List",
    url: "https://secure.fanboy.co.nz/fanboy-annoyance.txt", enabled: false },
  // uBlock Origin's own lists (GPL-3.0, github.com/uBlockOrigin/uAssets): the
  // scriptlet rules that remove YouTube's ads are in these two.
  { id: "ublock-filters", title: "uBlock filters",
    url: "https://ublockorigin.github.io/uAssets/filters/filters.txt", enabled: true },
  { id: "ublock-quick-fixes", title: "uBlock filters - Quick fixes",
    url: "https://ublockorigin.github.io/uAssets/filters/quick-fixes.txt", enabled: true },
];

// Lists allowed to use trusted-* scriptlets, as uBlock Origin allows only its own.
const TRUSTED_LISTS = new Set(["ublock-filters", "ublock-quick-fixes"]);

function setDefaultPrefs() {
  let d = Services.prefs.getDefaultBranch(PREFS);
  d.setBoolPref("enabled", true);
  d.setBoolPref("cosmetic", true);
  d.setBoolPref("deamp", true);
  d.setBoolPref("debounce", true);
  d.setBoolPref("scriptlets", true);
  d.setBoolPref("blockingOnly", false);
  d.setCharPref("lists", JSON.stringify(DEFAULT_LISTS));
  d.setCharPref("listsUpdated", "{}");
  d.setCharPref("listsExpires", "{}");
  d.setIntPref("totalBlocked", 0);
}

function prefBool(name) {
  return Services.prefs.getBoolPref(PREFS + name);
}

// The key a per-site switch is stored under: the host without a leading "www.".
function siteKey(host) {
  host = (host || "").toLowerCase();
  return host.startsWith("www.") ? host.slice(4) : host;
}

function cssRules(selectors) {
  // One rule per selector, so one the CSS parser rejects doesn't take others with it.
  let out = [];
  for (let s of selectors) {
    if (s.indexOf("{") != -1 || s.indexOf("}") != -1 || s.indexOf("<") != -1) {
      continue;
    }
    out.push(s + "{display:none!important}");
  }
  return out.join("\n");
}

var Shields = {
  engine: null,          // a ShieldsEngine once lists are loaded
  ready: null,           // promise: resolves when the engine is in place
  _dir: null,
  _sites: null,          // Set of site keys with Shields off
  _stats: new WeakMap(), // top-level document -> { blocked, hosts: Map }
  _genericSheet: null,
  _hostSheets: new Map(),
  _unsaved: 0,
  _timer: null,
  _updating: null,

  init() {
    setDefaultPrefs();
    this._dir = OS.Path.join(OS.Constants.Path.profileDir, "shields");
    this._sites = new Set();
    this.ready = this._start().catch(e => {
      Cu.reportError(e);
    });
    Services.prefs.addObserver(PREFS, this, false);
  },

  shutdown(appShutdown) {
    this._saveTotal();
    if (this._timer) {
      this._timer.cancel();
      this._timer = null;
    }
    Services.prefs.removeObserver(PREFS, this);
    if (!appShutdown) {
      this.engine = null;
      this._genericSheet = null;
      this._hostSheets.clear();
    }
  },

  async _start() {
    await OS.File.makeDir(OS.Path.join(this._dir, "lists"), { ignoreExisting: true, from: OS.Constants.Path.profileDir });
    await this._loadSites();
    await this._loadDebounceRules();
    await this.rebuild();
    this._timer = Cc["@mozilla.org/timer;1"].createInstance(Ci.nsITimer);
    this._timer.initWithCallback(() => {
      this.updateLists(false).catch(Cu.reportError);
      this._timer.initWithCallback(() => this.updateLists(false).catch(Cu.reportError),
                                   UPDATE_CHECK_MS, Ci.nsITimer.TYPE_REPEATING_SLACK);
    }, this._missingLists().length ? 0 : FIRST_CHECK_MS, Ci.nsITimer.TYPE_ONE_SHOT);
  },

  // --- settings -------------------------------------------------------------

  get enabled() { return prefBool("enabled"); },
  get blockingOnly() { return prefBool("blockingOnly"); },
  get cosmeticOn() { return this.enabled && !this.blockingOnly && prefBool("cosmetic"); },
  get deampOn() { return this.enabled && !this.blockingOnly && prefBool("deamp"); },
  get debounceOn() { return this.enabled && !this.blockingOnly && prefBool("debounce"); },
  get scriptletsOn() { return this.enabled && !this.blockingOnly && prefBool("scriptlets"); },

  get lists() {
    let lists;
    try {
      lists = JSON.parse(Services.prefs.getCharPref(PREFS + "lists"));
    } catch (e) {
      lists = DEFAULT_LISTS;
    }
    // Lists added to the defaults since the user's list settings were saved.
    for (let d of DEFAULT_LISTS) {
      if (!lists.some(l => l.id == d.id)) {
        lists.push(Object.assign({}, d));
      }
    }
    return lists;
  },

  set lists(lists) {
    Services.prefs.setCharPref(PREFS + "lists", JSON.stringify(lists));
  },

  listUpdated(id) {
    try {
      return JSON.parse(Services.prefs.getCharPref(PREFS + "listsUpdated"))[id] || 0;
    } catch (e) {
      return 0;
    }
  },

  _setListUpdated(id, when) {
    let map;
    try {
      map = JSON.parse(Services.prefs.getCharPref(PREFS + "listsUpdated"));
    } catch (e) {
      map = {};
    }
    map[id] = when;
    Services.prefs.setCharPref(PREFS + "listsUpdated", JSON.stringify(map));
  },

  // How long a list stays fresh: its own "! Expires:" if it gave one.
  _listMaxAge(id) {
    let ms = 0;
    try {
      ms = JSON.parse(Services.prefs.getCharPref(PREFS + "listsExpires"))[id] || 0;
    } catch (e) {}
    return ms ? Math.min(LIST_MAX_AGE_MS, Math.max(LIST_MIN_AGE_MS, ms)) : LIST_MAX_AGE_MS;
  },

  _setListExpires(id, text) {
    let m = /^! Expires: *(\d+) *(hour|day)/m.exec(text.substring(0, 2000));
    let map;
    try {
      map = JSON.parse(Services.prefs.getCharPref(PREFS + "listsExpires"));
    } catch (e) {
      map = {};
    }
    if (m) {
      map[id] = Number(m[1]) * (m[2] == "hour" ? 3600 : 24 * 3600) * 1000;
    } else {
      delete map[id];
    }
    Services.prefs.setCharPref(PREFS + "listsExpires", JSON.stringify(map));
  },

  // Subscribe to a list by its address. Returns the new entry.
  addList(url, title) {
    if (!/^https?:\/\//i.test(url)) {
      throw new Error("Only http and https lists can be added");
    }
    let lists = this.lists;
    if (lists.some(l => l.url == url)) {
      return null;
    }
    let entry = { id: "custom-" + Date.now().toString(36), title: title || url,
                  url: url, enabled: true, custom: true };
    lists.push(entry);
    this.lists = lists;
    return entry;
  },

  async removeList(id) {
    this.lists = this.lists.filter(l => l.id != id || !l.custom);
    await OS.File.remove(this._listPath(id), { ignoreAbsent: true });
    await this.rebuild();
  },

  async setListEnabled(id, on) {
    let lists = this.lists;
    for (let l of lists) {
      if (l.id == id) {
        l.enabled = on;
      }
    }
    this.lists = lists;
    if (on && !(await OS.File.exists(this._listPath(id)))) {
      await this.updateLists(false);
    } else {
      await this.rebuild();
    }
  },

  observe(subject, topic, data) {
    if (topic == "nsPref:changed") {
      ShieldsDebounce.setPref("brave.de_amp.enabled", this.deampOn);
      // The UI shows the new state; cosmetic sheets apply from the next page load.
      Services.obs.notifyObservers(null, "shields-settings-changed", data);
    }
  },

  // --- per-site switches ----------------------------------------------------

  isSiteEnabled(host) {
    return this.enabled && !this._sites.has(siteKey(host));
  },

  async setSiteEnabled(host, on) {
    let key = siteKey(host);
    if (on) {
      this._sites.delete(key);
    } else {
      this._sites.add(key);
    }
    await OS.File.writeAtomic(OS.Path.join(this._dir, "sites.json"),
                              JSON.stringify(Array.from(this._sites).sort()),
                              { encoding: "utf-8", tmpPath: OS.Path.join(this._dir, "sites.json.tmp") });
    Services.obs.notifyObservers(null, "shields-settings-changed", "sites");
  },

  get disabledSites() {
    return Array.from(this._sites).sort();
  },

  async _loadSites() {
    try {
      let text = await OS.File.read(OS.Path.join(this._dir, "sites.json"), { encoding: "utf-8" });
      let list = JSON.parse(text);
      if (Array.isArray(list)) {
        this._sites = new Set(list.filter(s => typeof s == "string").map(siteKey));
      }
    } catch (e) {
      if (!(e instanceof OS.File.Error && e.becauseNoSuchFile)) {
        Cu.reportError(e);
      }
    }
  },

  // --- your own rules -------------------------------------------------------

  async getCustomRules() {
    try {
      return await OS.File.read(OS.Path.join(this._dir, "custom.txt"), { encoding: "utf-8" });
    } catch (e) {
      return "";
    }
  },

  async setCustomRules(text) {
    await OS.File.writeAtomic(OS.Path.join(this._dir, "custom.txt"), text,
                              { encoding: "utf-8", tmpPath: OS.Path.join(this._dir, "custom.txt.tmp") });
    await this.rebuild();
  },

  // --- lists and the engine -------------------------------------------------

  _listPath(id) {
    return OS.Path.join(this._dir, "lists", id.replace(/[^a-z0-9_-]/gi, "_") + ".txt");
  },

  _missingLists() {
    return this.lists.filter(l => l.enabled && !this.listUpdated(l.id));
  },

  // Fetch enabled lists that are missing or older than LIST_MAX_AGE_MS (all of them
  // with force), then rebuild the engine if anything changed.
  updateLists(force) {
    if (this._updating) {
      return this._updating;
    }
    this._updating = (async () => {
      let changed = false;
      let errors = [];
      for (let l of this.lists) {
        if (!l.enabled) {
          continue;
        }
        let age = Date.now() - this.listUpdated(l.id);
        if (!force && age < this._listMaxAge(l.id) && await OS.File.exists(this._listPath(l.id))) {
          continue;
        }
        try {
          let text = await this._fetchList(l.url);
          this._setListExpires(l.id, text);
          await OS.File.writeAtomic(this._listPath(l.id), text,
                                    { encoding: "utf-8", tmpPath: this._listPath(l.id) + ".tmp" });
          this._setListUpdated(l.id, Date.now());
          changed = true;
        } catch (e) {
          errors.push(l.title + ": " + e.message);
        }
      }
      if (changed) {
        await this.rebuild();
      }
      Services.obs.notifyObservers(null, "shields-lists-updated", JSON.stringify(errors));
      return errors;
    })();
    let clear = () => { this._updating = null; };
    this._updating.then(clear, clear);
    return this._updating;
  },

  // A list with its "!#include file" lines (uBlock Origin's lists are split
  // into parts this way) replaced by those files, which must sit next to it.
  async _fetchList(url) {
    let text = await this._fetch(url);
    let parts = text.split(/^!#include +(\S+)[ \t]*\r?$/m);
    if (parts.length == 1) {
      return text;
    }
    let out = [parts[0]];
    for (let i = 1; i < parts.length; i += 2) {
      let name = parts[i];
      if (/^[\w.-]+$/.test(name) && !name.startsWith(".")) {
        out.push(await this._fetch(url.replace(/[^/]*$/, name)));
      }
      out.push(parts[i + 1]);
    }
    return out.join("\n");
  },

  _fetch(url) {
    return new Promise((resolve, reject) => {
      let xhr = new XMLHttpRequest();
      xhr.open("GET", url, true);
      xhr.channel.loadFlags |= Ci.nsIRequest.LOAD_BYPASS_CACHE | Ci.nsIRequest.INHIBIT_CACHING;
      xhr.overrideMimeType("text/plain");
      xhr.timeout = 60000;
      xhr.onload = () => {
        let text = xhr.responseText || "";
        if (xhr.status != 200) {
          reject(new Error("HTTP " + xhr.status));
        } else if (/^\s*</.test(text) || !/\n/.test(text)) {
          reject(new Error("not a filter list"));
        } else {
          resolve(text);
        }
      };
      xhr.onerror = () => reject(new Error("network error"));
      xhr.ontimeout = () => reject(new Error("timed out"));
      xhr.send();
    });
  },

  // (Re)build the engine from the list files and your rules, using the cache in
  // shields/engine.json when nothing changed since it was written.
  async rebuild() {
    let sources = [];
    for (let l of this.lists) {
      if (l.enabled) {
        sources.push({ id: l.id, path: this._listPath(l.id) });
      }
    }
    sources.push({ id: "custom", path: OS.Path.join(this._dir, "custom.txt") });

    let key = [ENGINE_FORMAT];
    for (let s of sources) {
      try {
        let info = await OS.File.stat(s.path);
        key.push(s.id + ":" + info.lastModificationDate.getTime() + ":" + info.size);
      } catch (e) {
        key.push(s.id + ":-");
      }
    }
    key = key.join("|");

    let cachePath = OS.Path.join(this._dir, "engine.json");
    let engine = null;
    try {
      let cached = JSON.parse(await OS.File.read(cachePath, { encoding: "utf-8" }));
      if (cached.key == key) {
        engine = ShieldsEngine.deserialize(cached.engine);
      }
    } catch (e) {
      // no cache, or an old one
    }
    if (!engine) {
      engine = new ShieldsEngine({ scriptletName: ShieldsScriptlets.canonicalName });
      let parseMs = 0;
      for (let s of sources) {
        let text;
        try {
          text = await OS.File.read(s.path, { encoding: "utf-8" });
        } catch (e) {
          continue;
        }
        let start = Date.now();
        engine.addList(text, { id: s.id, trusted: TRUSTED_LISTS.has(s.id) });
        parseMs += Date.now() - start;
      }
      let start = Date.now();
      engine.finalize();
      parseMs += Date.now() - start;
      Services.console.logStringMessage("Shields: lists parsed in " + parseMs + " ms");
      await OS.File.writeAtomic(cachePath, JSON.stringify({ key: key, engine: engine.serialize() }),
                                { encoding: "utf-8", tmpPath: cachePath + ".tmp" });
    }
    await this._buildGenericSheet(engine);
    this._hostSheets.clear();
    this.engine = engine;
    Services.obs.notifyObservers(null, "shields-engine-ready", null);
  },

  async _loadDebounceRules() {
    let text = await new Promise((resolve, reject) => {
      let xhr = new XMLHttpRequest();
      xhr.open("GET", "resource://shields/debounce-rules.json", true);
      xhr.overrideMimeType("application/json");
      xhr.onload = () => resolve(xhr.responseText);
      xhr.onerror = () => reject(new Error("can't read debounce-rules.json"));
      xhr.send();
    });
    ShieldsDebounce.loadRules(text);
    // Brave's de-AMP rules switch on its de-AMP pref; ours drives them.
    ShieldsDebounce.setPref("brave.de_amp.enabled", this.deampOn);
    ShieldsDebounce.setRegistrableDomainFunction(host => {
      try {
        return Services.eTLD.getBaseDomainFromHost(host);
      } catch (e) {
        return null;
      }
    });
  },

  // --- cosmetic stylesheets -------------------------------------------------

  async _buildGenericSheet(engine) {
    let path = OS.Path.join(this._dir, "generic.css");
    await OS.File.writeAtomic(path, cssRules(engine.genericSelectors()),
                              { encoding: "utf-8", tmpPath: path + ".tmp" });
    let uri = Services.io.newFileURI(new FileUtils_File(path));
    // A new URI per build, so the style cache doesn't hand back the old sheet.
    uri = Services.io.newURI(uri.spec + "?" + Date.now(), null, null);
    this._genericSheet = gStyleSheets.preloadSheet(uri, gStyleSheets.AGENT_SHEET);
  },

  // The generic hiding sheet for a host: shared, or (rarely) a copy without the
  // host's #@# exceptions.
  genericSheetFor(host, exceptions) {
    if (!exceptions.length) {
      return this._genericSheet;
    }
    let key = "generic:" + host;
    let sheet = this._cachedSheet(key);
    if (!sheet) {
      let skip = new Set(exceptions);
      sheet = this._dataSheet(key, cssRules(this.engine.genericSelectors().filter(s => !skip.has(s))));
    }
    return sheet;
  },

  hostSheet(host, selectors) {
    let key = "host:" + host;
    return this._cachedSheet(key) || this._dataSheet(key, cssRules(selectors));
  },

  _cachedSheet(key) {
    let sheet = this._hostSheets.get(key);
    if (sheet) {
      // keep recently used sheets last
      this._hostSheets.delete(key);
      this._hostSheets.set(key, sheet);
    }
    return sheet || null;
  },

  _dataSheet(key, css) {
    let uri = Services.io.newURI("data:text/css;charset=utf-8," + encodeURIComponent(css), null, null);
    let sheet = gStyleSheets.preloadSheet(uri, gStyleSheets.AGENT_SHEET);
    this._hostSheets.set(key, sheet);
    if (this._hostSheets.size > HOST_SHEET_CACHE) {
      this._hostSheets.delete(this._hostSheets.keys().next().value);
    }
    return sheet;
  },

  // --- counts ---------------------------------------------------------------

  // A request was blocked on the page whose top-level document is doc.
  recordBlock(doc, uri) {
    let s = this._stats.get(doc);
    if (!s) {
      s = { blocked: 0, hosts: new Map(), urls: new Set() };
      this._stats.set(doc, s);
    }
    // Gecko asks once for a speculative preload and again for the load itself.
    if (s.urls.has(uri.spec)) {
      return;
    }
    s.urls.add(uri.spec);
    s.blocked++;
    let host = "";
    try {
      host = uri.host;
    } catch (e) {}
    s.hosts.set(host, (s.hosts.get(host) || 0) + 1);
    if (++this._unsaved >= 50) {
      this._saveTotal();
    }
    Services.obs.notifyObservers(doc, "shields-blocked", null);
  },

  statsFor(doc) {
    return (doc && this._stats.get(doc)) || { blocked: 0, hosts: new Map() };
  },

  get totalBlocked() {
    return Services.prefs.getIntPref(PREFS + "totalBlocked") + this._unsaved;
  },

  _saveTotal() {
    if (this._unsaved) {
      Services.prefs.setIntPref(PREFS + "totalBlocked",
                                Services.prefs.getIntPref(PREFS + "totalBlocked") + this._unsaved);
      this._unsaved = 0;
    }
  },

  siteKey: siteKey,
};

// nsIFile for a path (FileUtils.File without importing FileUtils).
function FileUtils_File(path) {
  let f = Cc["@mozilla.org/file/local;1"].createInstance(Ci.nsIFile);
  f.initWithPath(path);
  return f;
}
