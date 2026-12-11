/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/.
 * Copyright 2026, Ian Dumych, idumych@gmail.com. */

// Where Shields meets Gecko: a content policy that blocks requests, an observer that
// runs scriptlets and hides elements as each document starts, and one that skips
// tracking redirects and AMP pages for top-level loads.

"use strict";

var EXPORTED_SYMBOLS = ["ShieldsPolicy"];

var { classes: Cc, interfaces: Ci, utils: Cu, manager: Cm, results: Cr } = Components;
Cu.import("resource://gre/modules/Services.jsm");
Cu.import("resource://gre/modules/XPCOMUtils.jsm");
Cu.import("resource://shields/Shields.jsm");
Cu.import("resource://shields/ShieldsDebounce.jsm");
Cu.import("resource://shields/ShieldsScriptlets.jsm");

const CP = Ci.nsIContentPolicy;
const CONTRACT = "@idumych.github.io/shields-policy;1";
// A new class ID per load of this module: a copy being replaced (upgrade, reinstall)
// may still have its factory registered, and the category entry goes by contract ID.
const CLASS_ID = Cc["@mozilla.org/uuid-generator;1"].getService(Ci.nsIUUIDGenerator).generateUUID();

// Content policy types as the filter syntax names them.
const TYPES = {};
TYPES[CP.TYPE_SCRIPT] = "script";
TYPES[CP.TYPE_IMAGE] = "image";
TYPES[CP.TYPE_IMAGESET] = "image";
TYPES[CP.TYPE_STYLESHEET] = "stylesheet";
TYPES[CP.TYPE_OBJECT] = "object";
TYPES[CP.TYPE_OBJECT_SUBREQUEST] = "object";
TYPES[CP.TYPE_SUBDOCUMENT] = "subdocument";
TYPES[CP.TYPE_XMLHTTPREQUEST] = "xmlhttprequest";
TYPES[CP.TYPE_FETCH] = "xmlhttprequest";
TYPES[CP.TYPE_BEACON] = "ping";
TYPES[CP.TYPE_PING] = "ping";
TYPES[CP.TYPE_WEBSOCKET] = "websocket";
TYPES[CP.TYPE_MEDIA] = "media";
TYPES[CP.TYPE_FONT] = "font";

const WEB_SCHEMES = new Set(["http", "https", "ws", "wss"]);

// The window a content policy context belongs to, if it's web content.
function contextWindow(context) {
  try {
    if (context instanceof Ci.nsIDOMWindow) {
      return context;
    }
    if (context instanceof Ci.nsIDOMNode) {
      let doc = context.ownerDocument || context;
      return doc.defaultView;
    }
  } catch (e) {}
  return null;
}

function baseDomain(uri) {
  try {
    return Services.eTLD.getBaseDomain(uri);
  } catch (e) {
    // IP addresses, single-label hosts
    try {
      return uri.host;
    } catch (e2) {
      return "";
    }
  }
}

function isWeb(uri) {
  return uri && (uri.schemeIs("http") || uri.schemeIs("https"));
}

// Top-level AMP pages Shields has just left, so a canonical pointing back can't loop.
const recentDeAmp = new Map();
function deAmpedRecently(url) {
  let now = Date.now();
  for (let [u, t] of recentDeAmp) {
    if (now - t > 10000) {
      recentDeAmp.delete(u);
    }
  }
  return recentDeAmp.has(url);
}

var ShieldsPolicy = {
  classDescription: "Shields content policy",
  classID: CLASS_ID,
  contractID: CONTRACT,
  QueryInterface: XPCOMUtils.generateQI([Ci.nsIContentPolicy, Ci.nsIFactory,
                                         Ci.nsIObserver, Ci.nsISupportsWeakReference]),

  _sheets: new WeakMap(), // window -> sheets we added, for removal
  _docExceptions: new WeakMap(), // top-level document -> page allowed by $document
  _windows: [],           // weak references to those windows

  register() {
    let registrar = Cm.QueryInterface(Ci.nsIComponentRegistrar);
    registrar.registerFactory(CLASS_ID, this.classDescription, CONTRACT, this);
    let cat = Cc["@mozilla.org/categorymanager;1"].getService(Ci.nsICategoryManager);
    cat.addCategoryEntry("content-policy", CONTRACT, CONTRACT, false, true);
    Services.obs.addObserver(this, "document-element-inserted", true);
    Services.obs.addObserver(this, "http-on-modify-request", true);
  },

  unregister() {
    let cat = Cc["@mozilla.org/categorymanager;1"].getService(Ci.nsICategoryManager);
    cat.deleteCategoryEntry("content-policy", CONTRACT, false);
    Services.obs.removeObserver(this, "document-element-inserted");
    Services.obs.removeObserver(this, "http-on-modify-request");
    this._removeAllSheets();
    // Synchronously: an upgrade starts the new copy right after this returns.
    let registrar = Cm.QueryInterface(Ci.nsIComponentRegistrar);
    registrar.unregisterFactory(CLASS_ID, this);
  },

  // nsIFactory
  createInstance(outer, iid) {
    if (outer) {
      throw Cr.NS_ERROR_NO_AGGREGATION;
    }
    return this.QueryInterface(iid);
  },

  // nsIContentPolicy
  shouldLoad(contentType, location, origin, context, mimeType, extra, principal) {
    try {
      return this._shouldLoad(contentType, location, origin, context, principal);
    } catch (e) {
      Cu.reportError(e);
      return CP.ACCEPT;
    }
  },

  _shouldLoad(contentType, location, origin, context, principal) {
    let engine = Shields.engine;
    let type = TYPES[contentType] || (contentType == CP.TYPE_DOCUMENT ? null : "other");
    if (!engine || !type || !WEB_SCHEMES.has(location.scheme) || !Shields.enabled) {
      return CP.ACCEPT;
    }
    if (principal && Services.scriptSecurityManager.isSystemPrincipal(principal)) {
      return CP.ACCEPT;
    }

    // The page: the top-level document of the requesting window, or for loads without
    // one (workers) the requesting principal's address.
    let topDoc = null;
    let source = null;
    let win = contextWindow(context);
    if (win) {
      let top = win.top;
      if (Services.scriptSecurityManager.isSystemPrincipal(top.document.nodePrincipal)) {
        return CP.ACCEPT;
      }
      topDoc = top.document;
      source = topDoc.documentURIObject;
    } else if (principal && principal.URI) {
      source = principal.URI;
    } else if (origin) {
      source = origin;
    }
    if (source && !isWeb(source)) {
      // about:, file:, data: pages and the like
      return CP.ACCEPT;
    }
    if (source && !Shields.isSiteEnabled(source.host)) {
      return CP.ACCEPT;
    }
    if (topDoc && this._documentAllowed(engine, topDoc)) {
      return CP.ACCEPT;
    }

    let result = engine.match({
      url: location.spec,
      type: type,
      sourceUrl: source ? source.spec : "",
      requestDomain: baseDomain(location),
      sourceDomain: source ? baseDomain(source) : "",
    });
    if (!result.block) {
      return CP.ACCEPT;
    }
    if (topDoc) {
      Shields.recordBlock(topDoc, location);
    }
    return CP.REJECT_REQUEST;
  },

  // Whether a list allows the whole page with a $document exception
  // (@@||site^$document), worked out once per page.
  _documentAllowed(engine, doc) {
    let known = this._docExceptions.get(doc);
    if (known === undefined) {
      let uri = doc.documentURIObject;
      let r = engine.match({ url: uri.spec, type: "document", sourceUrl: uri.spec,
                             requestDomain: baseDomain(uri), sourceDomain: baseDomain(uri) });
      known = !!r.exception;
      this._docExceptions.set(doc, known);
    }
    return known;
  },

  shouldProcess() {
    return CP.ACCEPT;
  },

  // nsIObserver
  observe(subject, topic, data) {
    try {
      if (topic == "document-element-inserted") {
        this._documentStarted(subject);
      } else if (topic == "http-on-modify-request") {
        this._topLevelRequest(subject);
      }
    } catch (e) {
      Cu.reportError(e);
    }
  },

  _documentStarted(doc) {
    let win = doc.defaultView;
    let engine = Shields.engine;
    if (!win || !engine || !isWeb(doc.documentURIObject)) {
      return;
    }
    let topDoc = win.top.document;
    if (!isWeb(topDoc.documentURIObject) || !Shields.isSiteEnabled(topDoc.documentURIObject.host)) {
      return;
    }

    if (Shields.scriptletsOn) {
      let rules = engine.scriptletsFor(doc.documentURIObject.host, doc.URL);
      if (rules.length) {
        this._runScriptlets(win, rules);
      }
    }

    if (Shields.cosmeticOn) {
      let host = doc.documentURIObject.host;
      let c = engine.cosmetic(host, doc.URL);
      let utils = win.QueryInterface(Ci.nsIInterfaceRequestor).getInterface(Ci.nsIDOMWindowUtils);
      let added = [];
      if (c.generic) {
        added.push(Shields.genericSheetFor(host, c.exceptions));
      }
      if (c.hide.length) {
        added.push(Shields.hostSheet(host, c.hide));
      }
      for (let sheet of added) {
        if (sheet) {
          utils.addSheet(sheet, utils.AGENT_SHEET);
        }
      }
      if (added.length) {
        this._sheets.set(win, added);
        this._windows.push(Cu.getWeakReference(win));
        if (this._windows.length > 500) {
          this._windows = this._windows.filter(w => w.get());
        }
      }
    }

    if (win == win.top && Shields.deampOn) {
      win.addEventListener("DOMContentLoaded", () => this._checkAmpPage(win), { once: true });
    }
  },

  // Runs scriptlets in a page that is just starting (its root element is in, none of
  // its scripts has run yet).
  //
  // They must act on the page's own objects (window.JSON, fetch, XMLHttpRequest...)
  // without Xray wrappers, and before the page's scripts. A <script> element would be
  // stopped by the page's Content-Security-Policy (YouTube's has nonces), so they run
  // in a sandbox instead: it has the page's principal, the page's window as its
  // prototype and wantXrays: false, so what they touch through `window` is the page's
  // real objects, and evalInSandbox runs them right now, synchronously, without any
  // CSP check. The sandbox has its own built-ins (Object, Promise...), which the
  // scriptlets allow for (see ShieldsScriptlets.jsm).
  _runScriptlets(win, rules) {
    let sandbox = Cu.Sandbox(win, {
      sandboxPrototype: win,
      wantXrays: false,
      sameZoneAs: win,
      sandboxName: "Shields scriptlets",
    });
    Cu.evalInSandbox(ShieldsScriptlets.source(rules), sandbox, "latest",
                     "resource://shields/ShieldsScriptlets.jsm", 1);
  },

  _checkAmpPage(win) {
    let doc = win.document;
    let root = doc.documentElement;
    if (!root || !(root.hasAttribute("amp") || root.hasAttribute("⚡"))) {
      return;
    }
    let head = doc.head ? doc.head.outerHTML : "";
    let html = "<html " + (root.hasAttribute("amp") ? "amp" : "⚡") + ">" + head;
    let target = ShieldsDebounce.deAmpPage(html, doc.URL);
    if (!target || target == doc.URL || deAmpedRecently(doc.URL)) {
      return;
    }
    recentDeAmp.set(target, Date.now());
    win.location.replace(target);
  },

  _topLevelRequest(subject) {
    if (!Shields.debounceOn && !Shields.deampOn) {
      return;
    }
    let channel = subject.QueryInterface(Ci.nsIHttpChannel);
    let info = channel.loadInfo;
    if (!info || info.externalContentPolicyType != CP.TYPE_DOCUMENT ||
        !(channel.loadFlags & Ci.nsIChannel.LOAD_DOCUMENT_URI)) {
      return;
    }
    let url = channel.URI.spec;
    if (!Shields.isSiteEnabled(channel.URI.host)) {
      return;
    }
    let next = null;
    if (Shields.debounceOn) {
      next = ShieldsDebounce.debounce(url);
    }
    if (!next && Shields.deampOn) {
      next = ShieldsDebounce.deAmpUrl(url);
    }
    if (next && next != url && /^https?:/i.test(next)) {
      channel.redirectTo(Services.io.newURI(next, null, null));
    }
  },

  // Take our hiding sheets out of every page still showing them (on disable).
  _removeAllSheets() {
    for (let ref of this._windows) {
      let win = ref.get();
      let sheets = win && this._sheets.get(win);
      if (!sheets) {
        continue;
      }
      try {
        let utils = win.QueryInterface(Ci.nsIInterfaceRequestor).getInterface(Ci.nsIDOMWindowUtils);
        for (let sheet of sheets) {
          utils.removeSheet(sheet.href ? Services.io.newURI(sheet.href, null, null) : null, utils.AGENT_SHEET);
        }
      } catch (e) {}
    }
    this._windows = [];
    this._sheets = new WeakMap();
  },
};
