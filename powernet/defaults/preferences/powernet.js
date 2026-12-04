pref("toolkit.defaultChromeURI", "chrome://powernet/content/powernet.xul");
pref("powernet.homepage", "chrome://powernet/content/startup.html");
pref("browser.dom.window.dump.enabled", true);
pref("javascript.options.showInConsole", true);
// No toolkit scroll bar look: the page's scroll bars are drawn by our skin.
pref("ui.useOverlayScrollbars", 0);
// Page fonts as NetPositive's defaults: Dutch801 (a Times design), 13 px here to match its width, Swis721,
// Courier10; TeX Gyre Termes/Heros/Cursor are free fonts of the same designs.
pref("font.name.serif.x-western", "TeX Gyre Termes");
pref("font.name.sans-serif.x-western", "TeX Gyre Heros");
pref("font.name.monospace.x-western", "TeX Gyre Cursor");
pref("font.name-list.serif.x-western", "Dutch801 Rm BT, TeX Gyre Termes");
pref("font.name-list.sans-serif.x-western", "Swis721 BT, TeX Gyre Heros");
pref("font.default.x-western", "serif");
pref("font.size.variable.x-western", 13);
pref("font.size.fixed.x-western", 12);
pref("font.minimum-size.x-western", 0);
// File > New: 0 clones the current window, 1 opens the home page, 2 a blank page
pref("powernet.newwindow", 0);
pref("powernet.searchpage", "");
// Downloads: NetPositive saves without asking, into one folder, and can open
// each file once it's in (Downloads > Auto Launch)
pref("powernet.download.autolaunch", true);
pref("browser.download.useDownloadDir", true);
pref("browser.download.folderList", 2);
pref("browser.download.dir", "/boot/home/Downloads");
pref("powernet.debug.layout", false);
