/* PowerNet bookmarks, as NetPositive kept them: one file per bookmark in
 * ~/config/settings/PowerNet/Bookmarks, MIME type application/x-vnd.Be-bookmark,
 * with the address and title in the META:url and META:title attributes, so
 * Tracker can show, sort and query them. Folders there become submenus.
 *
 * Attributes are written and read with Haiku's addattr/settype/catattr tools
 * (JavaScript has no attribute API). The address is also the file's contents,
 * so reading the menu doesn't need a process per bookmark.
 */
"use strict";

var EXPORTED_SYMBOLS = ["PNBookmarks"];

var { classes: Cc, interfaces: Ci, utils: Cu } = Components;
Cu.import("resource://gre/modules/FileUtils.jsm");
Cu.import("resource://powernet/BookmarkName.jsm");

var PNBookmarks = {
  TYPE: "application/x-vnd.Be-bookmark",

  dir() {
    let d = FileUtils.getFile("Home", ["config", "settings", "PowerNet", "Bookmarks"]);
    if (!d.exists())
      d.create(Ci.nsIFile.DIRECTORY_TYPE, 0o755);
    return d;
  },

  tool(name) {
    for (let base of ["/bin", "/boot/system/bin"]) {
      let f = new FileUtils.File(base + "/" + name);
      if (f.exists())
        return f;
    }
    return null;
  },

  // Run a Haiku tool and wait for it; returns its exit code (-1 if it's missing).
  run(name, args) {
    let exe = this.tool(name);
    if (!exe)
      return -1;
    let p = Cc["@mozilla.org/process/util;1"].createInstance(Ci.nsIProcess);
    p.init(exe);
    p.runw(true, args, args.length);
    return p.exitValue;
  },

  // A new file for a page title, " 2", " 3"... added when the name is taken.
  fileFor(title) {
    let f = this.dir();
    f.append(bookmarkName(title));
    for (let i = 2; f.exists(); i++)
      f.leafName = bookmarkName(title, " " + i);
    return f;
  },

  add(url, title) {
    let f = this.fileFor(title);
    let out = FileUtils.openSafeFileOutputStream(f);
    let conv = Cc["@mozilla.org/intl/converter-output-stream;1"]
                 .createInstance(Ci.nsIConverterOutputStream);
    conv.init(out, "UTF-8", 0, 0);
    conv.writeString(url);
    conv.flush();
    FileUtils.closeSafeFileOutputStream(out);
    this.run("settype", ["-t", this.TYPE, f.path]);
    this.run("addattr", ["-t", "string", "META:url", url, f.path]);
    this.run("addattr", ["-t", "string", "META:title", title || url, f.path]);
    return f;
  },

  // The bookmark's address: the file's contents, else its META:url attribute
  // (bookmarks made by Tracker, NetPositive or WebPositive have only the attribute).
  urlOf(file) {
    let url = null;
    try {
      if (file.fileSize < 65536)
        url = bookmarkUrlFromText(this.readText(file));
    } catch (e) {}
    return url || this.readAttr(file, "META:url");
  },

  readText(file) {
    let s = Cc["@mozilla.org/network/file-input-stream;1"].createInstance(Ci.nsIFileInputStream);
    s.init(file, -1, 0, 0);
    let cs = Cc["@mozilla.org/intl/converter-input-stream;1"].createInstance(Ci.nsIConverterInputStream);
    cs.init(s, "UTF-8", 0, 0);
    let str = {}, text = "";
    while (cs.readString(4096, str))
      text += str.value;
    cs.close();
    return text;
  },

  readAttr(file, attr) {
    let sh = this.tool("sh");
    if (!sh || !this.tool("catattr"))
      return null;
    // catattr -d prints the raw value; capture it through a temporary file
    let tmp = FileUtils.getFile("TmpD", ["powernet-attr.txt"]);
    tmp.createUnique(Ci.nsIFile.NORMAL_FILE_TYPE, 0o600);
    let p = Cc["@mozilla.org/process/util;1"].createInstance(Ci.nsIProcess);
    p.init(sh);
    let args = ["-c", "catattr -d \"$1\" \"$2\" > \"$3\" 2>/dev/null", "sh", attr, file.path, tmp.path];
    p.runw(true, args, args.length);
    let value = null;
    try {
      value = this.readText(tmp).replace(/\0+$/, "").trim() || null;
    } catch (e) {}
    tmp.remove(false);
    return value;
  },
};
