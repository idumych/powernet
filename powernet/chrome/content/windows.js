/* The browser window's way to PowerNet's other windows: Find, Find Again, Open
 * Location, Downloads, About and Preferences. Loaded after powernet.js. */
"use strict";

Object.assign(PN, {
  findText: "",

  // One of each window per browser window (Find, Open Location), or per app.
  openWindow(url, type, features, perBrowser) {
    for (let w of this.windowsOfType(type)) {
      if (!perBrowser || w.opener == window) {
        w.focus();
        return w;
      }
    }
    return window.openDialog(url, "", "chrome,dialog=no," + features);
  },

  windowsOfType(type) {
    let list = [];
    let e = Services.wm.getEnumerator(type);
    while (e.hasMoreElements())
      list.push(e.getNext());
    return list;
  },

  // NetPositive puts its small windows near the top left of the browser window.
  near(dx, dy) {
    return `,left=${window.screenX + dx},top=${window.screenY + dy}`;
  },

  find() {
    this.openWindow("chrome://powernet/content/find.xul", "powernet:find",
                    "dependent,alwaysRaised" + this.near(12, 268), true);
  },

  // Search the page for the Find window's text, from the selection onwards.
  findAgain() {
    if (!this.findText) {
      this.find();
      return;
    }
    let finder = this.browser.docShell.QueryInterface(Ci.nsIInterfaceRequestor)
                     .getInterface(Ci.nsIWebBrowserFind);
    finder.searchString = this.findText;
    finder.matchCase = false;
    finder.wrapFind = true;
    finder.entireWord = false;
    finder.findBackwards = false;
    finder.searchFrames = true;
    if (!finder.findNext())
      Cc["@mozilla.org/sound;1"].createInstance(Ci.nsISound).beep();
  },

  openLocation() {
    this.openWindow("chrome://powernet/content/openlocation.xul", "powernet:location",
                    "dependent" + this.near(10, 268), true);
  },

  showDownloads() {
    let w = this.windowsOfType("powernet:downloads")[0];
    if (w) {
      w.focus();
      return;
    }
    // NetPositive's opens in the screen's bottom right corner
    let x = screen.availLeft + screen.availWidth - 315 - 12;
    let y = screen.availTop + screen.availHeight - 201 - 12;
    Services.ww.openWindow(null, "chrome://powernet/content/downloads.xul", "_blank",
                           `chrome,dialog=no,resizable,left=${x},top=${y}`, null);
  },

  about() {
    this.openWindow("chrome://powernet/content/about.xul", "powernet:about",
                    "centerscreen", false);
  },

  preferences() {
    this.openWindow("chrome://powernet/content/preferences.xul", "powernet:preferences",
                    "centerscreen", false);
  },

  // What File ▸ New opens, as Preferences ▸ General ▸ New windows says.
  newWindowStart() {
    switch (Services.prefs.getIntPref("powernet.newwindow")) {
      case 0:  return this.browser.currentURI.spec;   // clone current window
      case 2:  return "about:blank";
      default: return this.homePage();
    }
  },
});

// For checking layouts against NetPositive's (tools/compare-windows.py): with
// powernet.debug.open set to e.g. "find,about", the first browser window opens
// those windows when it starts.
window.addEventListener("load", () => {
  let names = "";
  try {
    names = Services.prefs.getCharPref("powernet.debug.open");
  } catch (e) {}
  if (!names || PN.windowsOfType("powernet:browser").length > 1)
    return;
  setTimeout(() => {
    for (let name of names.split(","))
      if (["find", "openLocation", "showDownloads", "about", "preferences"].includes(name))
        PN[name]();
  }, 1500);
});
