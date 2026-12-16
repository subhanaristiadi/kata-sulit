// Inspect the exact JSON shapes the app will consume, so the parser matches reality.
const cases = [
  ["dictapi ok",      "https://api.dictionaryapi.dev/api/v2/entries/en/abandon"],
  ["dictapi phrase",  "https://api.dictionaryapi.dev/api/v2/entries/en/buckle%20up"],
  ["dictapi 404",     "https://api.dictionaryapi.dev/api/v2/entries/en/asdkjhqwe"],
  ["wiktionary",      "https://en.wiktionary.org/api/rest_v1/page/definition/abandon"],
  ["mymemory phrase", "https://api.mymemory.translated.net/get?q=look%20forward%20to&langpair=en%7Cid"],
  ["datamuse",        "https://api.datamuse.com/words?sp=abandon&md=d&max=3"],
];

const short = (s, n = 190) => String(s).replace(/\s+/g, " ").slice(0, n);

(async () => {
  for (const [name, url] of cases) {
    try {
      const r = await fetch(url);
      const txt = await r.text();
      console.log(`\n=== ${name} → HTTP ${r.status} len=${txt.length}`);
      let j = null;
      try { j = JSON.parse(txt); } catch { console.log("  (not json) " + short(txt)); continue; }

      if (name.startsWith("dictapi")) {
        if (Array.isArray(j)) {
          j.slice(0, 2).forEach((e, i) => {
            console.log(`  [${i}] word=${e.word} phonetic=${e.phonetic ?? "-"} meanings=${e.meanings.length}`);
            e.meanings.slice(0, 3).forEach(m => {
              const ex = m.definitions.filter(d => d.example);
              console.log(`      pos=${m.partOfSpeech} defs=${m.definitions.length} withExample=${ex.length}`);
              if (ex[0]) console.log(`         ex: ${short(ex[0].example, 120)}`);
              console.log(`         d1: ${short(m.definitions[0].definition, 100)}`);
            });
          });
        } else {
          console.log("  keys:", Object.keys(j).join(","), "|", short(JSON.stringify(j), 140));
        }
      }
      else if (name === "wiktionary") {
        console.log("  langs:", Object.keys(j).join(","));
        const en = j.en || [];
        en.slice(0, 3).forEach(m => {
          console.log(`  pos=${m.partOfSpeech} defs=${m.definitions.length}`);
          const withEx = m.definitions.filter(d => d.examples && d.examples.length);
          console.log(`     withExamples=${withEx.length}/${m.definitions.length}`);
          if (withEx[0]) console.log(`     ex: ${short(withEx[0].examples[0].example, 130)}`);
          console.log(`     d1(raw): ${short(m.definitions[0].definition, 150)}`);
          console.log(`     d1 keys: ${Object.keys(m.definitions[0]).join(",")}`);
        });
      }
      else if (name.startsWith("mymemory")) {
        console.log("  translatedText:", JSON.stringify(j.responseData.translatedText), "match:", j.responseData.match);
        console.log("  matches:", (j.matches || []).length, (j.matches || []).slice(0, 3).map(m => `${short(m.translation, 40)} (q=${m.quality},mt=${m["created-by"] === "MT!"})`).join(" | "));
      }
      else if (name === "datamuse") {
        j.forEach(d => console.log(`  word=${d.word} defs=${(d.defs || []).length} :: ${short((d.defs || []).join(" || "), 200)}`));
      }
    } catch (e) {
      console.log(`\n=== ${name} → ERROR ${e.name}: ${e.message}`);
    }
  }
})();
