// node test/run.js: PowerNet's plain-JavaScript tests.
"use strict";
const assert = require("assert");
const { bookmarkName, bookmarkUrlFromText } = require("../powernet/modules/BookmarkName.jsm");

const bytes = s => Buffer.byteLength(s, "utf8");
let failed = 0;
function test(name, fn) {
  try { fn(); console.log("ok   " + name); }
  catch (e) { failed++; console.log("FAIL " + name + "\n     " + e.message); }
}

test("plain title", () => assert.strictEqual(bookmarkName("Haiku Project"), "Haiku Project"));
test("slashes and spaces", () =>
  assert.strictEqual(bookmarkName("  a/b \n\t c  "), "a-b c"));
test("empty and blank titles", () => {
  assert.strictEqual(bookmarkName(""), "Untitled");
  assert.strictEqual(bookmarkName("   "), "Untitled");
  assert.strictEqual(bookmarkName(null), "Untitled");
});
test("long Japanese title fits BFS's 255 bytes", () => {
  let name = bookmarkName("日本語のページタイトル".repeat(20));
  assert.ok(bytes(name) <= 240, bytes(name) + " bytes");
  assert.ok(name.length > 50);
});
test("suffix still fits, no character split", () => {
  let name = bookmarkName("é".repeat(300), " 12");
  assert.ok(bytes(name) <= 240);
  assert.ok(name.endsWith(" 12"));
  assert.ok(!name.includes("�"));
});
test("emoji are not split", () => {
  let name = bookmarkName("😀".repeat(100));
  assert.strictEqual(bytes(name) % 4, 0);
});
test("url from file text", () => {
  assert.strictEqual(bookmarkUrlFromText(" https://example.com/x \n"), "https://example.com/x");
  assert.strictEqual(bookmarkUrlFromText("file:///boot/home/a.html"), "file:///boot/home/a.html");
  assert.strictEqual(bookmarkUrlFromText(""), null);
  assert.strictEqual(bookmarkUrlFromText("not a url"), null);
  assert.strictEqual(bookmarkUrlFromText("https://a b"), null);
});

if (failed) {
  console.log(failed + " failed");
  process.exit(1);
}
