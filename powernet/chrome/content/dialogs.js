/* Shared by PowerNet's secondary windows (Find, Open Location, Downloads,
 * Preferences, About). */
"use strict";

var { classes: Cc, interfaces: Ci, utils: Cu } = Components;
Cu.import("resource://gre/modules/Services.jsm");

var PNDialog = {
  // The browser window this one belongs to: its opener, else the frontmost one.
  browserWindow() {
    let w = window.opener;
    if (w && !w.closed && w.PN)
      return w;
    return Services.wm.getMostRecentWindow("powernet:browser");
  },

  // A pref's value, or `fallback` when it isn't set.
  pref(name, fallback) {
    let P = Services.prefs;
    try {
      switch (P.getPrefType(name)) {
        case P.PREF_BOOL: return P.getBoolPref(name);
        case P.PREF_INT: return P.getIntPref(name);
        case P.PREF_STRING:
          return P.getComplexValue(name, Ci.nsISupportsString).data;
      }
    } catch (e) {}
    return fallback;
  },

  setPref(name, value) {
    let P = Services.prefs;
    if (typeof value == "boolean")
      P.setBoolPref(name, value);
    else if (typeof value == "number")
      P.setIntPref(name, value);
    else {
      let s = Cc["@mozilla.org/supports-string;1"].createInstance(Ci.nsISupportsString);
      s.data = value;
      P.setComplexValue(name, Ci.nsISupportsString, s);
    }
  },

  // With powernet.debug.layout set, print every element's box (relative to the
  // window's content area) so tools/compare-windows.py can check it against
  // NetPositive's measurements.
  dumpLayout() {
    if (!this.pref("powernet.debug.layout", false))
      return;
    let lines = [`LAYOUT ${document.documentElement.id} window ${window.innerWidth}x${window.innerHeight} at ${Math.round(window.mozInnerScreenX)},${Math.round(window.mozInnerScreenY)}`];
    for (let el of document.querySelectorAll("[id]")) {
      let r = el.getBoundingClientRect();
      if (r.width && r.height)
        lines.push(`LAYOUT ${document.documentElement.id} ${el.id} ${Math.round(r.left)} ${Math.round(r.top)} ${Math.round(r.width)} ${Math.round(r.height)}`);
    }
    dump(lines.join("\n") + "\n");
  },
};

window.addEventListener("load", () => {
  // UXP opens top-level windows at least 100 px tall; NetPositive's small
  // windows are 80. Ask again for the size the window element gives.
  let root = document.documentElement;
  let w = Number(root.getAttribute("width"));
  let h = Number(root.getAttribute("height"));
  if (w && h && (window.innerWidth != w || window.innerHeight != h)) {
    window.innerWidth = w;
    window.innerHeight = h;
  }
  setTimeout(() => PNDialog.dumpLayout(), 500);
});
