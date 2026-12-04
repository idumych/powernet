/* Find: search the browser window's page; Find Again (Alt+G) repeats it. */
"use strict";

var Find = {
  get text() { return document.getElementById("find-text"); },

  init() {
    let w = PNDialog.browserWindow();
    this.text.value = (w && w.PN.findText) || "";
    this.text.select();
    this.update();
  },

  update() {
    document.getElementById("find-button").disabled = !this.text.value;
  },

  find() {
    let w = PNDialog.browserWindow();
    if (!w || !this.text.value)
      return;
    w.PN.findText = this.text.value;
    w.PN.findAgain();
  },
};
