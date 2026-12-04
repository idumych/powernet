/* PowerNet's command line: `powernet ADDRESS-OR-FILE...` opens each one in a
 * browser window, from Terminal, from Tracker (Open With, double-click), and when
 * PowerNet is already running (Haiku hands a second launch's arguments to the
 * running app). A bookmark file opens its address. No arguments: the home page,
 * in the first window or a new one when PowerNet is already running. */
"use strict";

const { classes: Cc, interfaces: Ci, utils: Cu } = Components;
Cu.import("resource://gre/modules/XPCOMUtils.jsm");
Cu.import("resource://gre/modules/Services.jsm");

const BROWSER_URL = "chrome://powernet/content/powernet.xul";

function openBrowser(url) {
  let arg = null;
  if (url) {
    arg = Cc["@mozilla.org/supports-string;1"].createInstance(Ci.nsISupportsString);
    arg.data = url;
  }
  Services.ww.openWindow(null, BROWSER_URL, "_blank", "chrome,all,dialog=no", arg);
}

// What to open for one argument: a bookmark file's address, else the file or
// address itself (relative paths against the working directory).
function addressFor(cmdLine, arg) {
  let uri;
  try {
    uri = cmdLine.resolveURI(arg);
  } catch (e) {
    return arg;
  }
  if (uri instanceof Ci.nsIFileURL && uri.file.isFile()) {
    // Haiku keeps a file's type in its BEOS:TYPE attribute (bookmarks have no
    // extension); Gecko's MIME service only looks at the name.
    Cu.import("resource://powernet/Bookmarks.jsm");
    try {
      if (PNBookmarks.readAttr(uri.file, "BEOS:TYPE") == PNBookmarks.TYPE) {
        let url = PNBookmarks.urlOf(uri.file);
        if (url)
          return url;
      }
    } catch (e) {}
  }
  return uri.spec;
}

function CommandLineHandler() {}
CommandLineHandler.prototype = {
  classID: Components.ID("{0b2bd0a1-6e2b-4f0e-9b39-9d7a3c1e5a41}"),
  QueryInterface: XPCOMUtils.generateQI([Ci.nsICommandLineHandler]),

  handle(cmdLine) {
    if (cmdLine.state == Ci.nsICommandLine.STATE_INITIAL_LAUNCH) {
      Cu.import("resource://powernet/FontCache.jsm");
      ensurePowerNetFonts();
    }
    let urls = [];
    for (let i = 0; i < cmdLine.length; i++) {
      let arg = cmdLine.getArgument(i);
      if (arg && arg[0] != "-")
        urls.push(addressFor(cmdLine, arg));
    }
    let remote = cmdLine.state != Ci.nsICommandLine.STATE_INITIAL_LAUNCH;
    if (!urls.length && !remote)
      return;   // the default window, with the home page
    for (let url of urls)
      openBrowser(url);
    if (!urls.length)
      openBrowser(null);
    cmdLine.preventDefault = true;
  },

  helpInfo: "  ADDRESS or FILE     Open it in a PowerNet window.\n",
};

this.NSGetFactory = XPCOMUtils.generateNSGetFactory([CommandLineHandler]);
