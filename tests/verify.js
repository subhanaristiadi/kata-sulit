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

const api = new Function(block + "\nreturn {escapeHtml,escapeRegExp,highlight,slug,fmtDate,timestamp,titleCase,decodeEntities,tidy,sameWord,netKey,pickMeanings,composeEntry,chooseTranslation,readParams,parseAuthRedirect,authMessage,jwtClaims,rowTs,localStamp,fmtStamp,xmlEsc,utf8Bytes,crc32,zipStore,buildXlsx,cloudCfg};")();

console.log("\n— no built-in word list —");
ok(!/\bRAW\b/.test(html), "no RAW sheet rows in the file");
ok(!/docs\.google\.com|spreadsheets\.google/i.test(html), "no link to a Google Sheet");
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

console.log("\n— choosing a translation —");
const trDict = pos => ({ meanings: [{ pos }] });
const pick = (word, src, pos) => api.chooseTranslation(word, src, trDict(pos));
ok(pick("internet", { mem: "Lembur", gtx: "Internet", gdict: [{ pos: "noun", tr: "Internet" }] }, "noun") === null,
   "a lone MyMemory answer is rejected when Google only echoes");
const facadePick = pick("facade", { mem: "bangunannya.", gtx: "fasad", gdict: [{ pos: "noun", tr: "muka bangunan" }] }, "noun");
ok(facadePick && facadePick.tr === "muka bangunan" && facadePick.via === "Google Dictionary",
   "a sentence-like MyMemory answer loses to the dictionary gloss", facadePick);
const startupPick = pick("startup", { mem: "Awalan", gtx: "rintisan", gdict: [{ pos: "verb", tr: "memulai" }] }, "noun");
ok(startupPick && startupPick.tr === "rintisan" && startupPick.via === "Google Translate",
   "Google wins when the dictionary gloss is a different part of speech", startupPick);
const ughPick = pick("ugh", { mem: "ugh", gtx: "ya", gdict: [{ pos: "interjection", tr: "Eh!" }] }, "interjection");
ok(ughPick && ughPick.tr === "Eh!" && ughPick.via === "Google Dictionary",
   "the interjection gloss beats a literal translation", ughPick);
const serendipityPick = pick("serendipity", { mem: "kebetulan yang indah", gtx: "keberuntungan", gdict: [] }, "noun");
ok(serendipityPick && serendipityPick.tr === "kebetulan yang indah" && serendipityPick.via === "MyMemory",
   "a descriptive MyMemory gloss for one word stays accepted", serendipityPick);
const phrasePick = pick("buckle up", { mem: "kenakan sabuk pengaman", gtx: "kencangkan sabuk pengaman", gdict: null }, "verb");
ok(phrasePick && phrasePick.tr === "kenakan sabuk pengaman" && phrasePick.via === "MyMemory",
   "a valid phrase translation stays accepted", phrasePick);
ok(pick("online", { mem: "online", gtx: "on line", gdict: [] }, "adjective") === null,
   "a spaced echo such as 'on line' is rejected");
ok(pick("hotel", { mem: "hotel", gtx: "hotel", gdict: [{ pos: "noun", tr: "rumah penginapan" }] }, "noun") === null,
   "when both translators echo the word, a dictionary gloss does not override the echo rule");
const hmmPick = pick("hmm", { mem: "jmm", gtx: "Hmm", gdict: [{ pos: "interjection", tr: "Sih!" }] }, "interjection");
ok(hmmPick && hmmPick.tr === "Sih!" && hmmPick.via === "Google Dictionary",
   "a Google-only echo still lets the matching dictionary gloss through", hmmPick);
ok(pick("c est la vie", { mem: "c'est la vie.", gtx: "Ini adalah pemandangan yang indah", gdict: null }, "") === null,
   "a full sentence instead of a phrase translation is rejected");
const arduousPick = pick("arduous", { mem: "sulit", gtx: "sulit", gdict: [{ pos: "adjective", tr: "sulit" }] }, "adjective");
ok(arduousPick && arduousPick.tr === "sulit" && arduousPick.via === "MyMemory",
   "an agreeing common-word translation stays accepted", arduousPick);
const resumePick = pick("resume", { mem: "Lanjutkan", gtx: "melanjutkan",
  gdict: [{ pos: "noun", tr: "ringkasan" }, { pos: "verb", tr: "menyimpulkan" }] }, "verb");
ok(resumePick && resumePick.tr === "Lanjutkan" && resumePick.via === "MyMemory",
   "agreeing translators keep MyMemory's phrasing", resumePick);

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

console.log("\n— account links (pure) —");
const shipped = api.cloudCfg();
ok(shipped && /^https:\/\/[a-z0-9]+\.supabase\.co$/.test(shipped.url), "the shipped project URL is a Supabase project", shipped && shipped.url);
ok(shipped && /^sb_publishable_[A-Za-z0-9_-]+$/.test(shipped.key), "the shipped key is the public publishable key");
globalThis.window = { KATA_SULIT_CLOUD: { url: "", key: "" } };
ok(api.cloudCfg() === null, "an explicit empty override turns accounts off");
globalThis.window = { KATA_SULIT_CLOUD: { url: "http://127.0.0.1:9/", key: "k" } };
const over = api.cloudCfg();
ok(over && over.url === "http://127.0.0.1:9" && over.key === "k", "an override wins over the shipped project", over);
delete globalThis.window;
const tokHash = "#access_token=AAA.bbb.ccc&refresh_token=rrr&expires_in=3600&type=recovery";
const rd = api.parseAuthRedirect(tokHash, "");
ok(rd && rd.kind === "token" && rd.access === "AAA.bbb.ccc" && rd.refresh === "rrr", "recovery hash → tokens", rd);
ok(rd && rd.type === "recovery" && rd.expires === 3600, "link type and lifetime are read");
const ere = api.parseAuthRedirect("#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired", "");
ok(ere && ere.kind === "error" && /invalid or has expired/.test(ere.error), "expired link → error text", ere);
ok(api.parseAuthRedirect("", "?code=abc123").kind === "code", "a PKCE ?code= is recognised");
ok(api.parseAuthRedirect("#arduous", "") === null, "a plain #word is not an auth link");
ok(api.parseAuthRedirect("", "") === null, "empty URL → nothing");
const amp = api.parseAuthRedirect("#type=signup&access_token=t&refresh_token=r", "");
ok(amp && amp.kind === "token" && amp.type === "signup", "a signup confirmation link is a token link");
ok(api.readParams("#a=1&b=two+words&c=x%26y").b === "two words", "query decoding handles + and escapes");
ok(api.authMessage(0, null).includes("reach the server"), "status 0 → connection message", api.authMessage(0, null));
ok(api.authMessage(400, { error_code: "invalid_credentials", msg: "Invalid login credentials" }).includes("don't match"),
   "wrong password → friendly message", api.authMessage(400, { error_code: "invalid_credentials" }));
ok(api.authMessage(400, { error_code: "email_not_confirmed", msg: "Email not confirmed" }).includes("Confirm your email"),
   "unconfirmed email → friendly message");
ok(api.authMessage(422, { error_code: "user_already_exists", msg: "User already registered" }).includes("already has an account"),
   "existing email → friendly message");
ok(api.authMessage(422, { error_code: "weak_password", msg: "Password should be at least 6 characters" }).includes("stronger password"),
   "weak password → friendly message");
ok(api.authMessage(429, { msg: "Request rate limit reached" }).includes("Too many attempts"), "rate limit → friendly message");
const claims = api.jwtClaims("x." + Buffer.from(JSON.stringify({ sub: "u-1", email: "a@b.co" })).toString("base64url") + ".y");
ok(claims && claims.sub === "u-1" && claims.email === "a@b.co", "a JWT payload is readable", claims);
ok(api.jwtClaims("not-a-jwt") === null, "a non-JWT token is reported as such");

console.log("\n— history rows (pure) —");
ok(api.rowTs({ lastTs: 1700000000000, last: "2020-01-01T00:00:00Z" }) === 1700000000000, "the last-lookup moment drives the order");
ok(api.rowTs({ last: "2026-08-02T10:00:00Z" }) === Date.parse("2026-08-02T10:00:00Z"), "an ISO date works too");
ok(api.rowTs({ added: "2026-08-02" }) === api.timestamp("2026-08-02"), "a saved word falls back to its save date");
ok(api.rowTs(null) === 0, "no row → 0");
const iso = "2026-08-02T15:39:00Z";
const dd = new Date(iso), pad = n => (n < 10 ? "0" : "") + n;
const wantStamp = dd.getFullYear() + "-" + pad(dd.getMonth() + 1) + "-" + pad(dd.getDate()) + " " + pad(dd.getHours()) + ":" + pad(dd.getMinutes());
ok(api.localStamp(iso) === wantStamp, "ISO → local YYYY-MM-DD HH:MM", [api.localStamp(iso), wantStamp]);
ok(api.fmtStamp(iso) === api.fmtDate(wantStamp), "and a readable date on top", api.fmtStamp(iso));
ok(api.localStamp("") === "", "an empty timestamp stays empty");

console.log("\n— the Excel writer (pure) —");
ok(api.utf8Bytes("sulit — é").length === 12, "UTF-8 encoding", api.utf8Bytes("sulit — é").length);
ok(api.crc32(api.utf8Bytes("123456789")) === 0xCBF43926, "crc32 matches the standard check value", api.crc32(api.utf8Bytes("123456789")).toString(16));
ok(api.xmlEsc('a<b>&"c') === "a&lt;b&gt;&amp;&quot;c", "XML escaping", api.xmlEsc('a<b>&"c'));
ok(api.xmlEsc("a\u0000b\u001fc") === "abc", "control characters are dropped from XML");
ok(api.xmlEsc(null) === "" && api.xmlEsc(undefined) === "", "missing values become empty text");

function unzip(buf) {
  // read the stored (uncompressed) ZIP this app writes, and check every checksum
  const files = {}, problems = [];
  let p = 0;
  while (p + 4 <= buf.length && buf.readUInt32LE(p) === 0x04034b50) {
    const method = buf.readUInt16LE(p + 8);
    const crc = buf.readUInt32LE(p + 14);
    const size = buf.readUInt32LE(p + 18);
    const nameLen = buf.readUInt16LE(p + 26);
    const extraLen = buf.readUInt16LE(p + 28);
    const name = buf.toString("utf8", p + 30, p + 30 + nameLen);
    const start = p + 30 + nameLen + extraLen;
    const data = buf.subarray(start, start + size);
    if (method !== 0) problems.push("method " + method + " for " + name);
    if (api.crc32(data) !== crc) problems.push("crc mismatch for " + name);
    files[name] = data;
    p = start + size;
  }
  // central directory + end record
  const cd = [];
  let q = p;
  while (q + 4 <= buf.length && buf.readUInt32LE(q) === 0x02014b50) {
    const nameLen = buf.readUInt16LE(q + 28);
    const extraLen = buf.readUInt16LE(q + 30);
    const commentLen = buf.readUInt16LE(q + 32);
    const localAt = buf.readUInt32LE(q + 42);
    cd.push({ name: buf.toString("utf8", q + 46, q + 46 + nameLen), localAt });
    q += 46 + nameLen + extraLen + commentLen;
  }
  const eocdAt = q;
  const eocd = buf.readUInt32LE(eocdAt) === 0x06054b50;
  const total = eocd ? buf.readUInt16LE(eocdAt + 10) : -1;
  const cdSize = eocd ? buf.readUInt32LE(eocdAt + 12) : -1;
  const cdAt = eocd ? buf.readUInt32LE(eocdAt + 16) : -1;
  return { files, problems, cd, eocd, total, cdSize, cdAt, cdStart: p, eocdAt, end: q };
}

const sampleRows = [
  { key: "serendipity", head: "serendipity", cat: "Noun", tr: "kebetulan yang indah", ex: "Finding it was pure serendipity.", def: "The occurrence of happy events by chance.", phonetic: "/ˌser.ənˈdɪp.ə.ti/", trVia: "MyMemory", times: 3, first: "2026-08-01T02:00:00Z", last: "2026-08-02T09:30:00Z" },
  { key: "arduous", head: "arduous", cat: "Adjective", tr: "sulit & <berat>", ex: "An arduous climb <steep>.", def: "Needing great effort.", phonetic: "/ˈɑː.dju.əs/", trVia: "Google Translate", times: 1, first: "2026-07-30T22:00:00Z", last: "2026-07-30T22:00:00Z" }
];
const xlsx = Buffer.from(api.buildXlsx(sampleRows));
ok(xlsx.length > 2000, "the workbook is written", xlsx.length);
const zip = unzip(xlsx);
ok(zip.problems.length === 0, "every entry is stored with a matching crc32", zip.problems);
ok(zip.eocd && zip.total === zip.cd.length && zip.cd.length === 6, "central directory + end record agree on 6 entries", [zip.total, zip.cd.length]);
ok(zip.cdSize === zip.eocdAt - zip.cdAt && zip.cdAt === zip.cdStart, "the directory offsets are consistent", [zip.cdSize, zip.cdAt, zip.cdStart, zip.eocdAt]);
ok(zip.end === zip.cdAt + zip.cdSize, "the end record follows the directory exactly", [zip.end, zip.cdAt + zip.cdSize]);

const part = name => (zip.files[name] ? zip.files[name].toString("utf8") : "");
const partNames = Object.keys(zip.files).sort();
ok(partNames.join("|") === ["[Content_Types].xml", "_rels/.rels", "xl/_rels/workbook.xml.rels", "xl/styles.xml", "xl/workbook.xml", "xl/worksheets/sheet1.xml"].sort().join("|"),
   "the parts an .xlsx needs are all there", partNames);
ok(/^<\?xml version="1\.0" encoding="UTF-8" standalone="yes"\?>/.test(part("xl/workbook.xml")), "each part is an XML declaration + root");
ok(part("[Content_Types].xml").includes('/xl/worksheets/sheet1.xml') && part("[Content_Types].xml").includes('spreadsheetml.sheet.main+xml'),
   "content types name workbook + worksheet");
ok(part("_rels/.rels").includes('Target="xl/workbook.xml"') && part("xl/_rels/workbook.xml.rels").includes('Target="worksheets/sheet1.xml"')
   && part("xl/_rels/workbook.xml.rels").includes('Target="styles.xml"'), "both relationship files point at the right parts");
ok(part("xl/workbook.xml").includes('<sheet name="History" sheetId="1" r:id="rId1"/>'), "one sheet, called History");
ok(part("xl/styles.xml").includes('rgb="FF4A3FBF"') && part("xl/styles.xml").includes("<b/>"), "header style: bold on the app's accent colour");

const sheet = part("xl/worksheets/sheet1.xml");
ok(sheet.includes('<dimension ref="A1:I3"/>'), "dimensions cover header + rows", sheet.slice(0, 400));
ok(sheet.includes('<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>'), "the header row is frozen");
ok(sheet.includes('<autoFilter ref="A1:I3"/>'), "an autofilter covers the table");
const order = ["<dimension", "<sheetViews>", "<sheetFormatPr", "<cols>", "<sheetData>", "<autoFilter"];
ok(order.every((t, i) => sheet.indexOf(t) >= 0 && (i === 0 || sheet.indexOf(order[i - 1]) < sheet.indexOf(t))),
   "elements are in schema order (Excel rejects any other)", order.map(t => sheet.indexOf(t)));
const headers = [...sheet.matchAll(/<c r="[A-I]1"[^>]*><is><t xml:space="preserve">([^<]*)<\/t><\/is><\/c>/g)].map(m => m[1]);
ok(headers.join(" | ") === "Word | Category | Indonesian translation | Example sentence | Definition | Pronunciation | Times looked up | First looked up | Last looked up",
   "the nine headers, in order", headers);
ok(sheet.includes('<c r="A2" t="inlineStr"><is><t xml:space="preserve">serendipity</t></is></c>'), "newest word is the first data row");
ok(sheet.indexOf(">serendipity<") < sheet.indexOf(">arduous<"), "rows are ordered newest lookup first");
ok(sheet.includes("<c r=\"C3\" t=\"inlineStr\"><is><t xml:space=\"preserve\">sulit &amp; &lt;berat&gt;</t></is></c>"), "cell text is XML-escaped");
ok(sheet.includes("An arduous climb &lt;steep&gt;."), "the example is escaped too");
ok(sheet.includes('<c r="G2"><v>3</v></c>') && sheet.includes('<c r="G3"><v>1</v></c>'), "times looked up is a real number cell");
ok(!/<c r="G2"[^>]*t="inlineStr"/.test(sheet), "the number cell is not text");
ok(sheet.includes("2026-08-02") || sheet.includes("2026-08-0"), "the last-looked-up date is written locally");
const localLast = api.localStamp(sampleRows[0].last);
ok(sheet.includes(">" + localLast + "<"), "the last-looked-up stamp is the local date + time", localLast);
ok(sheet.includes(`<col min="1" max="1" width="22" customWidth="1"/>`) || sheet.includes('<col min="1" max="1" width="22"'), "column widths are set");
ok(sheet.includes("<row r=\"1\" ht=\"22\" customHeight=\"1\">"), "the header row has a height");

const blanks = unzip(Buffer.from(api.buildXlsx([])));
const bsheet = blanks.files["xl/worksheets/sheet1.xml"].toString("utf8");
ok(bsheet.includes('<dimension ref="A1:I1"/>') && !bsheet.includes('<row r="2"'), "an empty list still yields a valid header-only sheet");
ok(!bsheet.includes("<v>") && bsheet.includes("<t xml:space=\"preserve\">Word</t>"), "and no data rows");
ok(unzip(Buffer.from(api.buildXlsx(null))).problems.length === 0, "a null argument is tolerated");

console.log("\n— the page itself —");
const count = (re) => (html.match(re) || []).length;
ok(count(/<script/g) === 1 && count(/<\/script>/g) === 1, "exactly one script block");
ok(count(/<style[\s>]/g) === 1 && count(/<\/style[\s>]/g) === 1, "exactly one style block");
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

console.log("\n— accounts + history are wired to Supabase —");
ok(html.includes('url: "https://nbtdcxqxfqxwbuowogco.supabase.co"') && /key: "sb_publishable_[A-Za-z0-9_-]+"/.test(html),
   "the public project URL and publishable key are in place");
ok(/window\.KATA_SULIT_CLOUD/.test(html), "a page-level override exists for tests and self-hosting");
ok(html.includes("/auth/v1") && html.includes("/signup?redirect_to=") && html.includes("/token?grant_type=password")
   && html.includes("/recover?redirect_to=") && html.includes('"/user"') && html.includes('"/logout"'),
   "signup, password login, recovery, password update and logout endpoints are wired");
ok(html.includes("/rest/v1") && html.includes("/rpc/record_lookup") && html.includes("record_lookup"),
   "history rows and the record_lookup RPC are wired");
ok(html.includes("/history?select=") && html.includes("last_seen.desc,word.asc") && html.includes("limit=\" + HISTORY_PAGE"),
   "history is read newest-lookup-first with paging");
ok(html.includes("apikey") && html.includes("Bearer "), "the publishable key and the user's access token travel as headers");
ok(!/service_role/.test(html), "no service-role key anywhere in the page");
ok(/id="authModal"/.test(html) && /id="authBtn"/.test(html) && /id="signOutBtn"/.test(html) && /id="authEmail"/.test(html)
   && /id="authPass"/.test(html) && /id="authPass2"/.test(html) && /id="forgotBtn"/.test(html), "sign in / sign up / reset dialog present");
ok(/id="xlsxBtn"/.test(html) && /kata-sulit-history-/.test(html) && /\.xlsx/.test(html), "Download Excel button present");
const fetches = (html.match(/(?<!function )\bfetch\(/g) || []).length;
ok(fetches === 1, "exactly one fetch() call site in the whole page", fetches);
ok((html.match(/<script/g) || []).length === 1, "still a single self-contained page");

console.log(fail === 0 ? "\nALL CHECKS PASSED\n" : `\n${fail} CHECK(S) FAILED\n`);
process.exit(fail === 0 ? 0 : 1);
