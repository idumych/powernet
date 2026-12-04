/* The window's side of bookmarks (modules/Bookmarks.jsm keeps the files):
 * Add to Bookmarks, Show Bookmarks, and the Bookmarks menu. */
"use strict";

Cu.import("resource://powernet/Bookmarks.jsm");

// Fill a menu with a folder: subfolders as submenus, then bookmarks, by name.
function fillBookmarksFolder(popup, dir, keep) {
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
          fillBookmarksFolder(sub, f, 0);
      });
      menu.appendChild(sub);
      popup.appendChild(menu);
    } else {
      let item = document.createElement("menuitem");
      item.setAttribute("label", f.leafName);
      item.addEventListener("command", () => {
        let url = PNBookmarks.urlOf(f);
        if (url)
          PN.load(url);
        else
          PN.setStatus("“" + f.leafName + "” has no address");
      });
      popup.appendChild(item);
    }
  }
}

Object.assign(PN, {
  addBookmark() {
    let url = this.browser.currentURI.spec;
    if (url == "about:blank")
      return;
    try {
      let f = PNBookmarks.add(url, this.browser.contentTitle || url);
      this.setStatus("Added “" + f.leafName + "” to Bookmarks");
    } catch (e) {
      Cu.reportError(e);
      this.setStatus("Couldn't add this page to Bookmarks");
    }
  },

  showBookmarks() {
    let d = PNBookmarks.dir();
    if (PNBookmarks.run("open", [d.path]) != 0)
      d.launch();
  },

  fillBookmarksMenu(popup) {
    // keep "Add to Bookmarks", "Show Bookmarks" and the separator
    fillBookmarksFolder(popup, PNBookmarks.dir(), 3);
  },
});
