/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/.
 * Copyright 2026, Ian Dumych, idumych@gmail.com. */

/*
 * Shields filter engine: parses ABP/uBO-syntax filter lists and answers
 * network (block/allow) and cosmetic (element hiding) queries.
 *
 * Pure JavaScript, no XPCOM: loads as a JSM and as a node module.
 * Must stay within ES2017 so it runs on SpiderMonkey 52.
 *
 * The parsing and matching semantics follow adblock-rust. The functions
 * marked below are JavaScript translations of the named adblock-rust code.
 *
 * Ported-from: brave/adblock-rust c4fb340e097c2e261dd6db61bd0b646ad8076b66
 *   src/filters/abstract_network.rs, src/filters/network.rs,
 *   src/filters/network_matchers.rs, src/regex_manager.rs (compile_regex),
 *   src/utils.rs (tokenizer), src/filters/token_selector.rs,
 *   src/network_filter_list.rs, src/blocker.rs, src/request.rs,
 *   src/lists.rs (detect_filter_type), src/filters/cosmetic.rs,
 *   src/cosmetic_filter_cache.rs, src/cosmetic_filter_cache_builder.rs
 * Ported-from-license: MPL-2.0
 *
 * Deliberate differences from adblock-rust (see also SPEC.md):
 *  - A filter with any option, location or selector we can't honour in full
 *    is dropped whole and counted as unsupported (adblock-rust silently drops
 *    some parts, e.g. regex entries in $domain=).
 *  - /regex/ filters are supported (adblock-rust's optional
 *    "full-regex-handling"), matched case-insensitively unless $match-case;
 *    $match-case is also accepted on non-regex patterns.
 *  - $elemhide (and alias $ehide) exceptions are supported.
 *  - Token selection never uses a token that may be cut off by the pattern's
 *    edge (first token of a pattern that isn't left-anchored), so a filter is
 *    never missed by the index.
 */

"use strict";

var EXPORTED_SYMBOLS = ["ShieldsEngine"];

// ---------------------------------------------------------------------------
// Masks (layout from adblock-rust src/filters/network.rs NetworkFilterMask)
// ---------------------------------------------------------------------------

const FROM_IMAGE = 1 << 0;
const FROM_MEDIA = 1 << 1;
const FROM_OBJECT = 1 << 2;
const FROM_OTHER = 1 << 3;
const FROM_PING = 1 << 4;
const FROM_SCRIPT = 1 << 5;
const FROM_STYLESHEET = 1 << 6;
const FROM_SUBDOCUMENT = 1 << 7;
const FROM_WEBSOCKET = 1 << 8;
const FROM_XMLHTTPREQUEST = 1 << 9;
const FROM_FONT = 1 << 10;
const FROM_HTTP = 1 << 11;
const FROM_HTTPS = 1 << 12;
const IS_IMPORTANT = 1 << 13;
const MATCH_CASE = 1 << 14;
const THIRD_PARTY = 1 << 16;
const FIRST_PARTY = 1 << 17;
const IS_REGEX = 1 << 18;
const IS_LEFT_ANCHOR = 1 << 19;
const IS_RIGHT_ANCHOR = 1 << 20;
const IS_HOSTNAME_ANCHOR = 1 << 21;
const IS_EXCEPTION = 1 << 22;
const IS_COMPLETE_REGEX = 1 << 24;
const IS_HOSTNAME_REGEX = 1 << 28;
const FROM_DOCUMENT = 1 << 29;

const FROM_NETWORK_TYPES = FROM_FONT | FROM_IMAGE | FROM_MEDIA | FROM_OBJECT |
  FROM_OTHER | FROM_PING | FROM_SCRIPT | FROM_STYLESHEET | FROM_SUBDOCUMENT |
  FROM_WEBSOCKET | FROM_XMLHTTPREQUEST;
const FROM_ALL_TYPES = FROM_NETWORK_TYPES | FROM_DOCUMENT;

// Features: not part of matching, only of classification.
const F_BADFILTER = 1;
const F_GENERICHIDE = 2;
const F_ELEMHIDE = 4;
const F_EXPLICIT_DOCUMENT = 8;

const TYPE_MASKS = {
  image: FROM_IMAGE,
  imageset: FROM_IMAGE,
  media: FROM_MEDIA,
  object: FROM_OBJECT,
  object_subrequest: FROM_OBJECT,
  other: FROM_OTHER,
  ping: FROM_PING,
  script: FROM_SCRIPT,
  stylesheet: FROM_STYLESHEET,
  subdocument: FROM_SUBDOCUMENT,
  sub_frame: FROM_SUBDOCUMENT,
  websocket: FROM_WEBSOCKET,
  xmlhttprequest: FROM_XMLHTTPREQUEST,
  xhr: FROM_XMLHTTPREQUEST,
  // SPEC.md: fetch and beacon are reported as xmlhttprequest.
  fetch: FROM_XMLHTTPREQUEST,
  beacon: FROM_XMLHTTPREQUEST,
  font: FROM_FONT,
  document: FROM_DOCUMENT,
  main_frame: FROM_DOCUMENT,
};

// Content-type options and their aliases (abstract_network.rs).
const OPTION_TYPES = {
  image: FROM_IMAGE,
  media: FROM_MEDIA,
  object: FROM_OBJECT,
  "object-subrequest": FROM_OBJECT,
  other: FROM_OTHER,
  ping: FROM_PING,
  script: FROM_SCRIPT,
  stylesheet: FROM_STYLESHEET,
  css: FROM_STYLESHEET,
  subdocument: FROM_SUBDOCUMENT,
  frame: FROM_SUBDOCUMENT,
  xmlhttprequest: FROM_XMLHTTPREQUEST,
  xhr: FROM_XMLHTTPREQUEST,
  websocket: FROM_WEBSOCKET,
  font: FROM_FONT,
};

const SERIAL_VERSION = 1;
const MAX_TOKENS = 256;

// ---------------------------------------------------------------------------
// Public suffixes
// ---------------------------------------------------------------------------

// A small set of multi-label public suffixes (ICANN and the most common
// private ones). Anything not listed is treated as a one-label suffix. The
// XPCOM layer passes real eTLD+1 values computed by Services.eTLD when it
// has them.
const MULTI_LABEL_SUFFIXES = new Set((
  "co.uk org.uk me.uk ltd.uk plc.uk net.uk ac.uk gov.uk nhs.uk police.uk sch.uk " +
  "com.au net.au org.au edu.au gov.au asn.au id.au " +
  "co.nz net.nz org.nz govt.nz ac.nz school.nz geek.nz " +
  "co.jp ne.jp or.jp ac.jp go.jp ad.jp ed.jp gr.jp lg.jp " +
  "co.kr or.kr ne.kr go.kr ac.kr re.kr " +
  "com.cn net.cn org.cn gov.cn edu.cn ac.cn " +
  "com.hk net.hk org.hk gov.hk edu.hk idv.hk " +
  "com.tw net.tw org.tw gov.tw edu.tw idv.tw " +
  "com.sg net.sg org.sg gov.sg edu.sg per.sg " +
  "com.my net.my org.my gov.my edu.my " +
  "co.id or.id ac.id go.id web.id my.id " +
  "co.th in.th ac.th go.th or.th " +
  "com.vn net.vn org.vn gov.vn edu.vn " +
  "com.ph net.ph org.ph gov.ph edu.ph " +
  "co.in net.in org.in gen.in firm.in ind.in ac.in gov.in edu.in " +
  "com.pk net.pk org.pk gov.pk edu.pk " +
  "com.bd net.bd org.bd " +
  "co.il org.il net.il ac.il gov.il muni.il " +
  "com.tr net.tr org.tr gov.tr edu.tr gen.tr biz.tr " +
  "com.sa net.sa org.sa gov.sa edu.sa " +
  "co.ae net.ae org.ae gov.ae ac.ae " +
  "com.eg net.eg org.eg gov.eg edu.eg " +
  "co.za org.za net.za gov.za ac.za web.za " +
  "co.ke or.ke ac.ke go.ke " +
  "com.ng net.ng org.ng gov.ng edu.ng " +
  "com.br net.br org.br gov.br edu.br art.br blog.br " +
  "com.ar net.ar org.ar gob.ar edu.ar int.ar " +
  "com.mx net.mx org.mx gob.mx edu.mx " +
  "com.co net.co org.co gov.co edu.co nom.co " +
  "com.pe net.pe org.pe gob.pe edu.pe nom.pe " +
  "co.ve com.ve net.ve org.ve gob.ve " +
  "cl.cl gob.cl " +
  "com.uy net.uy org.uy gub.uy edu.uy " +
  "com.ua net.ua org.ua gov.ua in.ua kiev.ua " +
  "com.ru net.ru org.ru msk.ru spb.ru " +
  "com.pl net.pl org.pl gov.pl edu.pl info.pl waw.pl " +
  "co.at or.at ac.at gv.at " +
  "com.es nom.es org.es gob.es edu.es " +
  "com.pt org.pt gov.pt edu.pt " +
  "com.gr net.gr org.gr gov.gr edu.gr " +
  "co.hu org.hu " +
  "com.ro org.ro " +
  "co.it gov.it edu.it " +
  "asso.fr com.fr gouv.fr nom.fr " +
  "com.de co.no " +
  "co.cr co.ma co.tz co.ug co.zm co.zw co.bw co.ls " +
  "github.io gitlab.io blogspot.com herokuapp.com appspot.com " +
  "cloudfront.net azurewebsites.net netlify.app vercel.app pages.dev " +
  "workers.dev web.app firebaseapp.com wordpress.com tumblr.com " +
  "s3.amazonaws.com fastly.net global.ssl.fastly.net " +
  "glitch.me repl.co onrender.com fly.dev"
).split(" "));

const IPV4_RE = /^\d+\.\d+\.\d+\.\d+$/;

function isIpAddress(host) {
  return host.indexOf(":") !== -1 || IPV4_RE.test(host);
}

// Returns the public suffix of `host`, or "" for IP addresses and
// single-label hosts.
function publicSuffix(host) {
  if (!host || isIpAddress(host)) {
    return "";
  }
  let last = host.lastIndexOf(".");
  if (last === -1) {
    return "";
  }
  // Try the longest listed suffix first (up to three labels).
  let dot = last;
  let best = host.substring(last + 1);
  for (let n = 0; n < 2; n++) {
    dot = host.lastIndexOf(".", dot - 1);
    let candidate = host.substring(dot + 1);
    if (MULTI_LABEL_SUFFIXES.has(candidate)) {
      best = candidate;
    }
    if (dot === -1) {
      break;
    }
  }
  if (best === host) {
    return "";
  }
  return best;
}

// Registrable domain (eTLD+1) of `host`.
function registrableDomain(host) {
  if (!host) {
    return "";
  }
  let suffix = publicSuffix(host);
  if (!suffix) {
    return host;
  }
  let rest = host.substring(0, host.length - suffix.length - 1);
  let dot = rest.lastIndexOf(".");
  return (dot === -1 ? rest : rest.substring(dot + 1)) + "." + suffix;
}

// All keys a hostname is known by for $domain= and cosmetic lookups: the
// hostname and each parent domain, plus "label.*" entity forms (the host with
// its public suffix replaced by "*").
//
// Ported from adblock-rust src/request.rs hostname_hashes_from_labels and
// src/filters/cosmetic.rs get_entity_hashes_from_labels.
function hostnameKeys(host) {
  let keys = [host];
  for (let i = host.indexOf("."); i !== -1; i = host.indexOf(".", i + 1)) {
    if (i + 1 < host.length) {
      keys.push(host.substring(i + 1));
    }
  }
  let suffix = publicSuffix(host);
  if (suffix) {
    let base = host.substring(0, host.length - suffix.length - 1);
    keys.push(base + ".*");
    for (let i = base.indexOf("."); i !== -1; i = base.indexOf(".", i + 1)) {
      keys.push(base.substring(i + 1) + ".*");
    }
  }
  return keys;
}

// ---------------------------------------------------------------------------
// URL handling
// ---------------------------------------------------------------------------

// Splits a URL into scheme, lower-cased hostname, and the URL with its host
// lower-cased (and a "/" path added when it has none). Returns null for
// URLs without an authority.
function parseUrl(url) {
  let colon = url.indexOf(":");
  if (colon <= 0 || url.charCodeAt(colon + 1) !== 47 ||
      url.charCodeAt(colon + 2) !== 47) {
    return null;
  }
  let scheme = url.substring(0, colon).toLowerCase();
  let authStart = colon + 3;
  let authEnd = url.length;
  for (let i = authStart; i < url.length; i++) {
    let c = url.charCodeAt(i);
    if (c === 47 || c === 63 || c === 35) { // / ? #
      authEnd = i;
      break;
    }
  }
  let authority = url.substring(authStart, authEnd);
  let at = authority.lastIndexOf("@");
  let hostStart = at === -1 ? 0 : at + 1;
  let hostPort = authority.substring(hostStart);
  let host;
  if (hostPort.charCodeAt(0) === 91) { // [ipv6]
    let close = hostPort.indexOf("]");
    host = close === -1 ? hostPort : hostPort.substring(0, close + 1);
  } else {
    let portColon = hostPort.indexOf(":");
    host = portColon === -1 ? hostPort : hostPort.substring(0, portColon);
  }
  if (host.length && host.charCodeAt(host.length - 1) === 46) {
    host = host.substring(0, host.length - 1);
  }
  let lowerHost = host.toLowerCase();
  let rest = url.substring(authEnd);
  if (!rest.length || rest.charCodeAt(0) !== 47) {
    rest = "/" + rest;
  }
  let normalized = scheme + "://" + authority.substring(0, hostStart) +
    lowerHost + hostPort.substring(host.length) + rest;
  return { scheme: scheme, hostname: lowerHost, url: normalized };
}

// ---------------------------------------------------------------------------
// Tokenizer
// ---------------------------------------------------------------------------

function isTokenChar(c) {
  return (c >= 97 && c <= 122) || (c >= 48 && c <= 57) ||
    (c >= 65 && c <= 90) || c >= 128;
}

// Ported from adblock-rust src/utils.rs fast_tokenizer_no_regex: tokens are
// runs of at least two alphanumerics not touching a "*".
function tokenize(pattern, skipFirstToken, skipLastToken, out) {
  let inside = false;
  let start = 0;
  let preceding = -1;
  let len = pattern.length;
  for (let i = 0; i < len; i++) {
    if (out.length >= MAX_TOKENS - 1) {
      return out;
    }
    let c = pattern.charCodeAt(i);
    if (isTokenChar(c)) {
      if (!inside) {
        inside = true;
        start = i;
      }
    } else if (inside) {
      inside = false;
      if ((start !== 0 || !skipFirstToken) && i - start > 1 &&
          c !== 42 && preceding !== 42) {
        out.push(pattern.substring(start, i));
      }
      preceding = c;
    } else {
      preceding = c;
    }
  }
  if (!skipLastToken && inside && len - start > 1 && preceding !== 42) {
    out.push(pattern.substring(start));
  }
  return out;
}

// From adblock-rust src/filters/token_selector.rs: tokens so common they
// make poor index keys.
const WORST_TOKENS = ["https", "http", "www", "com"];
const BAD_TOKENS = ["uk", "net", "org", "io", "de", "fr", "es", "it", "nl",
  "se", "ru", "pl", "co", "js", "css", "img", "jpg", "html", "png", "cdn",
  "static", "images", "api", "wp", "ad", "ads", "content", "doubleclick",
  "analytics", "assets", "id", "min", "amazon", "google",
  "googlesyndication", "googleapis"];
const WORST_TOKEN_USAGE = 0x3fffffff;
const BAD_TOKEN_USAGE = 0x1fffffff;

function TokenSelector() {
  this.usage = new Map();
  for (let t of WORST_TOKENS) {
    this.usage.set(t, WORST_TOKEN_USAGE);
  }
  for (let t of BAD_TOKENS) {
    this.usage.set(t, BAD_TOKEN_USAGE);
  }
}

TokenSelector.prototype = {
  select(tokens) {
    let best = "";
    let bestUsed = Infinity;
    for (let t of tokens) {
      let count = this.usage.get(t);
      if (count === undefined) {
        return t;
      }
      if (count < bestUsed) {
        bestUsed = count;
        best = t;
      }
    }
    return best;
  },
  record(token) {
    this.usage.set(token, (this.usage.get(token) || 0) + 1);
  },
};

// ---------------------------------------------------------------------------
// Network filter parsing
// ---------------------------------------------------------------------------

// Thrown (as a plain value) for filters we must skip.
const UNSUPPORTED = { unsupported: true };

function hasNonAscii(s) {
  for (let i = 0; i < s.length; i++) {
    if (s.charCodeAt(i) > 127) {
      return true;
    }
  }
  return false;
}

// Ported from adblock-rust src/filters/abstract_network.rs
// parse_pipe_delimited_domains, without silently dropping regex entries.
function parseDomainList(value, include, exclude) {
  if (!value) {
    throw UNSUPPORTED;
  }
  for (let part of value.split("|")) {
    let negated = part.charCodeAt(0) === 126; // ~
    let domain = (negated ? part.substring(1) : part).toLowerCase();
    if (!domain || domain.charCodeAt(0) === 47 || hasNonAscii(domain) ||
        domain.indexOf("/") !== -1) {
      throw UNSUPPORTED;
    }
    (negated ? exclude : include).push(domain);
  }
}

function sortedUnique(arr) {
  if (!arr.length) {
    return null;
  }
  arr.sort();
  let out = [arr[0]];
  for (let i = 1; i < arr.length; i++) {
    if (arr[i] !== arr[i - 1]) {
      out.push(arr[i]);
    }
  }
  return out;
}

// Does the text after a "$" look like an options list rather than part of a
// /regex/?
const OPTION_START_RE = /^~?[a-z0-9-]+(?:=|,|$)/i;

// Ported from adblock-rust src/filters/abstract_network.rs
// AbstractNetworkFilter::parse and parse_filter_options, and
// src/filters/network.rs NetworkFilter::parse.
function parseNetworkFilter(line) {
  let start = 0;
  let end = line.length;
  let exception = false;
  if (line.startsWith("@@")) {
    start = 2;
    exception = true;
  }

  let rawOptions = null;
  let dollar = line.lastIndexOf("$");
  if (dollar >= start) {
    let after = line.substring(dollar + 1);
    let isRegexBody = line.charCodeAt(start) === 47 &&
      line.charCodeAt(line.length - 1) === 47 && !OPTION_START_RE.test(after);
    if (!isRegexBody) {
      rawOptions = after;
      end = dollar;
    }
  }

  let mask = THIRD_PARTY | FIRST_PARTY | FROM_HTTPS | FROM_HTTP;
  let features = 0;
  let cptPositive = 0;
  let cptNegative = 0;
  let domains = [];
  let notDomains = [];

  if (exception) {
    mask |= IS_EXCEPTION;
  }

  if (rawOptions !== null) {
    if (!rawOptions) {
      throw UNSUPPORTED;
    }
    for (let rawOption of rawOptions.split(",")) {
      let negation = rawOption.charCodeAt(0) === 126;
      let opt = negation ? rawOption.substring(1) : rawOption;
      let eq = opt.indexOf("=");
      let value = "";
      if (eq !== -1) {
        value = opt.substring(eq + 1);
        opt = opt.substring(0, eq);
      }
      opt = opt.toLowerCase();
      let typeBit = OPTION_TYPES[opt];
      if (typeBit !== undefined && eq === -1) {
        if (negation) {
          cptNegative |= typeBit;
        } else {
          cptPositive |= typeBit;
        }
        continue;
      }
      switch (opt) {
        case "domain":
        case "from":
          if (negation) {
            throw UNSUPPORTED;
          }
          parseDomainList(value, domains, notDomains);
          break;
        case "badfilter":
          if (negation || eq !== -1) {
            throw UNSUPPORTED;
          }
          features |= F_BADFILTER;
          break;
        case "important":
          if (negation || eq !== -1) {
            throw UNSUPPORTED;
          }
          mask |= IS_IMPORTANT;
          break;
        case "match-case":
          if (negation || eq !== -1) {
            throw UNSUPPORTED;
          }
          mask |= MATCH_CASE;
          break;
        case "third-party":
        case "3p":
          if (eq !== -1) {
            throw UNSUPPORTED;
          }
          mask &= negation ? ~THIRD_PARTY : ~FIRST_PARTY;
          break;
        case "first-party":
        case "1p":
          if (eq !== -1) {
            throw UNSUPPORTED;
          }
          mask &= negation ? ~FIRST_PARTY : ~THIRD_PARTY;
          break;
        case "generichide":
        case "ghide":
          if (negation || eq !== -1) {
            throw UNSUPPORTED;
          }
          features |= F_GENERICHIDE;
          break;
        case "elemhide":
        case "ehide":
          if (negation || eq !== -1) {
            throw UNSUPPORTED;
          }
          features |= F_ELEMHIDE;
          break;
        case "document":
        case "doc":
          if (eq !== -1) {
            throw UNSUPPORTED;
          }
          if (negation) {
            // Not the top-level document: the other types stay as they are.
            cptNegative |= FROM_DOCUMENT;
          } else {
            cptPositive |= FROM_DOCUMENT;
            features |= F_EXPLICIT_DOCUMENT;
          }
          break;
        case "all":
          if (negation || eq !== -1) {
            throw UNSUPPORTED;
          }
          cptPositive |= FROM_ALL_TYPES;
          features |= F_EXPLICIT_DOCUMENT;
          break;
        default:
          // popup, csp, redirect, redirect-rule, removeparam, rewrite,
          // method, to, denyallow, header, permissions, ... and typos.
          throw UNSUPPORTED;
      }
    }
  }

  if ((features & (F_GENERICHIDE | F_ELEMHIDE)) && !exception) {
    throw UNSUPPORTED;
  }

  mask |= cptPositive;
  // Negated network types imply all other network types.
  if (cptNegative & FROM_NETWORK_TYPES) {
    mask |= FROM_NETWORK_TYPES;
  }
  // No positive types: all network types.
  if (!(cptPositive & FROM_ALL_TYPES)) {
    mask |= FROM_NETWORK_TYPES;
  }

  // Anchors.
  let leftAnchor = 0; // 1 = "|", 2 = "||"
  if (line.startsWith("||", start)) {
    start += 2;
    leftAnchor = 2;
    mask |= IS_HOSTNAME_ANCHOR;
  } else if (line.charCodeAt(start) === 124) {
    start += 1;
    leftAnchor = 1;
    mask |= IS_LEFT_ANCHOR;
  }
  let endUrlAnchor = false;
  if (end > start && line.charCodeAt(end - 1) === 124) {
    end -= 1;
    mask |= IS_RIGHT_ANCHOR;
    endUrlAnchor = true;
  }

  let pattern = line.substring(start, end);
  let isRegex = checkIsRegex(pattern);
  let hostname = null;
  let fStart = 0;
  let fEnd = pattern.length;

  if (pattern.length > 1 && pattern.charCodeAt(0) === 47 &&
      pattern.charCodeAt(pattern.length - 1) === 47) {
    // A complete /regex/.
    if (leftAnchor || endUrlAnchor) {
      throw UNSUPPORTED;
    }
    let source = pattern.substring(1, pattern.length - 1);
    if (!source || !isSupportedRegexSource(source)) {
      throw UNSUPPORTED;
    }
    try {
      new RegExp(source, (mask & MATCH_CASE) ? "" : "i");
    } catch (e) {
      throw UNSUPPORTED;
    }
    mask |= IS_COMPLETE_REGEX;
    mask &= ~IS_REGEX;
    return finishNetworkFilter(line, mask, features, source, null,
      domains, notDomains, cptNegative);
  }

  if (leftAnchor === 2) {
    if (isRegex) {
      let sep = -1;
      for (let i = 0; i < pattern.length; i++) {
        let c = pattern.charCodeAt(i);
        if (c === 47 || c === 94 || c === 42) { // / ^ *
          sep = i;
          break;
        }
      }
      if (sep !== -1) {
        if (pattern.charCodeAt(sep) === 42) {
          mask |= IS_HOSTNAME_REGEX;
        }
        hostname = pattern.substring(0, sep);
        fStart = sep;
        if (fEnd - fStart === 1 && pattern.charCodeAt(fStart) === 94) {
          isRegex = false;
          fStart = fEnd;
          mask |= IS_RIGHT_ANCHOR;
        } else {
          mask |= IS_LEFT_ANCHOR;
          isRegex = checkIsRegex(pattern.substring(fStart, fEnd));
        }
      }
    } else {
      let slash = pattern.indexOf("/");
      if (slash !== -1) {
        hostname = pattern.substring(0, slash);
        fStart = slash;
        mask |= IS_LEFT_ANCHOR;
      } else {
        hostname = pattern;
        fStart = fEnd;
      }
    }
  }

  // Remove trailing "*".
  if (fEnd > fStart && pattern.charCodeAt(fEnd - 1) === 42) {
    fEnd -= 1;
  }
  // Remove leading "*".
  if (fEnd > fStart && pattern.charCodeAt(fStart) === 42) {
    mask &= ~IS_LEFT_ANCHOR;
    fStart += 1;
  }

  // Filters on protocol alone.
  if (mask & IS_LEFT_ANCHOR) {
    let rest = pattern.substring(fStart, fEnd);
    if (rest === "ws://") {
      mask |= FROM_WEBSOCKET;
      mask &= ~(FROM_HTTP | FROM_HTTPS | IS_LEFT_ANCHOR);
      fStart = fEnd;
    } else if (rest === "http://") {
      mask &= ~(FROM_HTTPS | IS_LEFT_ANCHOR);
      fStart = fEnd;
    } else if (rest === "https://") {
      mask &= ~(FROM_HTTP | IS_LEFT_ANCHOR);
      fStart = fEnd;
    } else if (rest === "http*://") {
      mask &= ~IS_LEFT_ANCHOR;
      fStart = fEnd;
    }
  }

  let filter = null;
  mask &= ~IS_REGEX;
  if (fEnd > fStart) {
    filter = pattern.substring(fStart, fEnd);
    if (checkIsRegex(filter)) {
      mask |= IS_REGEX;
    }
    if (!(mask & MATCH_CASE)) {
      filter = filter.toLowerCase();
    }
  }

  if (hostname !== null) {
    if (hasNonAscii(hostname)) {
      throw UNSUPPORTED; // would need punycode
    }
    hostname = hostname.toLowerCase();
  }

  // Implicit document matching for plain `||host^` filters.
  if (!(cptPositive & FROM_ALL_TYPES) && !(cptNegative & FROM_ALL_TYPES) &&
      (mask & IS_HOSTNAME_ANCHOR) && (mask & IS_RIGHT_ANCHOR) &&
      !endUrlAnchor) {
    mask |= FROM_ALL_TYPES;
  }

  return finishNetworkFilter(line, mask, features, filter, hostname,
    domains, notDomains, cptNegative);
}

function finishNetworkFilter(line, mask, features, filter, hostname,
                             domains, notDomains, cptNegative) {
  mask &= ~cptNegative;
  if (!(mask & FROM_ALL_TYPES) && !(features & (F_GENERICHIDE | F_ELEMHIDE))) {
    throw UNSUPPORTED; // e.g. $~script,~image,... leaving nothing
  }
  return {
    m: mask,
    x: features,
    f: filter,
    h: hostname,
    d: sortedUnique(domains),
    nd: sortedUnique(notDomains),
    r: line,
  };
}

// Ported from adblock-rust src/filters/network.rs check_is_regex.
function checkIsRegex(s) {
  return s.indexOf("*") !== -1 || s.indexOf("^") !== -1;
}

// Regex syntax that SpiderMonkey 52 lacks (lookbehind, named groups,
// Unicode property escapes) or that is Rust/PCRE-only (inline flags).
const UNSUPPORTED_REGEX_RE = /\(\?<|\\k<|\\[pP]\{|\(\?[a-zA-Z]/;

function isSupportedRegexSource(source) {
  return !UNSUPPORTED_REGEX_RE.test(source);
}

// Identity of a filter for $badfilter: everything but the raw text and the
// badfilter bit (adblock-rust src/filters/network.rs compute_filter_id).
function filterId(f) {
  return f.m + "\u0001" + (f.x & ~F_BADFILTER) + "\u0001" + f.f + "\u0001" +
    f.h + "\u0001" + (f.d ? f.d.join("|") : "") + "\u0001" +
    (f.nd ? f.nd.join("|") : "");
}

// Index keys for a network filter. Returns { kind, tokens } where kind is
// "domains" (index by $domain= entries), "tokens" or "empty".
//
// Ported from adblock-rust src/filters/network.rs NetworkFilter::get_tokens.
function filterTokens(f) {
  let m = f.m;
  if (f.d && !f.nd && f.d.length === 1) {
    return { kind: "domains", tokens: f.d };
  }
  let tokens = [];
  if (f.f !== null && !(m & IS_COMPLETE_REGEX)) {
    let pattern = (m & MATCH_CASE) ? f.f.toLowerCase() : f.f;
    // A token at the very start of an unanchored pattern may be the tail of
    // a longer URL token, so it can't be an index key; likewise the last one
    // unless the pattern is anchored at the URL's end.
    tokenize(pattern, !(m & IS_LEFT_ANCHOR), !(m & IS_RIGHT_ANCHOR), tokens);
  }
  if (f.h !== null) {
    if (!(m & IS_HOSTNAME_REGEX)) {
      tokenize(f.h, false, false, tokens);
    } else {
      let lastDot = f.h.lastIndexOf(".");
      if (lastDot !== -1) {
        tokenize(f.h.substring(0, lastDot), false, false, tokens);
      }
    }
  }
  if (!tokens.length) {
    if (f.d && f.d.length) {
      return { kind: "domains", tokens: f.d };
    }
    return { kind: "empty", tokens: [""] };
  }
  if ((m & FROM_HTTP) && !(m & FROM_HTTPS)) {
    tokens.push("http");
  } else if ((m & FROM_HTTPS) && !(m & FROM_HTTP)) {
    tokens.push("https");
  }
  return { kind: "tokens", tokens: tokens };
}

// ---------------------------------------------------------------------------
// Network matching (adblock-rust src/filters/network_matchers.rs)
// ---------------------------------------------------------------------------

// Ported from adblock-rust network_matchers.rs is_anchored_by_hostname.
function isAnchoredByHostname(filterHost, host, wildcard) {
  let fl = filterHost.length;
  if (fl === 0) {
    return true;
  }
  let hl = host.length;
  if (fl > hl) {
    return false;
  }
  if (fl === hl) {
    return filterHost === host;
  }
  let idx = host.indexOf(filterHost);
  if (idx === -1) {
    return false;
  }
  let endsWithDot = filterHost.charCodeAt(fl - 1) === 46;
  let startsWithDot = filterHost.charCodeAt(0) === 46;
  if (idx === 0) {
    return wildcard || endsWithDot || host.charCodeAt(fl) === 46;
  }
  if (idx === hl - fl) {
    return startsWithDot || host.charCodeAt(idx - 1) === 46;
  }
  return (wildcard || endsWithDot || host.charCodeAt(idx + fl) === 46) &&
    (startsWithDot || host.charCodeAt(idx - 1) === 46);
}

const REGEX_SPECIAL_RE = /[|.$+?{}()[\]\\]/g;

// Ported from adblock-rust src/regex_manager.rs compile_regex.
function compileFilterRegex(f) {
  let m = f.m;
  if (m & IS_COMPLETE_REGEX) {
    return new RegExp(f.f, (m & MATCH_CASE) ? "" : "i");
  }
  if (!f.f) {
    return null;
  }
  let s = f.f.replace(REGEX_SPECIAL_RE, "\\$&").replace(/\*/g, ".*");
  // "^" is a separator: anything but a letter, digit, or _ - . %; at the end
  // of the pattern it also matches the end of the URL.
  s = s.replace(/\^(?=.)/g, "(?:[^\\w._%-])").replace(/\^$/, "(?:[^\\w._%-]|$)");
  if (m & IS_LEFT_ANCHOR) {
    s = "^" + s;
  }
  if (m & IS_RIGHT_ANCHOR) {
    s = s + "$";
  }
  return new RegExp(s);
}

function filterRegex(f) {
  if (f.re === undefined) {
    f.re = compileFilterRegex(f);
  }
  return f.re;
}

function urlAfterHostname(url, hostname) {
  let i = url.indexOf(hostname);
  if (i === -1) {
    i = url.length - hostname.length;
  }
  return url.substring(i + hostname.length);
}

// Ported from adblock-rust network_matchers.rs check_pattern and the
// check_pattern_* helpers.
function checkPattern(f, req) {
  let m = f.m;
  let url = (m & MATCH_CASE) ? req.url : req.lowerUrl;
  if (m & IS_HOSTNAME_ANCHOR) {
    let h = f.h;
    if (!isAnchoredByHostname(h, req.hostname, (m & IS_HOSTNAME_REGEX) !== 0)) {
      return false;
    }
    if (m & IS_REGEX) {
      let re = filterRegex(f);
      if (!re) {
        return true;
      }
      let i = url.indexOf(h);
      return re.test(url.substring((i === -1 ? 0 : i) + h.length));
    }
    if (f.f === null) {
      if (m & IS_RIGHT_ANCHOR) {
        let host = req.hostname;
        return host.length === h.length || host.endsWith(h);
      }
      return true;
    }
    if ((m & IS_RIGHT_ANCHOR) && (m & IS_LEFT_ANCHOR)) {
      return urlAfterHostname(url, h) === f.f;
    }
    if (m & IS_RIGHT_ANCHOR) {
      return url.endsWith(f.f);
    }
    if (m & IS_LEFT_ANCHOR) {
      return urlAfterHostname(url, h).startsWith(f.f);
    }
    return urlAfterHostname(url, h).indexOf(f.f) !== -1;
  }
  if (m & (IS_REGEX | IS_COMPLETE_REGEX)) {
    let re = filterRegex(f);
    return !re || re.test(url);
  }
  if (f.f === null) {
    return true;
  }
  if ((m & IS_LEFT_ANCHOR) && (m & IS_RIGHT_ANCHOR)) {
    return url === f.f;
  }
  if (m & IS_LEFT_ANCHOR) {
    return url.startsWith(f.f);
  }
  if (m & IS_RIGHT_ANCHOR) {
    return url.endsWith(f.f);
  }
  return url.indexOf(f.f) !== -1;
}

// Ported from adblock-rust network_matchers.rs check_options and
// check_{included,excluded}_domains, and the request-type check in
// NetworkFilterMaskHelper::check_cpt_allowed.
function filterMatches(f, req) {
  let m = f.m;
  if (req.typeMask === FROM_DOCUMENT) {
    if (!(m & (FROM_DOCUMENT | IS_EXCEPTION))) {
      return false;
    }
  } else if (!(m & req.typeMask)) {
    return false;
  }
  if (req.thirdParty ? !(m & THIRD_PARTY) : !(m & FIRST_PARTY)) {
    return false;
  }
  if ((req.isHttps && !(m & FROM_HTTPS)) || (req.isHttp && !(m & FROM_HTTP))) {
    return false;
  }
  if (f.ds) {
    if (!req.sourceKeys) {
      return false;
    }
    let found = false;
    for (let k of req.sourceKeys) {
      if (f.ds.has(k)) {
        found = true;
        break;
      }
    }
    if (!found) {
      return false;
    }
  }
  if (f.nds && req.sourceKeys) {
    for (let k of req.sourceKeys) {
      if (f.nds.has(k)) {
        return false;
      }
    }
  }
  return checkPattern(f, req);
}

// An indexed group of network filters (adblock-rust NetworkFilterList).
function FilterIndex() {
  this.domainMap = new Map();
  this.tokenMap = new Map();
  this.selector = new TokenSelector();
  this.size = 0;
}

FilterIndex.prototype = {
  add(f) {
    let t = filterTokens(f);
    let map = this.tokenMap;
    let keys;
    if (t.kind === "domains") {
      map = this.domainMap;
      keys = t.tokens;
    } else if (t.kind === "empty") {
      keys = [""];
      this.selector.record("");
    } else {
      let token = this.selector.select(t.tokens);
      this.selector.record(token);
      keys = [token];
    }
    for (let k of keys) {
      let bucket = map.get(k);
      if (bucket) {
        bucket.push(f);
      } else {
        map.set(k, [f]);
      }
    }
    this.size++;
  },

  // Ported from adblock-rust src/network_filter_list.rs check.
  check(req) {
    if (!this.size) {
      return null;
    }
    if (req.sourceKeys && this.domainMap.size) {
      for (let k of req.sourceKeys) {
        let bucket = this.domainMap.get(k);
        if (bucket) {
          for (let f of bucket) {
            if (filterMatches(f, req)) {
              return f;
            }
          }
        }
      }
    }
    let tokens = req.tokens;
    for (let i = 0; i < tokens.length; i++) {
      let bucket = this.tokenMap.get(tokens[i]);
      if (bucket) {
        for (let j = 0; j < bucket.length; j++) {
          if (filterMatches(bucket[j], req)) {
            return bucket[j];
          }
        }
      }
    }
    return null;
  },
};

// ---------------------------------------------------------------------------
// Cosmetic filter parsing (adblock-rust src/filters/cosmetic.rs)
// ---------------------------------------------------------------------------

// Procedural / extended selectors and selectors Gecko 52 can't parse.
const UNSUPPORTED_SELECTOR_RE = new RegExp(
  ":(?:has|has-text|-abp-[a-z-]+|xpath|style|remove|remove-attr|remove-class|" +
  "matches-css|matches-css-before|matches-css-after|matches-attr|" +
  "matches-path|matches-prop|matches-media|min-text-length|upward|" +
  "nth-ancestor|watch-attr|watch-attrs|others|if|if-not|contains|" +
  "is|where|shadow|properties|spath)\\(");

// Ported from adblock-rust src/lists.rs detect_filter_type, returning
// "comment", "cosmetic", "network" or "unsupported".
function detectFilterType(line) {
  let c0 = line.charCodeAt(0);
  if (line.length === 1 || c0 === 33 /* ! */ ||
      (c0 === 35 && /\s/.test(line.charAt(1))) || line.startsWith("[Adblock")) {
    return "comment";
  }
  if (c0 === 124 || line.startsWith("@@|")) {
    return "network";
  }
  let sharp = line.indexOf("#");
  if (sharp !== -1) {
    let next = line.indexOf("#", sharp + 1);
    if (next !== -1 && next <= sharp + 4) {
      return "cosmetic";
    }
  }
  if (line.indexOf("$$") !== -1) {
    return "unsupported";
  }
  return "network";
}

// Ported from adblock-rust src/filters/cosmetic.rs CosmeticFilter::parse,
// parse_before_sharp and locations_before_sharp. Returns
// { s: selector, u: unhide (0/1), h: [hosts]|null, nh: [not hosts]|null }.
function parseCosmeticFilter(line) {
  let sharp = line.indexOf("#");
  let second = line.indexOf("#", sharp + 1);
  if (second === -1) {
    throw UNSUPPORTED;
  }
  let between = line.substring(sharp + 1, second);
  let unhide = 0;
  if (between.charCodeAt(0) === 64) { // @
    if (sharp === 0) {
      throw UNSUPPORTED; // generic unhide
    }
    unhide = 1;
    between = between.substring(1);
  }
  if (between) {
    throw UNSUPPORTED; // #?#, #$#, #%#, #@?#, ...
  }
  let selector = line.substring(second + 1).trim();
  if (!selector) {
    throw UNSUPPORTED;
  }
  let c0 = selector.charCodeAt(0);
  if (selector.startsWith("+js(") || c0 === 94 /* ^ HTML filter */ ||
      selector.endsWith("}") || UNSUPPORTED_SELECTOR_RE.test(selector)) {
    throw UNSUPPORTED;
  }

  let hosts = [];
  let notHosts = [];
  if (sharp > 0) {
    if (line.charCodeAt(0) === 91) { // [$...] location modifiers
      throw UNSUPPORTED;
    }
    for (let part of line.substring(0, sharp).split(",")) {
      if (!part) {
        continue;
      }
      let negated = part.charCodeAt(0) === 126;
      let location = (negated ? part.substring(1) : part).toLowerCase();
      if (!location || location.charCodeAt(0) === 47 || hasNonAscii(location) ||
          location.indexOf("/") !== -1) {
        throw UNSUPPORTED;
      }
      (negated ? notHosts : hosts).push(location);
    }
    if (!hosts.length && !notHosts.length) {
      throw UNSUPPORTED;
    }
    if (unhide && notHosts.length) {
      throw UNSUPPORTED; // double negation
    }
  }
  return {
    s: selector,
    u: unhide,
    h: hosts.length ? hosts : null,
    nh: notHosts.length ? notHosts : null,
  };
}

// ---------------------------------------------------------------------------
// Engine
// ---------------------------------------------------------------------------

function ShieldsEngine() {
  // id -> { id, network: [filter], cosmetic: [rule], unsupported: n }
  this._lists = new Map();
  this._dirty = true;
  this._built = null;
  this._generic = null;
}

ShieldsEngine.prototype = {
  addList(text, options) {
    let id = (options && options.id) || "list" + this._lists.size;
    let network = [];
    let cosmetic = [];
    let unsupported = 0;
    let lines = text.split(/\r\n|\r|\n/);
    for (let raw of lines) {
      let line = raw.trim();
      if (!line) {
        continue;
      }
      let kind = detectFilterType(line);
      if (kind === "comment") {
        continue;
      }
      if (kind === "unsupported") {
        unsupported++;
        continue;
      }
      try {
        if (kind === "cosmetic") {
          cosmetic.push(parseCosmeticFilter(line));
        } else {
          network.push(parseNetworkFilter(line));
        }
      } catch (e) {
        if (e !== UNSUPPORTED) {
          throw e;
        }
        unsupported++;
      }
    }
    this._lists.set(id, {
      id: id,
      network: network,
      cosmetic: cosmetic,
      unsupported: unsupported,
    });
    this._dirty = true;
  },

  removeList(id) {
    if (this._lists.delete(id)) {
      this._dirty = true;
    }
  },

  // Builds the indexes. Ported from adblock-rust
  // src/filters/fb_network_builder.rs NetworkRulesBuilder::add_filter and
  // src/cosmetic_filter_cache_builder.rs CosmeticFilterCacheBuilder.
  finalize() {
    let badIds = new Set();
    for (let list of this._lists.values()) {
      for (let f of list.network) {
        if (f.x & F_BADFILTER) {
          badIds.add(filterId(f));
        }
      }
    }

    let built = {
      importants: new FilterIndex(),
      filters: new FilterIndex(),
      exceptions: new FilterIndex(),
      genericHide: new FilterIndex(),
      elemHide: new FilterIndex(),
      documentExceptions: new FilterIndex(),
      generic: new Set(),
      hostHide: new Map(),
      hostUnhide: new Map(),
      badfiltered: 0,
    };

    for (let list of this._lists.values()) {
      for (let f of list.network) {
        if (f.x & F_BADFILTER) {
          continue;
        }
        if (badIds.size && badIds.has(filterId(f))) {
          built.badfiltered++;
          continue;
        }
        if (f.d && !f.ds) {
          f.ds = new Set(f.d);
        }
        if (f.nd && !f.nds) {
          f.nds = new Set(f.nd);
        }
        if (f.x & F_ELEMHIDE) {
          built.elemHide.add(f);
        } else if (f.x & F_GENERICHIDE) {
          built.genericHide.add(f);
        } else if (f.m & IS_EXCEPTION) {
          built.exceptions.add(f);
          if (f.x & F_EXPLICIT_DOCUMENT) {
            built.documentExceptions.add(f);
          }
        } else if (f.m & IS_IMPORTANT) {
          built.importants.add(f);
        } else {
          built.filters.add(f);
        }
      }
      for (let rule of list.cosmetic) {
        if (!rule.h && !rule.nh) {
          built.generic.add(rule.s);
          continue;
        }
        if (!rule.h) {
          // Only negated hostnames: a generic rule with exceptions.
          built.generic.add(rule.s);
        }
        let target = rule.u ? built.hostUnhide : built.hostHide;
        let negTarget = rule.u ? built.hostHide : built.hostUnhide;
        for (let h of (rule.h || [])) {
          addToMultiMap(target, h, rule.s);
        }
        for (let h of (rule.nh || [])) {
          addToMultiMap(negTarget, h, rule.s);
        }
      }
    }
    this._built = built;
    this._generic = null;
    this._dirty = false;
  },

  _ensureBuilt() {
    if (this._dirty || !this._built) {
      this.finalize();
    }
    return this._built;
  },

  // Ported from adblock-rust src/request.rs Request::new and
  // src/blocker.rs Blocker::check_parameterised.
  match(details) {
    let result = { block: false, important: false, filter: null, exception: null };
    let built = this._ensureBuilt();
    let req = makeRequest(details);
    if (!req) {
      return result;
    }
    let filter = built.importants.check(req);
    if (filter) {
      result.block = true;
      result.important = true;
      result.filter = filter.r;
      return result;
    }
    filter = built.filters.check(req);
    if (!filter) {
      if (req.typeMask === FROM_DOCUMENT) {
        // Report $document exceptions for top-level loads even without a
        // matching block filter, so the caller can turn Shields off there.
        let exception = built.documentExceptions.check(req);
        if (exception) {
          result.exception = exception.r;
        }
      }
      return result;
    }
    result.filter = filter.r;
    let exception = built.exceptions.check(req);
    if (exception) {
      result.exception = exception.r;
    } else {
      result.block = true;
    }
    return result;
  },

  // Ported from adblock-rust src/cosmetic_filter_cache.rs
  // hostname_cosmetic_resources and src/engine.rs url_cosmetic_resources.
  cosmetic(hostname, url) {
    let built = this._ensureBuilt();
    let host = (hostname || "").toLowerCase();
    if (host.endsWith(".")) {
      host = host.substring(0, host.length - 1);
    }
    let result = { hide: [], generic: true, exceptions: [] };
    if (!host) {
      return result;
    }
    let docUrl = url || "https://" + host + "/";
    let req = makeRequest({ url: docUrl, type: "document", sourceUrl: docUrl });
    if (req && (built.elemHide.check(req) || built.documentExceptions.check(req))) {
      result.generic = false;
      return result;
    }
    if (req && built.genericHide.check(req)) {
      result.generic = false;
    }
    let keys = hostnameKeys(host);
    let unhide = new Set();
    for (let k of keys) {
      let list = built.hostUnhide.get(k);
      if (list) {
        for (let s of list) {
          unhide.add(s);
        }
      }
    }
    let hide = new Set();
    for (let k of keys) {
      let list = built.hostHide.get(k);
      if (list) {
        for (let s of list) {
          if (!unhide.has(s)) {
            hide.add(s);
          }
        }
      }
    }
    result.hide = Array.from(hide);
    result.exceptions = Array.from(unhide);
    return result;
  },

  genericSelectors() {
    let built = this._ensureBuilt();
    if (!this._generic) {
      this._generic = Array.from(built.generic);
    }
    return this._generic.slice();
  },

  stats() {
    let built = this._ensureBuilt();
    let out = { network: 0, cosmetic: 0, unsupported: 0, lists: {},
                badfiltered: built.badfiltered };
    for (let list of this._lists.values()) {
      out.network += list.network.length;
      out.cosmetic += list.cosmetic.length;
      out.unsupported += list.unsupported;
      out.lists[list.id] = list.network.length + list.cosmetic.length;
    }
    return out;
  },

  serialize() {
    let lists = [];
    for (let list of this._lists.values()) {
      lists.push({
        id: list.id,
        unsupported: list.unsupported,
        n: list.network.map(f => [f.m, f.x, f.f, f.h, f.d, f.nd, f.r]),
        c: list.cosmetic.map(c => [c.s, c.u, c.h, c.nh]),
      });
    }
    return JSON.stringify({ v: SERIAL_VERSION, lists: lists });
  },
};

ShieldsEngine.deserialize = function(text) {
  let data = JSON.parse(text);
  if (!data || data.v !== SERIAL_VERSION || !Array.isArray(data.lists)) {
    throw new Error("ShieldsEngine: unsupported serialization version");
  }
  let engine = new ShieldsEngine();
  for (let l of data.lists) {
    engine._lists.set(l.id, {
      id: l.id,
      unsupported: l.unsupported,
      network: l.n.map(a => ({ m: a[0], x: a[1], f: a[2], h: a[3], d: a[4],
                               nd: a[5], r: a[6] })),
      cosmetic: l.c.map(a => ({ s: a[0], u: a[1], h: a[2], nh: a[3] })),
    });
  }
  engine.finalize();
  return engine;
};

// Exposed for the XPCOM layer and tests.
ShieldsEngine.registrableDomain = registrableDomain;

function addToMultiMap(map, key, value) {
  let list = map.get(key);
  if (list) {
    list.push(value);
  } else {
    map.set(key, [value]);
  }
}

// Builds the per-request matching state, or returns null for requests that
// are never filtered (non-http(s)/ws(s) schemes, unparsable URLs).
//
// Ported from adblock-rust src/request.rs Request::from_detailed_parameters.
function makeRequest(details) {
  let parsed = parseUrl(details.url || "");
  if (!parsed || !parsed.hostname) {
    return null;
  }
  let scheme = parsed.scheme;
  let isHttp = scheme === "http";
  let isHttps = scheme === "https";
  let isWs = scheme === "ws" || scheme === "wss";
  if (!isHttp && !isHttps && !isWs) {
    return null;
  }
  let typeMask = isWs ? FROM_WEBSOCKET :
    (TYPE_MASKS[details.type] || FROM_OTHER);

  let source = details.sourceUrl ? parseUrl(details.sourceUrl) : null;
  let sourceHost = source ? source.hostname : "";
  if (!sourceHost && details.sourceDomain) {
    sourceHost = details.sourceDomain;
  }
  let thirdParty;
  if (sourceHost) {
    let requestDomain = details.requestDomain || registrableDomain(parsed.hostname);
    let sourceDomain = details.sourceDomain || registrableDomain(sourceHost);
    thirdParty = requestDomain !== sourceDomain;
  } else {
    thirdParty = true;
  }

  let lowerUrl = parsed.url.toLowerCase();
  let tokens = tokenize(lowerUrl, false, false, []);
  // Drop duplicates so a bucket isn't scanned twice.
  if (tokens.length > 1) {
    let seen = new Set(tokens);
    if (seen.size !== tokens.length) {
      tokens = Array.from(seen);
    }
  }
  tokens.push(""); // the bucket of filters without tokens

  return {
    url: parsed.url,
    lowerUrl: lowerUrl,
    hostname: parsed.hostname,
    typeMask: typeMask,
    isHttp: isHttp,
    isHttps: isHttps,
    thirdParty: thirdParty,
    sourceKeys: sourceHost ? hostnameKeys(sourceHost) : null,
    tokens: tokens,
  };
}

if (typeof module !== "undefined") {
  module.exports = { ShieldsEngine };
}
