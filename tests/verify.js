// VERIFY — pure-logic checks for the online-only app.
//
//   node tests/verify.js [path/to/index.html]
//
// There is no word list left to verify; what matters is that nothing is
// hard-coded, the lookup helpers behave, and the page is still one file.
const fs = require("fs");
const path = process.argv[2] || require("path").join(__dirname, "..", "index.html");
const html = fs.readFileSync(path, "utf8");

let fail = 0;
const ok = (cond, msg, extra) => {
  if (!cond) { fail++; console.log("  ✗ " + msg, extra ?? ""); }
  else console.log("  ✓ " + msg);
};

/* ---- run the pure part of the app: helpers + lookup engine ---- */
const start = html.indexOf("/* ============ helpers ============ */");
const end = html.indexOf("/* ============ state ============ */");
if (start < 0 || end < 0) { console.error("EXTRACT FAIL"); process.exit(1); }
const block = html.slice(start, end);

const api = new Function(block + "\nreturn {escapeHtml,escapeRegExp,highlight,slug,fmtDate,timestamp,titleCase,decodeEntities,tidy,sameWord,netKey,pickMeanings,composeEntry};")();

console.log("\n— no built-in word list —");
ok(!/\bRAW\b/.test(html), "no RAW sheet rows in the file");
ok(!/spreadsheet/i.test(html), "no spreadsheet reference");
ok(!/docs\.google\.com/.test(html), "no link to the source sheet");
ok(!/id="statWords"|id="statCats"/.test(html), "the '37 words · 5 categories' counters are gone");
ok(!/berbohong atau berpura-pura|snowflake is ephemeral|pasang sabuk pengaman/.test(html), "no sheet rows embedded");
ok(!/\bWORDS\b/.test(html) && !/CATEGORIES = \[\.\.\.new Set\(.*sheet/.test(html), "no local word index");
ok(/const SUGGESTIONS = \["arduous", "procrastinate", "serendipity", "diligent"\]/.test(html),
   "the only hard-coded words are the 4 example queries in the empty state");

console.log("\n— every search goes online —");
ok(/function queueLookup/.test(html) && /lookupOnline\(key\)/.test(html), "typed queries are handed to lookupOnline");
ok(/function lookupOnline/.test(html) && /fetchDefinitions\(key\), fetchTranslation\(key\)/.test(html),
   "a lookup asks the dictionary and the translator");
ok(!/scoreHead|scoreTranslation|currentList/.test(html), "no local search scoring remains");
ok(/setTimeout\(\(\) => \{ netTimer = null; lookupOnline\(key\); \}, 550\)/.test(html),
   "the debounced request is still there (only the wait is local)");

console.log("\n— search / normalization —");
ok(api.netKey("  Mixed   CASE  ") === "mixed case", "netKey normalises whitespace and case");
ok(api.netKey("buckle\nup") === "buckle up", "a newline in the query is collapsed");
ok(api.sameWord("Arduous!", "arduous") === true, "sameWord ignores case and punctuation");
ok(api.sameWord("the work", "work") === false, "sameWord does not accept partial matches");
ok(api.sameWord("Serendipity", "serendipity") === true, "an echoed translation is detected");

console.log("\n— formatting —");
ok(api.fmtDate("2026-08-02") === "2 Aug 2026", "date formatting", api.fmtDate("2026-08-02"));
ok(api.fmtDate("2026-08-02 15:39") === "2 Aug 2026", "date with a time is accepted", api.fmtDate("2026-08-02 15:39"));
ok(api.fmtDate("2026-06-17 0:11") === "17 Jun 2026", "midnight hour date", api.fmtDate("2026-06-17 0:11"));
ok(api.fmtDate("") === "", "an empty date stays empty");
ok(api.timestamp("2026-08-02") > api.timestamp("2026-06-17"), "timestamps order correctly");
ok(api.timestamp("2026-08-02 15:39") > api.timestamp("2026-08-02 9:00"), "times on the same day order too");

console.log("\n— html tidying —");
ok(api.decodeEntities("Tom &amp; Jerry &#39;x&#39; &quot;q&quot; &lt;b&gt;") === `Tom & Jerry 'x' "q" <b>`,
   "entities decoded", api.decodeEntities("Tom &amp; Jerry &#39;x&#39; &quot;q&quot; &lt;b&gt;"));
ok(api.tidy("  a\n  b &amp; c  ") === "a b & c", "whitespace collapsed and entities decoded", api.tidy("  a\n  b &amp; c  "));
ok(api.tidy(null) === "", "null becomes an empty string");
ok(api.titleCase("part of speech") === "Part Of Speech", "part of speech title-cased");

console.log("\n— picking meanings —");
const picked = api.pickMeanings([
  { pos: "verb", def: "a", ex: "", syn: [] },
  { pos: "verb", def: "b", ex: "example for b", syn: [] },
  { pos: "noun", def: "c", ex: "", syn: [] }
]);
ok(picked.length === 2, "one meaning per part of speech", picked.length);
ok(picked[0].pos === "verb" && picked[0].def === "b", "a meaning with an example is preferred", picked[0]);
ok(picked[1].def === "c", "the other part of speech still gets a row");
const dup = api.pickMeanings([
  { pos: "noun", def: "same", ex: "", syn: [] },
  { pos: "noun", def: "same", ex: "", syn: [] }
]);
ok(dup.length === 1, "duplicate definitions collapse", dup.length);
const capped = api.pickMeanings(
  ["noun", "verb", "adjective", "adverb"].map((pos, i) => ({ pos, def: "def " + i, ex: "", syn: [] }))
);
ok(capped.length === 3, "at most three meanings are kept", capped.length);

console.log("\n— composing an entry —");
const dict = {
  head: "Arduous",
  phonetic: "/ˈɑː.dju.əs/",
  meanings: [{ pos: "adjective", def: "Needing great effort.", ex: "An arduous climb.", syn: ["hard", "tough"] }]
};
const e = api.composeEntry("arduous", dict, { tr: "sulit", via: "MyMemory" });
ok(e.key === "arduous", "the lookup key is the normalized query");
ok(e.head === "Arduous", "the dictionary's spelling is shown");
ok(e.cat === "Adjective", "the part of speech becomes the category", e.cat);
ok(e.tr === "sulit" && e.trVia === "MyMemory", "translation + which translator answered");
ok(e.def === "Needing great effort.", "first definition becomes the headline meaning");
ok(e.ex === "An arduous climb.", "example sentence kept");
ok(e.meanings.length === 1 && e.meanings[0].syn[0] === "hard", "synonyms kept");
ok(/^\d{4}-\d{2}-\d{2}$/.test(e.added), "the day it was looked up is recorded", e.added);

const noDict = api.composeEntry("qzxqzx", null, { tr: "x", via: "Google Translate" });
ok(noDict.cat === "Vocabulary" && noDict.head === "qzxqzx", "no dictionary entry → Vocabulary", noDict.cat);
ok(noDict.def === "" && noDict.ex === "" && noDict.meanings.length === 0, "an empty dictionary part is allowed");
ok(noDict.trVia === "Google Translate", "the fallback translator is recorded");
ok(api.composeEntry("ice cream", null, null).cat === "Phrase", "a multi-word phrase without a dictionary entry → Phrase");
ok(api.composeEntry("x", { meanings: [{ pos: "exclamation", def: "d" }] }, null).cat === "Interjection",
   "exclamation is shown as Interjection");
ok(api.composeEntry("run", { meanings: [{ pos: "verb", def: "d" }] }, null).cat === "Verb", "verb category");
ok(api.composeEntry("run", { meanings: [{ pos: "noun", def: "d" }] }, null).cat === "Noun", "noun category");
ok(api.composeEntry("run", { meanings: [{ pos: "adverb", def: "d" }] }, null).cat === "Adverb", "adverb category");

console.log("\n— example highlighting —");
ok(api.highlight("The nasty weather made our trip unpleasant.", "nasty").includes("<mark>nasty</mark>"), "highlights headword");
ok(api.highlight("She walked in with her eyes wide open today.", "Eyes wide open").includes("<mark>eyes wide open</mark>"),
   "highlights multi-word phrase case-insensitively");
ok(api.highlight("He was bluffin' about it.", "bluffin").includes("<mark>bluffin</mark>"), "handles apostrophe");
ok(api.highlight("<script>alert(1)</script>", "script").includes("&lt;"), "html is escaped before highlighting");
ok(/<mark>two-time<\/mark>/i.test(api.highlight("He was a two-time lover.", "two-time")), "hyphenated headword highlights");
ok(!api.highlight("A plain sentence.", "arduous").includes("<mark"), "no mark when the word is absent");
ok(api.highlight("The beauty of ephemeral things.", "ephemeral") === "The beauty of <mark>ephemeral</mark> things.", "exact mark");
ok(api.highlight("An arduous climb.", "Arduous") === "An <mark>arduous</mark> climb.", "mark keeps the source casing");

console.log("\n— css class slugs —");
ok(api.slug("Adjective") === "adjective", "slug Adjective", api.slug("Adjective"));
ok(api.slug("Phrasal Verb") === "phrasal-verb", "slug Phrasal Verb", api.slug("Phrasal Verb"));
ok(api.slug("Daily Life") === "daily-life", "slug Daily Life", api.slug("Daily Life"));

console.log("\n— the page itself —");
const count = (re) => (html.match(re) || []).length;
ok(count(/<script/g) === 1 && count(/<\/script>/g) === 1, "exactly one script block");
ok(count(/<style/g) === 1 && count(/<\/style>/g) === 1, "exactly one style block");
ok(!/\bsrc="https?:/i.test(html), "no external asset dependencies (renders offline)");
ok(!/<link[^>]+href="https?:/i.test(html), "no remote stylesheets");
ok(html.includes("<title>Kata Sulit Inggris – Indonesia</title>"), "page title kept");
ok(/class="eyebrow">Kata Sulit Inggris – Indonesia</.test(html), "app name kept in the eyebrow");
ok(/Any English word/.test(html) && /looked up online/.test(html), "header says the lookup is online");
ok(html.includes("api.dictionaryapi.dev") && html.includes("api.mymemory.translated.net") && html.includes("translate.googleapis.com"),
   "the three lookup endpoints are referenced");
for (const cat of ["noun", "verb", "adjective", "adverb", "phrase", "vocabulary", "interjection"]) {
  ok(html.includes(".cat-" + cat), "css palette defined for " + cat);
}
ok(/id="q"/.test(html) && /id="chips"/.test(html) && /id="list"/.test(html) && /id="detail"/.test(html), "core UI ids present");
ok(!/id="statWords"/.test(html), "no word-count header stat");
ok(/Save to my list/.test(html) && /Nothing saved yet/.test(html), "My list hint + save action present");

console.log(fail === 0 ? "\nALL CHECKS PASSED\n" : `\n${fail} CHECK(S) FAILED\n`);
process.exit(fail === 0 ? 0 : 1);
