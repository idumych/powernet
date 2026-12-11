// SPDX-License-Identifier: MPL-2.0
// Copyright 2026, Ian Dumych, idumych@gmail.com.
//
// node test/shields-test.js: Shields' scriptlet filters (parsing in
// ShieldsEngine.jsm) and the scriptlets themselves (ShieldsScriptlets.jsm).
//
// The scriptlets run in a second node realm whose `window` is the page
// realm's global, as in PowerNet, where they run in a sandbox next to the
// page: built-ins on either side are different objects.
"use strict";
const assert = require("assert");
const vm = require("vm");
const { ShieldsEngine } = require("../powernet/shields/modules/ShieldsEngine.jsm");
const { ShieldsScriptlets } = require("../powernet/shields/modules/ShieldsScriptlets.jsm");

let failed = 0;
let pending = [];
function test(name, fn) {
  try {
    let r = fn();
    if (r && typeof r.then === "function") {
      pending.push(r.then(() => console.log("ok   " + name),
                          e => { failed++; console.log("FAIL " + name + "\n     " + (e && e.stack || e)); }));
      return;
    }
    console.log("ok   " + name);
  } catch (e) {
    failed++;
    console.log("FAIL " + name + "\n     " + (e && e.stack || e));
  }
}

function engineFor(text, trusted) {
  let engine = new ShieldsEngine({ scriptletName: ShieldsScriptlets.canonicalName });
  engine.addList(text, { id: "t", trusted: trusted !== false });
  engine.finalize();
  return engine;
}

// --- parsing ------------------------------------------------------------------

test("scriptlet arguments: quotes, escaped commas, empty arguments", () => {
  let e = engineFor([
    "a.example##+js(trusted-rpfr, '\"ads\"', '\"no_ads\"', player?)",
    "b.example##+js(trusted-replace-xhr-response, /x\\,y{2\\,3}/, , /api/)",
    "c.example##+js(rmnt, script, 'one,\"two\"')",
    "d.example##+js( set ,  a.b , undefined )",
  ].join("\n"));
  assert.deepStrictEqual(e.scriptletsFor("a.example"),
    [["trusted-replace-fetch-response", "\"ads\"", "\"no_ads\"", "player?"]]);
  assert.deepStrictEqual(e.scriptletsFor("b.example"),
    [["trusted-replace-xhr-response", "/x,y{2,3}/", "", "/api/"]]);
  assert.deepStrictEqual(e.scriptletsFor("c.example"),
    [["remove-node-text", "script", "one,\"two\""]]);
  assert.deepStrictEqual(e.scriptletsFor("d.example"), [["set-constant", "a.b", "undefined"]]);
});

test("aliases and .js names resolve; unknown scriptlets are unsupported", () => {
  let e = engineFor([
    "a.example##+js(set.js, x, 1)",
    "a.example##+js(nano-stb, foo, 500)",
    "a.example##+js(no-such-scriptlet, x)",
    "a.example##+js(aopr, x)",
  ].join("\n"));
  assert.deepStrictEqual(e.scriptletsFor("a.example"),
    [["set-constant", "x", "1"], ["adjust-setTimeout", "foo", "500"]]);
  assert.strictEqual(e.stats().unsupported, 2);
  assert.strictEqual(e.stats().scriptlets, 2);
});

test("trusted scriptlets only from trusted lists", () => {
  let text = "a.example##+js(trusted-rpfr, a, b)\na.example##+js(set, x, 1)";
  assert.strictEqual(engineFor(text, false).scriptletsFor("a.example").length, 1);
  assert.strictEqual(engineFor(text, true).scriptletsFor("a.example").length, 2);
});

test("hosts: subdomains, entities, negations, generic rules dropped", () => {
  let e = engineFor([
    "example.com,~ads.example.com##+js(set, a, 1)",
    "shop.*##+js(set, b, 1)",
    "##+js(set, c, 1)",
    "~example.com##+js(set, d, 1)",
  ].join("\n"));
  assert.deepStrictEqual(e.scriptletsFor("www.example.com"), [["set-constant", "a", "1"]]);
  assert.deepStrictEqual(e.scriptletsFor("ads.example.com"), []);
  assert.deepStrictEqual(e.scriptletsFor("shop.co.uk"), [["set-constant", "b", "1"]]);
  assert.deepStrictEqual(e.scriptletsFor("other.org"), []);
  assert.strictEqual(e.stats().unsupported, 2);
});

test("exceptions: one scriptlet, or all with #@#+js()", () => {
  let e = engineFor([
    "example.com##+js(set, a, 1)",
    "example.com##+js(set, b, 1)",
    "www.example.com#@#+js(set, a, 1)",
    "quiet.example.com#@#+js()",
    "@@||nojs.example.com^$document",
  ].join("\n"));
  assert.deepStrictEqual(e.scriptletsFor("www.example.com"), [["set-constant", "b", "1"]]);
  assert.deepStrictEqual(e.scriptletsFor("quiet.example.com"), []);
  assert.deepStrictEqual(e.scriptletsFor("nojs.example.com"), []);
  assert.strictEqual(e.scriptletsFor("example.com").length, 2);
});

test("!#if directives: env_firefox only, nesting, !#else", () => {
  let e = engineFor([
    "!#if !cap_html_filtering",
    "a.example##+js(set, kept1, 1)",
    "!#if env_chromium",
    "a.example##+js(set, dropped1, 1)",
    "!#else",
    "a.example##+js(set, kept2, 1)",
    "!#endif",
    "!#else",
    "a.example##+js(set, dropped2, 1)",
    "!#endif",
    "!#if env_firefox && !env_mobile",
    "a.example##+js(set, kept3, 1)",
    "!#endif",
    "!#if ext_ubol || env_safari",
    "a.example##+js(set, dropped3, 1)",
    "||dropped.example^",
    "!#endif",
    "||kept.example^",
  ].join("\n"));
  assert.deepStrictEqual(e.scriptletsFor("a.example").map(r => r[1]), ["kept1", "kept2", "kept3"]);
  assert.strictEqual(e.match({ url: "https://dropped.example/x.js", type: "script",
                               sourceUrl: "https://p.example/" }).block, false);
  assert.strictEqual(e.match({ url: "https://kept.example/x.js", type: "script",
                               sourceUrl: "https://p.example/" }).block, true);
});

test("serialization keeps scriptlets", () => {
  let e = engineFor("example.com##+js(set, a, 1)\nwww.example.com#@#+js(set, a, 1)\n##.ad");
  let d = ShieldsEngine.deserialize(e.serialize());
  assert.deepStrictEqual(d.scriptletsFor("m.example.com"), [["set-constant", "a", "1"]]);
  assert.deepStrictEqual(d.scriptletsFor("www.example.com"), []);
  assert.deepStrictEqual(d.genericSelectors(), [".ad"]);
});

test("cosmetic filters still parse beside scriptlets", () => {
  let e = engineFor("example.com##.banner\nexample.com##+js(set, a, 1)\n##.ad");
  assert.deepStrictEqual(e.cosmetic("example.com").hide, [".banner"]);
  assert.strictEqual(e.stats().cosmetic, 2);
});

// --- a fake page ---------------------------------------------------------------

const PAGE = `
var window = this;
var listeners = {};
var timeouts = [];
var observers = [];
var served = {};
var document = {
  readyState: "loading",
  addEventListener(type, fn) { (listeners[type] = listeners[type] || []).push(fn); },
  removeEventListener(type, fn) {
    listeners[type] = (listeners[type] || []).filter(f => f !== fn);
  },
};
function fire(type, event) {
  for (let fn of (listeners[type] || []).slice()) fn(event);
}
var MutationObserver = class MutationObserver {
  constructor(cb) { this.cb = cb; observers.push(this); }
  observe() {}
  disconnect() { this.off = true; }
}
function mutate(records) {
  for (let o of observers) if (!o.off) o.cb(records);
}
var Response = class Response {
  constructor(body, init) {
    init = init || {};
    this._body = body;
    this.status = init.status || 200;
    this.statusText = init.statusText || "";
    this.headers = init.headers || {};
  }
  text() { return Promise.resolve(this._body); }
  json() { return this.text().then(t => JSON.parse(t)); }
  clone() { let r = new Response(this._body, this); r.url = this.url; return r; }
}
function fetch(input, init) {
  let url = typeof input === "string" ? input : input.url;
  let r = new Response(served[url] || "{}");
  r.url = url;
  return Promise.resolve(r);
}
var XMLHttpRequest = class XMLHttpRequest {
  open(method, url) { this._url = url; this._state = 1; this._json = undefined; }
  send() { this._state = 4; this._body = served[this._url]; }
  get readyState() { return this._state; }
  get responseText() { return this._body; }
  get response() {
    if (this.responseType === "json") {
      if (this._json === undefined) this._json = JSON.parse(this._body);
      return this._json;
    }
    return this._body;
  }
}
function setTimeout(fn, delay) { timeouts.push(delay); return timeouts.length; }
var Node = { prototype: { appendChild(child) { return child; } } };
`;

// A page realm with rules already run in it from a second realm.
function pageWith(rules) {
  let page = vm.createContext({});
  vm.runInContext(PAGE, page);
  let pageGlobal = vm.runInContext("this", page);
  let sandbox = vm.createContext({ window: pageGlobal });
  vm.runInContext(ShieldsScriptlets.source(rules), sandbox);
  return code => vm.runInContext(code, page);
}

// The shape of YouTube's player data, as far as these rules care.
const PLAYER = JSON.stringify({
  videoDetails: { videoId: "abc" },
  adPlacements: [{ adPlacementRenderer: { kind: "preroll" } }],
  playerAds: [{ playerLegacyDesktopWatchAdsRenderer: {} }],
  adSlots: [{ adSlotRenderer: {} }],
  streamingData: { formats: [1, 2] },
});

// --- the scriptlets --------------------------------------------------------------

test("set-constant: chained rules on a variable the page declares later", () => {
  let run = pageWith([
    ["set-constant", "ytInitialPlayerResponse.playerAds", "undefined"],
    ["set-constant", "ytInitialPlayerResponse.adPlacements", "undefined"],
    ["set-constant", "ytInitialPlayerResponse.adSlots", "undefined"],
  ]);
  run("var ytInitialPlayerResponse = " + PLAYER + ";");
  assert.strictEqual(run("ytInitialPlayerResponse.adPlacements"), undefined);
  assert.strictEqual(run("ytInitialPlayerResponse.playerAds"), undefined);
  assert.strictEqual(run("ytInitialPlayerResponse.adSlots"), undefined);
  assert.strictEqual(run("ytInitialPlayerResponse.videoDetails.videoId"), "abc");
  assert.strictEqual(run("JSON.stringify(ytInitialPlayerResponse).indexOf('ad')"), -1);
  // A later navigation replaces the object: still trapped.
  run("ytInitialPlayerResponse = " + PLAYER + ";");
  assert.strictEqual(run("ytInitialPlayerResponse.adPlacements"), undefined);
  assert.strictEqual(run("ytInitialPlayerResponse.streamingData.formats.length"), 2);
});

test("set-constant: values, overwrite rules, runAt", () => {
  let run = pageWith([
    ["set-constant", "a", "false"],
    ["set-constant", "b.c", "noopFunc"],
    ["set-constant", "d", "{}"],
    ["set-constant", "e", "42"],
    ["set-constant", "f", "true", "runAt", "interactive"],
    ["set-constant", "g", "trueFunc", "as", "function"],
    ["set-constant", "h", "nonsense"],
  ]);
  run("a = true; b = {}; e = 'text';");
  assert.strictEqual(run("a"), false);            // same type: ignored
  assert.strictEqual(run("typeof b.c"), "function");
  assert.strictEqual(run("b.c()"), undefined);
  assert.strictEqual(run("d instanceof Object"), true); // the page's own Object
  assert.strictEqual(run("e"), "text");            // another type takes over
  assert.strictEqual(run("typeof f"), "undefined");
  run("fire('DOMContentLoaded')");
  assert.strictEqual(run("f"), true);
  assert.strictEqual(run("typeof g()"), "function");
  assert.strictEqual(run("typeof h"), "undefined");
});

test("json-prune: JSON.parse, paths, [-], needles", () => {
  let run = pageWith([
    ["json-prune", "playerResponse.adPlacements playerResponse.playerAds adPlacements playerAds adSlots important"],
    ["json-prune", "entries.[-].command.ad.isAd"],
    ["json-prune", "list.[].tracker", "list"],
    ["json-prune", "secret", "needle.missing"],
  ]);
  let r = run("JSON.parse(" + JSON.stringify(PLAYER) + ")");
  assert.deepStrictEqual(Object.keys(r).sort(), ["streamingData", "videoDetails"]);
  r = run("JSON.parse('{\"playerResponse\":" + PLAYER.replace(/"/g, "\\\"") + "}')");
  assert.deepStrictEqual(Object.keys(r.playerResponse).sort(), ["adSlots", "streamingData", "videoDetails"]);
  r = run("JSON.parse('{\"entries\":[{\"command\":{\"ad\":{\"isAd\":true}}},{\"command\":{}},{\"command\":{\"ad\":{\"isAd\":false}}}]}')");
  assert.strictEqual(r.entries.length, 1);
  r = run("JSON.parse('{\"list\":[{\"tracker\":1,\"x\":1},{\"tracker\":2}],\"secret\":1}')");
  assert.deepStrictEqual(JSON.parse(JSON.stringify(r)), { list: [{ x: 1 }, {}], secret: 1 });
  assert.strictEqual(run("Array.isArray(JSON.parse('[1]'))"), true);
  assert.strictEqual(run("JSON.parse('5')"), 5);
});

test("json-prune: Response.json too", () => {
  let run = pageWith([["json-prune", "adPlacements"]]);
  return run("new Response(" + JSON.stringify(PLAYER) + ").json()").then(v => {
    assert.strictEqual(v.adPlacements, undefined);
    assert.strictEqual(v.videoDetails.videoId, "abc");
  });
});

test("json-prune-fetch-response: only matching requests, page Promise and Response", () => {
  let run = pageWith([
    ["json-prune-fetch-response", "adPlacements adSlots playerResponse.adPlacements [].playerResponse.adPlacements",
     "", "propsToMatch", "/\\/player(\\?|$)/"],
    ["json-prune-fetch-response", "entries.[-].isAd", "", "propsToMatch", "url:/reel_watch?"],
  ]);
  run("served['https://www.youtube.com/youtubei/v1/player?key=1'] = " + JSON.stringify(PLAYER) + ";" +
      "served['https://www.youtube.com/youtubei/v1/next'] = " + JSON.stringify(PLAYER) + ";" +
      "served['https://www.youtube.com/youtubei/v1/reel_watch?x'] = '{\"entries\":[{\"isAd\":1},{}]}';" +
      "served['/youtubei/v1/player'] = '[{\"playerResponse\":{\"adPlacements\":[1],\"ok\":1}}]';");
  let p1 = run("fetch('https://www.youtube.com/youtubei/v1/player?key=1', {method: 'POST'})");
  assert.strictEqual(run("Promise").prototype.isPrototypeOf(p1), true);
  return p1.then(resp => {
    assert.strictEqual(resp.url, "https://www.youtube.com/youtubei/v1/player?key=1");
    assert.strictEqual(run("Response").prototype.isPrototypeOf(resp), true);
    return resp.json();
  }).then(v => {
    assert.strictEqual(v.adPlacements, undefined);
    assert.strictEqual(v.adSlots, undefined);
    assert.ok(v.playerAds);
    return run("fetch('https://www.youtube.com/youtubei/v1/next')").then(r => r.json());
  }).then(v => {
    assert.ok(v.adPlacements, "a request the rule doesn't name is left alone");
    return run("fetch({url: 'https://www.youtube.com/youtubei/v1/reel_watch?x'})").then(r => r.json());
  }).then(v => {
    assert.strictEqual(v.entries.length, 1);
    return run("fetch('/youtubei/v1/player')").then(r => r.json());
  }).then(v => {
    assert.strictEqual(JSON.stringify(v), '[{"playerResponse":{"ok":1}}]');
  });
});

test("trusted-replace-fetch-response: strings, regex with the s flag", () => {
  let run = pageWith([
    ["trusted-replace-fetch-response", "\"adPlacements\"", "\"no_ads\"", "player?"],
    ["trusted-replace-fetch-response", "/\"adSlots.*?(\"streamingData\")/gms", "$1", "/\\/player(?:\\?.+)?$/"],
  ]);
  let body = '{"adPlacements":[1],\n"adSlots":[{"a":\n1}],"streamingData":{},"x":"adPlacements"}';
  run("served['https://www.youtube.com/youtubei/v1/player?k'] = " + JSON.stringify(body));
  return run("fetch('https://www.youtube.com/youtubei/v1/player?k')").then(r => r.text()).then(t => {
    // A plain string is replaced wherever it appears.
    assert.strictEqual(t, '{"no_ads":[1],\n"streamingData":{},"x":"no_ads"}');
  });
});

test("json-prune-xhr-response: text and json response types", () => {
  let run = pageWith([
    ["json-prune-xhr-response", "adPlacements playerAds", "", "propsToMatch", "/\\/player(?:\\?.+)?$/"],
  ]);
  run("served['https://www.youtube.com/youtubei/v1/player?k'] = " + JSON.stringify(PLAYER) + ";" +
      "served['https://www.youtube.com/other'] = " + JSON.stringify(PLAYER) + ";");
  let text = run("var x = new XMLHttpRequest(); x.open('POST', 'https://www.youtube.com/youtubei/v1/player?k');" +
                 "x.responseText");
  assert.strictEqual(text, undefined);  // not complete yet
  run("x.send()");
  let v = JSON.parse(run("x.responseText"));
  assert.strictEqual(v.adPlacements, undefined);
  assert.strictEqual(v.playerAds, undefined);
  assert.ok(v.adSlots);
  assert.strictEqual(run("x.response === x.responseText"), true);
  run("var y = new XMLHttpRequest(); y.responseType = 'json';" +
      "y.open('GET', 'https://www.youtube.com/youtubei/v1/player?k'); y.send()");
  assert.strictEqual(run("y.response.adPlacements"), undefined);
  assert.strictEqual(run("y.response.videoDetails.videoId"), "abc");
  run("var z = new XMLHttpRequest(); z.open('GET', 'https://www.youtube.com/other'); z.send()");
  assert.ok(JSON.parse(run("z.responseText")).adPlacements);
});

test("trusted-replace-xhr-response: regex removal", () => {
  let run = pageWith([
    ["trusted-replace-xhr-response", "/\"adPlacements.*?\\],/", "", "/playlist\\?list=|\\/player(?:\\?.+)?$/"],
  ]);
  run("served['https://www.youtube.com/youtubei/v1/player?k'] = '{\"adPlacements\":[{\"a\":1}],\"ok\":1}';" +
      "var x = new XMLHttpRequest(); x.open('POST', 'https://www.youtube.com/youtubei/v1/player?k'); x.send()");
  assert.strictEqual(run("x.responseText"), '{"ok":1}');
});

test("adjust-setTimeout: matching callbacks and delay only, capped boost", () => {
  let run = pageWith([["adjust-setTimeout", "[native code]", "17000", "0.001"]]);
  run("setTimeout(Math.max, 17000); setTimeout(function() { x(); }, 17000); setTimeout(Math.min, 500)");
  assert.strictEqual(run("timeouts.join()"), "340,17000,500");
});

test("remove-node-text: inline scripts, by observer and beforescriptexecute", () => {
  let run = pageWith([["remove-node-text", "script", "window,\"fetch\""]]);
  run(`
    var s1 = { nodeName: "SCRIPT", textContent: 'var f = (window,"fetch");' };
    var s2 = { nodeName: "SCRIPT", textContent: "var ok = 1;" };
    var s3 = { nodeName: "SCRIPT", textContent: 'x(window,"fetch")' };
    mutate([{ target: document, addedNodes: [s1, s2] }]);
    var event = { target: s3, prevented: false, preventDefault() { this.prevented = true; } };
    fire("beforescriptexecute", event);
  `);
  assert.strictEqual(run("s1.textContent"), "");
  assert.strictEqual(run("s2.textContent"), "var ok = 1;");
  assert.strictEqual(run("s3.textContent + event.prevented"), "true");
  run("fire('DOMContentLoaded')");
  assert.strictEqual(run("observers[0].off"), true);
});

test("trusted-prevent-dom-bypass: an appended frame gets the page's fetch", () => {
  let run = pageWith([["trusted-prevent-dom-bypass", "Node.prototype.appendChild", "fetch"]]);
  run(`
    var frameWindow = { fetch: function pristine() {} };
    var frame = { nodeType: 1, tagName: "IFRAME", contentWindow: frameWindow };
    document.body = { appendChild: Node.prototype.appendChild };
    document.body.appendChild(frame);
  `);
  assert.strictEqual(run("frameWindow.fetch === window.fetch"), true);
});

test("a broken rule doesn't stop the others", () => {
  let run = pageWith([
    ["trusted-prevent-dom-bypass", "No.such.path", "fetch"],
    ["json-prune-fetch-response", "a", "", "propsToMatch", "/[/"],
    ["set-constant", "ok", "true"],
  ]);
  assert.strictEqual(run("ok"), true);
});

test("source() is plain ES2017 text that names only window", () => {
  let src = ShieldsScriptlets.source([["set-constant", "a", "1"]]);
  assert.ok(src.startsWith("(function scriptletRuntime(window, rules)"));
  // Runs with nothing but `window` in scope.
  let page = vm.createContext({});
  let g = vm.runInContext("this.JSON = JSON; this.document = { readyState: 'complete' }; this", page);
  vm.runInContext(src, vm.createContext({ window: g }));
  assert.strictEqual(vm.runInContext("a", page), 1);
});

Promise.all(pending).then(() => {
  if (failed) {
    console.log(failed + " failed");
    process.exit(1);
  }
});
