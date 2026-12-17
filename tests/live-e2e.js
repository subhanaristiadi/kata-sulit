// LIVE E2E — proves an online lookup survives a real browser reload.
//
//   node tests/live-e2e.js        (needs Chrome + a connection)
//
// The stubbed render test cannot prove that localStorage works on file://, nor
// that the public dictionary really answers. This loads the real page twice in
// the same Chrome profile:
//   pass 1  boot with an empty My list, type a word, wait for the live lookup,
//           click "Save to my list"; what it saw is written into localStorage
//   pass 2  load the page again and assert the word is already in My list, with
//           the translation / definition / example the live lookup produced
//
// Chrome's --dump-dom captures the DOM at load, before async work finishes, so
// pass 1 only acts (recording findings in localStorage) and pass 2 does all the
// reporting, which it can do synchronously from what pass 1 left behind.
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");

const CHROME = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const WORD = "arduous";
const CAT = "Adjective";

const root = path.join(__dirname, "..");
const source = fs.readFileSync(path.join(root, "index.html"), "utf8");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "katae2e-"));
const profile = path.join(tmp, "profile");
const page = path.join(tmp, "e2e.html");
const url = "file:///" + page.replace(/\\/g, "/");

/* the probe writes into <title> because that is what --dump-dom gives back */
const probe = body => `
<script>
(function () {
  var t = document.createElement("title");
  t.textContent = "PROBE::no-report";
  document.head.appendChild(t);
  var out = [];
  try { ${body} } catch (e) { out.push("THREW " + e.message); }
  t.textContent = "PROBE::" + out.join(" || ");
})();
</script>`;

function load(body) {
  fs.writeFileSync(page, source.replace("</body>", probe(body) + "\n</body>"), "utf8");
  const r = spawnSync(CHROME, [
    "--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check",
    "--disable-extensions", "--run-all-compositor-stages-before-draw",
    "--user-data-dir=" + profile, "--window-size=1200,900",
    "--virtual-time-budget=40000", "--dump-dom", url
  ], { encoding: "utf8", timeout: 180000 });
  const m = (r.stdout || "").match(/PROBE::([\s\S]*?)<\/title>/);
  return m ? m[1].split(" || ").filter(Boolean) : ["NO PROBE OUTPUT (stdout " + (r.stdout || "").length + " bytes)"];
}

let fail = 0;
const ok = (cond, label, extra) => {
  if (cond) console.log("  . " + label);
  else { fail++; console.log("  X " + label + (extra !== undefined ? "  [" + JSON.stringify(extra) + "]" : "")); }
};

/* ---------- pass 1: empty list, live lookup, save (acts; reports later) ---------- */
console.log("\n-- pass 1: boot empty, look " + WORD + " up online, save it --");
const p1 = load(`
  var note = {
    saved: SAVED.length,
    hint: document.querySelector("#list").innerHTML.indexOf("Nothing saved yet") >= 0,
    chipsHidden: document.querySelector("#chips").hidden,
    headHidden: document.querySelector("#listHead").hidden,
    randHidden: document.querySelector("#randBtn").hidden,
    net: state.net === null
  };

  var box = document.querySelector("#q");
  box.value = ${JSON.stringify(WORD)};
  document.querySelector("#searchWrap").classList.add("has-value");
  box.dispatchEvent(new Event("input"));

  var tries = 0;
  var t = setInterval(function () {
    tries++;
    var n = state.net;
    if (!n) return;
    if (n.status === "ok") {
      clearInterval(t);
      var html = document.querySelector("#detail").innerHTML;
      note.status = "ok";
      note.live = html.indexOf("Just looked up") >= 0;
      note.tr = n.entry.tr;
      note.cat = n.entry.cat;
      note.def = n.entry.def;
      note.ex = n.entry.ex;
      note.meanings = (n.entry.meanings || []).length;
      note.via = n.entry.trVia;
      document.querySelector("#saveBtn").click();
      note.savedAfterClick = SAVED.length;
      note.hintGone = document.querySelector("#list").innerHTML.indexOf("Nothing saved yet") < 0;
      note.rowsAfterSave = (document.querySelector("#list").innerHTML.match(/class="row(?:\\s[^"]*)?"/g) || []).length;
      try { localStorage.setItem("e2e.note", JSON.stringify(note)); } catch (e) { note.err = String(e); }
    } else if (n.status === "error" || n.status === "notfound" || n.status === "offline" || tries > 300) {
      clearInterval(t);
      note.status = n.status;
      note.tries = tries;
      try { localStorage.setItem("e2e.note", JSON.stringify(note)); } catch (e) {}
    }
  }, 100);

  out.push("armed");
`);
console.log("    " + (p1[0] === "armed" ? "probe armed, lookup started" : p1.join(" | ")));

/* ---------- pass 2: reload and check what persisted ---------- */
console.log("\n-- pass 2: reload (all assertions) --");
const got = load(`
  var note = {};
  try { note = JSON.parse(localStorage.getItem("e2e.note") || "{}"); } catch (e) {}
  var saved = loadSaved().filter(function (s) { return s.key === ${JSON.stringify(WORD)}; })[0] || null;
  var cached = cacheGet(${JSON.stringify(WORD)});

  out.push("p1saved=" + note.saved);
  out.push("p1hint=" + note.hint);
  out.push("p1chipsHidden=" + note.chipsHidden);
  out.push("p1headHidden=" + note.headHidden);
  out.push("p1randHidden=" + note.randHidden);
  out.push("p1net=" + note.net);
  out.push("p1status=" + note.status);
  out.push("p1live=" + note.live);
  out.push("p1tr=" + (note.tr || ""));
  out.push("p1cat=" + (note.cat || ""));
  out.push("p1def=" + (note.def || ""));
  out.push("p1ex=" + (note.ex || ""));
  out.push("p1meanings=" + note.meanings);
  out.push("p1via=" + (note.via || ""));
  out.push("p1savedAfterClick=" + note.savedAfterClick);
  out.push("p1hintGone=" + note.hintGone);
  out.push("p1rowsAfterSave=" + note.rowsAfterSave);

  out.push("saved=" + SAVED.length);
  out.push("rows=" + (document.querySelector("#list").innerHTML.match(/class="row(?:\\s[^"]*)?"/g) || []).length);
  out.push("inList=" + (document.querySelector("#list").innerHTML.indexOf('data-key="${WORD}"') >= 0));
  out.push("isSaved=" + isSaved(${JSON.stringify(WORD)}));
  out.push("cat=" + (saved ? saved.cat : ""));
  out.push("tr=" + (saved ? saved.tr : ""));
  out.push("def=" + (saved ? saved.def : ""));
  out.push("ex=" + (saved ? saved.ex : ""));
  out.push("via=" + (saved ? saved.trVia : ""));
  out.push("meanings=" + (saved ? (saved.meanings || []).length : 0));
  out.push("cached=" + (cached ? "yes" : "no"));
  out.push("cachedTr=" + (cached ? cached.tr : ""));
  out.push("storeSaved=" + (String(localStorage.getItem("kataSulit.saved")).indexOf("${WORD}") >= 0));
  out.push("storeCache=" + (String(localStorage.getItem("kataSulit.cache.v2")).indexOf("${WORD}") >= 0));
  out.push("chip=" + (document.querySelector("#chips").innerHTML.indexOf('data-cat="${CAT}"') >= 0));
  out.push("catRegistered=" + (CATEGORIES.indexOf("${CAT}") >= 0));
  out.push("count=" + document.querySelector("#count").textContent);
  out.push("uiVisible=" + (!document.querySelector("#chips").hidden && !document.querySelector("#listHead").hidden && !document.querySelector("#randBtn").hidden));
  out.push("net=" + String(state.net));
  out.push("hash=" + location.hash);

  // opening the saved word must need nothing but storage
  selectSaved(${JSON.stringify(WORD)});
  var card = document.querySelector("#detail").innerHTML;
  out.push("cardWord=" + new RegExp(">\\\\s*" + ${JSON.stringify(WORD)} + "\\\\s*<", "i").test(card));
  out.push("cardTr=" + (saved && saved.tr ? card.indexOf(saved.tr) >= 0 : false));
  out.push("cardEx=" + (saved && saved.ex ? card.indexOf("class=\\"example\\"") >= 0 : false));
  out.push("cardBadge=" + (card.indexOf("badge") >= 0 && card.indexOf("Saved") >= 0));
  out.push("cardRemove=" + (card.indexOf('id="unsaveBtn"') >= 0));
  out.push("selectedRow=" + (document.querySelector("#list").innerHTML.indexOf('class="row on"') >= 0));
`);
for (const line of got) if (/^(p1saved|p1status|p1tr|saved|rows|tr|cached|net)=/.test(line)) console.log("    " + line);
const get = k => (got.find(l => l.startsWith(k + "=")) || "").slice(k.length + 1);

console.log("\n-- pass 1, as recorded --");
ok(get("p1saved") === "0", "the first run started with an empty My list", get("p1saved"));
ok(get("p1hint") === "true", "it showed the 'Nothing saved yet' hint", get("p1hint"));
ok(get("p1chipsHidden") === "true" && get("p1headHidden") === "true" && get("p1randHidden") === "true",
   "the list header, chips and shuffle were hidden");
ok(get("p1net") === "true", "nothing was looked up before typing");
if (get("p1status") !== "ok") {
  console.log("  X the live lookup did not succeed — is there a connection? [" + get("p1status") + "]");
  fail++;
}
ok(get("p1status") === "ok", "the live lookup succeeded", get("p1status"));
ok(get("p1live") === "true", "the card was marked 'Just looked up' (not local, not cached)");
ok(get("p1tr").length > 0 && get("p1tr").toLowerCase() !== WORD, "the translator answered", get("p1tr"));
ok(get("p1cat") === CAT, "the dictionary's part of speech became the category", get("p1cat"));
ok(get("p1def").length > 0, "a definition came back", (get("p1def") || "").slice(0, 48) + "…");
ok(get("p1ex").length > 0, "an example sentence came back", (get("p1ex") || "").slice(0, 48) + "…");
ok(Number(get("p1meanings")) >= 1, "at least one meaning", get("p1meanings"));
ok(get("p1via").length > 0, "the translator is named", get("p1via"));
ok(get("p1savedAfterClick") === "1", "Save to my list added exactly one word", get("p1savedAfterClick"));
ok(get("p1hintGone") === "true", "the empty hint disappeared at once", get("p1hintGone"));
ok(get("p1rowsAfterSave") === "1", "one row appeared", get("p1rowsAfterSave"));

console.log("\n-- pass 2, after the reload --");
ok(get("saved") === "1", "My list holds one word", get("saved"));
ok(get("rows") === "1" && get("inList") === "true", "it is already in the sidebar at boot");
ok(get("isSaved") === "true", "isSaved() agrees");
ok(get("cat") === CAT, "the category survived", get("cat"));
ok(get("tr") === get("p1tr") && get("tr").length > 0, "the translation survived verbatim", get("tr"));
ok(get("def") === get("p1def") && get("def").length > 0, "the definition survived");
ok(get("ex") === get("p1ex") && get("ex").length > 0, "the example survived");
ok(get("via") === get("p1via") && get("via").length > 0, "the translator credit survived", get("via"));
ok(Number(get("meanings")) >= 1, "the meanings list survived", get("meanings"));
ok(get("cached") === "yes" && get("cachedTr") === get("tr"), "the lookup is in the offline cache too", get("cached"));
ok(get("storeSaved") === "true", "localStorage.kataSulit.saved holds it on file://");
ok(get("storeCache") === "true", "localStorage.kataSulit.cache.v2 holds it on file://");
ok(get("chip") === "true" && get("catRegistered") === "true", "a filter chip exists for the category");
ok(get("count") === "1 saved", "the count reads '1 saved'", get("count"));
ok(get("uiVisible") === "true", "the list header, chips and shuffle are shown");
ok(get("net") === "null", "no lookup was started at boot", get("net"));
ok(get("hash") === "", "the reload came up without a deep link", get("hash"));

console.log("\n-- opening the saved word needs no network --");
ok(get("cardWord") === "true", "the saved card renders the word");
ok(get("cardTr") === "true", "with its translation");
ok(get("cardEx") === "true", "and its example sentence");
ok(get("cardBadge") === "true", "marked as Saved");
ok(get("cardRemove") === "true", "with a Remove action");
ok(get("selectedRow") === "true", "the sidebar row is selected");

try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
console.log(fail === 0 ? "\nLIVE E2E PASSED\n" : `\n${fail} LIVE ISSUE(S)\n`);
process.exit(fail === 0 ? 0 : 1);
