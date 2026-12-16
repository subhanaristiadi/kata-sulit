// Static audit: JS syntax, DOM contract, CSS integrity, network rules.
//
//   node tests/audit.js [path/to/index.html]
const fs = require("fs");
const p = process.argv[2] || require("path").join(__dirname, "..", "index.html");
const html = fs.readFileSync(p, "utf8");

let fail = 0;
const ok = (c, m, extra) => {
  if (!c) { fail++; console.log("  X " + m, extra === undefined ? "" : extra); }
  else console.log("  . " + m);
};

// ---------- 1. JS syntax ----------
console.log("\n-- javascript --");
const js = html.slice(html.indexOf("<script>") + 8, html.indexOf("</script>"));
try { new Function(js); ok(true, "script block parses without syntax errors (" + js.split("\n").length + " lines)"); }
catch (e) { ok(false, "syntax error: " + e.message); }
ok(!/console\.(log|warn)\(/.test(js), "no leftover debug logging");
ok((js.match(/"use strict"/g) || []).length === 1, "strict mode enabled once");

// ---------- 2. CSS integrity ----------
console.log("\n-- css --");
const css = html.slice(html.indexOf("<style>") + 7, html.indexOf("</style>"));
const open = (css.match(/{/g) || []).length, close = (css.match(/}/g) || []).length;
ok(open === close, "braces balanced", `${open} open / ${close} close`);
ok(!/;;/.test(css.replace(/\s+/g, "")), "no double semicolons");
// every var(--x) used must be declared somewhere
const declared = new Set([...css.matchAll(/(--[a-z0-9-]+)\s*:/g)].map(m => m[1]));
const used = new Set([...css.matchAll(/var\((--[a-z0-9-]+)/g)].map(m => m[1]));
const missingVars = [...used].filter(v => !declared.has(v));
ok(missingVars.length === 0, "every custom property is declared", missingVars);
ok(declared.has("--c") && declared.has("--cw"), "category palette vars declared");
ok(/\[hidden\]\s*{[^}]*display\s*:\s*none\s*!important/.test(css), "[hidden] utility hides elements it is set on");

// ---------- 3. DOM contract ----------
console.log("\n-- dom contract --");
const staticIds = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]));
const ids = [...staticIds];
ok(ids.length === new Set(ids).size, "no duplicate static ids");
const selIds = [...new Set([...js.matchAll(/\$\("#([a-zA-Z0-9_-]+)"\)/g)].map(m => m[1]))];
const dynamic = new Set(["copyBtn", "themeIcon", "saveBtn", "unsaveBtn", "retryBtn"]);   // created by renderers
const missingIds = selIds.filter(i => !staticIds.has(i) && !dynamic.has(i));
ok(missingIds.length === 0, "every $('#id') target exists", missingIds);
ok(selIds.length >= 14, "id selectors resolved", selIds.length);
for (const id of ["q","chips","list","listHead","detail","count","sortBtn","sortLabel","themeBtn","randBtn","clearBtn","searchWrap"]) {
  ok(staticIds.has(id), `#${id} present in markup`);
}
ok(!staticIds.has("statWords") && !staticIds.has("statCats"), "no word/category counters in the markup");
ok(/id="copyBtn"/.test(js), "#copyBtn rendered by the card");
ok(/id="saveBtn"/.test(js) && /id="unsaveBtn"/.test(js), "save + remove buttons rendered by the card");
ok(/id="retryBtn"/.test(js), "retry button rendered by error notices");
ok(/class="chip/.test(js) && /class="row/.test(js), "list items rendered into #list");

// ---------- 4. behaviour wiring ----------
console.log("\n-- wiring --");
for (const ev of ["addEventListener(\"input\"", "addEventListener(\"keydown\"", "addEventListener(\"click\"", "hashchange", "addEventListener(\"online\""]) {
  ok(js.includes(ev), "handler: " + ev.replace('addEventListener("', "").replace('"', ""));
}
ok(/history\.replaceState/.test(js) && /readHash/.test(js), "deep-link read + write wired");
ok(/localStorage\.setItem/.test(js) && /localStorage\.getItem/.test(js), "storage used (theme, saved, cache)");
ok(/navigator\.clipboard/.test(js) && /execCommand\("copy"\)/.test(js), "clipboard has a file:// fallback");
ok(/try\s*{[^}]*localStorage\.(get|set)Item[^}]*}\s*catch/.test(js), "storage calls guarded");
ok(/try\s*{[^}]*history\.replaceState[^}]*}\s*catch/.test(js), "history calls guarded");
ok(/setTimeout\(\(\) => \{ netTimer = null; lookupOnline\(key\); \}, 550\)/.test(js), "debounced lookup wired");
ok(/function queueLookup/.test(js) && /function lookupOnline/.test(js), "every query path reaches lookupOnline");

// ---------- 5. no built-in word list ----------
console.log("\n-- no built-in data --");
ok(!/const RAW\b/.test(html), "no sheet rows in the file");
ok(!/docs\.google\.com|spreadsheets\.google/i.test(html), "no source-sheet link");
ok(!/\bWORDS\b/.test(html), "no WORDS index");
ok(/const SUGGESTIONS = \["arduous", "procrastinate", "serendipity", "diligent"\]/.test(js),
   "only the 4 example queries are hard-coded");
ok(!/snowflake is ephemeral|on the thin ice|berbohong atau berpura-pura/.test(html), "no sheet content carried over");

// ---------- 6. no external deps ----------
console.log("\n-- network --");

// The app renders with the network unplugged; only the lookup calls and the
// attribution links may point outside. A remote ASSET (script, stylesheet,
// font, image) must never appear.
const srcs = [...html.matchAll(/\bsrc="([^"]*)"/g)].map(m => m[1]);
ok(srcs.every(u => !/^https?:/i.test(u)), "no remote scripts, fonts or images", srcs);

const cssLinks = [...html.matchAll(/<link[^>]+href="([^"]+)"/g)].map(m => m[1]);
ok(cssLinks.every(u => !/^https?:/i.test(u)), "no remote stylesheets", cssLinks);

ok(!/@import\s+url\(\s*['"]?https?:/i.test(html), "no remote @import");
ok(!/fonts\.googleapis|cdn\.jsdelivr|cdnjs|unpkg\.com|bundle\.js/i.test(html), "no CDN references");

const hrefs = [...html.matchAll(/\bhref="(https?:[^"]+)"/g)].map(m => m[1]);
const ALLOWED_LINKS = [
  "https://dictionaryapi.dev/",                  // definitions
  "https://mymemory.translated.net/"             // translations
];
ok(hrefs.every(u => ALLOWED_LINKS.some(a => u.startsWith(a))),
   "every external link is a known attribution page", hrefs.filter(u => !ALLOWED_LINKS.some(a => u.startsWith(a))));

// the endpoints the app actually calls must be HTTPS
const endpoints = [...new Set([...html.matchAll(/"(https:\/\/[a-z0-9.-]+\/[^"]*)"/gi)]
  .map(m => m[1]).filter(u => /api|translate/i.test(u)))];
ok(endpoints.length >= 3, "the lookup endpoints are present", endpoints.length);
ok(endpoints.every(u => u.startsWith("https://")), "lookup endpoints are https", endpoints);

// every network call goes through the single guarded helper
const rawFetches = [...html.matchAll(/(?<!function )\bfetch\(/g)].length;
ok(rawFetches === 1, "all lookups funnel through one fetch helper", rawFetches);
ok(!/<img/i.test(html), "no image files needed (icons are inline SVG)");

// ---------- 7. typography / encoding ----------
console.log("\n-- encoding --");
const bad = html.match(/Ã|â€|Â/g);
ok(!bad, "no mojibake", bad && bad.length);
ok(html.includes("Kata Sulit Inggris \u2013 Indonesia"), "en dash in the app name");
ok(/<meta charset="utf-8">/i.test(html), "utf-8 declared");
const nonAscii = [...new Set([...html.matchAll(/[^\x00-\x7F]/g)].map(m => m[0]))];
ok(nonAscii.every(c => "\u2013\u2014\u2026\u201c\u201d\u00b7\u2192\u21d2".includes(c)),
  "only intentional typography is non-ASCII", nonAscii.map(c => "U+" + c.codePointAt(0).toString(16)).join(" "));

console.log(fail === 0 ? "\nSTATIC AUDIT PASSED\n" : `\n${fail} ISSUE(S)\n`);
process.exit(fail ? 1 : 0);
