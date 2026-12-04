/* PowerNet's browser window. */
"use strict";

const { classes: Cc, interfaces: Ci, utils: Cu } = Components;
Cu.import("resource://gre/modules/Services.jsm");

var PN = {
  get browser() { return document.getElementById("pn-browser"); },
  get url() { return document.getElementById("pn-url"); },

  init() {
    if (!window.opener)
      this.placeWindow();
    this.hookStatus();
    // NetPositive always shows the vertical scroll bar
    let scrollable = this.browser.docShell.QueryInterface(Ci.nsIScrollable);
    scrollable.setDefaultScrollbarPreferences(Ci.nsIScrollable.ScrollOrientation_Y,
                                              Ci.nsIScrollable.Scrollbar_Always);

    let wp = this.browser.webProgress;
    wp.addProgressListener(this.progress, Ci.nsIWebProgress.NOTIFY_ALL);
    this.browser.addEventListener("DOMTitleChanged", () => this.updateTitle(), false);

    // A URL from the command line or window.openDialog(), else the home page.
    let start = (window.arguments && typeof window.arguments[0] == "string")
                ? window.arguments[0] : this.homePage();
    // the first page waits for Shields' lists, so its ads are blocked too
    if (typeof PNShields != "undefined")
      PNShields.whenReady(() => this.load(start), 15000);
    else
      this.load(start);
  },

  // The window's screenX/screenY (defaults, or remembered by persist) aren't applied
  // when the window first opens on Haiku; place it from them here.
  placeWindow() {
    let de = document.documentElement;
    let x = parseInt(de.getAttribute("screenX"), 10);
    let y = parseInt(de.getAttribute("screenY"), 10);
    if (!isNaN(x) && !isNaN(y) && (window.screenX != x || window.screenY != y))
      window.moveTo(x, y);
  },

  // Link targets in the status strip while the pointer is over a link.
  hookStatus() {
    let xulWindow = window.QueryInterface(Ci.nsIInterfaceRequestor)
                          .getInterface(Ci.nsIWebNavigation)
                          .QueryInterface(Ci.nsIDocShellTreeItem).treeOwner
                          .QueryInterface(Ci.nsIInterfaceRequestor)
                          .getInterface(Ci.nsIXULWindow);
    xulWindow.XULBrowserWindow = {
      QueryInterface(iid) {
        if (iid.equals(Ci.nsIXULBrowserWindow) || iid.equals(Ci.nsISupports))
          return this;
        throw Components.results.NS_NOINTERFACE;
      },
      setJSStatus() {},
      setOverLink(link) { PN.setStatus(link, true); },
      onBeforeLinkTraversal(originalTarget) { return originalTarget; },
      shouldLoadURI() { return true; },
      showTooltip() {},
      hideTooltip() {},
      getTabCount() { return 1; },
    };
  },

  homePage() {
    return Services.prefs.getCharPref("powernet.homepage");
  },

  load(text) {
    text = text.trim();
    if (!text)
      return;
    let uri;
    try {
      let fixup = Cc["@mozilla.org/docshell/urifixup;1"].getService(Ci.nsIURIFixup);
      uri = fixup.createFixupURI(text, Ci.nsIURIFixup.FIXUP_FLAG_ALLOW_KEYWORD_LOOKUP);
    } catch (e) {
      this.setStatus("Can't open “" + text + "”");
      return;
    }
    this.url.value = uri.spec;
    this.browser.loadURI(uri.spec);
    this.browser.focus();
  },

  urlKey(event) {
    if (event.keyCode == KeyEvent.DOM_VK_RETURN) {
      this._typed = false;
      this.load(this.url.value);
    } else if (event.keyCode == KeyEvent.DOM_VK_ESCAPE && this._typed) {
      this._typed = false;
      this.url.value = this.browser.currentURI.spec;
      event.stopPropagation();   // Escape here undoes the typing, it doesn't stop the page
    }
  },

  back()    { if (this.browser.canGoBack) this.browser.goBack(); },
  forward() { if (this.browser.canGoForward) this.browser.goForward(); },
  home()    { this.load(this.homePage()); },
  stop()    { this.browser.stop(); },
  reload()  { this.browser.reload(); },

  newWindow() {
    this.newWindowWith(this.newWindowStart());
  },

  openFile() {
    let fp = Cc["@mozilla.org/filepicker;1"].createInstance(Ci.nsIFilePicker);
    fp.init(window, "Open", Ci.nsIFilePicker.modeOpen);
    fp.appendFilters(Ci.nsIFilePicker.filterHTML | Ci.nsIFilePicker.filterAll);
    fp.open(rv => {
      if (rv == Ci.nsIFilePicker.returnOK)
        this.load(fp.fileURL.spec);
    });
  },

  // toolkit's Save As (contentAreaUtils.js): asks where, saves the page and its parts
  saveAs() {
    saveDocument(this.browser.contentDocument);
  },

  // Haiku's print job dialog, then the page (UXP prints with BPrintJob on Haiku)
  print() {
    this.browser.contentWindow.print();
  },

  pageSetup() {
    PrintUtils.showPageSetup();
  },

  // The search page from Preferences > General
  search() {
    let page = Services.prefs.getCharPref("powernet.searchpage");
    if (page)
      this.load(page);
    else
      this.setStatus("Set a search page in Preferences");
  },

  // The address field keeps what you type until you press Enter or Escape:
  // a page that finishes loading (or redirects) meanwhile doesn't replace it.
  urlInput() {
    this._typed = true;
  },

  fillEncodingMenu(popup) {
    if (popup.childNodes.length)
      return;
    const list = ["UTF-8", "windows-1252", "ISO-8859-1", "ISO-8859-2", "ISO-8859-5",
                  "KOI8-R", "Shift_JIS", "EUC-JP", "ISO-2022-JP", "EUC-KR", "Big5", "GBK"];
    for (let cs of list) {
      let item = document.createElement("menuitem");
      item.setAttribute("label", cs);
      item.setAttribute("type", "radio");
      item.addEventListener("command", () => {
        this.browser.docShell.charset = cs;
        this.browser.reloadWithFlags(Ci.nsIWebNavigation.LOAD_FLAGS_CHARSET_CHANGE);
      });
      popup.appendChild(item);
    }
  },

  viewSource() {
    this.newWindowWith("view-source:" + this.browser.currentURI.spec);
  },

  // A new browser window showing url, 20 px down and right of this one.
  // (openDialog, not open: only openDialog passes url on as window.arguments.)
  newWindowWith(url) {
    let w = window.openDialog("chrome://powernet/content/powernet.xul", "_blank",
                              "chrome,all,dialog=no", url);
    w.addEventListener("load", () => w.moveTo(window.screenX + 20, window.screenY + 20),
                       { once: true });
  },

  quit() {
    Services.startup.quit(Ci.nsIAppStartup.eAttemptQuit);
  },

  fillGoMenu(popup) {
    let sep = document.getElementById("pn-go-history");
    while (sep.nextSibling)
      sep.nextSibling.remove();
    let h = this.browser.sessionHistory;
    if (!h)
      return;
    for (let i = h.count - 1; i >= 0; i--) {
      let entry = h.getEntryAtIndex(i, false);
      let item = document.createElement("menuitem");
      item.setAttribute("label", entry.title || entry.URI.spec);
      if (i == h.index)
        item.setAttribute("type", "radio"), item.setAttribute("checked", "true");
      item.addEventListener("command", () => this.browser.gotoIndex(i));
      popup.appendChild(item);
    }
  },

  updateButtons() {
    let set = (id, on) => document.getElementById(id).setAttribute("disabled", !on);
    let nav = this.browser.webNavigation;
    try {
      set("cmd_back", nav.canGoBack);
      set("cmd_forward", nav.canGoForward);
    } catch (e) {
      // no session history yet (the first load): nothing to go back to
      set("cmd_back", false);
      set("cmd_forward", false);
    }
  },

  updateTitle() {
    let t = this.browser.contentTitle;
    document.title = t || "PowerNet";
  },

  // The strip shows the link under the pointer first, else the load's status.
  setStatus(text, overLink) {
    if (overLink)
      this._overLink = text;
    else
      this._status = text;
    document.getElementById("pn-status").value = this._overLink || this._status || "";
  },

  setBusy(busy) {
    document.getElementById("cmd_stop").setAttribute("disabled", !busy);
  },

  progress: {
    QueryInterface(iid) {
      if (iid.equals(Ci.nsIWebProgressListener) ||
          iid.equals(Ci.nsISupportsWeakReference) ||
          iid.equals(Ci.nsISupports))
        return this;
      throw Components.results.NS_NOINTERFACE;
    },

    onStateChange(wp, request, flags, status) {
      if (!wp.isTopLevel)
        return;
      const S = Ci.nsIWebProgressListener;
      if ((flags & S.STATE_START) && (flags & S.STATE_IS_NETWORK)) {
        PN.setBusy(true);
        PN.setProgress(0);
      } else if ((flags & S.STATE_STOP) && (flags & S.STATE_IS_NETWORK)) {
        PN.setBusy(false);
        PN.setProgress(-1);
        PN.setStatus("");   // NetPositive leaves the strip empty once a page is in
      }
    },

    onProgressChange(wp, req, curSelf, maxSelf, curTotal, maxTotal) {
      if (maxTotal > 0)
        PN.setProgress(curTotal / maxTotal);
    },

    onLocationChange(wp, request, location, flags) {
      if (!wp.isTopLevel)
        return;
      if (!PN._typed && (location.spec != "about:blank" || !PN.url.value))
        PN.url.value = location.spec;
      PN.updateButtons();
      PN.updateTitle();
    },

    onStatusChange(wp, request, status, message) {
      if (message)
        PN.setStatus(message);
    },

    onSecurityChange() {},
  },

  setProgress(fraction) {
    let bar = document.getElementById("pn-progress");
    if (fraction < 0) {
      bar.hidden = true;
      return;
    }
    bar.hidden = false;
    document.getElementById("pn-progress-bar").style.width =
      Math.round(Math.min(1, fraction) * 100) + "%";
  },
};
