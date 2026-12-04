/* Installing the package doesn't refresh fontconfig's cache of the system font
 * folder (the folder's date doesn't change), so until a reboot web pages can't
 * use the TeX Gyre fonts PowerNet installs. At startup, if they're missing from
 * the font list, refresh the cache for PowerNet's font folder and have the
 * engine reload its font list (which reflows open pages). */
"use strict";

var EXPORTED_SYMBOLS = ["ensurePowerNetFonts"];

var { classes: Cc, interfaces: Ci, utils: Cu } = Components;
Cu.import("resource://gre/modules/FileUtils.jsm");

const FONT_DIR = "/boot/system/data/fonts/otfonts/PowerNet";
const PROBE = "TeX Gyre Termes";
var started = false;

function ensurePowerNetFonts() {
  if (started)
    return;
  started = true;
  let fe = Cc["@mozilla.org/gfx/fontenumerator;1"].getService(Ci.nsIFontEnumerator);
  if (fe.EnumerateAllFonts({}).includes(PROBE))
    return;
  let dir = new FileUtils.File(FONT_DIR);
  let tool = new FileUtils.File("/bin/fc-cache");
  if (!dir.exists() || !tool.exists())
    return;   // not installed from the package (a build run), or no fontconfig tools
  let p = Cc["@mozilla.org/process/util;1"].createInstance(Ci.nsIProcess);
  p.init(tool);
  p.runAsync(["-f", FONT_DIR], 2, {
    observe(subject, topic) {
      if (topic == "process-finished")
        fe.updateFontList();
    },
  });
}
