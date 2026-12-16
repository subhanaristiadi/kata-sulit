// CLOUD E2E — the real app in real Chrome against a local stand-in for Supabase.
//
//   node tests/cloud-e2e.js        (needs Chrome, no connection required)
//
// The render test proves the account logic against a fetch stub. This proves the
// same flow in a browser: a Node server answers the GoTrue and PostgREST paths,
// the page is served from that same origin with window.KATA_SULIT_CLOUD set to
// it, and Chrome is driven over the DevTools protocol. Each run evaluates an
// async function in the page that clicks through a flow and returns what it saw.
//
// Dictionary and translation calls are answered inside the page by wrapping
// window.fetch, so the run is offline and the data is known.
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const { spawn } = require("child_process");

const CHROME = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const root = path.join(__dirname, "..");
const source = fs.readFileSync(path.join(root, "index.html"), "utf8");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "katacloud-"));
const profile = path.join(tmp, "profile");

let fail = 0, passes = 0;
const ok = (cond, label, extra) => {
  if (cond) { passes++; console.log("  . " + label); }
  else { fail++; console.log("  X " + label + (extra !== undefined ? "  [" + JSON.stringify(extra) + "]" : "")); }
};

/* ============================ the mock project ============================ */
const APIKEY = "e2e-anon-key";
const USER = { id: "user-1", email: "reader@example.com" };
let rows = [
  { word: "serendipity", head: "serendipity", category: "Noun", translation: "kebetulan yang indah",
    example: "Finding it was pure serendipity.", definition: "A happy accident.",
    phonetic: "/ser/", translator: "MyMemory", times: 2,
    first_seen: "2026-08-01T02:00:00Z", last_seen: "2026-08-02T09:30:00Z" },
  { word: "arduous", head: "arduous", category: "Adjective", translation: "sulit",
    example: "An arduous climb.", definition: "Needing great effort.",
    phonetic: "/ar/", translator: "MyMemory", times: 1,
    first_seen: "2026-07-30T22:00:00Z", last_seen: "2026-07-30T22:00:00Z" }
];
const log = [];
let issued = 0;

const server = http.createServer((req, res) => {
  const url = new URL(req.url, "http://127.0.0.1");
  let raw = "";
  req.on("data", d => { raw += d; });
  req.on("end", () => {
    let body = null;
    try { body = raw ? JSON.parse(raw) : null; } catch { body = raw; }
    const p = url.pathname;
    if (p === "/" || p === "/seed" || p === "/favicon.ico") {
      if (p === "/") {
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
        return res.end(pageFor());
      }
      if (p === "/seed") {
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
        return res.end(seedHtml());
      }
      res.writeHead(204);
      return res.end();
    }
    log.push({
      method: req.method, path: p, query: url.search,
      auth: req.headers.authorization || "", apikey: req.headers.apikey || "",
      body
    });
    const json = (status, obj) => {
      res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      res.end(obj === undefined ? "" : JSON.stringify(obj));
    };

    /* ---- GoTrue ---- */
    if (p === "/auth/v1/token" && url.searchParams.get("grant_type") === "password") {
      if (!body || body.password !== "secret1") return json(400, { error_code: "invalid_credentials", msg: "Invalid login credentials" });
      issued = 1;
      return json(200, {
        access_token: "access-" + issued, token_type: "bearer", expires_in: 3600,
        refresh_token: "refresh-" + issued, user: USER
      });
    }
    if (p === "/auth/v1/token" && url.searchParams.get("grant_type") === "refresh_token") {
      issued = 2;
      return json(200, {
        access_token: "access-" + issued, token_type: "bearer", expires_in: 3600,
        refresh_token: "refresh-" + issued, user: USER
      });
    }
    if (p === "/auth/v1/signup") return json(200, { id: "user-2", email: (body && body.email) || "", identities: [{ id: "i" }] });
    if (p === "/auth/v1/recover") return json(200, {});
    if (p === "/auth/v1/logout") { res.writeHead(204); return res.end(); }
    if (p === "/auth/v1/user" && req.method === "PUT") return json(200, USER);

    /* ---- PostgREST ---- */
    const authed = /^Bearer \S+$/.test(req.headers.authorization || "");
    if (p === "/rest/v1/history" && req.method === "GET") {
      if (!authed) return json(401, { message: "JWT expired" });
      return json(200, rows);
    }
    if (p === "/rest/v1/history" && req.method === "DELETE") {
      if (!authed) return json(401, { message: "JWT expired" });
      const w = String(url.searchParams.get("word") || "").replace(/^eq\./, "");
      const before = rows.length;
      rows = rows.filter(r => r.word !== w);
      res.writeHead(before === rows.length ? 404 : 204);
      return res.end();
    }
    if (p === "/rest/v1/rpc/record_lookup" && req.method === "POST") {
      if (!authed) return json(401, { message: "JWT expired" });
      const b = body || {};
      const now = new Date().toISOString();
      const found = rows.find(r => r.word === b.p_word);
      if (found) { found.times += Number(b.p_times) || 1; found.last_seen = now; }
      else rows.push({
        word: b.p_word, head: b.p_head || b.p_word, category: b.p_category || "",
        translation: b.p_translation || "", example: b.p_example || "",
        definition: b.p_definition || "", phonetic: b.p_phonetic || "",
        translator: b.p_translator || "", times: Number(b.p_times) || 1,
        first_seen: now, last_seen: now
      });
      res.writeHead(204); return res.end();
    }
    return json(404, { message: "no route for " + req.method + " " + p });
  });
});

let baseUrl = "";

function pageFor() {
  const cfg = `<script>window.KATA_SULIT_CLOUD = ${JSON.stringify({ url: baseUrl, key: APIKEY })};</script>`;
  return source.replace("</head>", cfg + "\n</head>");
}

/* a blank same-origin page that only seeds storage, so the next run boots signed in */
function seedHtml() {
  const session = {
    access_token: "expired-access", refresh_token: "refresh-seed",
    expires_at: 1000, user: USER
  };
  const snapshot = {
    uid: USER.id, at: 1,
    rows: [{ key: "arduous", head: "arduous", cat: "Adjective", tr: "sulit", ex: "An arduous climb.",
             def: "Needing great effort.", phonetic: "/ar/", trVia: "MyMemory", times: 1,
             first: "2026-07-30T22:00:00Z", last: "2026-07-30T22:00:00Z",
             lastTs: Date.parse("2026-07-30T22:00:00Z"), added: "2026-07-30T22:00:00Z" }]
  };
  return `<!doctype html><meta charset="utf-8"><title>seed</title><script>
localStorage.setItem("kataSulit.session", ${JSON.stringify(JSON.stringify(session))});
localStorage.setItem("kataSulit.history", ${JSON.stringify(JSON.stringify(snapshot))});
</script>`;
}

/* ============================ Chrome over CDP ============================ */
function httpJson(url, method) {
  return new Promise((resolve, reject) => {
    const req = http.request(url, { method: method || "GET" }, (res) => {
      let s = "";
      res.on("data", d => { s += d; });
      res.on("end", () => { try { resolve(JSON.parse(s)); } catch { resolve(s); } });
    });
    req.on("error", reject);
    req.end();
  });
}

function launchChrome() {
  return new Promise((resolve, reject) => {
    const child = spawn(CHROME, [
      "--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check",
      "--disable-extensions", "--user-data-dir=" + profile, "--window-size=1200,900",
      "--remote-debugging-port=0", "about:blank"
    ], { stdio: ["ignore", "pipe", "pipe"] });
    let buf = "", done = false;
    const timer = setTimeout(() => {
      if (done) return;
      done = true;
      try { child.kill(); } catch {}
      reject(new Error("Chrome did not start: " + buf.slice(0, 400)));
    }, 30000);
    child.stderr.on("data", d => {
      buf += d;
      const m = buf.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (m && !done) {
        done = true;
        clearTimeout(timer);
        resolve({ child, ws: m[1], port: new URL(m[1]).port });
      }
    });
    child.on("exit", code => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      reject(new Error("Chrome exited (" + code + "): " + buf.slice(0, 300)));
    });
  });
}

function cdpConnect(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    let id = 0;
    const pending = new Map();
    const waiters = [];
    const send = (method, params) => new Promise((res, rej) => {
      const mid = ++id;
      pending.set(mid, { res, rej });
      ws.send(JSON.stringify({ id: mid, method, params: params || {} }));
    });
    const once = (method, ms) => new Promise((res, rej) => {
      const timer = setTimeout(() => rej(new Error("timed out waiting for " + method)), ms || 60000);
      waiters.push({ method, res: (params) => { clearTimeout(timer); res(params); } });
    });
    ws.addEventListener("message", ev => {
      const msg = JSON.parse(ev.data);
      if (msg.id && pending.has(msg.id)) {
        const p = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) p.rej(new Error(msg.error.message));
        else p.res(msg.result);
        return;
      }
      if (msg.method) {
        for (let i = waiters.length - 1; i >= 0; i--) {
          if (waiters[i].method === msg.method) {
            const w = waiters.splice(i, 1)[0];
            w.res(msg.params);
          }
        }
      }
    });
    ws.addEventListener("open", () => resolve({ send, once, close: () => { try { ws.close(); } catch {} } }));
    ws.addEventListener("error", () => reject(new Error("CDP socket error")));
  });
}

async function openPage(port) {
  const list = await httpJson("http://127.0.0.1:" + port + "/json/list");
  const target = (Array.isArray(list) ? list : []).find(t => t.type === "page");
  if (!target) throw new Error("no page target: " + JSON.stringify(list).slice(0, 200));
  return cdpConnect(target.webSocketDebuggerUrl);
}

/* ============================ the page flows ============================ */
const HELPERS = `
  var o = {};
  function $(s) { return document.querySelector(s); }
  function wait(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  async function until(fn, ms) {
    var end = Date.now() + (ms || 15000);
    while (Date.now() < end) { try { if (fn()) return true; } catch (e) { o.err = String(e && e.message); return false; } await wait(40); }
    return false;
  }
`;

const FLOW_ACCOUNT = `(async function () {${HELPERS}
  o.booted = await until(function () { return $("#authBtn") && !$("#authBtn").hidden; });
  o.startSignedOut = $("#signOutBtn").hidden && $("#whoami").hidden && !$("#authBtn").hidden;

  $("#authBtn").click();
  o.dialogOpened = !$("#authModal").hidden && $("#authTitle").textContent === "Sign in";
  $("#authEmail").value = "reader@example.com";
  $("#authPass").value = "secret1";
  $("#authSubmit").click();

  o.signedIn = await until(function () {
    return $("#whoami") && !$("#whoami").hidden && $("#list").textContent.indexOf("serendipity") >= 0;
  });
  o.email = $("#whoami").textContent;
  o.countAfterSignIn = $("#count").textContent;
  o.rowsAfterSignIn = document.querySelectorAll("#list button.row").length;
  o.xlsxShown = !$("#xlsxBtn").hidden;
  o.toastSignIn = $("#toast").textContent;

  // answer the dictionary and the translator inside the page
  var realFetch = window.fetch;
  window.fetch = function (u) {
    u = String(u);
    if (u.indexOf("api.dictionaryapi.dev") >= 0) {
      return Promise.resolve(new Response(JSON.stringify([{
        word: "diligent", phonetic: "/atlantic/",
        meanings: [{ partOfSpeech: "adjective",
          definitions: [{ definition: "Showing care in work.", example: "A diligent worker." }],
          synonyms: [] }]
      }]), { status: 200, headers: { "Content-Type": "application/json" } }));
    }
    if (u.indexOf("api.mymemory.translated.net") >= 0) {
      return Promise.resolve(new Response(JSON.stringify({ responseData: { translatedText: "rajin" } }),
        { status: 200, headers: { "Content-Type": "application/json" } }));
    }
    return realFetch.apply(window, arguments);
  };

  $("#q").value = "diligent";
  $("#q").dispatchEvent(new Event("input"));
  o.lookedUp = await until(function () {
    return $("#detail").textContent.indexOf("rajin") >= 0 && $("#list").textContent.indexOf("diligent") >= 0;
  });
  o.translationShown = $("#detail").textContent.indexOf("rajin") >= 0;
  o.exampleShown = $("#detail").textContent.indexOf("A diligent worker.") >= 0;
  o.categoryShown = $("#detail").textContent.indexOf("Adjective") >= 0;
  o.countAfterLookup = $("#count").textContent;
  await wait(600);

  var row = document.querySelector('#list [data-key="arduous"]');
  o.arduousRow = !!row;
  if (row) row.click();
  await wait(300);
  o.removeOffered = /Remove from history/.test($("#detail").textContent);
  if ($("#unsaveBtn")) $("#unsaveBtn").click();
  o.removed = await until(function () { return $("#list").textContent.indexOf("arduous") < 0; });
  o.countAfterRemove = $("#count").textContent;

  var blob = null, anchor = null;
  URL.createObjectURL = function (b) { blob = b; return "blob:e2e"; };
  URL.revokeObjectURL = function () {};
  HTMLAnchorElement.prototype.click = function () { anchor = { href: this.href, download: this.download }; };
  $("#xlsxBtn").click();
  o.exported = await until(function () { return !!blob && !!anchor; }, 25000);
  o.downloadName = anchor ? anchor.download : "";
  o.toastExport = $("#toast").textContent;
  if (blob) {
    var bytes = new Uint8Array(await blob.arrayBuffer());
    o.blobSize = bytes.length;
    o.mime = blob.type;
    o.zipHeader = bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 3 && bytes[3] === 4;
    var text = new TextDecoder().decode(bytes);
    o.hasDiligent = text.indexOf("diligent") >= 0;
    o.hasSerendipity = text.indexOf("serendipity") >= 0;
    o.removedGone = text.indexOf("arduous") < 0;
    o.hasHeader = text.indexOf("Indonesian translation") >= 0;
    o.hasTranslation = text.indexOf("rajin") >= 0;
    o.hasExample = text.indexOf("A diligent worker.") >= 0;
    o.filterA1I3 = /<autoFilter ref="A1:I3"\\/>/.test(text);
  }

  $("#signOutBtn").click();
  o.signedOut = await until(function () { return $("#signOutBtn").hidden && !$("#authBtn").hidden; });
  await until(function () { return $("#toast").textContent.indexOf("Signed out") >= 0; });
  o.toastOut = $("#toast").textContent;
  o.localList = $("#list").textContent.indexOf("Nothing saved yet") >= 0;
  o.xlsxGone = $("#xlsxBtn").hidden && $("#listHead").hidden;
  o.sessionCleared = localStorage.getItem("kataSulit.session") === "null";
  return o;
})()`;

const FLOW_RESET = `(async function () {${HELPERS}
  o.opened = await until(function () { return !$("#authModal").hidden; });
  o.title = $("#authTitle") ? $("#authTitle").textContent : "";
  o.msg = $("#authMsg").textContent;
  o.hashCleaned = location.hash === "";
  o.twoFields = !$("#passRow").hidden && !$("#pass2Row").hidden;
  $("#authPass").value = "new-secret";
  $("#authPass2").value = "new-secret";
  $("#authSubmit").click();
  o.done = await until(function () { return $("#authModal").hidden; });
  o.toast = $("#toast").textContent;
  o.stillIn = !$("#signOutBtn").hidden && $("#whoami").textContent === "reader@example.com";
  return o;
})()`;

const FLOW_DEAD_LINK = `(async function () {${HELPERS}
  // a dead email link must not disturb whoever is already signed in, so this
  // run signs out first and then checks the link leaves nobody signed in
  if (!$("#signOutBtn").hidden) {
    $("#signOutBtn").click();
    await until(function () { return $("#signOutBtn").hidden; });
  }
  o.opened = await until(function () { return !$("#authModal").hidden; });
  o.msg = $("#authMsg").textContent;
  o.errorStyle = / err$/.test($("#authMsg").className);
  o.hashCleaned = location.hash === "";
  o.signedOut = $("#authBtn") && !$("#authBtn").hidden && $("#whoami").hidden;
  o.noWord = $("#q").value === "";
  return o;
})()`;

const FLOW_PKCE = `(async function () {${HELPERS}
  o.shown = await until(function () { return $("#toast").textContent.length > 0; });
  o.toast = $("#toast").textContent;
  o.searchCleaned = location.search === "" && location.hash === "";
  o.noDialog = $("#authModal").hidden;
  return o;
})()`;

const FLOW_REFRESHED = `(async function () {${HELPERS}
  o.ready = await until(function () {
    return $("#whoami").textContent === "reader@example.com" && $("#list").textContent.indexOf("serendipity") >= 0;
  });
  o.email = $("#whoami").textContent;
  o.count = $("#count").textContent;
  o.sort = $("#sortLabel").textContent;
  var raw = localStorage.getItem("kataSulit.session");
  try { o.sessionStored = (JSON.parse(raw) || {}).access_token || ""; } catch (e) { o.sessionStored = "bad:" + raw; }
  return o;
})()`;

/* ============================ the runs ============================ */
async function evalFlow(page, expression, suffix) {
  const loaded = page.once("Page.loadEventFired");
  await page.send("Page.navigate", { url: baseUrl + "/" + suffix });
  await loaded;
  const r = await page.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) {
    const d = r.exceptionDetails;
    throw new Error("page error: " + ((d.exception && d.exception.description) || d.text));
  }
  return r.result.value || {};
}

server.listen(0, "127.0.0.1", async () => {
  baseUrl = "http://127.0.0.1:" + server.address().port;
  let chrome = null, page = null;
  try {
    chrome = await launchChrome();
    page = await openPage(chrome.port);
    await page.send("Page.enable");
    await page.send("Runtime.enable");

    /* ---------- 1. sign in, look up, remove, export, sign out ---------- */
    console.log("\n-- sign in, a lookup, a removal, the Excel download, sign out --");
    const a = await evalFlow(page, FLOW_ACCOUNT, "?_r=1");
    ok(!a.err, "no error in the page", a.err);
    ok(a.booted === true, "the app booted in Chrome with a project configured", a.booted);
    ok(a.startSignedOut === true, "it starts signed out");
    ok(a.dialogOpened === true, "the sign-in dialog opens");
    ok(a.signedIn === true, "signing in works", a.signedIn);
    ok(a.email === USER.email, "the account email is shown", a.email);
    ok(a.countAfterSignIn === "2 in history", "the account history is loaded", a.countAfterSignIn);
    ok(a.rowsAfterSignIn === 2, "two rows rendered", a.rowsAfterSignIn);
    ok(a.xlsxShown === true, "the Excel button appears");
    ok(a.toastSignIn === "Signed in as " + USER.email + ".", "the sign-in toast", a.toastSignIn);
    ok(a.lookedUp === true, "a lookup resolves and lands in the list", a.lookedUp);
    ok(a.translationShown === true && a.exampleShown === true, "translation and example are shown");
    ok(a.categoryShown === true, "the part of speech became the category");
    ok(a.countAfterLookup === "3 in history", "the new word counts in the history", a.countAfterLookup);
    ok(a.arduousRow === true, "the row to remove is there");
    ok(a.removeOffered === true, "the card offers Remove from history");
    ok(a.removed === true, "removing the word updates the list", a.removed);
    ok(a.countAfterRemove === "2 in history", "the count follows", a.countAfterRemove);
    ok(a.exported === true, "the Excel button produced a file", a.exported);
    ok(/^kata-sulit-history-\d{4}-\d{2}-\d{2}\.xlsx$/.test(a.downloadName || ""), "the download has the dated .xlsx name", a.downloadName);
    ok(a.mime === "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "the blob is a spreadsheet", a.mime);
    ok(Number(a.blobSize) > 1500, "the workbook has real content", a.blobSize);
    ok(a.zipHeader === true, "it is a real ZIP container");
    ok(a.hasDiligent === true && a.hasSerendipity === true, "both surviving words are inside");
    ok(a.removedGone === true, "the removed word is gone from the file");
    ok(a.hasHeader === true && a.hasTranslation === true && a.hasExample === true,
       "headers, translation and example are written");
    ok(a.filterA1I3 === true, "the filter covers the two data rows");
    ok(a.toastExport === "Saved 2 words to " + a.downloadName + ".", "the toast names the file", a.toastExport);
    ok(a.signedOut === true, "signing out works");
    ok(a.toastOut === "Signed out. Your history stays in your account.", "the sign-out toast", a.toastOut);
    ok(a.localList === true, "the local My list is back");
    ok(a.xlsxGone === true, "the history UI is gone");
    ok(a.sessionCleared === true, "no session is left in storage");

    const signIn = log.find(e => e.path === "/auth/v1/token");
    ok(signIn && signIn.method === "POST" && signIn.query.indexOf("grant_type=password") >= 0, "the browser called the password grant", signIn && signIn.query);
    ok(signIn && signIn.body && signIn.body.email === USER.email && signIn.body.password === "secret1", "with the typed credentials");
    ok(signIn && signIn.apikey === APIKEY && !signIn.auth, "the anon key alone authorises a sign-in");
    ok(log.every(e => e.apikey === APIKEY), "every project call carried the anon key");
    ok(!log.some(e => /service_role/.test(JSON.stringify(e))), "no service role key was ever sent");

    const rpc = log.find(e => e.path === "/rest/v1/rpc/record_lookup");
    ok(rpc && rpc.method === "POST", "the lookup was recorded through the RPC", rpc && rpc.path);
    ok(rpc && rpc.auth === "Bearer access-1", "as the signed-in user", rpc && rpc.auth);
    ok(rpc && rpc.body && rpc.body.p_word === "diligent" && rpc.body.p_head === "diligent", "the word was sent", rpc && rpc.body);
    ok(rpc && rpc.body && rpc.body.p_translation === "rajin", "with the translation", rpc && rpc.body && rpc.body.p_translation);
    ok(rpc && rpc.body && rpc.body.p_example === "A diligent worker.", "with the example sentence", rpc && rpc.body && rpc.body.p_example);
    ok(rpc && rpc.body && rpc.body.p_category === "Adjective", "with the category");
    ok(rpc && rpc.body && Number(rpc.body.p_times) === 1, "counting the lookup once");

    const gets = log.filter(e => e.path === "/rest/v1/history" && e.method === "GET");
    ok(gets.length >= 2, "the history was read on sign-in and again for the export", gets.length);
    ok(gets.every(e => /^Bearer access-/.test(e.auth)), "every read used a bearer token");

    const del = log.find(e => e.method === "DELETE" && e.path === "/rest/v1/history");
    ok(del && del.query === "?word=eq.arduous", "the removal deleted exactly that word", del && del.query);
    ok(del && del.auth === "Bearer access-1", "authenticated as the signed-in user");

    const out = log.find(e => e.path === "/auth/v1/logout");
    ok(out && out.method === "POST" && out.auth === "Bearer access-1", "logout posted with the old token");
    ok(!rows.some(r => r.word === "arduous"), "the server really lost the removed row");

    /* ---------- 2. the password-reset link ---------- */
    console.log("\n-- a password-reset link in the address bar --");
    const payload = Buffer.from(JSON.stringify({ sub: USER.id, email: USER.email, exp: 9999999999 })).toString("base64url");
    const recovery = "head." + payload + ".sig";
    const b = await evalFlow(page, FLOW_RESET, "?_r=2#access_token=" + recovery + "&refresh_token=refresh-r&expires_in=3600&type=recovery");
    ok(b.opened === true, "the reset dialog opens from the link", b.opened);
    ok(b.title === "Choose a new password", "with the new-password title", b.title);
    ok(b.msg === "Choose a new password for " + USER.email + ".", "naming the account", b.msg);
    ok(b.hashCleaned === true, "the token is stripped from the address bar");
    ok(b.twoFields === true, "both password fields are there");
    ok(b.done === true, "saving closes the dialog", b.done);
    ok(b.toast === "Password updated — you're signed in.", "the update is confirmed", b.toast);
    ok(b.stillIn === true, "and the reader stays signed in");

    const put = log.find(e => e.path === "/auth/v1/user" && e.method === "PUT");
    ok(put && put.body && put.body.password === "new-secret", "the new password was sent to the user endpoint", put && put.body);
    ok(put && put.auth === "Bearer " + recovery, "authenticated by the recovery session", put && put.auth);

    /* ---------- 3. a dead link and a PKCE link ---------- */
    console.log("\n-- a dead link, then a PKCE link --");
    const c = await evalFlow(page, FLOW_DEAD_LINK,
      "?_r=3#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired");
    ok(c.opened === true, "an expired link opens the dialog", c.opened);
    ok(/didn't work/.test(c.msg || "") && /invalid or has expired/.test(c.msg || ""), "it explains what the server said", c.msg);
    ok(c.errorStyle === true, "styled as an error");
    ok(c.hashCleaned === true && c.signedOut === true, "nothing signed in, URL cleaned");
    ok(c.noWord === true, "the token was never treated as a word");

    const d = await evalFlow(page, FLOW_PKCE, "?_r=4&code=abc123");
    ok(d.shown === true, "a PKCE link shows a message", d.shown);
    ok(d.toast === "Open the link from the email in the same browser you asked for it in.", "the same-browser rule is explained", d.toast);
    ok(d.searchCleaned === true, "the code is stripped from the address", d.searchCleaned);
    ok(d.noDialog === true, "no dialog is left open");

    /* ---------- 4. a stored session with an expired token ---------- */
    console.log("\n-- a stored session whose token has expired --");
    const seededLoad = page.once("Page.loadEventFired");
    await page.send("Page.navigate", { url: baseUrl + "/seed?_r=5" });
    await seededLoad;
    const e = await evalFlow(page, FLOW_REFRESHED, "?_r=6");
    ok(e.ready === true, "the stored session is restored and refreshed", e.ready);
    ok(e.email === USER.email, "the account is still shown", e.email);
    ok(e.count === "2 in history", "the server list replaced the snapshot", e.count);
    ok(e.sort === "Newest", "history opens newest first", e.sort);
    ok(e.sessionStored === "access-2", "the refreshed token was stored", e.sessionStored);

    const refreshes = log.filter(x => x.path === "/auth/v1/token" && x.query.indexOf("grant_type=refresh_token") >= 0);
    ok(refreshes.length === 1, "exactly one refresh happened", refreshes.length);
    ok(refreshes[0] && refreshes[0].body && refreshes[0].body.refresh_token === "refresh-seed", "with the stored refresh token");
    const afterRefresh = log.filter(x => x.path === "/rest/v1/history" && x.method === "GET").slice(-1)[0];
    ok(afterRefresh && afterRefresh.auth === "Bearer access-2", "the history then used the new token", afterRefresh && afterRefresh.auth);

    console.log(fail === 0
      ? `\nCLOUD E2E PASSED  (${passes} checks)\n`
      : `\n${fail} CLOUD E2E ISSUE(S)  (${passes} passed)\n`);
  } catch (err) {
    console.log("  ! " + (err && err.stack || err));
    fail++;
  } finally {
    if (page) page.close();
    if (chrome && chrome.child) { try { chrome.child.kill(); } catch {} }
    server.close();
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
    process.exit(fail === 0 ? 0 : 1);
  }
});
