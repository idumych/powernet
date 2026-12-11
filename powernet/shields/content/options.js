/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/.
 * Copyright 2026, Ian Dumych, idumych@gmail.com. */

// The settings page (chrome://shields/content/options.xhtml).

"use strict";

var { classes: Cc, interfaces: Ci, utils: Cu } = Components;
Cu.import("resource://gre/modules/Services.jsm");
Cu.import("resource://shields/Shields.jsm");

const PREFS = "extensions.shields.";
const strings = Services.strings.createBundle("chrome://shields/locale/shields.properties");

function str(name, args) {
  return args ? strings.formatStringFromName(name, args, args.length) : strings.GetStringFromName(name);
}

function $(id) {
  return document.getElementById(id);
}

function make(tag, props, parent) {
  let e = document.createElement(tag);
  for (let k in props || {}) {
    if (k == "text") {
      e.textContent = props[k];
    } else {
      e[k] = props[k];
    }
  }
  if (parent) {
    parent.appendChild(e);
  }
  return e;
}

function showSwitches() {
  for (let name of ["enabled", "blockingOnly", "cosmetic", "scriptlets", "deamp", "debounce"]) {
    $(name).checked = Services.prefs.getBoolPref(PREFS + name);
  }
  let off = !$("enabled").checked;
  for (let name of ["blockingOnly", "cosmetic", "scriptlets", "deamp", "debounce"]) {
    $(name).disabled = off || (name != "blockingOnly" && $("blockingOnly").checked);
  }
}

function showTotals() {
  let engine = Shields.engine;
  if (!engine) {
    $("totals").textContent = str("options.loading");
    return;
  }
  let s = engine.stats();
  let text = str("options.totals", [Shields.totalBlocked.toLocaleString(),
                                    (s.network + s.cosmetic + s.scriptlets).toLocaleString()]);
  if (s.unsupported) {
    text += " " + str("options.unsupported", [s.unsupported.toLocaleString()]);
  }
  $("totals").textContent = text;
}

function showLists() {
  let body = $("lists").tBodies[0];
  body.textContent = "";
  for (let l of Shields.lists) {
    let row = make("tr", {}, body);
    let box = make("input", { type: "checkbox", checked: l.enabled }, make("td", {}, row));
    box.addEventListener("change", () => {
      Shields.setListEnabled(l.id, box.checked).then(refresh, Cu.reportError);
    });
    let name = make("td", {}, row);
    make("a", { href: l.url, text: l.title, target: "_blank" }, name);
    let when = Shields.listUpdated(l.id);
    make("td", { text: when ? new Date(when).toLocaleString() : str("options.never") }, row);
    let cell = make("td", {}, row);
    if (l.custom) {
      let remove = make("button", { text: str("options.remove") }, cell);
      remove.addEventListener("click", () => {
        Shields.removeList(l.id).then(refresh, Cu.reportError);
      });
    }
  }
}

function showSites() {
  let list = $("sites");
  list.textContent = "";
  let sites = Shields.disabledSites;
  if (!sites.length) {
    make("li", { text: str("options.noSites") }, list);
  }
  for (let site of sites) {
    let li = make("li", { text: site }, list);
    let remove = make("button", { text: str("options.remove") }, li);
    remove.addEventListener("click", () => {
      Shields.setSiteEnabled(site, true).then(refresh, Cu.reportError);
    });
  }
}

function refresh() {
  showSwitches();
  showTotals();
  showLists();
  showSites();
}

function observe(subject, topic, data) {
  if (topic == "shields-lists-updated") {
    let errors = JSON.parse(data || "[]");
    $("updateStatus").textContent = errors.length ? str("options.updateErrors", [errors.join("; ")])
                                                  : str("options.updated");
  }
  refresh();
}

const TOPICS = ["shields-settings-changed", "shields-engine-ready", "shields-lists-updated"];

window.addEventListener("load", () => {
  for (let name of ["enabled", "blockingOnly", "cosmetic", "scriptlets", "deamp", "debounce"]) {
    $(name).addEventListener("change", e => {
      Services.prefs.setBoolPref(PREFS + name, e.target.checked);
    });
  }
  $("update").addEventListener("click", () => {
    $("updateStatus").textContent = str("options.updating");
    Shields.updateLists(true).catch(Cu.reportError);
  });
  $("addList").addEventListener("submit", e => {
    e.preventDefault();
    let url = $("addListUrl").value.trim();
    try {
      if (!Shields.addList(url)) {
        return;
      }
    } catch (ex) {
      $("updateStatus").textContent = str("options.invalidUrl");
      return;
    }
    $("addListUrl").value = "";
    $("updateStatus").textContent = str("options.updating");
    refresh();
    Shields.updateLists(false).catch(Cu.reportError);
  });
  $("saveRules").addEventListener("click", () => {
    Shields.setCustomRules($("customRules").value).then(() => {
      $("rulesStatus").textContent = str("options.saved");
      refresh();
    }, Cu.reportError);
  });
  Shields.getCustomRules().then(text => {
    $("customRules").value = text;
  });
  for (let t of TOPICS) {
    Services.obs.addObserver(observe, t, false);
  }
  refresh();
}, { once: true });

window.addEventListener("unload", () => {
  for (let t of TOPICS) {
    Services.obs.removeObserver(observe, t);
  }
}, { once: true });
