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
let fetchHandler = null;
const fetchStub = url => {
  calls.push(url);
  return fetchHandler ? fetchHandler(url) : Promise.reject(new Error("network disabled"));
};
const jsonRes = (obj, status = 200) => Promise.resolve({
  status,
  ok: status >= 200 && status < 300,
  json: () => Promise.resolve(obj)
});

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
  location: { href: "file:///app/index.html", hash: "" },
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
    SUGGESTIONS,
    renderList, renderChips, renderDetail, savedList,
    lookupOnline, queueLookup, loadWord, lookUpNow, selectSaved, clearSearch,
    saveEntry, removeSavedWord, rebuildSaved, isSaved,
    composeEntry, pickMeanings, netKey, cacheGet, cachePut, loadSaved,
    highlight, slug, fmtDate, escapeHtml, titleCase, readHash, writeHash
  };
`;

function boot(seed = {}) {
  registry = new Map();
  calls = [];
  pendingTimers = new Map();
  fetchHandler = null;
  windowListeners = {};
  documentListeners = {};
  seam.localStorage._d = {};
  for (const k of Object.keys(seed)) {
    if (k.startsWith("__")) continue;
    const v = seed[k];
    seam.localStorage._d[k] = typeof v === "string" ? v : JSON.stringify(v);
  }
  const hash = seed.__hash || "";
  seam.location.href = "file:///app/index.html" + hash;
  seam.location.hash = hash;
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
const cacheStore = () => JSON.parse(seam.localStorage._d["kataSulit.cache"] || "{}");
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
const dict404 = () => jsonRes({ title: "No Definitions Found" }, 404);

function route(map = {}) {
  fetchHandler = url => {
    if (/api\.dictionaryapi\.dev/.test(url)) return map.dict ? map.dict(url) : dict404();
    if (/api\.mymemory\.translated\.net/.test(url)) return map.mem ? map.mem(url) : memRes("terjemahan");
    if (/translate\.googleapis\.com/.test(url)) return map.gtx ? map.gtx(url) : gtxRes("google");
    return Promise.reject(new Error("unexpected url " + url));
  };
}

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
  ok(calls.length === 2, "one dictionary + one translator request", calls);
  ok(/api\.dictionaryapi\.dev/.test(calls[0]) && /api\.mymemory\.translated\.net/.test(calls[1]), "the expected endpoints");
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
  ok(cacheStore().qzxqzx === undefined, "a miss is not cached");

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
  ok(calls.length === beforeDebounce + 2, "only the last query was requested", calls.length - beforeDebounce);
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
  ok(calls.length === beforeDebounce + 2, "Enter on a cached word makes no request", calls.length);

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
    "kataSulit.cache": {
      arduous: { ts: 1, entry: { key: "arduous", head: "arduous", cat: "Adjective", tr: "sulit", ex: "An arduous climb.", def: "", meanings: [], phonetic: "" } }
    }
  });
  ok(app.state.net && app.state.net.status === "ok", "a #word in the URL is opened at boot", app.state.net && app.state.net.status);
  ok(app.state.net.cached === true, "served from the cache");
  ok(/sulit/.test(D()), "the card is rendered");
  ok(calls.length === 0, "no request needed");

  app = boot({
    __hash: "#plausible",
    "kataSulit.cache": { plausible: { ts: 1, entry: { key: "plausible", head: "plausible", cat: "Adjective", tr: "masuk akal", ex: "", def: "", meanings: [], phonetic: "" } } }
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

  console.log(fail === 0
    ? `\nRENDER TEST PASSED  (${passes} checks)\n`
    : `\n${fail} RENDER ISSUE(S)  (${passes} passed)\n`);
  process.exit(fail === 0 ? 0 : 1);
})();
