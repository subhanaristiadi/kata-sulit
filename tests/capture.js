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
    seed: [["kataSulit.cache", {
      diligent: {
        ts: 1,
        entry: Object.assign({}, SAVED[1], { meanings: SAVED[1].meanings })
      }
    }]],
    boot: `applyTheme("light");loadWord("diligent");`,
    expect: [/Cached/, /rajin/, /id="saveBtn"/],
    reject: [/class="notice"/]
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
   online"). Only the rendered layout region may be judged. */
function renderedRegion(dom) {
  const from = dom.indexOf('<div class="layout">');
  const to = dom.indexOf('<footer class="foot"');
  return from >= 0 ? dom.slice(from, to > from ? to : undefined) : dom;
}

const results = [];
for (const s of shots) {
  const variant = path.join(tmp, s.name + ".html");
  let page = s.seed ? source.replace("</head>", seedScript(s.seed) + "\n</head>") : source;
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
    const ui = renderedRegion(dom);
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
