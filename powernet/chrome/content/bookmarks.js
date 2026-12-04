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

Cu.import("resource://gre/modules/FileUtils.jsm");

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

  // A file name from a page title: no slashes, not empty, not taken.
  fileFor(title) {
    let base = (title || "Untitled").replace(/[\/:\0]/g, "-").replace(/\s+/g, " ").trim().slice(0, 200);
    let f = this.dir();
    f.append(base);
    for (let i = 2; f.exists(); i++)
      f.leafName = base + " " + i;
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
    try {
      let s = Cc["@mozilla.org/network/file-input-stream;1"].createInstance(Ci.nsIFileInputStream);
      s.init(file, -1, 0, 0);
      let cs = Cc["@mozilla.org/intl/converter-input-stream;1"].createInstance(Ci.nsIConverterInputStream);
      cs.init(s, "UTF-8", 0, 0);
      let str = {}, text = "";
      while (cs.readString(4096, str))
        text += str.value;
      cs.close();
      text = text.trim();
      if (/^[a-z][a-z0-9+.-]*:/i.test(text) && !/\s/.test(text))
        return text;
    } catch (e) {}
    return this.readAttr(file, "META:url");
  },

  readAttr(file, attr) {
    let exe = this.tool("catattr");
    if (!exe)
      return null;
    // catattr -d prints the raw value; capture it through a temporary file
    let tmp = FileUtils.getFile("TmpD", ["powernet-attr.txt"]);
    tmp.createUnique(Ci.nsIFile.NORMAL_FILE_TYPE, 0o600);
    let sh = this.tool("sh");
    let cmd = "catattr -d '" + attr + "' \"$1\" > \"$2\" 2>/dev/null";
    let p = Cc["@mozilla.org/process/util;1"].createInstance(Ci.nsIProcess);
    p.init(sh);
    let args = ["-c", cmd, "sh", file.path, tmp.path];
    p.runw(true, args, args.length);
    let value = null;
    try {
      let s = Cc["@mozilla.org/network/file-input-stream;1"].createInstance(Ci.nsIFileInputStream);
      s.init(tmp, -1, 0, 0);
      let ss = Cc["@mozilla.org/scriptableinputstream;1"].createInstance(Ci.nsIScriptableInputStream);
      ss.init(s);
      value = ss.read(ss.available()).replace(/\0+$/, "").trim() || null;
      ss.close();
    } catch (e) {}
    tmp.remove(false);
    return value;
  },

  // Fill a menu with a folder: subfolders as submenus, then bookmarks, by name.
  fillMenu(popup, dir, keep) {
    while (popup.childNodes.length > keep)
      popup.lastChild.remove();
    let entries = [];
    let it = dir.directoryEntries;
    while (it.hasMoreElements())
      entries.push(it.getNext().QueryInterface(Ci.nsIFile));
    entries.sort((a, b) => (b.isDirectory() - a.isDirectory()) ||
                           a.leafName.localeCompare(b.leafName));
    for (let f of entries) {
      if (f.isDirectory()) {
        let menu = document.createElement("menu");
        menu.setAttribute("label", f.leafName);
        let sub = document.createElement("menupopup");
        sub.addEventListener("popupshowing", e => {
          if (e.target == sub)
            this.fillMenu(sub, f, 0);
        });
        menu.appendChild(sub);
        popup.appendChild(menu);
      } else {
        let item = document.createElement("menuitem");
        item.setAttribute("label", f.leafName);
        item.addEventListener("command", () => {
          let url = this.urlOf(f);
          if (url)
            PN.load(url);
          else
            PN.setStatus("“" + f.leafName + "” has no address");
        });
        popup.appendChild(item);
      }
    }
  },
};

// Hook the window's commands.
PN.addBookmark = function () {
  let url = this.browser.currentURI.spec;
  if (url == "about:blank")
    return;
  let f = PNBookmarks.add(url, this.browser.contentTitle || url);
  this.setStatus("Added “" + f.leafName + "” to Bookmarks");
};

PN.showBookmarks = function () {
  let d = PNBookmarks.dir();
  if (PNBookmarks.run("open", [d.path]) != 0)
    d.launch();
};

PN.fillBookmarksMenu = function (popup) {
  // keep "Add to Bookmarks", "Show Bookmarks" and the separator
  PNBookmarks.fillMenu(popup, PNBookmarks.dir(), 3);
};
