// RENDER TEST — runs the REAL app script against a stubbed DOM and stubbed
// network, then asserts the markup the app produces. No browser involved.
//
//   node tests/render-test.js [path/to/index.html]
//
// The app has no built-in words any more, so the interesting paths are: boot
// with an empty list, a typed query (debounce, skeleton, result), the cache,
// save/remove into My list, filtering, sorting, deep links, not-found vs
// network-error, offline, the translator fallback, escaping and copying.
const fs = require("fs");
const path = require("path");

const file = process.argv[2] || path.join(__dirname, "..", "index.html");
const html = fs.readFileSync(file, "utf8");
const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];

// an error inside an un-awaited app promise would otherwise fail silently
process.on("unhandledRejection", (e) => console.log("  ! unhandled rejection:", (e && e.stack) || e));

let fail = 0, passes = 0;
const ok = (cond, label, extra) => {
  if (cond) { passes++; console.log("  . " + label); }
  else { fail++; console.log("  X " + label + (extra !== undefined ? "  [" + JSON.stringify(extra) + "]" : "")); }
};

/* ============================ DOM stub ============================ */
function parseEls(sel, htmlStr) {
  const out = [];
  if (sel === ".row") {
    for (const m of htmlStr.matchAll(/<button class="(row[^"]*)"[^>]*data-key="([^"]*)"/g)) {
      const e = mkEl("button");
      e.dataset.key = m[2];
      if (m[1].split(/\s+/).includes("on")) e.classList.add("on");
      out.push(e);
    }
  } else if (sel === ".chip") {
    for (const m of htmlStr.matchAll(/<button class="(chip[^"]*)" data-cat="([^"]*)"/g)) {
      const e = mkEl("button");
      e.dataset.cat = m[2];
      if (m[1].split(/\s+/).includes("on")) e.classList.add("on");
      out.push(e);
    }
  } else if (sel === ".try") {
    for (const m of htmlStr.matchAll(/<button class="try" data-word="([^"]*)"/g)) {
      const e = mkEl("button");
      e.dataset.word = m[1];
      out.push(e);
    }
  }
  return out;
}

function mkEl(tag = "div", id = "") {
  const el = {
    tagName: String(tag).toUpperCase(),
    id,
    _html: "",
    textContent: "",
    value: "",
    dataset: {},
    _attrs: {},
    _ev: {},
    _qa: new Map(),
    hidden: false,
    classList: {
      _s: new Set(),
      add(...c) { c.forEach(x => this._s.add(x)); },
      remove(...c) { c.forEach(x => this._s.delete(x)); },
      toggle(c, f) { const on = f === undefined ? !this._s.has(c) : !!f; on ? this._s.add(c) : this._s.delete(c); return on; },
      contains(c) { return this._s.has(c); }
    },
    style: {},
    addEventListener(t, fn) { this._ev[t] = fn; },
    removeEventListener() {},
    setAttribute(k, v) { this._attrs[k] = String(v); },
    getAttribute(k) { return k in this._attrs ? this._attrs[k] : null; },
    appendChild(c) { return c; },
    removeChild(c) { return c; },
    // elements "rendered" into innerHTML keep their handlers when the same
    // markup is asked for again, so a test can click them like a user would
    querySelectorAll(sel) {
      const rec = this._qa.get(sel);
      if (rec && rec.html === this._html) return rec.els;
      const els = parseEls(sel, this._html);
      this._qa.set(sel, { html: this._html, els });
      return els;
    },
    querySelector(sel) { return this.querySelectorAll(sel)[0] || mkEl(); },
    scrollIntoView() {},
    focus() { this._focused = true; },
    blur() {}, select() {},
    click() { if (typeof this._ev.click === "function") this._ev.click({ target: this, preventDefault() {} }); },
    remove() { this._removed = true; },
    getBoundingClientRect() { return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }; }
  };
  Object.defineProperty(el, "innerHTML", {
    get() { return this._html; },
    set(v) { this._html = String(v); this._qa.clear(); }
  });
  return el;
}

let registry = new Map();
const el = sel => {
  if (!registry.has(sel)) registry.set(sel, mkEl("div", sel.replace(/^[#.]/, "")));
  return registry.get(sel);
};

let documentListeners = {};
const documentStub = {
  documentElement: null,          // filled in by boot()
  body: null,
  createElement: t => mkEl(t),
  execCommand: () => true,        // copy fallback
  querySelector: sel => el(sel),
  querySelectorAll: () => [],
  addEventListener(t, fn) { documentListeners[t] = fn; },
  getElementById: id => el("#" + id)
};

/* ============================ network stub ============================ */
let calls = [];
let callInits = [];
let fetchHandler = null;
const fetchStub = (url, init) => {
  calls.push(url);
  callInits.push(init || {});
  return fetchHandler ? fetchHandler(url, init) : Promise.reject(new Error("network disabled"));
};
const jsonRes = (obj, status = 200) => Promise.resolve({
  status,
  ok: status >= 200 && status < 300,
  json: () => Promise.resolve(obj),
  text: () => Promise.resolve(JSON.stringify(obj))
});
const bodyOf = (i) => {
  try { return JSON.parse(callInits[i].body); } catch { return callInits[i].body; }
};

/* ============================ timers ============================ */
let timerId = 0;
let pendingTimers = new Map();
const fireTimers = () => {
  const fns = [...pendingTimers.values()];
  pendingTimers.clear();
  for (const f of fns) { try { f(); } catch (e) { console.log("  ! timer threw: " + e.message); } }
};
const tick = () => new Promise(r => setImmediate(r));
const settle = async (n = 20) => { for (let i = 0; i < n; i++) await tick(); };

/* ============================ the seam ============================ */
let windowListeners = {};
const seam = {
  document: documentStub,
  location: { href: "file:///app/index.html", hash: "", search: "" },
  history: {
    replaceState(_state, _title, url) {
      const u = String(url);
      const i = u.indexOf("#");
      seam.location.hash = i >= 0 ? u.slice(i) : "";
      seam.location.href = u;
    }
  },
  navigator: { onLine: true, clipboard: null },
  window: {
    innerWidth: 1440,
    isSecureContext: false,
    matchMedia: () => ({ matches: false }),
    addEventListener(t, fn) { windowListeners[t] = fn; }
  },
  localStorage: {
    _d: {},
    getItem(k) { return Object.prototype.hasOwnProperty.call(this._d, k) ? this._d[k] : null; },
    setItem(k, v) { this._d[k] = String(v); },
    removeItem(k) { delete this._d[k]; }
  },
  setTimeout: fn => { const id = ++timerId; pendingTimers.set(id, fn); return id; },
  clearTimeout: id => { pendingTimers.delete(id); },
  AbortController: undefined,     // keeps getJSON free of internal timers here
  console,
  fetch: fetchStub
};

const SEAM_NAMES = Object.keys(seam);
const API = `
  return {
    state,
    get SAVED() { return SAVED; },
    get CATEGORIES() { return CATEGORIES; },
    get COUNT_BY_CAT() { return COUNT_BY_CAT; },
    get ROWS() { return ROWS; },
    get SESSION() { return SESSION; },
    get HISTORY() { return HISTORY; },
    get HISTORY_ERR() { return HISTORY_ERR; },
    get LIST_MODE() { return LIST_MODE; },
    get AUTH_MODE() { return AUTH_MODE; },
    get AUTH_BUSY() { return AUTH_BUSY; },
    SUGGESTIONS, CLOUD_DEFAULT, PAGE_URL,
    renderList, renderChips, renderDetail, listRows, rebuildList, renderAccount,
    lookupOnline, queueLookup, loadWord, lookUpNow, selectSaved, clearSearch,
    saveEntry, removeSavedWord, rebuildSaved, isSaved,
    composeEntry, pickMeanings, netKey, cacheGet, cachePut, loadSaved, googleMeaningUrl,
    highlight, slug, fmtDate, timestamp, escapeHtml, titleCase, readHash, writeHash,
    cloudCfg, readParams, parseAuthRedirect, authMessage, sessionFrom, loadSession, saveSession,
    jwtClaims, rowTs, localStamp, fmtStamp, xmlEsc, crc32, zipStore, buildXlsx,
    refreshHistory, snapshotHistory, loadHistorySnapshot, fetchHistoryRows,
    loadOutbox, flushOutbox, recordLookupToHistory, removeHistoryWord,
    cloudSignIn, cloudSignUp, cloudSignOut, cloudRecover, cloudSetPassword,
    validateAuth, openAuthModal, closeAuthModal, submitAuthForm, handleAuthRedirect,
    downloadHistory, saveBytes, toast
  };
`;

function boot(seed = {}) {
  registry = new Map();
  calls = [];
  callInits = [];
  pendingTimers = new Map();
  fetchHandler = null;
  if (typeof seed.__route === "function") seed.__route();   // fetches during boot (seeded session) need it
  windowListeners = {};
  documentListeners = {};
  seam.localStorage._d = {};
  for (const k of Object.keys(seed)) {
    if (k.startsWith("__")) continue;
    const v = seed[k];
    seam.localStorage._d[k] = typeof v === "string" ? v : JSON.stringify(v);
  }
  const hash = seed.__hash || "";
  const search = seed.__search || "";
  seam.location.href = "file:///app/index.html" + search + hash;
  seam.location.hash = hash;
  seam.location.search = search;
  seam.window.KATA_SULIT_CLOUD = seed.__cloud || { url: "", key: "" };
  seam.navigator.onLine = true;
  seam.window.isSecureContext = false;
  documentStub.documentElement = el("html");
  documentStub.body = el("body");
  const body = script + "\n" + API;
  return new Function(...SEAM_NAMES, body)(...SEAM_NAMES.map(n => seam[n]));
}

/* ---------- helpers ---------- */
const D = () => el("#detail").innerHTML;
const L = () => el("#list").innerHTML;
const C = () => el("#chips").innerHTML;
const rows = () => (L().match(/class="row(?:\s[^"]*)?"/g) || []).length;
const type = v => { el("#q").value = v; el("#q")._ev.input(); };
const press = k => el("#q")._ev.keydown({ key: k, preventDefault() {} });
const cacheStore = () => JSON.parse(seam.localStorage._d["kataSulit.cache.v2"] || "{}");
const savedStore = () => JSON.parse(seam.localStorage._d["kataSulit.saved"] || "[]");

const dictRes = (word, pos, def, example, extra = {}) => jsonRes([{
  word,
  phonetic: extra.phonetic || "",
  meanings: [{
    partOfSpeech: pos,
    definitions: [{ definition: def, ...(example ? { example } : {}) }],
    synonyms: extra.syn || []
  }]
}]);
const memRes = t => jsonRes({ responseData: { translatedText: t } });
const gtxRes = t => jsonRes([[ [t, "x"] ]]);
const gdictRes = entries => jsonRes([null, entries, "en"]);
const dict404 = () => jsonRes({ title: "No Definitions Found" }, 404);

function route(map = {}) {
  fetchHandler = (url, init = {}) => {
    if (/api\.dictionaryapi\.dev/.test(url)) return map.dict ? map.dict(url, init) : dict404();
    if (/api\.mymemory\.translated\.net/.test(url)) return map.mem ? map.mem(url, init) : memRes("terjemahan");
    if (/translate\.googleapis\.com/.test(url)) {
      if (/[?&]dt=bd(?:&|$)/.test(url)) return map.gdict ? map.gdict(url, init) : jsonRes(null);
      return map.gtx ? map.gtx(url, init) : gtxRes("");
    }
    if (/demo-project\.supabase\.co/.test(url) && map.cloud) return map.cloud(url, init);
    return Promise.reject(new Error("unexpected url " + url));
  };
}

/* the pieces of a Supabase answer the app reads */
const CLOUD = { url: "https://demo-project.supabase.co", key: "anon-key-123" };
const jwtFor = (claims) => "eyJhbGciOiJIUzI1NiJ9." + Buffer.from(JSON.stringify(claims)).toString("base64url") + ".sig";
const tokenRes = (email, extra = {}) => jsonRes(Object.assign({
  access_token: jwtFor({ sub: "user-1", email, exp: Math.floor(Date.now() / 1000) + 3600 }),
  token_type: "bearer", expires_in: 3600, refresh_token: "refresh-1",
  user: { id: "user-1", email }
}, extra));
const serverRows = [
  { word: "serendipity", head: "serendipity", category: "Noun", translation: "kebetulan yang indah", example: "Pure serendipity.", definition: "A happy accident.", phonetic: "/ˌser.ənˈdɪp.ə.ti/", translator: "MyMemory", times: 2, first_seen: "2026-08-01T02:00:00Z", last_seen: "2026-08-02T09:30:00Z" },
  { word: "arduous", head: "arduous", category: "Adjective", translation: "sulit", example: "An arduous climb.", definition: "Needing great effort.", phonetic: "/ˈɑː.dju.əs/", translator: "MyMemory", times: 1, first_seen: "2026-07-30T22:00:00Z", last_seen: "2026-07-30T22:00:00Z" }
];
const snapshotRows = [
  { key: "serendipity", head: "serendipity", cat: "Noun", tr: "kebetulan yang indah", ex: "Pure serendipity.", def: "A happy accident.", phonetic: "", trVia: "MyMemory", times: 2, first: "2026-08-01T02:00:00Z", last: "2026-08-02T09:30:00Z", lastTs: Date.parse("2026-08-02T09:30:00Z"), added: "2026-08-02T09:30:00Z" }
];
const sessionSeed = (email = "reader@example.com", expiresAt = Math.floor(Date.now() / 1000) + 3600) => ({
  access_token: jwtFor({ sub: "user-1", email }), refresh_token: "refresh-1",
  expires_at: expiresAt, user: { id: "user-1", email }
});
const okHistory = () => jsonRes(serverRows);
const authOf = (i) => (callInits[i].headers && (callInits[i].headers.Authorization || callInits[i].headers.authorization)) || "";
const idxOf = re => calls.findIndex(u => re.test(u));

(async () => {

  /* ------------------------------------------------------------------ */
  console.log("\n-- boot with an empty list --");
  let app = boot({});
  ok(app.SAVED.length === 0, "no saved words", app.SAVED.length);
  ok(app.CATEGORIES.length === 0, "no categories");
  ok(app.state.net === null, "no lookup on boot");
  ok(calls.length === 0, "nothing is fetched on boot", calls);
  ok(/Look up a difficult English word/.test(D()), "welcome state shown");
  ok((D().match(/class="try" data-word="/g) || []).length === 4, "four example queries");
  for (const w of ["arduous", "procrastinate", "serendipity", "diligent"]) {
    ok(D().includes('data-word="' + w + '"'), "suggestion: " + w);
  }
  ok(/Nothing saved yet/.test(L()), "list explains that it is empty");
  ok(rows() === 0, "no rows", rows());
  ok(el("#chips").hidden === true, "chips hidden while empty");
  ok(el("#listHead").hidden === true, "list header hidden while empty");
  ok(el("#randBtn").hidden === true, "shuffle hidden while empty");
  ok(!/class="chip/.test(C()), "no chip markup while empty");

  /* ------------------------------------------------------------------ */
  console.log("\n-- a typed query is looked up online --");
  route({
    dict: () => dictRes("arduous", "adjective", "Needing great effort.", "An arduous climb."),
    mem: () => memRes("sulit")
  });
  type("a");
  ok(app.state.net === null, "a single letter runs no lookup");
  ok(/Look up a difficult English word/.test(D()), "welcome state kept for a single letter");

  type("arduous");
  ok(app.state.net && app.state.net.status === "loading", "skeleton while waiting", app.state.net && app.state.net.status);
  ok(/Looking up online/.test(D()), "loading card shown");
  ok(/class="body skel"/.test(D()), "skeleton markup rendered");
  ok(/arduous/.test(D()), "the query is echoed in the skeleton");
  ok(calls.length === 0, "the request waits for the typing pause", calls.length);
  ok(seam.location.hash === "#arduous", "the URL tracks the word", seam.location.hash);

  fireTimers();                               // the 550 ms pause
  ok(calls.length === 4, "one dictionary + three translator requests", calls);
  ok(/api\.dictionaryapi\.dev/.test(calls[0]) && /api\.mymemory\.translated\.net/.test(calls[1]), "the expected endpoints");
  ok(/translate\.googleapis\.com.*dt=t/.test(calls[2]) && /translate\.googleapis\.com.*dt=bd/.test(calls[3]),
     "Google Translate and Google Dictionary are asked alongside MyMemory", calls);
  await settle();
  ok(app.state.net.status === "ok", "lookup resolved", app.state.net.status);
  ok(/<p class="translation">sulit<\/p>/.test(D()), "translation rendered");
  ok(/class="example"/.test(D()) && /<mark>arduous<\/mark>/i.test(D()), "example with the headword marked");
  ok(/class="pill cat-adjective"/.test(D()), "category pill from the part of speech");
  ok(/Just looked up/.test(D()), "marked as just looked up");
  ok(/id="saveBtn"/.test(D()), "save action offered");
  ok(/Free Dictionary API/.test(D()) && /MyMemory/.test(D()), "sources cited on the card");
  ok(cacheStore().arduous && cacheStore().arduous.entry.tr === "sulit", "the result was cached", Object.keys(cacheStore()));

  /* ------------------------------------------------------------------ */
  console.log("\n-- the cache answers without a request --");
  type("");
  ok(app.state.net === null, "clearing the box drops the lookup");
  ok(/Look up a difficult English word/.test(D()), "welcome state returns");
  const before = calls.length;
  type("Arduous");
  ok(app.state.net.status === "ok", "cached word answers immediately", app.state.net.status);
  ok(/Cached/.test(D()), "marked as cached");
  ok(/sulit/.test(D()), "the cached translation is shown");
  ok(calls.length === before, "no new request for a cached word", calls.length - before);

  /* ------------------------------------------------------------------ */
  console.log("\n-- saving into My list --");
  el("#saveBtn")._ev.click();
  ok(app.SAVED.length === 1, "one saved word", app.SAVED.length);
  ok(app.isSaved("arduous") === true, "isSaved() reports it");
  ok(app.state.net === null, "the online state is cleared");
  ok(/id="unsaveBtn"/.test(D()) && /Remove/.test(D()), "the saved card offers Remove");
  ok(/Saved/.test(D()) && !/Just looked up/.test(D()), "the saved card is marked Saved");
  ok(rows() === 1 && L().includes('data-key="arduous"'), "a row joins the sidebar");
  ok(/class="chip/.test(C()) && C().includes('data-cat="Adjective"'), "a category chip appears");
  ok(C().includes('All <span class="n">1</span>'), "the All chip counts it");
  ok(el("#chips").hidden === false && el("#listHead").hidden === false && el("#randBtn").hidden === false, "the list UI is revealed");
  ok(el("#count").textContent === "1 saved", "count label", el("#count").textContent);
  ok(savedStore().length === 1 && savedStore()[0].tr === "sulit", "persisted under kataSulit.saved");
  ok(savedStore()[0].meanings.length === 1, "the meanings travel with the saved word");
  ok(seam.location.hash === "#arduous", "the deep link still points at the word");

  app.saveEntry(app.cacheGet("arduous"));
  ok(app.SAVED.length === 1, "saving the same word twice does not duplicate it", app.SAVED.length);
  app.removeSavedWord("not-saved-anywhere");
  ok(app.SAVED.length === 1, "removing an unknown word is harmless");

  /* ------------------------------------------------------------------ */
  console.log("\n-- a second word, then filtering --");
  route({
    dict: () => dictRes("procrastinate", "verb", "To put things off.", "He procrastinated until the last minute."),
    mem: () => memRes("menunda-nunda")
  });
  type("procrastinate");
  fireTimers();
  await settle();
  ok(app.state.net.status === "ok", "second lookup resolved");
  ok(/class="pill cat-verb"/.test(D()), "Verb category");
  el("#saveBtn")._ev.click();
  ok(app.SAVED.length === 2, "two saved words", app.SAVED.length);
  ok((C().match(/class="chip/g) || []).length === 3, "chips: All + Adjective + Verb");
  ok(rows() === 2, "two rows", rows());
  ok(el("#count").textContent === "2 saved", "count reads 2 saved", el("#count").textContent);

  el("#chips").querySelectorAll(".chip").find(c => c.dataset.cat === "Verb")._ev.click();
  ok(app.state.cat === "Verb", "the Verb chip is selected");
  ok(rows() === 1, "the list narrows to the verb", rows());
  ok(el("#count").textContent === "1 of 2 saved", "count reflects the filter", el("#count").textContent);
  ok(C().includes('class="chip on" data-cat="Verb"'), "the active chip is marked");

  el("#list").querySelectorAll(".row")[0]._ev.click();
  ok(app.state.net === null && app.state.selected === "procrastinate", "a row opens the saved word");
  ok(el("#q").value === "", "opening a saved word clears the search box");
  ok(/class="pill cat-verb"/.test(D()), "the saved card shows its category");
  ok(/menunda-nunda/.test(D()), "its translation");
  ok(/class="example"/.test(D()), "its example sentence");
  ok(seam.location.hash === "#procrastinate", "the deep link follows the selection");

  el("#chips").querySelectorAll(".chip").find(c => c.dataset.cat === "Adjective")._ev.click();
  ok(rows() === 1, "filter moved to Adjective");
  app.selectSaved("procrastinate");
  ok(app.state.cat === "all", "selecting a hidden saved word widens the filter");
  ok(rows() === 2, "both rows are back", rows());

  /* ------------------------------------------------------------------ */
  console.log("\n-- sorting --");
  ok(el("#sortLabel").textContent === "A–Z", "default order label", el("#sortLabel").textContent);
  ok(L().indexOf('data-key="arduous"') < L().indexOf('data-key="procrastinate"'), "A–Z order respected");
  el("#sortBtn")._ev.click();
  ok(el("#sortLabel").textContent === "Newest", "label flips to Newest", el("#sortLabel").textContent);
  ok(app.state.sort === "new", "state records the sort");
  el("#sortBtn")._ev.click();
  ok(app.state.sort === "az", "and back again");

  /* ------------------------------------------------------------------ */
  console.log("\n-- removing a saved word --");
  app.selectSaved("procrastinate");
  el("#unsaveBtn")._ev.click();
  ok(app.SAVED.length === 1, "one word left", app.SAVED.length);
  ok(app.isSaved("procrastinate") === false, "the removed word is gone");
  ok(rows() === 1, "one row left", rows());
  ok(!C().includes('data-cat="Verb"'), "its chip is gone");
  ok(/Look up a difficult English word/.test(D()), "the detail returns to the welcome state");
  ok(savedStore().length === 1, "that is what persisted");

  /* ------------------------------------------------------------------ */
  console.log("\n-- not found is not a network error --");
  route({ dict: dict404, mem: () => memRes("qzxqzx"), gtx: () => gtxRes("qzxqzx") });
  type("qzxqzx");
  fireTimers();
  await settle();
  ok(app.state.net.status === "notfound", "unknown word reads as not found", app.state.net.status);
  ok(/No entry for/.test(D()), "notice names the word");
  ok(/id="retryBtn"/.test(D()), "a retry is offered");
  ok(/href="https:\/\/www\.google\.com\/search\?q=qzxqzx\+meaning\+in\+bahasa&amp;ie=UTF-8"/.test(D()),
     "the not-found notice offers a Google search", D());
  ok(/target="_blank"/.test(D()) && /rel="noopener"/.test(D()), "that link opens in a new tab, safely");
  ok(/Search Google for “qzxqzx meaning in bahasa”/.test(D()), "and says what it will search for");
  ok(cacheStore().qzxqzx === undefined, "a miss is not cached");

  route({ dict: dict404, mem: () => memRes("ice cream"), gtx: () => gtxRes("ice cream") });
  type("ice cream");
  fireTimers();
  await settle();
  ok(app.state.net.status === "notfound", "a multi-word miss is not found too", app.state.net.status);
  ok(/href="https:\/\/www\.google\.com\/search\?q=ice\+cream\+meaning\+in\+bahasa&amp;ie=UTF-8"/.test(D()),
     "a multi-word Google search joins the words with +", D());
  ok(/Search Google for “ice cream meaning in bahasa”/.test(D()), "the label names the whole phrase");

  /* ------------------------------------------------------------------ */
  console.log("\n-- a dead network is a retry card --");
  route({
    dict: () => Promise.reject(new Error("boom")),
    mem: () => Promise.reject(new Error("boom")),
    gtx: () => Promise.reject(new Error("boom"))
  });
  type("meticulous");
  fireTimers();
  await settle();
  ok(app.state.net.status === "error", "transport failure reads as an error", app.state.net.status);
  ok(/Couldn(?:'|&#39;)t reach the dictionary/.test(D()), "error notice shown");
  ok(/id="retryBtn"/.test(D()), "retry offered for the error too");

  route({
    dict: () => dictRes("meticulous", "adjective", "Very careful and precise.", "She is meticulous about her notes."),
    mem: () => memRes("sangat teliti")
  });
  el("#retryBtn")._ev.click();
  await settle();
  ok(app.state.net.status === "ok", "retry succeeds", app.state.net.status);
  ok(/sangat teliti/.test(D()), "translation from the retry");

  /* ------------------------------------------------------------------ */
  console.log("\n-- offline --");
  seam.navigator.onLine = false;
  const offlineCalls = calls.length;
  type("diligent");
  ok(app.state.net.status === "loading", "skeleton appears before the offline check");
  fireTimers();
  ok(app.state.net.status === "offline", "offline notice instead of a request", app.state.net.status);
  ok(/You(?:'|&#39;)re offline/.test(D()), "offline copy shown");
  ok(calls.length === offlineCalls, "no request attempted offline", calls.length - offlineCalls);

  seam.navigator.onLine = true;
  route({
    dict: () => dictRes("diligent", "adjective", "Showing care in work.", "A diligent worker."),
    mem: () => memRes("rajin")
  });
  windowListeners.online();
  await settle();
  ok(app.state.net.status === "ok", "coming back online retries automatically", app.state.net.status);
  ok(/rajin/.test(D()), "the word resolves");

  /* ------------------------------------------------------------------ */
  console.log("\n-- translator fallback --");
  route({
    dict: () => dictRes("auspicious", "adjective", "Showing signs of success.", "An auspicious day."),
    mem: () => memRes("PLEASE SELECT TWO DISTINCT LANGUAGES"),
    gtx: () => gtxRes("menguntungkan")
  });
  type("auspicious");
  fireTimers();
  await settle();
  ok(app.state.net.status === "ok", "lookup still succeeds");
  ok(/menguntungkan/.test(D()), "the fallback translation is shown");
  const via = app.cacheGet("auspicious");
  ok(via && via.trVia === "Google Translate", "the translator used is recorded", via && via.trVia);

  route({
    dict: () => dictRes("buckle up", "verb", "To fasten a seat belt.", "Buckle up before we start."),
    mem: () => memRes("buckle up"),                  // an echo is not a translation
    gtx: () => gtxRes("kenakan sabuk pengaman")
  });
  type("buckle up");
  fireTimers();
  await settle();
  ok(app.state.net.status === "ok", "multi-word lookup resolved", app.state.net.status);
  ok(/kenakan sabuk pengaman/.test(D()), "an echoed translation falls through to the next source");
  ok(/class="pill cat-verb"/.test(D()), "the phrase is categorised by its part of speech");

  /* ------------------------------------------------------------------ */
  console.log("\n-- translation quality across sources --");
  route({
    dict: () => dictRes("internet", "noun", "The global computer network.", "Do you have internet at your place?"),
    mem: () => memRes("Lembur"),
    gtx: () => gtxRes("Internet"),
    gdict: () => gdictRes([["noun", ["Internet"]]])
  });
  type("internet");
  fireTimers();
  await settle();
  ok(app.state.net.status === "ok", "internet still resolves", app.state.net.status);
  ok(app.state.net.entry.tr === "", "a lone MyMemory answer is rejected when Google only echoes", app.state.net.entry.tr);
  ok(/No Indonesian translation found/.test(D()) && /q=internet\+meaning\+in\+bahasa/.test(D()),
     "the card offers the Google search instead of a wrong translation", D());

  route({
    dict: () => dictRes("facade", "noun", "The face of a building.", ""),
    mem: () => memRes("bangunannya."),
    gtx: () => gtxRes("fasad"),
    gdict: () => gdictRes([["noun", ["muka bangunan", "fasad"]]])
  });
  type("facade");
  fireTimers();
  await settle();
  ok(app.state.net.entry.tr === "muka bangunan", "the dictionary gloss matching the part of speech wins", app.state.net.entry.tr);
  ok(app.state.net.entry.trVia === "Google Dictionary", "the winning source is recorded", app.state.net.entry.trVia);

  route({
    dict: () => dictRes("startup", "noun", "A new company designed for rapid growth.", ""),
    mem: () => memRes("Awalan"),
    gtx: () => gtxRes("rintisan"),
    gdict: () => gdictRes([["verb", ["memulai", "memulakan"]]])
  });
  type("startup");
  fireTimers();
  await settle();
  ok(app.state.net.entry.tr === "rintisan", "Google beats a wrong MyMemory gloss when the dictionary's part of speech does not match", app.state.net.entry.tr);
  ok(app.state.net.entry.trVia === "Google Translate", "and Google Translate is recorded", app.state.net.entry.trVia);

  route({
    dict: () => dictRes("ugh", "interjection", "Used to express disgust.", "Ugh! The bread has gone moldy."),
    mem: () => memRes("ugh"),
    gtx: () => gtxRes("ya"),
    gdict: () => gdictRes([["interjection", ["Eh!", "Hih!", "Idih!"]]])
  });
  type("ugh");
  fireTimers();
  await settle();
  ok(app.state.net.entry.tr === "Eh!", "the interjection gloss wins over a literal 'ya'", app.state.net.entry.tr);
  ok(app.state.net.entry.trVia === "Google Dictionary", "Google Dictionary is recorded for that answer", app.state.net.entry.trVia);

  route({
    dict: () => dictRes("serendipity", "noun", "An unplanned fortunate discovery.", ""),
    mem: () => memRes("kebetulan yang indah"),
    gtx: () => gtxRes("keberuntungan")
  });
  type("serendipity");
  fireTimers();
  await settle();
  ok(app.state.net.entry.tr === "kebetulan yang indah",
     "a descriptive MyMemory gloss for a single word is still accepted", app.state.net.entry.tr);
  ok(app.state.net.entry.trVia === "MyMemory", "and attributed to MyMemory", app.state.net.entry.trVia);

  /* ------------------------------------------------------------------ */
  console.log("\n-- a word with no translation at all --");
  route({
    dict: () => dictRes("abundant", "adjective", "Fully sufficient; found in copious supply.",
      "With their magical words they bring forth the abundant images of creation."),
    mem: () => memRes("abundant"),                   // an echo is not a translation
    gtx: () => gtxRes("abundant")                    // and neither is the second echo
  });
  type("abundant");
  fireTimers();
  await settle();
  ok(app.state.net.status === "ok", "the lookup still resolves", app.state.net.status);
  ok(app.state.net.entry.tr === "", "with no translation on the entry", app.state.net.entry.tr);
  ok(/class="translation none"/.test(D()), "the card says the translation is missing");
  const link = D().slice(D().indexOf('class="fallback"'), D().indexOf('class="fallback"') + 600);
  ok(/href="https:\/\/www\.google\.com\/search\?q=abundant\+meaning\+in\+bahasa&amp;ie=UTF-8"/.test(link),
     "a Google search for the word is offered", link);
  ok(/target="_blank"/.test(link) && /rel="noopener"/.test(link), "the link opens in a new tab, safely");
  ok(/Search Google for “abundant meaning in bahasa”/.test(link), "and says what it will search for", link);
  ok(app.googleMeaningUrl("buckle up") === "https://www.google.com/search?q=buckle+up+meaning+in+bahasa&ie=UTF-8",
     "a phrase is joined with +", app.googleMeaningUrl("buckle up"));
  ok(app.googleMeaningUrl("") === "", "an empty word makes no link");
  route({
    dict: () => dictRes("serene", "adjective", "Calm and peaceful.", "A serene morning."),
    mem: () => memRes("tenang")
  });
  type("serene");
  fireTimers();
  await settle();
  ok(/<p class="translation">tenang<\/p>/.test(D()), "a translated word still renders its translation");
  ok(!/gsearch/.test(D()) && !/class="fallback"/.test(D()), "and offers no Google link");

  /* ------------------------------------------------------------------ */
  console.log("\n-- debounce --");
  route({
    dict: () => dictRes("plausible", "adjective", "Seeming reasonable.", "A plausible excuse."),
    mem: () => memRes("masuk akal")
  });
  const beforeDebounce = calls.length;
  type("plau");
  type("plaus");
  type("plausible");
  ok(calls.length === beforeDebounce, "no request while typing continues", calls.length - beforeDebounce);
  fireTimers();
  await settle();
  ok(calls.length === beforeDebounce + 4, "only the last query was requested", calls.length - beforeDebounce);
  ok(/plausible/.test(calls[beforeDebounce]), "the newest query", calls[beforeDebounce]);
  ok(app.state.net.status === "ok", "and it resolved");

  /* ------------------------------------------------------------------ */
  console.log("\n-- keyboard --");
  press("Escape");
  ok(el("#q").value === "", "Esc empties the box");
  ok(app.state.net === null, "Esc drops the lookup");
  ok(/Look up a difficult English word/.test(D()), "Esc restores the welcome state");
  ok(seam.location.hash === "", "Esc clears the deep link", seam.location.hash);

  el("#q")._focused = false;
  documentListeners.keydown({ key: "/", target: { tagName: "DIV" }, preventDefault() {} });
  ok(el("#q")._focused === true, "/ focuses the search box");

  route({ dict: () => dictRes("auspicious", "adjective", "Showing signs of success.", "An auspicious day.") });
  el("#q").value = "auspicious";
  press("Enter");
  ok(app.state.net.status === "ok", "Enter answers at once from the cache", app.state.net.status);
  ok(calls.length === beforeDebounce + 4, "Enter on a cached word makes no request", calls.length);

  /* ------------------------------------------------------------------ */
  console.log("\n-- html escaping --");
  route({
    dict: () => jsonRes([{
      word: "evil",
      meanings: [{
        partOfSpeech: "noun",
        definitions: [
          { definition: "A <b>bold</b> & 'quoted' definition", example: "He said <img src=x onerror=alert(1)>" }
        ],
        synonyms: ["<b>bad</b>"]
      }]
    }]),
    mem: () => memRes("jahat & <buruk>")
  });
  type("evil");
  fireTimers();
  await settle();
  ok(app.state.net.status === "ok", "the hostile entry still renders");
  ok(!/<script/i.test(D()), "no script tag survives");
  ok(D().includes("&lt;b&gt;bold&lt;/b&gt;"), "the definition is escaped");
  ok(/&lt;img src=x onerror=alert\(1\)&gt;/.test(D()), "the example is escaped");
  ok(/jahat &amp; &lt;buruk&gt;/.test(D()), "the translation is escaped");
  ok(/&lt;b&gt;bad&lt;\/b&gt;/.test(D()), "the synonyms are escaped");

  el("#saveBtn")._ev.click();
  ok(L().includes("&lt;buruk&gt;"), "the sidebar escapes too");
  ok(!/<img/i.test(L()), "no markup leaks into the list");

  /* ------------------------------------------------------------------ */
  console.log("\n-- copy --");
  el("#copyBtn")._ev.click();
  await settle();
  ok(/Copied/.test(el("#copyBtn").innerHTML), "copy confirms", el("#copyBtn").innerHTML);
  fireTimers();
  ok(!/Copied/.test(el("#copyBtn").innerHTML), "the label resets");

  /* ------------------------------------------------------------------ */
  console.log("\n-- a corrupted store does not break boot --");
  app = boot({ "kataSulit.saved": "{not json" });
  ok(app.SAVED.length === 0, "garbage storage is ignored", app.SAVED.length);
  ok(/Nothing saved yet/.test(L()), "the app still boots to the welcome list");

  app = boot({ "kataSulit.saved": "null" });
  ok(app.SAVED.length === 0, "a null store is ignored too");

  /* ------------------------------------------------------------------ */
  console.log("\n-- reload with saved words --");
  app = boot({
    "kataSulit.saved": [
      { key: "arduous", head: "Arduous", cat: "Adjective", tr: "sulit", ex: "An arduous climb.", def: "Needing effort.", added: "2026-08-02" },
      { key: "procrastinate", head: "procrastinate", cat: "Verb", tr: "menunda", ex: "", def: "To delay.", added: "2026-06-17" }
    ]
  });
  ok(app.SAVED.length === 2, "both saved words restored", app.SAVED.length);
  ok(rows() === 2, "two rows rendered at boot", rows());
  ok(el("#chips").hidden === false && el("#listHead").hidden === false, "the list UI is visible");
  ok(el("#randBtn").hidden === false, "shuffle available");
  ok(el("#count").textContent === "2 saved", "count label", el("#count").textContent);
  ok(C().includes('data-cat="Adjective"') && C().includes('data-cat="Verb"'), "both category chips exist");
  ok(calls.length === 0, "no network needed to show My list");
  ok(L().indexOf('data-key="arduous"') < L().indexOf('data-key="procrastinate"'), "A–Z by default");

  el("#sortBtn")._ev.click();
  ok(L().indexOf('data-key="arduous"') < L().indexOf('data-key="procrastinate"'), "newest first (August before June)");

  el("#list").querySelectorAll(".row")[0]._ev.click();
  ok(app.state.selected === "arduous" && app.state.net === null, "a row opens the saved word");
  ok(/sulit/.test(D()), "its saved translation is shown");
  ok(/class="example"/.test(D()), "its saved example is shown");
  ok(/id="unsaveBtn"/.test(D()), "and it can be removed");
  ok(calls.length === 0, "reading a saved word needs no network");

  el("#randBtn")._ev.click();
  ok(app.state.selected === "arduous" || app.state.selected === "procrastinate", "shuffle opens one of the saved words", app.state.selected);

  /* ------------------------------------------------------------------ */
  console.log("\n-- deep links --");
  app = boot({
    __hash: "#arduous",
    "kataSulit.cache.v2": {
      arduous: { ts: 1, entry: { key: "arduous", head: "arduous", cat: "Adjective", tr: "sulit", ex: "An arduous climb.", def: "", meanings: [], phonetic: "" } }
    }
  });
  ok(app.state.net && app.state.net.status === "ok", "a #word in the URL is opened at boot", app.state.net && app.state.net.status);
  ok(app.state.net.cached === true, "served from the cache");
  ok(/sulit/.test(D()), "the card is rendered");
  ok(calls.length === 0, "no request needed");

  app = boot({
    __hash: "#plausible",
    "kataSulit.cache.v2": { plausible: { ts: 1, entry: { key: "plausible", head: "plausible", cat: "Adjective", tr: "masuk akal", ex: "", def: "", meanings: [], phonetic: "" } } }
  });
  ok(app.state.net.status === "ok", "an unknown hash with a cache entry opens");

  app = boot({});
  ok(app.state.net === null && /Look up a difficult English word/.test(D()), "no hash → welcome state");
  route({ dict: () => dictRes("arduous", "adjective", "Needing effort.", "An arduous climb."), mem: () => memRes("sulit") });
  seam.location.hash = "#arduous";
  windowListeners.hashchange();
  ok(app.state.net.status === "loading", "an external hash change starts a lookup", app.state.net.status);
  ok(el("#q").value === "arduous", "the box follows the URL");
  fireTimers();
  await settle();
  ok(app.state.net.status === "ok", "and it resolves");
  seam.location.hash = "";
  windowListeners.hashchange();
  ok(app.state.net === null && el("#q").value === "", "clearing the hash clears the search");
  ok(/Look up a difficult English word/.test(D()), "back to the welcome state");

  /* ------------------------------------------------------------------ */
  console.log("\n-- suggestions start a lookup --");
  app = boot({});
  route({ dict: () => dictRes("procrastinate", "verb", "To put things off.", "He delayed."), mem: () => memRes("menunda") });
  const tries = el("#detail").querySelectorAll(".try");
  ok(tries.length === 4, "the examples are clickable", tries.length);
  tries.find(t => t.dataset.word === "procrastinate")._ev.click();
  ok(el("#q").value === "procrastinate", "a suggestion fills the box");
  ok(app.state.net.status === "loading", "and starts the lookup straight away", app.state.net.status);
  fireTimers();
  await settle();
  ok(app.state.net.status === "ok", "the suggestion resolves");
  ok(app.state.net.entry.tr === "menunda", "with its translation", app.state.net.entry.tr);

  /* ------------------------------------------------------------------ */
  console.log("\n-- the lookup cache is bounded --");
  app = boot({});
  for (let i = 0; i < 402; i++) {
    app.cachePut("w" + i, { key: "w" + i, head: "w" + i, cat: "Noun", tr: "", ex: "", def: "", meanings: [] });
  }
  const store = cacheStore();
  ok(Object.keys(store).length === 400, "the cache holds 400 entries", Object.keys(store).length);
  ok(!store.w0 && !store.w1, "the oldest entries are evicted");
  ok(!!store.w401, "the newest entry is kept");

  /* ================================================================== */
  console.log("\n-- an empty override keeps accounts out of the way --");
  app = boot({});
  ok(app.cloudCfg() === null, "cloudCfg() is null when the override is empty");
  ok(el("#authBtn").hidden === true && el("#signOutBtn").hidden === true && el("#whoami").hidden === true,
     "no account UI appears without a project");
  ok(el("#xlsxBtn").hidden === true, "and no Excel button");

  console.log("\n-- cloud configured, signed out --");
  app = boot({ __cloud: CLOUD });
  ok(app.SESSION === null, "no session on a fresh device");
  ok(app.cloudCfg() && app.cloudCfg().url === CLOUD.url && app.cloudCfg().key === CLOUD.key, "the config is read from window.KATA_SULIT_CLOUD");
  ok(el("#authBtn").hidden === false, "Sign in button appears when a project is configured");
  ok(el("#signOutBtn").hidden === true, "Sign out stays hidden");
  ok(el("#whoami").hidden === true, "no account name shown");
  ok(el("#authModal").hidden === true, "account dialog starts closed");
  ok(el("#xlsxBtn").hidden === true, "no Excel download in the local list");
  ok(calls.length === 0, "still nothing fetched on boot", calls);
  ok(calls.length === 0 && /Nothing saved yet/.test(L()) && /Words you save stay in this browser/.test(D()), "My list copy unchanged");

  /* ------------------------------------------------------------------ */
  console.log("\n-- the sign-in dialog --");
  el("#authBtn")._ev.click();
  ok(app.AUTH_MODE === "in" && el("#authModal").hidden === false, "the dialog opens");
  ok(el("#authTitle").textContent === "Sign in" && el("#authSubmit").textContent === "Sign in", "sign-in copy");
  ok(el("#authTabs").hidden === false && el("#tabIn").classList.contains("on") && !el("#tabUp").classList.contains("on"), "Sign in tab active");
  ok(el("#passRow").hidden === false && el("#pass2Row").hidden === true, "one password field");
  ok(el("#forgotBtn").hidden === false && el("#backBtn").hidden === true, "forgot-password link shown");
  ok(el("#authPass").getAttribute("autocomplete") === "current-password", "password-manager hint");
  ok(el("#authEmail")._focused === true, "email field focused");
  documentListeners.keydown({ key: "Escape", target: { tagName: "INPUT" } });
  ok(app.AUTH_MODE === "" && el("#authModal").hidden === true, "Esc closes the dialog");
  el("#authBtn")._ev.click();
  el("#q")._focused = false;
  documentListeners.keydown({ key: "/", target: { tagName: "DIV" }, preventDefault() {} });
  ok(!el("#q")._focused, "the search shortcut pauses while the dialog is open");
  el("#authClose")._ev.click();
  ok(el("#authModal").hidden === true && app.AUTH_MODE === "", "the close button closes it");
  el("#authBtn")._ev.click();
  el("#authModal")._ev.click({ target: el("#authModal") });
  ok(el("#authModal").hidden === true, "a click on the backdrop closes it");

  el("#authBtn")._ev.click();
  el("#authEmail").value = "nope"; el("#authPass").value = "secret1";
  el("#authForm")._ev.submit({ preventDefault() {} });
  await settle();
  ok(el("#authMsg").textContent === "Enter a valid email address." && el("#authMsg").className === "form-msg err", "bad email → inline error", el("#authMsg").textContent);
  ok(calls.length === 0, "no request with a malformed address");
  el("#authEmail").value = "reader@example.com"; el("#authPass").value = "";
  el("#authForm")._ev.submit({ preventDefault() {} });
  await settle();
  ok(el("#authMsg").textContent === "Enter your password.", "missing password → inline error", el("#authMsg").textContent);
  ok(app.SESSION === null && el("#authModal").hidden === false, "still signed out, dialog open");

  route({ cloud: (url) => /\/auth\/v1\/token\?grant_type=password$/.test(url)
    ? jsonRes({ error_code: "invalid_credentials", msg: "Invalid login credentials" }, 400)
    : Promise.reject(new Error("unexpected " + url)) });
  el("#authPass").value = "wrong-pass";
  el("#authForm")._ev.submit({ preventDefault() {} });
  await settle();
  ok(el("#authMsg").textContent === "That email and password don't match an account." && / err$/.test(el("#authMsg").className),
     "server error is translated into plain words", el("#authMsg").textContent);
  ok(calls.length === 1 && /\/auth\/v1\/token\?grant_type=password$/.test(calls[0]), "one password-grant request", calls);
  ok(callInits[0].method === "POST" && callInits[0].headers.apikey === CLOUD.key && !callInits[0].headers.Authorization,
     "anon key sent, no bearer for a sign-in");
  ok(bodyOf(0).email === "reader@example.com" && bodyOf(0).password === "wrong-pass", "credentials sent in the body");
  ok(el("#authSubmit").disabled === false && app.AUTH_BUSY === false, "the form is usable again after an error");

  /* ------------------------------------------------------------------ */
  console.log("\n-- signing in loads the account history --");
  route({ cloud: (url) => {
    if (/\/auth\/v1\/token\?grant_type=password$/.test(url)) return tokenRes("reader@example.com");
    if (/\/rest\/v1\/history\?select=/.test(url)) return okHistory();
    return Promise.reject(new Error("unexpected " + url));
  } });
  el("#authPass").value = "secret1";
  el("#authForm")._ev.submit({ preventDefault() {} });
  await settle();
  ok(app.SESSION && app.SESSION.user.email === "reader@example.com" && app.SESSION.user.id === "user-1", "session stored", app.SESSION && app.SESSION.user);
  ok(JSON.parse(seam.localStorage._d["kataSulit.session"]).refresh_token === "refresh-1", "session persisted under kataSulit.session");
  ok(el("#authModal").hidden === true && app.AUTH_MODE === "", "dialog closes on success");
  ok(/^Signed in as reader@example\.com\.$/.test(el("#toast").textContent), "toast confirms the sign-in", el("#toast").textContent);
  ok(el("#authBtn").hidden === true && el("#signOutBtn").hidden === false, "top bar switches to Sign out");
  ok(el("#whoami").hidden === false && el("#whoami").textContent === "reader@example.com", "the account email is shown", el("#whoami").textContent);
  ok(el("#whoami").title === "Signed in as reader@example.com", "with a tooltip");
  ok(app.LIST_MODE === "history" && app.ROWS === app.HISTORY, "the sidebar lists the account history now");
  ok(rows() === 2, "two history rows rendered", rows());
  ok(el("#listHead").hidden === false && el("#xlsxBtn").hidden === false, "list header + Excel button appear");
  ok(el("#count").textContent === "2 in history", "count says history", el("#count").textContent);
  ok((C().match(/class="chip/g) || []).length === 3, "All + Adjective + Noun chips");
  const hGet = idxOf(/\/rest\/v1\/history\?select=/);
  ok(hGet >= 0, "history fetched from PostgREST", calls);
  ok(hGet >= 0 && /select=word,head,category,translation,example,definition,phonetic,translator,times,first_seen,last_seen/.test(calls[hGet]), "columns chosen explicitly");
  ok(hGet >= 0 && /order=last_seen\.desc,word\.asc&limit=1000&offset=0/.test(calls[hGet]), "newest lookup first, bounded page size");
  ok(hGet >= 0 && authOf(hGet) === "Bearer " + app.SESSION.access_token && callInits[hGet].headers.apikey === CLOUD.key, "request carries the bearer token + anon key");
  ok(L().indexOf('data-key="serendipity"') < L().indexOf('data-key="arduous"'), "newest lookup listed first");
  ok(/Every word you look up is kept in your history/.test(D()), "welcome copy mentions the history");
  ok(!/Nothing saved yet/.test(L()), "the local-list copy is gone");
  ok(el("#list").querySelectorAll(".row")[0]._ev.click !== undefined, "rows are clickable");

  el("#list").querySelectorAll(".row")[0]._ev.click();
  ok(app.state.selected === "serendipity" && app.state.net === null, "clicking a row opens it");
  const badge1 = 'class="badge">In history · last ' + app.fmtStamp(serverRows[0].last_seen) + "<";
  ok(D().includes(badge1), "history badge with the last lookup time", app.fmtStamp(serverRows[0].last_seen));
  ok(/Pure <mark>serendipity<\/mark>\./.test(D()), "translation + example shown", D().slice(0, 600));
  ok(/id="unsaveBtn"/.test(D()) && /Remove from history/.test(D()), "offers Remove from history");
  ok(!/id="saveBtn"/.test(D()), "no 'save to My list' button while signed in");

  /* ------------------------------------------------------------------ */
  console.log("\n-- a lookup while signed in goes into the history --");
  route({
    dict: () => dictRes("serendipity", "noun", "The occurrence of happy events by chance.", "Finding it was pure serendipity."),
    mem: () => memRes("kebetulan yang indah"),
    cloud: (url) => {
      if (/\/rest\/v1\/rpc\/record_lookup$/.test(url)) return jsonRes(null, 204);
      if (/\/rest\/v1\/history\?select=/.test(url)) return okHistory();
      return Promise.reject(new Error("unexpected " + url));
    }
  });
  type("");
  type("serendipity");
  fireTimers();
  await settle();
  ok(app.state.net && app.state.net.status === "ok", "the lookup resolved", app.state.net && app.state.net.status);
  ok(/Just looked up/.test(D()), "it shows as a live lookup");
  const rpcAt = idxOf(/\/rpc\/record_lookup$/);
  ok(rpcAt >= 0, "the lookup was reported to the database", calls);
  ok(rpcAt >= 0 && callInits[rpcAt].method === "POST" && authOf(rpcAt) === "Bearer " + app.SESSION.access_token, "RPC called as the signed-in user");
  ok(rpcAt >= 0 && bodyOf(rpcAt).p_word === "serendipity" && bodyOf(rpcAt).p_head === "serendipity", "p_word / p_head sent", rpcAt >= 0 && bodyOf(rpcAt));
  ok(rpcAt >= 0 && bodyOf(rpcAt).p_category === "Noun" && bodyOf(rpcAt).p_translation === "kebetulan yang indah", "category + translation sent");
  ok(rpcAt >= 0 && bodyOf(rpcAt).p_example === "Finding it was pure serendipity." && bodyOf(rpcAt).p_definition === "The occurrence of happy events by chance.", "example + definition sent");
  ok(rpcAt >= 0 && bodyOf(rpcAt).p_phonetic === "" && bodyOf(rpcAt).p_translator === "MyMemory", "phonetic + translator sent");
  ok(rpcAt >= 0 && bodyOf(rpcAt).p_times === 1, "one lookup counted");
  ok(app.HISTORY.find(r => r.key === "serendipity").times === 3, "the local row already counts it (2 + 1)", app.HISTORY.find(r => r.key === "serendipity").times);
  ok(JSON.parse(seam.localStorage._d["kataSulit.outbox"] || "[]").length === 0, "the outbox is empty again once the server has it");
  ok(rows() === 2 && el("#count").textContent === "2 in history", "the sidebar still lists two words");
  ok(/id="unsaveBtn"/.test(D()) && /Remove from history/.test(D()), "the live card offers Remove from history");

  /* ------------------------------------------------------------------ */
  console.log("\n-- removing a word from the history --");
  route({ cloud: (url, init) => {
    if (init && init.method === "DELETE" && /\/rest\/v1\/history\?word=eq\.arduous$/.test(url)) return jsonRes(null, 204);
    if (/\/rest\/v1\/history\?select=/.test(url)) return okHistory();
    return Promise.reject(new Error("unexpected " + url));
  } });
  el("#list").querySelectorAll(".row").find(r => r.dataset.key === "arduous")._ev.click();
  ok(app.state.selected === "arduous" && /Remove from history/.test(D()), "arduous opened from the history");
  el("#unsaveBtn")._ev.click();
  ok(app.HISTORY.length === 1 && app.HISTORY[0].key === "serendipity", "the row disappears at once", app.HISTORY.map(r => r.key));
  ok(rows() === 1 && el("#count").textContent === "1 in history", "the sidebar follows immediately", el("#count").textContent);
  ok(app.state.selected === null && !/Remove from history/.test(D()), "the detail leaves the removed word");
  await settle();
  const delAt = idxOf(/\/rest\/v1\/history\?word=eq\.arduous$/);
  ok(delAt >= 0 && callInits[delAt].method === "DELETE" && authOf(delAt) === "Bearer " + app.SESSION.access_token, "DELETE sent for that word", delAt >= 0 && calls[delAt]);
  ok(app.HISTORY.length === 1, "the server confirmed; nothing came back");
  ok(app.SAVED.length === 0 && app.LIST_MODE === "history", "My list is untouched, the sidebar is still the history");

  route({ cloud: (url, init) => {
    if (init && init.method === "DELETE") return jsonRes({ message: "boom" }, 500);
    return Promise.reject(new Error("unexpected " + url));
  } });
  el("#list").querySelectorAll(".row")[0]._ev.click();
  ok(app.state.selected === "serendipity", "the remaining row is selected");
  el("#unsaveBtn")._ev.click();
  await settle();
  ok(app.HISTORY.length === 1 && app.HISTORY[0].key === "serendipity", "a failed delete puts the row back", app.HISTORY.map(r => r.key));
  ok(rows() === 1 && el("#count").textContent === "1 in history", "and the sidebar restores", el("#count").textContent);
  ok(el("#toast").textContent === "Couldn't remove that word — try again.", "the failure is reported", el("#toast").textContent);

  /* ------------------------------------------------------------------ */
  console.log("\n-- download the whole history as an Excel file --");
  route({ cloud: (url) => {
    if (/\/rest\/v1\/history\?select=/.test(url)) return okHistory();
    return Promise.reject(new Error("unexpected " + url));
  } });
  const protoCreate = URL.createObjectURL, protoRevoke = URL.revokeObjectURL;
  let captured = null, revoked = null;
  URL.createObjectURL = (b) => { captured = b; return "blob:captured"; };
  URL.revokeObjectURL = (u) => { revoked = u; };
  const beforeDl = calls.length;
  let todayIso = "";
  try {
    el("#xlsxBtn")._ev.click();
    await settle();
    ok(calls.slice(beforeDl).some(u => /\/rest\/v1\/history\?select=/.test(u)), "fresh history pulled before export");
    ok(captured && captured.type === "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "a real .xlsx MIME type is attached", captured && captured.type);
    const xbytes = captured ? Buffer.from(await captured.arrayBuffer()) : Buffer.alloc(0);
    ok(xbytes.length > 1500 && xbytes.readUInt32LE(0) === 0x04034b50, "the blob starts with a local ZIP header", [xbytes.length, xbytes.length >= 4 ? xbytes.readUInt32LE(0).toString(16) : ""]);
    const asText = xbytes.toString("utf8");
    ok(asText.includes("[Content_Types].xml") && asText.includes("xl/worksheets/sheet1.xml") && asText.includes("xl/workbook.xml"), "all workbook parts are inside the blob");
    ok(asText.includes(">serendipity<") && asText.includes(">arduous<"), "both words are inside the workbook");
    ok(asText.includes("kebetulan yang indah") && asText.includes(">sulit<"), "translations included");
    ok(asText.includes("Indonesian translation") && asText.includes("Example sentence") && asText.includes("Times looked up"), "header row present");
    ok(asText.includes("<v>2</v>") && asText.includes("<v>1</v>"), "times looked up written as numbers");
    ok(/<autoFilter ref="A1:I3"\/>/.test(asText), "filter covers header + two rows");
    ok(callInits[beforeDl] && (callInits[beforeDl].method || "GET") === "GET" && /\/rest\/v1\/history\?select=/.test(calls[beforeDl] || ""), "the export reads the history with a plain GET");
    todayIso = new Date().toISOString().slice(0, 10);
    ok(el("#toast").textContent === "Saved 2 words to kata-sulit-history-" + todayIso + ".xlsx.", "toast names the file", el("#toast").textContent);
    fireTimers();                    // the revoke happens on a 4 s timer, still patched here
  } finally {
    URL.createObjectURL = protoCreate; URL.revokeObjectURL = protoRevoke;
  }
  ok(revoked === "blob:captured", "the object URL is released afterwards", revoked);

  /* ------------------------------------------------------------------ */
  console.log("\n-- signing out --");
  route({ cloud: (url) => /\/auth\/v1\/logout$/.test(url) ? jsonRes(null, 204) : Promise.reject(new Error("unexpected " + url)) });
  const oldToken = app.SESSION.access_token;
  el("#signOutBtn")._ev.click();
  ok(app.SESSION === null, "session cleared at once");
  ok(el("#signOutBtn").hidden === true && el("#authBtn").hidden === false && el("#whoami").hidden === true, "top bar returns to Sign in");
  await settle();
  ok(app.LIST_MODE === "saved" && app.ROWS === app.SAVED, "the sidebar is the local My list again");
  ok(/Nothing saved yet/.test(L()), "the local list is empty again");
  ok(el("#xlsxBtn").hidden === true && el("#listHead").hidden === true, "no history UI without a session");
  ok(/Words you save stay in this browser/.test(D()), "welcome copy back to local-only");
  const outAt = idxOf(/\/auth\/v1\/logout$/);
  ok(outAt >= 0 && callInits[outAt].method === "POST" && authOf(outAt) === "Bearer " + oldToken, "logout called with the old token", outAt >= 0 && calls[outAt]);
  ok(callInits[outAt] && callInits[outAt].headers.apikey === CLOUD.key, "with the anon key");
  ok(JSON.parse(seam.localStorage._d["kataSulit.session"]) === null, "no session token left in storage");
  ok(/Signed out\. Your history stays in your account\./.test(el("#toast").textContent), "toast says the history is safe", el("#toast").textContent);

  /* ------------------------------------------------------------------ */
  console.log("\n-- creating an account --");
  app = boot({ __cloud: CLOUD });
  el("#authBtn")._ev.click();
  el("#tabUp")._ev.click();
  ok(app.AUTH_MODE === "up" && el("#authTitle").textContent === "Create an account" && el("#authSubmit").textContent === "Create account", "sign-up mode copy");
  ok(el("#authTabs").hidden === false && el("#tabUp").classList.contains("on") && !el("#tabIn").classList.contains("on"), "tab switches");
  ok(el("#passRow").hidden === false && el("#pass2Row").hidden === true, "one password field");
  ok(el("#forgotBtn").hidden === true && el("#backBtn").hidden === true, "no forgot link when signing up");
  ok(el("#authPass").getAttribute("autocomplete") === "new-password", "new-password hint");
  el("#authEmail").value = "new@example.com"; el("#authPass").value = "abc";
  el("#authForm")._ev.submit({ preventDefault() {} });
  await settle();
  ok(el("#authMsg").textContent === "Use a password with at least 6 characters." && / err$/.test(el("#authMsg").className), "short password refused locally", el("#authMsg").textContent);
  ok(calls.length === 0, "no request for a too-short password");

  route({ cloud: (url) => /\/auth\/v1\/signup\?redirect_to=/.test(url)
    ? jsonRes({ id: "user-2", email: "new@example.com", identities: [{ id: "ident-1" }], created_at: "2026-12-16T00:00:00Z" })
    : Promise.reject(new Error("unexpected " + url)) });
  el("#authPass").value = "secret1";
  el("#authForm")._ev.submit({ preventDefault() {} });
  await settle();
  ok(calls.length === 1 && /\/auth\/v1\/signup\?redirect_to=file%3A%2F%2F%2Fapp%2Findex\.html$/.test(calls[0]), "signup called with a redirect back to this page", calls[0]);
  ok(bodyOf(0).email === "new@example.com" && bodyOf(0).password === "secret1" && callInits[0].method === "POST", "email + password sent");
  ok(app.SESSION === null && seam.localStorage._d["kataSulit.session"] === undefined, "no session until the email link is opened");
  ok(app.AUTH_MODE === "in" && /^Almost there: open the confirmation link we emailed to new@example\.com, then sign in\.$/.test(el("#authMsg").textContent),
     "dialog asks to confirm the email", el("#authMsg").textContent);
  ok(el("#authMsg").className === "form-msg ok", "shown as an informational message", el("#authMsg").className);
  ok(el("#authPass").value === "" && el("#authEmail").value === "new@example.com", "password cleared, email kept for signing in");

  el("#tabUp")._ev.click();
  el("#authEmail").value = "taken@example.com"; el("#authPass").value = "secret1";
  route({ cloud: () => jsonRes({ code: 422, error_code: "user_already_exists", msg: "User already registered" }, 422) });
  el("#authForm")._ev.submit({ preventDefault() {} });
  await settle();
  ok(el("#authMsg").textContent === "That email already has an account — sign in instead." && / err$/.test(el("#authMsg").className), "existing account explained", el("#authMsg").textContent);
  ok(app.SESSION === null && app.AUTH_MODE === "up", "dialog stays on sign-up");

  route({ cloud: (url) => /\/auth\/v1\/signup\?redirect_to=/.test(url)
    ? tokenRes("instant@example.com")
    : /\/rest\/v1\/history\?select=/.test(url) ? jsonRes([]) : Promise.reject(new Error("unexpected " + url)) });
  el("#authEmail").value = "instant@example.com"; el("#authPass").value = "secret1";
  el("#authForm")._ev.submit({ preventDefault() {} });
  await settle();
  ok(app.SESSION && app.SESSION.user.email === "instant@example.com", "with confirmations off the account is signed in at once", app.SESSION && app.SESSION.user);
  ok(el("#authModal").hidden === true && /^Account created — you're signed in\.$/.test(el("#toast").textContent), "dialog closes, toast confirms", el("#toast").textContent);
  ok(app.LIST_MODE === "history" && /No words in your history yet/.test(L()), "empty history shown with an explanation", L().slice(0, 160));
  ok(el("#xlsxBtn").hidden === true && el("#listHead").hidden === true, "no Excel button for an empty history");

  /* ------------------------------------------------------------------ */
  console.log("\n-- forgot password --");
  app = boot({ __cloud: CLOUD });
  el("#authBtn")._ev.click();
  el("#forgotBtn")._ev.click();
  ok(app.AUTH_MODE === "forgot" && el("#authTitle").textContent === "Reset your password", "reset mode");
  ok(el("#authTabs").hidden === true && el("#passRow").hidden === true && el("#forgotBtn").hidden === true && el("#backBtn").hidden === false, "only the email field + way back");
  ok(el("#authSubmit").textContent === "Email me a reset link", "submit label");
  el("#authEmail").value = "reader@example.com";
  route({ cloud: (url) => /\/auth\/v1\/recover\?redirect_to=/.test(url) ? jsonRes({}) : Promise.reject(new Error("unexpected " + url)) });
  el("#authForm")._ev.submit({ preventDefault() {} });
  await settle();
  ok(calls.length === 1 && /\/auth\/v1\/recover\?redirect_to=file%3A%2F%2F%2Fapp%2Findex\.html$/.test(calls[0]) && bodyOf(0).email === "reader@example.com",
     "recover endpoint called with the address", calls[0]);
  ok(el("#authMsg").textContent === "If an account exists for reader@example.com, a reset link is on its way. Open it in this browser to choose a new password.",
     "neutral confirmation (no account enumeration)", el("#authMsg").textContent);
  ok(/ ok$/.test(el("#authMsg").className) && el("#authModal").hidden === false, "shown in place, dialog stays open");
  el("#backBtn")._ev.click();
  ok(app.AUTH_MODE === "in" && el("#passRow").hidden === false && el("#authTabs").hidden === false, "Back returns to sign in");

  /* ------------------------------------------------------------------ */
  console.log("\n-- the password-reset email link --");
  const recoveryToken = jwtFor({ sub: "user-1", email: "reader@example.com" });
  app = boot({ __cloud: CLOUD, __hash: "#access_token=" + recoveryToken + "&refresh_token=refresh-9&expires_in=3600&type=recovery",
    __route: () => route({ cloud: (url) => /\/rest\/v1\/history\?select=/.test(url) ? jsonRes([])
      : /\/auth\/v1\/user$/.test(url) ? jsonRes({ id: "user-1", email: "reader@example.com" })
      : Promise.reject(new Error("unexpected " + url)) }) });
  ok(app.SESSION && app.SESSION.user.email === "reader@example.com" && app.SESSION.user.id === "user-1", "the link signs the reader in", app.SESSION && app.SESSION.user);
  ok(app.SESSION && app.SESSION.refresh_token === "refresh-9", "refresh token adopted");
  ok(seam.location.hash === "" && !/access_token/.test(seam.location.href), "the token is stripped from the address bar", seam.location.href);
  ok(app.AUTH_MODE === "reset" && el("#authModal").hidden === false, "the new-password dialog opens");
  ok(el("#authTitle").textContent === "Choose a new password" && el("#authSubmit").textContent === "Save new password", "reset copy");
  ok(el("#passRow").hidden === false && el("#pass2Row").hidden === false, "password + confirmation fields");
  ok(el("#authTabs").hidden === true && el("#forgotBtn").hidden === true && el("#backBtn").hidden === true, "no tabs or links during reset");
  ok(/^Choose a new password for reader@example\.com\.$/.test(el("#authMsg").textContent), "explains whose password", el("#authMsg").textContent);
  ok(app.state.net === null && !calls.some(u => /dictionaryapi|mymemory|googleapis/.test(u)), "auth tokens are never treated as a word");
  ok(!calls.some(u => /\/auth\/v1\/user$/.test(u)), "nothing saved yet");
  await settle();
  ok(calls.some(u => /\/rest\/v1\/history\?select=/.test(u)), "history loads behind the dialog");
  ok(app.LIST_MODE === "history" && app.ROWS === app.HISTORY && /Every word you look up is kept in your history/.test(D()), "sidebar in history mode");

  el("#authPass").value = "secret1"; el("#authPass2").value = "secret2";
  el("#authForm")._ev.submit({ preventDefault() {} });
  await settle();
  ok(el("#authMsg").textContent === "The two passwords don't match." && / err$/.test(el("#authMsg").className), "mismatch caught locally", el("#authMsg").textContent);
  el("#authPass").value = "short"; el("#authPass2").value = "short";
  el("#authForm")._ev.submit({ preventDefault() {} });
  await settle();
  ok(el("#authMsg").textContent === "Use a password with at least 6 characters.", "short password refused", el("#authMsg").textContent);
  ok(!calls.some(u => /\/auth\/v1\/user$/.test(u)), "nothing sent until the form is valid");

  el("#authPass").value = "new-secret"; el("#authPass2").value = "new-secret";
  el("#authForm")._ev.submit({ preventDefault() {} });
  await settle();
  const putAt = idxOf(/\/auth\/v1\/user$/);
  ok(putAt >= 0 && callInits[putAt].method === "PUT" && bodyOf(putAt).password === "new-secret", "the new password is PUT to the user endpoint", putAt >= 0 && calls[putAt]);
  ok(putAt >= 0 && authOf(putAt) === "Bearer " + recoveryToken, "authenticated by the recovery session");
  ok(el("#authModal").hidden === true && app.AUTH_MODE === "" && /^Password updated — you're signed in\.$/.test(el("#toast").textContent), "dialog closes and confirms", el("#toast").textContent);
  ok(app.SESSION && app.SESSION.user.email === "reader@example.com", "still signed in with the new password");

  /* ------------------------------------------------------------------ */
  console.log("\n-- a dead or expired email link --");
  app = boot({ __cloud: CLOUD, __hash: "#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired" });
  ok(app.AUTH_MODE === "in" && el("#authModal").hidden === false, "an error link opens the dialog");
  ok(el("#authMsg").textContent === "That link didn't work — Email link is invalid or has expired. Request a new one.", "the server's reason is shown plainly", el("#authMsg").textContent);
  ok(/ err$/.test(el("#authMsg").className), "styled as an error");
  ok(app.SESSION === null && seam.location.hash === "", "signed out, URL cleaned", [app.SESSION, seam.location.hash]);
  ok(!calls.some(u => /dictionaryapi|mymemory|googleapis/.test(u)) && app.state.net === null, "no lookup attempted");

  app = boot({ __cloud: CLOUD, __search: "?code=abc123" });
  ok(el("#toast").textContent === "Open the link from the email in the same browser you asked for it in.", "a PKCE link explains the same-browser rule", el("#toast").textContent);
  ok(app.SESSION === null && app.AUTH_MODE === "" && app.state.net === null, "nothing else happens");
  ok(seam.location.href === "file:///app/index.html", "the ?code= is stripped", seam.location.href);

  app = boot({ __cloud: CLOUD, __hash: "#arduous", "kataSulit.cache.v2": { arduous: { ts: 1, entry: { key: "arduous", head: "arduous", cat: "Adjective", tr: "sulit", ex: "An arduous climb.", def: "", meanings: [], phonetic: "" } } } });
  ok(app.state.net && app.state.net.status === "ok" && app.AUTH_MODE === "", "a plain #word deep link still opens the word with accounts on");

  /* ------------------------------------------------------------------ */
  console.log("\n-- a saved session survives reload; an expiring token is refreshed --");
  const oldSession = sessionSeed("reader@example.com", 1000);
  app = boot({ __cloud: CLOUD, "kataSulit.session": oldSession, "kataSulit.history": { uid: "user-1", rows: snapshotRows, at: 1 },
    __route: () => route({ cloud: (url) => /\/auth\/v1\/token\?grant_type=refresh_token$/.test(url) ? tokenRes("reader@example.com")
      : /\/rest\/v1\/history\?select=/.test(url) ? okHistory() : Promise.reject(new Error("unexpected " + url)) }) });
  ok(app.SESSION && app.SESSION.user.email === "reader@example.com", "session restored from storage");
  ok(app.LIST_MODE === "history" && rows() === 1 && el("#count").textContent === "1 in history", "the cached history shows at once", el("#count").textContent);
  ok(el("#signOutBtn").hidden === false && el("#authBtn").hidden === true && el("#whoami").hidden === false, "top bar already says signed in");
  ok(app.state.sort === "new" && el("#sortLabel").textContent === "Newest", "history opens newest first", el("#sortLabel").textContent);
  ok(calls.length >= 1 && /grant_type=refresh_token$/.test(calls[0]), "an expired token is refreshed before any data call", calls);
  await settle();
  ok(bodyOf(0).refresh_token === "refresh-1" && callInits[0].method === "POST" && callInits[0].headers.apikey === CLOUD.key, "refresh token sent with the anon key");
  ok(!callInits[0].headers.Authorization, "no bearer needed to refresh");
  const refreshed = JSON.parse(seam.localStorage._d["kataSulit.session"]);
  ok(refreshed.expires_at > Math.floor(Date.now() / 1000), "the new session is stored", refreshed.expires_at);
  ok(calls.filter(u => /grant_type=refresh_token/.test(u)).length === 1, "only one refresh happens");
  const h2 = calls.findIndex((u, i) => i > 0 && /\/rest\/v1\/history\?select=/.test(u));
  ok(h2 > 0 && authOf(h2) === "Bearer " + refreshed.access_token, "the data call uses the refreshed token");
  ok(rows() === 2 && el("#count").textContent === "2 in history", "the server list replaces the snapshot", el("#count").textContent);

  /* ------------------------------------------------------------------ */
  console.log("\n-- a session the server no longer accepts --");
  app = boot({ __cloud: CLOUD, "kataSulit.session": sessionSeed("reader@example.com", 1000),
    __route: () => route({ cloud: () => jsonRes({ error: "invalid_grant", error_description: "Invalid Refresh Token: Refresh Token Not Found" }, 400) }) });
  await settle();
  ok(app.SESSION === null, "the session is dropped", app.SESSION);
  ok(el("#authBtn").hidden === false && el("#signOutBtn").hidden === true && el("#whoami").hidden === true, "top bar returns to Sign in");
  ok(app.LIST_MODE === "saved" && /Nothing saved yet/.test(L()), "the local list is back");
  ok(/^Your session expired — sign in again to see your history\.$/.test(el("#toast").textContent), "the reader is told why", el("#toast").textContent);
  ok(JSON.parse(seam.localStorage._d["kataSulit.session"]) === null, "nothing left in storage");

  /* ------------------------------------------------------------------ */
  console.log("\n-- lookups queue when the history server is unreachable --");
  app = boot({ __cloud: CLOUD, "kataSulit.session": sessionSeed("reader@example.com"),
    __route: () => route({
      dict: () => dictRes("diligent", "adjective", "Showing care in work.", "A diligent worker."),
      mem: () => memRes("rajin"),
      cloud: (url) => /\/rest\/v1\/history\?select=/.test(url) ? jsonRes([])
        : /\/rest\/v1\/rpc\/record_lookup$/.test(url) ? Promise.reject(new Error("db down"))
        : Promise.reject(new Error("unexpected " + url))
    }) });
  await settle();
  type("diligent");
  fireTimers();
  await settle();
  ok(app.state.net && app.state.net.status === "ok", "the lookup itself still works", app.state.net && app.state.net.status);
  let queued = JSON.parse(seam.localStorage._d["kataSulit.outbox"] || "[]");
  ok(queued.length === 1 && queued[0].key === "diligent" && queued[0].n === 1, "the lookup waits in the outbox", queued);
  ok(queued[0] && queued[0].tr === "rajin" && queued[0].ex === "A diligent worker." && queued[0].cat === "Adjective", "with its translation + example", queued[0]);
  ok(/Just looked up/.test(D()) && /id="unsaveBtn"/.test(D()), "the card still offers Remove from history");
  ok(app.HISTORY.length === 1 && app.HISTORY[0].key === "diligent" && app.HISTORY[0].times === 1, "and the local history row is kept");

  type("");
  type("diligent");                               // same word again, from the cache
  await settle();
  queued = JSON.parse(seam.localStorage._d["kataSulit.outbox"] || "[]");
  ok(queued.length === 1 && queued[0].n === 2, "a second lookup piles onto the same queued word", queued);
  ok(app.HISTORY[0].times === 2, "local count says 2", app.HISTORY[0].times);

  const sent = [];
  route({
    dict: () => dictRes("diligent", "adjective", "Showing care in work.", "A diligent worker."),
    mem: () => memRes("rajin"),
    cloud: (url, init) => {
      if (/\/rest\/v1\/history\?select=/.test(url)) return jsonRes([]);
      if (/\/rest\/v1\/rpc\/record_lookup$/.test(url)) { sent.push(JSON.parse(init.body)); return jsonRes(null, 204); }
      return Promise.reject(new Error("unexpected " + url));
    }
  });
  windowListeners.online();
  await settle();
  ok(sent.length === 1 && sent[0].p_word === "diligent" && sent[0].p_times === 2, "coming back online flushes both lookups at once", sent);
  ok(JSON.parse(seam.localStorage._d["kataSulit.outbox"] || "[]").length === 0, "the outbox is empty");

  console.log(fail === 0
    ? `\nRENDER TEST PASSED  (${passes} checks)\n`
    : `\n${fail} RENDER ISSUE(S)  (${passes} passed)\n`);
  process.exit(fail === 0 ? 0 : 1);
})();
