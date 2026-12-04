/* PowerNet's front end for Shields (ad and tracker blocking).
 *
 * Shields' core is in powernet/shields (copied from basilisk-shields by
 * tools/sync-shields.sh). This replaces its Basilisk-only parts: it starts Shields
 * once per process (its bootstrap.js did that for the add-on), and gives each
 * window a tool bar button with the page's blocked count and a panel with the
 * per-site switch, the blocked hosts and the settings.
 */
"use strict";

Cu.import("resource://gre/modules/XPCOMUtils.jsm");
Cu.import("resource://shields/Shields.jsm");
Cu.import("resource://shields/ShieldsPolicy.jsm");

var PNShields = {
  OPTIONS_URL: "chrome://shields/content/options.xhtml",

  get strings() {
    delete this.strings;
    return this.strings = Services.strings.createBundle("chrome://shields/locale/shields.properties");
  },
  str(name, args) {
    return args ? this.strings.formatStringFromName(name, args, args.length)
                : this.strings.GetStringFromName(name);
  },

  // Start Shields once per process; the first window does it.
  startOnce() {
    if (Shields._powernetStarted)
      return;
    Shields._powernetStarted = true;
    Shields.init();
    ShieldsPolicy.register();
    Services.obs.addObserver({
      observe() { Shields.shutdown(true); },
    }, "quit-application-granted", false);
  },

  // Call cb once Shields can block: its engine is built and no enabled list is
  // still missing (on the first run they're being downloaded). Gives up after
  // timeoutMs, so a list that can't be had never keeps a page from loading.
  whenReady(cb, timeoutMs) {
    this.startOnce();
    let ready = () => !Shields.enabled ||
                      (Shields.engine && !Shields._missingLists().length);
    if (ready()) {
      cb();
      return;
    }
    let done = false;
    let topics = ["shields-engine-ready", "shields-lists-updated"];
    let finish = force => {
      if (done || !(force || ready()))
        return;
      done = true;
      for (let t of topics)
        Services.obs.removeObserver(obs, t);
      cb();
    };
    // lists-updated also comes when a download failed: then load anyway
    let obs = { observe: (s, topic) => finish(topic == "shields-lists-updated" && !!Shields.engine) };
    for (let t of topics)
      Services.obs.addObserver(obs, t, false);
    setTimeout(() => finish(true), timeoutMs || 15000);
  },

  init() {
    this.startOnce();
    this.button = document.getElementById("pn-shields");
    this.panel = document.getElementById("pn-shields-panel");
    this.button.setAttribute("tooltiptext", this.str("button.tooltip"));
    document.getElementById("pn-shields-toggle").setAttribute("label", this.str("panel.siteOn"));
    document.getElementById("pn-shields-settings").setAttribute("label", this.str("panel.settings"));

    this.observer = { observe: (subject, topic) => {
      if (topic != "shields-blocked" || subject == PN.browser.contentDocument)
        this.updateSoon();
    } };
    for (let t of ["shields-blocked", "shields-settings-changed", "shields-engine-ready"])
      Services.obs.addObserver(this.observer, t, false);
    // a new page: new counts and switch state
    this.progress = {
      QueryInterface: XPCOMUtils.generateQI([Ci.nsIWebProgressListener,
                                             Ci.nsISupportsWeakReference]),
      onLocationChange: (wp) => { if (wp.isTopLevel) this.update(); },
      onStateChange() {}, onProgressChange() {}, onStatusChange() {}, onSecurityChange() {},
    };
    PN.browser.webProgress.addProgressListener(this.progress, Ci.nsIWebProgress.NOTIFY_LOCATION);
    window.addEventListener("unload", () => {
      for (let t of ["shields-blocked", "shields-settings-changed", "shields-engine-ready"])
        Services.obs.removeObserver(this.observer, t);
    }, { once: true });
    this.update();
  },

  host() {
    let uri = PN.browser.currentURI;
    if (uri && (uri.schemeIs("http") || uri.schemeIs("https"))) {
      try { return uri.host; } catch (e) {}
    }
    return null;
  },

  updateSoon() {
    if (this._pending)
      return;
    this._pending = true;
    setTimeout(() => { this._pending = false; this.update(); }, 250);
  },

  update() {
    let host = this.host();
    let on = host ? Shields.isSiteEnabled(host) : false;
    let stats = Shields.statsFor(PN.browser.contentDocument);
    // Shields acts only on web pages; elsewhere the button rests, greyed.
    this.button.setAttribute("state", !host ? "none" : !Shields.enabled ? "disabled" : on ? "on" : "off");
    this.button.setAttribute("badge", on && stats.blocked ? (stats.blocked > 99 ? "99+" : String(stats.blocked)) : "");
    if (this.panel.state == "open" || this.panel.state == "showing")
      this.fillPanel(host, on, stats);
  },

  fillPanel(host, on, stats) {
    document.getElementById("pn-shields-site").value = host ? Shields.siteKey(host) : "";
    let toggle = document.getElementById("pn-shields-toggle");
    // attributes, not properties: the checkbox may not have its binding yet
    if (on) toggle.setAttribute("checked", "true"); else toggle.removeAttribute("checked");
    if (!host || !Shields.enabled) toggle.setAttribute("disabled", "true"); else toggle.removeAttribute("disabled");
    document.getElementById("pn-shields-status").textContent =
      !host ? "" : !Shields.enabled ? this.str("panel.globallyOff")
      : on ? this.str("panel.on") : this.str("panel.off");
    document.getElementById("pn-shields-count").value =
      on ? this.str("panel.blocked", [String(stats.blocked)]) : "";
    let list = document.getElementById("pn-shields-hosts");
    while (list.firstChild)
      list.firstChild.remove();
    if (on) {
      let hosts = Array.from(stats.hosts).sort((a, b) => b[1] - a[1]).slice(0, 8);
      for (let [h, n] of hosts) {
        let l = document.createElement("label");
        l.setAttribute("crop", "center");
        l.setAttribute("value", this.str("panel.hostCount", [h, String(n)]));
        list.appendChild(l);
      }
    }
  },

  openPanel() {
    let host = this.host();
    this.fillPanel(host, host ? Shields.isSiteEnabled(host) : false,
                   Shields.statsFor(PN.browser.contentDocument));
    this.panel.openPopup(this.button, "after_end", 0, 0, false, false);
  },

  toggleSite() {
    let host = this.host();
    if (!host)
      return;
    let on = document.getElementById("pn-shields-toggle").hasAttribute("checked");
    Shields.setSiteEnabled(host, on).then(() => {
      this.panel.hidePopup();
      PN.reload();
    }, Cu.reportError);
  },

  openSettings() {
    this.panel.hidePopup();
    PN.newWindowWith(this.OPTIONS_URL);
  },
};

window.addEventListener("load", () => PNShields.init(), { once: true });
