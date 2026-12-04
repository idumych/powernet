/* Bookmark file names and addresses: plain functions, shared by the browser
 * window (chrome/content/bookmarks.js), the command-line handler, and the
 * tests (node test/run.js), so no Components here. */
"use strict";

var EXPORTED_SYMBOLS = ["bookmarkName", "bookmarkUrlFromText"];

// BFS file names are at most 255 bytes (UTF-8), not characters.
const NAME_BYTES = 240;

function utf8Length(s) {
  return unescape(encodeURIComponent(s)).length;
}

// A Tracker-friendly file name for a page title: no slashes or NULs, spaces
// collapsed, "Untitled" when nothing is left, cut on a whole character so that
// the name plus `suffix` (" 2", " 3" for clashes) fits in NAME_BYTES.
function bookmarkName(title, suffix) {
  suffix = suffix || "";
  let base = String(title || "").replace(/[\/\0]/g, "-").replace(/\s+/g, " ").trim();
  if (!base)
    base = "Untitled";
  let room = NAME_BYTES - utf8Length(suffix);
  let out = "", used = 0;
  for (let ch of base) {
    let n = utf8Length(ch);
    if (used + n > room)
      break;
    out += ch;
    used += n;
  }
  return out.trim() + suffix;
}

// The address a bookmark file's text holds, or null: one URL with a scheme and
// no spaces (PowerNet writes it there; other bookmarks keep it in META:url).
function bookmarkUrlFromText(text) {
  text = String(text || "").trim();
  return /^[a-z][a-z0-9+.-]*:\S+$/i.test(text) ? text : null;
}

if (typeof module != "undefined")
  module.exports = { bookmarkName, bookmarkUrlFromText };
