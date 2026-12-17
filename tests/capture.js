// CAPTURE â€” renders index.html in headless Chrome and saves the screenshots.
//
//   node tests/capture.js
//
// There are no built-in words any more, so a shot is one of three things:
//   Â· the welcome state with an empty My list,
//   Â· a genuine online lookup (needs a connection; the virtual-time budget
//     waits for the two requests to come back),
//   Â· a state built from what a reader has on the device â€” saved words in
//     localStorage, or a word already in the lookup cache.
// Every shot is a copy of the real file plus a seed line in <head> and a small
// bootstrap line before </body>; nothing else is stubbed.
//
// Chrome writes the PNG asynchronously, so each shot is polled until the file
// size stops changing. Shots that must show a result are verified with a second
// pass that writes the final DOM to a file and checks it.
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");

const CHROME = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const root = path.join(__dirname, "..");
const shotsDir = path.join(root, "shots");
const source = fs.readFileSync(path.join(root, "index.html"), "utf8");

/* typing a query exactly as a user would */
const typeInto = q => `
  (function () {
    var box = document.querySelector("#q");
    box.value = ${JSON.stringify(q)};
    document.querySelector("#searchWrap").classList.add("has-value");
    box.dispatchEvent(new Event("input"));
  })();`;

/* one saved word, in the shape the app writes */
const w = (key, head, cat, tr, ex, def, syn) => ({
  key, head, cat, tr, ex, def,
  phonetic: "",
  trVia: "MyMemory",
  meanings: [{ pos: cat.toLowerCase(), def, ex: ex || "", syn: syn || [] }],
  added: "2026-12-14"
});

const SAVED = [
  w("arduous", "Arduous", "Adjective", "sulit", "An arduous climb.", "Needing great effort.", ["hard", "tough"]),
  w("diligent", "diligent", "Adjective", "rajin", "A diligent worker.", "Showing care in work.", ["industrious"]),
  w("procrastinate", "procrastinate", "Verb", "menunda-nunda", "He procrastinated until the last minute.", "To put off doing something.", ["delay"]),
  w("serendipity", "serendipity", "Noun", "kebetulan yang menyenangkan", "", "An unplanned fortunate discovery.", [])
].map((s, i) => Object.assign(s, { added: "2026-12-" + String(10 + i * 2).padStart(2, "0") }));

/* the account shots: a signed-in reader whose history the page reads from a
   stubbed project, so the picture never depends on the network or a real
   Supabase project */
const SHOT_USER = { id: "user-shot", email: "reader@example.com" };
const SHOT_ROWS = [
  { key: "serendipity", head: "serendipity", cat: "Noun", tr: "kebetulan yang menyenangkan",
    ex: "Finding it was pure serendipity.", def: "An unplanned fortunate discovery.",
    phonetic: "/ˌser.ənˈdɪp.ə.ti/", trVia: "MyMemory", times: 4,
    first: "2026-12-02T03:10:00Z", last: "2026-12-15T21:40:00Z",
    lastTs: Date.parse("2026-12-15T21:40:00Z"), added: "2026-12-02T03:10:00Z" },
  { key: "arduous", head: "arduous", cat: "Adjective", tr: "sulit",
    ex: "An arduous climb.", def: "Needing great effort.",
    phonetic: "/ˈɑː.dju.əs/", trVia: "MyMemory", times: 2,
    first: "2026-12-05T06:00:00Z", last: "2026-12-14T10:20:00Z",
    lastTs: Date.parse("2026-12-14T10:20:00Z"), added: "2026-12-05T06:00:00Z" },
  { key: "diligent", head: "diligent", cat: "Adjective", tr: "rajin",
    ex: "A diligent worker.", def: "Showing care in work.",
    phonetic: "/ˈdɪl.ɪ.dʒənt/", trVia: "Google Translate", times: 1,
    first: "2026-12-09T01:05:00Z", last: "2026-12-09T01:05:00Z",
    lastTs: Date.parse("2026-12-09T01:05:00Z"), added: "2026-12-09T01:05:00Z" },
  { key: "procrastinate", head: "procrastinate", cat: "Verb", tr: "menunda-nunda",
    ex: "He procrastinated until the last minute.", def: "To put off doing something.",
    phonetic: "/prəˈkræs.tɪ.neɪt/", trVia: "MyMemory", times: 7,
    first: "2026-12-01T09:00:00Z", last: "2026-12-16T00:30:00Z",
    lastTs: Date.parse("2026-12-16T00:30:00Z"), added: "2026-12-01T09:00:00Z" }
];
const SHOT_SESSION = { access_token: "shot-access", refresh_token: "shot-refresh", expires_at: 4102444800, user: SHOT_USER };
const SHOT_SNAPSHOT = { uid: SHOT_USER.id, rows: SHOT_ROWS, at: Date.parse("2026-12-16T00:31:00Z") };

/* the same history as PostgREST would send it */
const SHOT_SERVER_ROWS = SHOT_ROWS.map(r => ({
  word: r.key, head: r.head, category: r.cat, translation: r.tr, example: r.ex,
  definition: r.def, phonetic: r.phonetic, translator: r.trVia, times: r.times,
  first_seen: r.first, last_seen: r.last
}));

const cloudStub = `<script>
(function () {
  window.KATA_SULIT_CLOUD = { url: "https://cloud.example", key: "anon-key-for-shots" };
  var rows = ${JSON.stringify(SHOT_SERVER_ROWS)};
  window.fetch = function (u) {
    var url = String(u);
    if (url.indexOf("/rest/v1/history") >= 0) {
      return Promise.resolve(new Response(JSON.stringify(rows), { status: 200, headers: { "Content-Type": "application/json" } }));
    }
    return Promise.resolve(new Response(null, { status: 204 }));
  };
})();
</script>`;

const seedScript = pairs =>
  `<script>try{` +
  pairs.map(([k, v]) => `localStorage.setItem(${JSON.stringify(k)},${JSON.stringify(JSON.stringify(v))});`).join("") +
  `}catch(e){}</script>`;

const shots = [
  {
    name: "01-light-empty",
    width: 1440, height: 900, budget: 4000,
    boot: `applyTheme("light");`,
    expect: [/Look up a difficult English word/, /Nothing saved yet/]
  },
  {
    // a real lookup: the dictionary + MyMemory answer over the network
    name: "02-light-lookup",
    width: 1440, height: 900, budget: 30000,
    boot: `applyTheme("light");` + typeInto("arduous"),
    expect: [/class="card"/, /Arduous/i, /Translation/, /id="saveBtn"/],
    reject: [/class="notice"/, /Looking up online/]
  },
  {
    // My list, built from saved words only â€” no network involved
    name: "03-light-my-list",
    width: 1440, height: 900, budget: 4000,
    seed: [["kataSulit.saved", SAVED]],
    boot: `applyTheme("light");selectSaved("arduous");`,
    expect: [/4 saved/, /data-cat="Adjective"/, /class="chip on" data-cat="all"/, /Saved 10 Dec 2026/, /id="unsaveBtn"/]
  },
  {
    name: "04-dark-lookup",
    width: 1440, height: 900, budget: 30000,
    boot: `applyTheme("dark");` + typeInto("procrastinate"),
    expect: [/class="card"/, /id="saveBtn"/],
    expectDoc: [/data-theme="dark"/],
    reject: [/class="notice"/, /Looking up online/]
  },
  {
    // narrow layout: the saved card sits under the list
    name: "05-narrow",
    width: 520, height: 1320, budget: 4000,
    seed: [["kataSulit.saved", SAVED]],
    boot: `applyTheme("light");selectSaved("procrastinate");`,
    expect: [/4 saved/, /menunda-nunda/, /id="unsaveBtn"/]
  },
  {
    // a word looked up earlier: the cache answers with no connection at all
    name: "06-cached",
    width: 1440, height: 900, budget: 5000,
    seed: [["kataSulit.cache.v2", {
      diligent: {
        ts: 1,
        entry: Object.assign({}, SAVED[1], { meanings: SAVED[1].meanings })
      }
    }]],
    boot: `applyTheme("light");loadWord("diligent");`,
    expect: [/Cached/, /rajin/, /id="saveBtn"/],
    reject: [/class="notice"/]
  },
  {
    // the account dialog: only offered once a project is configured
    name: "07-sign-in",
    width: 1440, height: 900, budget: 4000,
    pre: `<script>window.KATA_SULIT_CLOUD = { url: "https://cloud.example", key: "anon-key-for-shots" };</script>`,
    boot: `applyTheme("light");document.querySelector("#authBtn").click();`,
    region: "modal",
    expect: [/Kata Sulit account/, /id="authTitle">Sign in/, /Create account/, /type="email"/, /Forgot password\?/, /Looking words up needs no account/]
  },
  {
    // signed in: the sidebar is the account history and the Excel button is there
    name: "08-history",
    width: 1440, height: 900, budget: 8000,
    pre: cloudStub,
    seed: [["kataSulit.session", SHOT_SESSION], ["kataSulit.history", SHOT_SNAPSHOT]],
    boot: `applyTheme("light");setTimeout(function () {
      var b = document.querySelector('#list button.row[data-key="serendipity"]');
      if (b) b.click();
    }, 800);`,
    region: "app",
    expect: [/reader@example\.com/, /4 in history/, /id="xlsxBtn"/, /serendipity/, /kebetulan yang menyenangkan/]
  },
  {
    // and the toast that confirms a downloaded workbook
    name: "09-export-toast",
    width: 1440, height: 900, budget: 3600,
    pre: cloudStub,
    seed: [["kataSulit.session", SHOT_SESSION], ["kataSulit.history", SHOT_SNAPSHOT]],
    boot: `applyTheme("light");setTimeout(function () {
      document.querySelector("#xlsxBtn").click();
    }, 500);`,
    region: "toast",
    // the toast hides itself after 4.2 s, so the budget above stops short of that
    expect: [/^<div class="toast" id="toast" role="status" aria-live="polite">/,
             /Saved 4 words to kata-sulit-history-\d{4}-\d{2}-\d{2}\.xlsx\./]
  }
];

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "katashot-"));
fs.mkdirSync(shotsDir, { recursive: true });

const sleep = ms => { const t = Date.now() + ms; while (Date.now() < t) {} };
const sizeOf = f => { try { return fs.statSync(f).size; } catch { return 0; } };

function waitForPng(file) {
  let last = 0, stable = 0;
  for (let i = 0; i < 160; i++) {
    const size = sizeOf(file);
    if (size > 5000 && size === last) { if (++stable >= 3) return size; }
    else stable = 0;
    last = size;
    sleep(150);
  }
  return sizeOf(file);
}

const CHROME_ARGS = [
  "--headless=new",
  "--disable-gpu",
  "--hide-scrollbars",
  "--no-first-run",
  "--no-default-browser-check",
  "--disable-extensions",
  // without this, tall windows can be screenshotted before every tile is
  // rasterized and the page comes out looking veiled / half-faded
  "--run-all-compositor-stages-before-draw",
  "--force-device-scale-factor=1"
];

/* a second pass that dumps the final DOM, so a shot can never quietly show an
   error card or a skeleton where a result belongs */
function dumpDom(variant, width, height, budget, outFile) {
  const fd = fs.openSync(outFile, "w");
  try {
    spawnSync(CHROME, CHROME_ARGS.concat([
      "--window-size=" + width + "," + height,
      "--virtual-time-budget=" + budget,
      "--dump-dom",
      "file:///" + variant.replace(/\\/g, "/")
    ]), { stdio: ["ignore", fd, "ignore"], timeout: 120000 });
  } finally {
    fs.closeSync(fd);
  }
  try { return fs.readFileSync(outFile, "utf8"); } catch { return ""; }
}

/* --dump-dom serializes the inline <script> as well, and that source contains
   the very strings a broken shot would show ("class=notice", "Looking up
   online"). Only the rendered region may be judged; the dialog and the toast
   live outside the layout, so they get their own markers. */
const REGIONS = {
  layout: ['<div class="layout">', '<footer class="foot"'],
  app: ['<div class="app">', '<div class="modal" id="authModal"'],
  modal: ['<div class="modal" id="authModal"', '<script>'],
  toast: ['<div class="toast" id="toast"', '<script>']
};
function renderedRegion(dom, region) {
  const m = REGIONS[region || "layout"] || REGIONS.layout;
  const from = dom.indexOf(m[0]);
  const to = from >= 0 && m[1] ? dom.indexOf(m[1], from) : -1;
  return from >= 0 ? dom.slice(from, to > from ? to : undefined) : dom;
}

const results = [];
for (const s of shots) {
  const variant = path.join(tmp, s.name + ".html");
  let page = source;
  if (s.seed) page = page.replace("</head>", seedScript(s.seed) + "\n</head>");
  if (s.pre) page = page.replace("</head>", s.pre + "\n</head>");
  page = page.replace("</body>", `<script>${s.boot}</script>\n</body>`);
  fs.writeFileSync(variant, page, "utf8");

  const png = path.join(shotsDir, s.name + ".png");
  try { fs.unlinkSync(png); } catch {}
  const profile = path.join(tmp, "profile-" + s.name);

  const r = spawnSync(CHROME, CHROME_ARGS.concat([
    "--user-data-dir=" + profile,
    "--window-size=" + s.width + "," + s.height,
    "--virtual-time-budget=" + s.budget,
    "--screenshot=" + png,
    "file:///" + variant.replace(/\\/g, "/")
  ]), { stdio: "ignore", timeout: 120000 });

  const size = waitForPng(png);
  let problems = [];
  if (size <= 5000) problems.push("no png (" + size + " bytes)");

  if (size > 5000 && (s.expect || s.reject || s.expectDoc)) {
    const dom = dumpDom(variant, s.width, s.height, s.budget, path.join(tmp, s.name + ".dom"));
    const ui = renderedRegion(dom, s.region);
    if (!dom) problems.push("dom dump empty");
    else if (ui === dom) problems.push("could not isolate the layout");
    for (const re of s.expect || []) if (!re.test(ui)) problems.push("missing " + re);
    for (const re of s.reject || []) if (re.test(ui)) problems.push("unexpected " + re);
    for (const re of s.expectDoc || []) if (!re.test(dom)) problems.push("missing " + re);
  }

  const ok = problems.length === 0;
  results.push({ name: s.name, ok, size, status: r.status, problems });
  console.log((ok ? "  . " : "  X ") + s.name.padEnd(18) + Math.round(size / 1024) + " KB" +
    (ok ? "" : "   " + problems.join("; ")));
}

// set KEEP_TMP=1 to keep the generated variants and DOM dumps for inspection
if (process.env.KEEP_TMP) console.log("\ntemp kept at " + tmp);
else { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {} }
const bad = results.filter(r => !r.ok).length;
console.log(bad ? `\n${bad} SHOT(S) FAILED\n` : "\nALL SHOTS CAPTURED\n");
process.exit(bad ? 1 : 0);
