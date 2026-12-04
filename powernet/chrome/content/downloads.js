/* The Downloads window: every download of this profile (Downloads.jsm). */
"use strict";

Cu.import("resource://gre/modules/Downloads.jsm");

var DL = {
  list: null,       // Downloads.jsm's list
  items: new Map(), // download -> richlistitem

  get box() { return document.getElementById("dl-list"); },

  init() {
    Downloads.getList(Downloads.ALL).then(list => {
      this.list = list;
      list.addView(this);
    }).catch(Cu.reportError);
  },

  uninit() {
    if (this.list)
      this.list.removeView(this);
  },

  // ---- Downloads.jsm view ----
  onDownloadAdded(d) {
    let item = document.createElement("richlistitem");
    item.className = "dl-item";
    let icon = document.createElement("image");
    icon.className = "dl-icon";
    let text = document.createElement("vbox");
    text.className = "dl-text";
    text.setAttribute("flex", "1");
    let name = document.createElement("label");
    name.className = "dl-name";
    name.setAttribute("crop", "center");
    let status = document.createElement("label");
    status.className = "dl-status";
    status.setAttribute("crop", "end");
    text.appendChild(name);
    text.appendChild(status);
    item.appendChild(icon);
    item.appendChild(text);
    item.download = d;
    this.items.set(d, item);
    this.box.appendChild(item);
    this.onDownloadChanged(d);
  },

  onDownloadChanged(d) {
    let item = this.items.get(d);
    if (!item)
      return;
    let file = d.target.path;
    let leaf = file.replace(/.*\//, "");
    item.querySelector(".dl-name").setAttribute("value", leaf);
    item.querySelector(".dl-status").setAttribute("value", this.status(d));
    item.setAttribute("state", d.succeeded ? "done" : d.stopped ? "stopped" : "running");
    // the file's own icon once it's in; until then, the icon of its kind
    let ext = (leaf.match(/\.[^.]+$/) || [""])[0];
    let src = d.succeeded ? "moz-icon://" + Services.io.newFileURI(this.file(file)).spec + "?size=32"
                          : "moz-icon://file" + ext + "?size=32";
    let icon = item.querySelector(".dl-icon");
    if (icon.getAttribute("src") != src)
      icon.setAttribute("src", src);
  },

  onDownloadRemoved(d) {
    let item = this.items.get(d);
    if (item)
      item.remove();
    this.items.delete(d);
  },

  file(path) {
    let f = Cc["@mozilla.org/file/local;1"].createInstance(Ci.nsILocalFile);
    f.initWithPath(path);
    return f;
  },

  // NetPositive's way of writing sizes: 696K, 1.4M
  size(bytes) {
    if (bytes < 1024 * 1024)
      return Math.max(1, Math.round(bytes / 1024)) + "K";
    return (bytes / (1024 * 1024)).toFixed(1) + "M";
  },

  status(d) {
    if (d.succeeded)
      return this.size(d.totalBytes || d.currentBytes);
    if (d.error)
      return "Error: " + (d.error.becauseSourceFailed ? "couldn't read it"
                         : d.error.becauseTargetFailed ? "couldn't save it" : "failed");
    if (d.stopped)
      return "Stopped at " + this.size(d.currentBytes);
    let s = d.hasProgress ? this.size(d.currentBytes) + " of " + this.size(d.totalBytes)
                          : this.size(d.currentBytes);
    if (d.speed > 0)
      s += ", " + this.size(d.speed) + "/sec";
    return s;
  },

  // ---- actions ----
  selected() {
    return Array.from(this.box.selectedItems, item => item.download);
  },

  open(event) {
    let item = event.target.closest && event.target.closest("richlistitem");
    let d = item && item.download;
    if (d && d.succeeded)
      d.launch().catch(Cu.reportError);
    else if (d && d.stopped)
      d.start().catch(() => {});
  },

  key(event) {
    if (event.keyCode == KeyEvent.DOM_VK_DELETE || event.keyCode == KeyEvent.DOM_VK_BACK_SPACE) {
      for (let d of this.selected())
        this.remove(d);
    } else if (event.keyCode == KeyEvent.DOM_VK_RETURN) {
      for (let d of this.selected())
        if (d.succeeded)
          d.launch().catch(Cu.reportError);
    }
  },

  remove(d) {
    if (!d.stopped)
      d.cancel();
    this.list.remove(d).then(() => d.finalize(true)).catch(Cu.reportError);
  },

  all() {
    return Array.from(this.items.keys());
  },

  stopAll() {
    for (let d of this.all())
      if (!d.stopped)
        d.cancel();
  },

  retryStopped() {
    for (let d of this.all())
      if (d.stopped && !d.succeeded)
        d.start().catch(() => {});
  },

  // Takes every finished or stopped download off the list (files stay).
  deleteAll() {
    for (let d of this.all())
      if (d.stopped)
        this.list.remove(d).catch(Cu.reportError);
  },

  updateMenu() {
    document.getElementById("dl-autolaunch")
            .setAttribute("checked", PNDialog.pref("powernet.download.autolaunch", false));
  },

  toggleAutoLaunch() {
    PNDialog.setPref("powernet.download.autolaunch",
                     !PNDialog.pref("powernet.download.autolaunch", false));
  },

  newBrowser() {
    let w = Services.wm.getMostRecentWindow("powernet:browser");
    if (w)
      w.PN.newWindow();
    else
      window.openDialog("chrome://powernet/content/powernet.xul", "_blank", "chrome,all,dialog=no",
                        PNDialog.pref("powernet.homepage", "about:blank"));
  },
};
