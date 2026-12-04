/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/.
 * Copyright 2026, Ian Dumych, idumych@gmail.com. */

/*
 * ShieldsDebounce: De-AMP URL rewriting and tracking-redirect skipping
 * ("debouncing") for Shields.
 *
 * Pure JavaScript: no Components, Services, DOM or node APIs, so the same
 * file loads as a JSM and in node (see SPEC.md). SpiderMonkey 52 syntax.
 *
 * Modelled on Brave's components/debounce and components/de_amp. Functions
 * translated from that code carry a Ported-from note; the rest is written
 * for Basilisk.
 *
 *   ShieldsDebounce.loadRules(jsonText)    Brave-format debounce.json (a rule
 *                                          array, or {rules: [...]} as in the
 *                                          bundled debounce-rules.json)
 *   ShieldsDebounce.debounce(url)          tracking redirect -> destination
 *   ShieldsDebounce.deAmpUrl(url)          AMP cache/viewer -> publisher URL
 *   ShieldsDebounce.deAmpPage(head, url)   AMP page -> its canonical page
 *
 * Every function returns null when it has nothing to do. Results are always
 * http(s), never the input URL, and never point at an AMP cache or viewer.
 */

"use strict";

var EXPORTED_SYMBOLS = ["ShieldsDebounce"];

// ---------------------------------------------------------------------------
// URL handling. A deliberately strict parser: anything unusual is rejected,
// because a wrong answer here sends the user somewhere they didn't ask to go.

const SCHEME_RE = /^([a-zA-Z][a-zA-Z0-9+.\-]*):/;
const HOST_RE = /^[a-z0-9_\-]+(?:\.[a-z0-9_\-]+)*$/;
const IPV4_RE = /^\d{1,3}(?:\.\d{1,3}){3}$/;

// Parse an absolute http(s) URL. Returns null for anything else.
// strict: also refuse user info ("a@b"), backslashes and IPv6 hosts; used for
// URLs we produce, where those are the usual tricks for hiding a host.
function parseUrl(spec, strict) {
  if (typeof spec !== "string") {
    return null;
  }
  spec = spec.replace(/^[\u0000- ]+|[\u0000- ]+$/g, "");
  if (/[\t\n\r]/.test(spec)) {
    return null;
  }
  let m = /^(https?):\/\/([^\/?#]*)([^?#]*)(?:\?([^#]*))?(?:#(.*))?$/i.exec(spec);
  if (!m) {
    return null;
  }
  let scheme = m[1].toLowerCase();
  let authority = m[2];
  if (strict && (authority.indexOf("@") !== -1 || spec.indexOf("\\") !== -1)) {
    return null;
  }
  let at = authority.lastIndexOf("@");
  if (at !== -1) {
    authority = authority.substring(at + 1);
  }
  let host, port = "";
  if (authority.charAt(0) === "[") {
    if (strict) {
      return null;
    }
    let close = authority.indexOf("]");
    if (close === -1) {
      return null;
    }
    host = authority.substring(0, close + 1).toLowerCase();
    let rest = authority.substring(close + 1);
    if (rest) {
      if (!/^:\d*$/.test(rest)) {
        return null;
      }
      port = rest.substring(1);
    }
  } else {
    let colon = authority.indexOf(":");
    host = (colon === -1 ? authority : authority.substring(0, colon)).toLowerCase();
    if (colon !== -1) {
      port = authority.substring(colon + 1);
      if (!/^\d*$/.test(port)) {
        return null;
      }
    }
    if (host.charAt(host.length - 1) === ".") {
      host = host.substring(0, host.length - 1);
    }
    // Only ASCII (or already punycoded) host names.
    if (!HOST_RE.test(host)) {
      return null;
    }
  }
  if (port !== "" && (parseInt(port, 10) > 65535)) {
    return null;
  }
  if ((scheme === "http" && port === "80") || (scheme === "https" && port === "443")) {
    port = "";
  }
  let path = m[3] || "/";
  return {
    scheme: scheme,
    host: host,
    port: port,
    path: path,
    query: m[4] === undefined ? null : m[4],
    fragment: m[5] === undefined ? null : m[5],
  };
}

// Percent-encode what a URL may not contain as is (like GURL does when it
// canonicalises): controls, space, quotes, angle brackets, non-ASCII.
// Returns null for a lone surrogate.
function encodeUnsafe(s) {
  let out = "";
  for (let i = 0; i < s.length; i++) {
    let c = s.charCodeAt(i);
    if (c <= 0x20 || c === 0x22 || c === 0x3c || c === 0x3e || c === 0x60 || c === 0x7f) {
      out += "%" + (c < 16 ? "0" : "") + c.toString(16).toUpperCase();
    } else if (c > 0x7f) {
      let ch = s.charAt(i);
      if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) {
        ch += s.charAt(++i);
      }
      try {
        out += encodeURIComponent(ch);
      } catch (e) {
        return null;
      }
    } else {
      out += s.charAt(i);
    }
  }
  return out;
}

function serializeUrl(u) {
  let path = encodeUnsafe(u.path);
  let query = u.query === null ? null : encodeUnsafe(u.query);
  let fragment = u.fragment === null ? null : encodeUnsafe(u.fragment);
  if (path === null || query === null && u.query !== null ||
      fragment === null && u.fragment !== null) {
    return null;
  }
  return u.scheme + "://" + u.host + (u.port ? ":" + u.port : "") + path +
         (query === null ? "" : "?" + query) +
         (fragment === null ? "" : "#" + fragment);
}

// Parse and re-serialise; null unless it is a well-formed http(s) URL.
function canonicalUrl(spec) {
  let u = parseUrl(spec, true);
  return u ? serializeUrl(u) : null;
}

// Two URLs name the same page: ignore a trailing slash and the fragment.
// Ported-from: brave/brave-core de6ab9f919670a4d4b10d3ef89be4badde605147 components/de_amp/browser/de_amp_body_handler.cc (CheckUrlsAreEquivalent)
// Ported-from-license: MPL-2.0
function samePage(a, b) {
  function norm(spec) {
    let u = parseUrl(spec, false);
    if (!u) {
      return spec;
    }
    u.fragment = null;
    let s = serializeUrl(u) || spec;
    return s.charAt(s.length - 1) === "/" ? s.substring(0, s.length - 1) : s;
  }
  return norm(a) === norm(b);
}

// Decode %XX escapes and "+" (as a query value is decoded). Runs of escapes
// that aren't valid UTF-8 are left as they are.
function unescapeComponent(s) {
  return s.replace(/\+/g, " ").replace(/(?:%[0-9A-Fa-f]{2})+/g, function(run) {
    try {
      return decodeURIComponent(run);
    } catch (e) {
      return run;
    }
  });
}

// Value of the first `key=` in a query string, decoded; null when absent.
// Ported-from: brave/brave-core de6ab9f919670a4d4b10d3ef89be4badde605147 components/debounce/core/browser/debounce_rule.cc (net::GetValueForKeyInQuery as used by DebounceRule::Apply)
// Ported-from-license: MPL-2.0
function queryValue(query, key) {
  if (query === null) {
    return null;
  }
  let parts = query.split("&");
  for (let i = 0; i < parts.length; i++) {
    let eq = parts[i].indexOf("=");
    let k = eq === -1 ? parts[i] : parts[i].substring(0, eq);
    if (unescapeComponent(k) === key) {
      return eq === -1 ? "" : unescapeComponent(parts[i].substring(eq + 1));
    }
  }
  return null;
}

// base64url (RFC 4648 section 5) to a string; padding optional. The bytes
// must be UTF-8. Returns null on bad input.
function base64UrlDecode(s) {
  s = s.replace(/=+$/, "");
  if (!/^[A-Za-z0-9_\-]*$/.test(s) || s.length % 4 === 1) {
    return null;
  }
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  let bits = 0, nbits = 0, out = "";
  for (let i = 0; i < s.length; i++) {
    bits = (bits << 6) | alphabet.indexOf(s.charAt(i));
    nbits += 6;
    if (nbits >= 8) {
      nbits -= 8;
      let b = (bits >> nbits) & 0xff;
      out += "%" + (b < 16 ? "0" : "") + b.toString(16);
    }
  }
  try {
    return decodeURIComponent(out);
  } catch (e) {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Registrable domain (eTLD+1). A small built-in table of multi-label public
// suffixes; the XPCOM layer can substitute Services.eTLD through
// setRegistrableDomainFunction().

const MULTI_LABEL_SUFFIXES = new Set((
  "co.uk org.uk me.uk ltd.uk plc.uk net.uk ac.uk gov.uk nhs.uk sch.uk " +
  "com.au net.au org.au edu.au gov.au asn.au id.au " +
  "co.nz net.nz org.nz govt.nz ac.nz " +
  "co.jp ne.jp or.jp ac.jp go.jp ad.jp ed.jp gr.jp lg.jp " +
  "co.kr ne.kr or.kr re.kr go.kr ac.kr " +
  "com.cn net.cn org.cn gov.cn edu.cn " +
  "com.tw net.tw org.tw idv.tw edu.tw gov.tw " +
  "com.hk net.hk org.hk edu.hk gov.hk " +
  "com.sg net.sg org.sg edu.sg gov.sg com.my net.my org.my " +
  "co.in net.in org.in firm.in gen.in ind.in ac.in gov.in " +
  "co.id or.id web.id ac.id go.id co.th in.th ac.th go.th " +
  "com.vn net.vn org.vn com.ph net.ph org.ph com.pk " +
  "co.za org.za net.za gov.za ac.za co.ke or.ke com.ng com.eg " +
  "co.il org.il ac.il gov.il com.tr net.tr org.tr gen.tr " +
  "com.br net.br org.br gov.br blog.br com.ar net.ar org.ar gob.ar " +
  "com.mx net.mx org.mx gob.mx com.co net.co org.co com.pe com.ve com.uy " +
  "com.ua net.ua org.ua co.ua kiev.ua com.pl net.pl org.pl " +
  "com.es nom.es org.es com.gr com.pt com.ro com.cy co.at or.at " +
  "com.sa com.qa com.kw ae.org co.ae"
).split(" "));

function builtinRegistrableDomain(host) {
  if (!host || host.charAt(0) === "[" || IPV4_RE.test(host)) {
    return host || "";
  }
  let labels = host.split(".");
  if (labels.length < 2) {
    return "";
  }
  let n = MULTI_LABEL_SUFFIXES.has(labels.slice(-2).join(".")) ? 3 : 2;
  if (labels.length < n) {
    return "";
  }
  return labels.slice(-n).join(".");
}

let registrableDomainFn = builtinRegistrableDomain;

function registrableDomain(host) {
  try {
    return registrableDomainFn(host) || "";
  } catch (e) {
    return "";
  }
}

// ---------------------------------------------------------------------------
// Match patterns (Chrome extension style, as debounce.json uses them):
// "<all_urls>" or scheme://host/path with scheme "*" (= http or https),
// host "*", "*.example.com" (domain and subdomains) or exact, optional
// ":port", and a path glob where only "*" is special; the path is matched
// against the URL's path plus "?query".

// Ported-from: brave/brave-core de6ab9f919670a4d4b10d3ef89be4badde605147 components/debounce/core/browser/debounce_rule.cc (GetURLPatternSetFromValue: http/https-only URLPatternSet)
// Ported-from-license: MPL-2.0
function compilePattern(text) {
  if (typeof text !== "string") {
    return null;
  }
  if (text === "<all_urls>") {
    return { schemes: null, host: "*", subdomains: true, port: "*", path: /^/ };
  }
  let m = /^(\*|https?):\/\/([^\/]*)(\/.*)$/.exec(text);
  if (!m) {
    return null;
  }
  let hostPort = m[2];
  let port = "*";
  let colon = hostPort.lastIndexOf(":");
  if (colon !== -1) {
    port = hostPort.substring(colon + 1);
    hostPort = hostPort.substring(0, colon);
    if (port !== "*" && !/^\d+$/.test(port)) {
      return null;
    }
  }
  let host = hostPort.toLowerCase();
  let subdomains = false;
  if (host === "*") {
    subdomains = true;
  } else if (host.indexOf("*.") === 0) {
    subdomains = true;
    host = host.substring(2);
  }
  if (host !== "*" && !HOST_RE.test(host)) {
    return null;
  }
  let re = "^" + m[3].split("*").map(function(part) {
    return part.replace(/[\\^$.|?+()[\]{}]/g, "\\$&");
  }).join("[^]*") + "$";
  return {
    schemes: m[1] === "*" ? null : m[1],
    host: host,
    subdomains: subdomains,
    port: port,
    path: new RegExp(re),
  };
}

function patternMatches(p, u) {
  if (p.schemes !== null && p.schemes !== u.scheme) {
    return false;
  }
  if (p.host !== "*") {
    if (u.host !== p.host &&
        !(p.subdomains && u.host.length > p.host.length &&
          u.host.substring(u.host.length - p.host.length - 1) === "." + p.host)) {
      return false;
    }
  }
  if (p.port !== "*") {
    let port = u.port || (u.scheme === "https" ? "443" : "80");
    if (port !== p.port) {
      return false;
    }
  }
  return p.path.test(u.query === null ? u.path : u.path + "?" + u.query);
}

// ---------------------------------------------------------------------------
// Debounce rules.

// Pref names a rule may name in "pref". Unknown prefs make the rule inactive,
// as in Brave. The lead maps browser.shields.deamp onto brave.de_amp.enabled.
const prefs = { "brave.de_amp.enabled": true };

const ACTIONS = new Set(["redirect", "base64,redirect", "regex-path", "regex-path-template"]);
const MAX_REGEX_LENGTH = 200;   // as kMaxLengthRegexPattern in Brave
const MAX_HOPS = 5;

let rules = [];             // all rules, in file order
let rulesByDomain = new Map(); // eTLD+1 of an include host -> [rule]
let globalRules = [];       // rules with a "*" host in some include

// Compile the rule's regex (regex-path*). RE2 syntax is close enough to JS
// for the patterns rules use; refuse what RE2 itself would refuse
// (backreferences, lookaround) so a rule means the same thing as in Brave.
function compileRuleRegex(param) {
  if (param.length > MAX_REGEX_LENGTH || /\\[1-9]|\(\?[=!<]/.test(param)) {
    return null;
  }
  let re;
  try {
    re = new RegExp(param);
  } catch (e) {
    return null;
  }
  let groups = new RegExp(param + "|").exec("").length - 1;
  return groups < 1 ? null : { re: re, groups: groups };
}

// Ported-from: brave/brave-core de6ab9f919670a4d4b10d3ef89be4badde605147 components/debounce/core/browser/debounce_rule.cc (DebounceRule::RegisterJSONConverter, ParseDebounceAction, ParsePrependScheme, ParseRules)
// Ported-from-license: MPL-2.0
function parseRule(obj, index) {
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
    return null;
  }
  let include = [], exclude = [];
  let lists = [[obj.include, include], [obj.exclude, exclude]];
  for (let i = 0; i < lists.length; i++) {
    let src = lists[i][0];
    if (src === undefined) {
      continue;
    }
    if (!Array.isArray(src)) {
      return null;
    }
    for (let j = 0; j < src.length; j++) {
      let p = compilePattern(src[j]);
      if (!p) {
        return null;     // one bad pattern invalidates the rule, as in Brave
      }
      lists[i][1].push(p);
    }
  }
  if (!ACTIONS.has(obj.action)) {
    return null;
  }
  let prepend = obj.prepend_scheme;
  if (prepend !== undefined && prepend !== "http" && prepend !== "https") {
    return null;
  }
  for (let k of ["param", "pref", "redirect_url_template"]) {
    if (obj[k] !== undefined && typeof obj[k] !== "string") {
      return null;
    }
  }
  let rule = {
    index: index,
    include: include,
    exclude: exclude,
    action: obj.action,
    prepend: prepend || "",
    param: obj.param || "",
    pref: obj.pref || "",
    template: obj.redirect_url_template || "",
    regex: undefined,
  };
  if (rule.action === "regex-path" || rule.action === "regex-path-template") {
    rule.regex = compileRuleRegex(rule.param);
  }
  return rule;
}

// Index rules by the registrable domain of their include hosts, as Brave's
// host cache does, so most URLs are rejected with one Map lookup.
function buildIndex() {
  let byDomain = new Map();
  let global = [];
  for (let rule of rules) {
    let domains = new Set();
    for (let p of rule.include) {
      if (p.host === "*") {
        if (global.indexOf(rule) === -1) {
          global.push(rule);
        }
      } else {
        domains.add(registrableDomain(p.host) || p.host);
      }
    }
    for (let d of domains) {
      if (!byDomain.has(d)) {
        byDomain.set(d, []);
      }
      byDomain.get(d).push(rule);
    }
  }
  rulesByDomain = byDomain;
  globalRules = global;
}

function loadRules(jsonText) {
  let data = JSON.parse(jsonText);  // throws on bad JSON; old rules are kept
  let list = Array.isArray(data) ? data : data && data.rules;
  if (!Array.isArray(list)) {
    throw new Error("ShieldsDebounce: no rule array in debounce rules");
  }
  let newRules = [];
  let skipped = 0;
  for (let i = 0; i < list.length; i++) {
    let rule = parseRule(list[i], i);
    if (rule) {
      newRules.push(rule);
    } else {
      skipped++;
    }
  }
  rules = newRules;
  buildIndex();
  return { rules: newRules.length, skipped: skipped };
}

// The host as a naive split finds it, to catch URLs that a URL parser and a
// human would read differently.
// Ported-from: brave/brave-core de6ab9f919670a4d4b10d3ef89be4badde605147 components/debounce/core/browser/debounce_rule.cc (NaivelyExtractHostnameFromUrl)
// Ported-from-license: MPL-2.0
function naiveHost(spec) {
  let rest = spec.replace(/^https?:\/\//i, "");
  let parts = rest.split(/[:\/?]/).filter(function(s) { return s !== ""; });
  return parts.length ? parts[0] : "";
}

// Apply one rule to a parsed URL; the destination URL string or null.
// Ported-from: brave/brave-core de6ab9f919670a4d4b10d3ef89be4badde605147 components/debounce/core/browser/debounce_rule.cc (DebounceRule::Apply, ValidateAndParsePatternRegex)
// Ported-from-license: MPL-2.0
function applyRule(rule, u, originalSpec) {
  for (let p of rule.exclude) {
    if (patternMatches(p, u)) {
      return null;
    }
  }
  if (!rule.include.some(function(p) { return patternMatches(p, u); })) {
    return null;
  }
  if (rule.pref && prefs[rule.pref] !== true) {
    return null;
  }

  let value;
  if (rule.action === "regex-path" || rule.action === "regex-path-template") {
    if (!rule.regex) {
      return null;
    }
    // Only the path: never the query.
    let m = rule.regex.re.exec(u.path);
    if (!m) {
      return null;
    }
    let captured = m.slice(1).map(function(s) { return s === undefined ? "" : s; });
    if (rule.action === "regex-path-template") {
      if (captured.length > 9) {
        return null;
      }
      // Every capture must be used and every placeholder must exist.
      let used = new Set();
      rule.template.replace(/\$([1-9])/g, function(all, d) {
        used.add(+d);
        return all;
      });
      if (used.size !== captured.length) {
        return null;
      }
      for (let i = 1; i <= captured.length; i++) {
        if (!used.has(i)) {
          return null;
        }
      }
      value = rule.template.replace(/\$([1-9])/g, function(all, d) {
        return captured[d - 1];
      });
    } else {
      value = captured.join("");
    }
    if (value) {
      value = unescapeComponent(value);
    }
  } else {
    value = queryValue(u.query, rule.param);
    if (value === null) {
      return null;
    }
    if (rule.action === "base64,redirect") {
      value = base64UrlDecode(value);
      if (value === null) {
        return null;
      }
    }
  }

  let spec = value.replace(/^[\u0000- ]+|[\u0000- ]+$/g, "");
  let hasScheme = SCHEME_RE.test(spec);
  if (rule.prepend) {
    // A rule that prepends a scheme but finds one already there is wrong.
    if (hasScheme) {
      return null;
    }
    spec = rule.prepend + "://" + spec;
  }
  let dest = parseUrl(spec, true);
  if (!dest) {
    return null;
  }
  let destSpec = serializeUrl(dest);
  if (destSpec === null) {
    return null;
  }
  // Never to the same site, never to a host without an eTLD+1.
  let destDomain = registrableDomain(dest.host);
  if (!destDomain || destDomain === registrableDomain(u.host)) {
    return null;
  }
  if (naiveHost(spec).toLowerCase().replace(/\.$/, "") !== dest.host) {
    return null;
  }
  if (destSpec === originalSpec) {
    return null;
  }
  return destSpec;
}

function rulesFor(u) {
  let list = rulesByDomain.get(registrableDomain(u.host)) || [];
  if (!globalRules.length) {
    return list;
  }
  return list.concat(globalRules.filter(function(r) {
    return list.indexOf(r) === -1;
  })).sort(function(a, b) { return a.index - b.index; });
}

// One debounce step: first matching rule in file order, as Brave's
// DebounceService::Debounce.
function debounceOnce(spec) {
  let u = parseUrl(spec, false);
  if (!u) {
    return null;
  }
  let original = serializeUrl(u);
  let list = rulesFor(u);
  for (let i = 0; i < list.length; i++) {
    let dest = applyRule(list[i], u, original);
    if (dest !== null && dest !== original) {
      return dest;
    }
  }
  return null;
}

// Follow rule matches up to MAX_HOPS times (a tracker that wraps another
// tracker), stopping at a loop. Null when no rule applies.
function debounce(url) {
  let seen = new Set();
  let current = canonicalUrl(url) || url;
  seen.add(current);
  let result = null;
  for (let hop = 0; hop < MAX_HOPS; hop++) {
    let next = debounceOnce(current);
    if (next === null || seen.has(next)) {
      break;
    }
    seen.add(next);
    result = current = next;
  }
  return result !== null && !samePage(result, url) ? result : null;
}

// ---------------------------------------------------------------------------
// De-AMP: AMP cache and viewer URLs.
//
//   https://www.google.com/amp/s/example.com/page     -> https://example.com/page
//   https://www.google.com/amp/example.com/page       -> http://example.com/page
//   https://cdn.ampproject.org/c/s/example.com/page   -> https://example.com/page
//   https://example-com.cdn.ampproject.org/c/s/...    (also /c/, /v/s/, /v/)
//   https://www.bing.com/amp/s/example.com/page       (as Google)
//   https://example-com.bing-amp.com/c/s/...          (as cdn.ampproject.org)
//   https://example-com.turbopages.org/example.com/s/page (Yandex Turbo)

const GOOGLE_HOST_RE = /^(?:www\.)?google\.(?:[a-z]{2,3}|co\.[a-z]{2}|com\.[a-z]{2})$/;
const BING_HOST_RE = /^(?:www\.)?bing\.com$/;

// Query and fragment parameters the AMP caches and viewers add.
const AMP_PARAMS = new Set([
  "amp_js_v", "amp_gsa", "amp_ct", "amp_tf", "amp_r", "amp_lite", "usqp",
  "aoh", "csi", "referrer", "ampshare", "__amp_source_origin", "amp_kit",
]);

function stripAmpParams(s) {
  if (s === null) {
    return null;
  }
  let kept = s.split("&").filter(function(part) {
    if (part === "") {
      return false;
    }
    let eq = part.indexOf("=");
    return !AMP_PARAMS.has(eq === -1 ? part : part.substring(0, eq));
  });
  return kept.length ? kept.join("&") : null;
}

function isAmpCacheHost(host) {
  return host === "cdn.ampproject.org" || /\.cdn\.ampproject\.org$/.test(host) ||
         /\.bing-amp\.com$/.test(host);
}

// The publisher URL inside an AMP cache/viewer URL, before validation.
function ampTarget(u) {
  let m;
  if (GOOGLE_HOST_RE.test(u.host) || BING_HOST_RE.test(u.host)) {
    m = /^\/amp\/(s\/)?(.+)$/.exec(u.path);
  } else if (isAmpCacheHost(u.host)) {
    m = /^\/[cv]\/(s\/)?(.+)$/.exec(u.path);
  } else if (/\.turbopages\.org$/.test(u.host)) {
    // Same as Brave's turbopages.org debounce rule: ^/([^/]+)/s(/.*)$
    let t = /^\/([^\/]+)\/s(\/.*)$/.exec(u.path);
    if (t) {
      m = [null, "s/", t[1] + t[2]];
    }
  }
  if (!m) {
    return null;
  }
  let rest = m[2];
  // The rest is host/path; a scheme there means this isn't the format we know.
  if (/^[a-z][a-z0-9+.\-]*:\/\//i.test(rest)) {
    return null;
  }
  let spec = (m[1] ? "https://" : "http://") + rest;
  let target = parseUrl(spec, true);
  if (!target || naiveHost(spec).toLowerCase().replace(/\.$/, "") !== target.host) {
    return null;
  }
  // Publisher query rides on the cache URL's query; drop the cache's own.
  if (target.query === null) {
    target.query = stripAmpParams(u.query);
  }
  target.fragment = stripAmpParams(u.fragment);
  return target;
}

function deAmpUrlDepth(url, depth) {
  let u = parseUrl(url, false);
  if (!u) {
    return null;
  }
  let target = ampTarget(u);
  if (!target) {
    return null;
  }
  let domain = registrableDomain(target.host);
  if (!domain || domain === registrableDomain(u.host)) {
    return null;
  }
  let spec = serializeUrl(target);
  if (spec === null || samePage(spec, url)) {
    return null;
  }
  // A cache URL wrapped in a viewer URL: unwrap once more, or give up.
  if (ampTarget(target)) {
    return depth < 3 ? deAmpUrlDepth(spec, depth + 1) : null;
  }
  return spec;
}

function deAmpUrl(url) {
  return deAmpUrlDepth(url, 0);
}

// Heuristic: a URL that is itself (very likely) an AMP version of a page.
function looksLikeAmpUrl(u) {
  if (ampTarget(u)) {
    return true;
  }
  if (/^amp\./.test(u.host)) {
    return true;
  }
  if (/(?:^|\/)amp(?:\/|$)|\.amp(?:\.html?)?$|\/amp\.html?$/i.test(u.path)) {
    return true;
  }
  return u.query !== null &&
         /(?:^|&)(?:amp(?:=(?:1|true)?)?|outputType=amp)(?:&|$)/i.test(u.query);
}

// ---------------------------------------------------------------------------
// De-AMP: AMP documents.

const MAX_BYTES_TO_CHECK = 3 * 65536;   // as kMaxBytesToCheck in Brave

// Attributes of a start tag's inside (after the tag name), names lower-cased.
function parseAttributes(s) {
  let attrs = new Map();
  let re = /([^\s"'>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
  let m;
  while ((m = re.exec(s)) !== null) {
    let name = m[1].toLowerCase();
    if (!attrs.has(name)) {
      let v = m[2] !== undefined ? m[2] : m[3] !== undefined ? m[3] : m[4];
      attrs.set(name, v === undefined ? "" : v);
    }
  }
  return attrs;
}

function decodeEntities(s) {
  return s.replace(/&(?:#(\d+)|#x([0-9a-f]+)|(amp|quot|apos|lt|gt));/gi,
    function(all, dec, hex, named) {
      if (named) {
        return { amp: "&", quot: "\"", apos: "'", lt: "<", gt: ">" }[named.toLowerCase()];
      }
      let c = dec ? parseInt(dec, 10) : parseInt(hex, 16);
      return c > 0 && c < 0x10000 ? String.fromCharCode(c) : all;
    });
}

// AMP detection and canonical-link lookup. Brave does both with regexes
// (kGetHtmlTagPattern, kDetectAmpPattern, kFindCanonicalLinkTagPattern,
// kFindCanonicalHrefInTagPattern); this reads the attributes instead, which
// also passes Brave's de_amp_util unit-test cases (see the test file) and
// doesn't take e.g. class="camp x" for the amp attribute.
// Ported-from: brave/brave-core de6ab9f919670a4d4b10d3ef89be4badde605147 components/de_amp/browser/de_amp_util.cc (CheckIfAmpPage, FindCanonicalAmpUrl, VerifyCanonicalAmpUrl)
// Ported-from-license: MPL-2.0
function isAmpDocument(html) {
  let m = /<\s*html(\s[^>]*)?>/i.exec(html);
  if (!m || !m[1]) {
    return false;
  }
  let attrs = parseAttributes(m[1]);
  for (let name of ["amp", "⚡"]) {
    if (attrs.has(name)) {
      let v = attrs.get(name).trim().toLowerCase();
      if (v === "" || v === "true") {
        return true;
      }
    }
  }
  return false;
}

function findCanonical(html) {
  let re = /<\s*link\s([^>]*)>/gi;
  let m;
  while ((m = re.exec(html)) !== null) {
    let attrs = parseAttributes(m[1]);
    let rel = (attrs.get("rel") || "").toLowerCase().split(/\s+/);
    if (rel.indexOf("canonical") !== -1) {
      return attrs.has("href") ? decodeEntities(attrs.get("href")).trim() : null;
    }
  }
  return null;
}

// htmlHead: the start of the document (the head is enough).
// pageUrl (optional): the AMP page's own URL, used to resolve a relative
// canonical link and to refuse a canonical link to the page itself.
function deAmpPage(htmlHead, pageUrl) {
  if (typeof htmlHead !== "string") {
    return null;
  }
  let html = htmlHead.substring(0, MAX_BYTES_TO_CHECK).replace(/<!--[^]*?-->/g, "");
  if (!isAmpDocument(html)) {
    return null;
  }
  let href = findCanonical(html);
  if (!href) {
    return null;
  }
  let page = pageUrl ? parseUrl(pageUrl, false) : null;
  if (page && href.indexOf("//") === 0) {
    href = page.scheme + ":" + href;
  } else if (page && href.charAt(0) === "/") {
    href = page.scheme + "://" + page.host + (page.port ? ":" + page.port : "") + href;
  }
  let canonical = parseUrl(href, true);
  if (!canonical || !registrableDomain(canonical.host)) {
    return null;
  }
  let spec = serializeUrl(canonical);
  if (spec === null || looksLikeAmpUrl(canonical)) {
    return null;
  }
  if (pageUrl && samePage(spec, pageUrl)) {
    return null;
  }
  return spec;
}

// ---------------------------------------------------------------------------

var ShieldsDebounce = {
  loadRules: loadRules,
  debounce: debounce,
  deAmpUrl: deAmpUrl,
  deAmpPage: deAmpPage,

  // Set a pref a rule can name in its "pref" field.
  setPref: function(name, value) {
    prefs[name] = !!value;
  },

  // fn(host) -> registrable domain ("" when there is none), e.g. backed by
  // Services.eTLD.getBaseDomainFromHost; null restores the built-in table.
  setRegistrableDomainFunction: function(fn) {
    registrableDomainFn = fn || builtinRegistrableDomain;
    buildIndex();
  },

  get ruleCount() {
    return rules.length;
  },

  // For tests.
  _internal: {
    parseUrl: parseUrl,
    serializeUrl: serializeUrl,
    registrableDomain: registrableDomain,
    compilePattern: compilePattern,
    patternMatches: patternMatches,
    base64UrlDecode: base64UrlDecode,
    queryValue: queryValue,
    isAmpDocument: isAmpDocument,
    findCanonical: findCanonical,
    looksLikeAmpUrl: looksLikeAmpUrl,
  },
};

if (typeof module !== "undefined") {
  module.exports = { ShieldsDebounce };
}
