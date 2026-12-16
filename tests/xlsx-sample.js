// Writes a sample history workbook using the app's own buildXlsx(), so the
// real file can be opened by an outside tool (Excel, LibreOffice, unzip).
//
//   node tests/xlsx-sample.js [output.xlsx]
const fs = require("fs");
const path = require("path");

const file = path.join(__dirname, "..", "index.html");
const html = fs.readFileSync(file, "utf8");
const start = html.indexOf("/* ============ helpers ============ */");
const end = html.indexOf("/* ============ state ============ */");
if (start < 0 || end < 0) { console.error("EXTRACT FAIL"); process.exit(1); }
const api = new Function(html.slice(start, end) + "\nreturn { buildXlsx };")();

const rows = [
  { key: "serendipity", head: "serendipity", cat: "Noun", tr: "kebetulan yang indah",
    ex: "Finding it was pure serendipity.", def: "The occurrence of happy events by chance.",
    phonetic: "/ˌser.ənˈdɪp.ə.ti/", trVia: "MyMemory", times: 3,
    first: "2026-08-01T02:00:00Z", last: "2026-08-02T09:30:00Z" },
  { key: "arduous", head: "arduous", cat: "Adjective", tr: "sulit & <berat>",
    ex: "An arduous climb <steep>.", def: "Needing great effort.",
    phonetic: "/ˈɑː.dju.əs/", trVia: "Google Translate", times: 1,
    first: "2026-07-30T22:00:00Z", last: "2026-07-30T22:00:00Z" },
  { key: "procrastinate", head: "procrastinate", cat: "Verb", tr: "menunda",
    ex: "Don't procrastinate.", def: "To delay doing something.",
    phonetic: "/proʊˈkræs.tə.neɪt/", trVia: "MyMemory", times: 12,
    first: "2026-07-01T00:00:00Z", last: "2026-08-03T11:15:00Z" }
];

const out = process.argv[2] || path.join(__dirname, "..", "tmp", "history-sample.xlsx");
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, Buffer.from(api.buildXlsx(rows)));
console.log("wrote " + out + " (" + fs.statSync(out).size + " bytes)");
