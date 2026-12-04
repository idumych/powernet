/* PowerNet's downloads, as NetPositive does them: a file the browser can't show
 * is saved straight into the download folder (Preferences > General), without a
 * question; the Downloads window comes up to show it, and with Downloads >
 * Auto Launch on, the file is opened once it's in. */
"use strict";

const { classes: Cc, interfaces: Ci, utils: Cu } = Components;
Cu.import("resource://gre/modules/XPCOMUtils.jsm");
Cu.import("resource://gre/modules/Services.jsm");
XPCOMUtils.defineLazyModuleGetter(this, "Downloads", "resource://gre/modules/Downloads.jsm");
XPCOMUtils.defineLazyModuleGetter(this, "FileUtils", "resource://gre/modules/FileUtils.jsm");

// toolkit's dialog: it saves into the download folder by itself when
// browser.download.useDownloadDir is set, and asks only when it can't
const TOOLKIT_DIALOG = "{F68578EB-6EC2-4169-AE19-8C6243F0ABE1}";

var watching = false;

// One watcher for the whole app: shows the Downloads window when a download
// starts and opens finished files when Auto Launch is on.
function watchDownloads() {
  if (watching)
    return;
  watching = true;
  let launched = new WeakSet();
  Downloads.getList(Downloads.ALL).then(list => list.addView({
    onDownloadAdded(download) {
      if (download.succeeded) {
        launched.add(download);   // from an earlier session
        return;
      }
      let w = Services.wm.getMostRecentWindow("powernet:browser");
      if (w)
        w.PN.showDownloads();
    },
    onDownloadChanged(download) {
      if (!download.succeeded || launched.has(download))
        return;
      launched.add(download);
      if (Services.prefs.getBoolPref("powernet.download.autolaunch"))
        download.launch().catch(Cu.reportError);
    },
    onDownloadRemoved() {},
  })).catch(Cu.reportError);
}

function HelperAppDialog() {}
HelperAppDialog.prototype = {
  classID: Components.ID("{62ff73dd-711d-4cd9-ad82-49d1bb277d9c}"),
  QueryInterface: XPCOMUtils.generateQI([Ci.nsIHelperAppLauncherDialog]),

  get toolkit() {
    return Components.classesByID[TOOLKIT_DIALOG]
                     .createInstance(Ci.nsIHelperAppLauncherDialog);
  },

  // No "what should PowerNet do with this file?" question: save it.
  show(launcher, context, reason) {
    watchDownloads();
    this.makeDownloadFolder();
    launcher.saveToDisk(null, false);
  },

  makeDownloadFolder() {
    try {
      let dir = Services.prefs.getComplexValue("browser.download.dir", Ci.nsILocalFile);
      if (!dir.exists())
        dir.create(Ci.nsIFile.DIRECTORY_TYPE, FileUtils.PERMS_DIRECTORY);
    } catch (e) {
      Cu.reportError(e);
    }
  },

  promptForSaveToFileAsync(launcher, context, defaultFile, extension, forcePrompt) {
    this.toolkit.promptForSaveToFileAsync(launcher, context, defaultFile, extension,
                                          forcePrompt);
  },
};

this.NSGetFactory = XPCOMUtils.generateNSGetFactory([HelperAppDialog]);
