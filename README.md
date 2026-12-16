# Kata Sulit Inggris – Indonesia

A single-file browser app for difficult English words: type any word and it
comes back with its **Indonesian translation**, an **example sentence**, and its
**category** — looked up live in a public dictionary.

**Open `index.html` by double-clicking it.** No build step, no server, no
dependencies, nothing to install.

```
kata-sulit/
├── index.html          the whole app — markup, styles and script in one file
├── README.md           this file
├── shots/              screenshots of the six main states
└── tests/              the test suites (Node 18+; only the browser tests need Chrome)
```

---

## What it does

| | |
|---|---|
| **Search** | Type an English word. The lookup starts as soon as you pause for half a second, or immediately on `Enter`. |
| **Translation** | The Indonesian translation, via MyMemory; if MyMemory has nothing usable, Google's translate endpoint answers instead. |
| **Example sentence** | Taken from the dictionary entry, with the headword marked. |
| **Category** | The part of speech the dictionary reports — Noun, Verb, Adjective, Adverb, and the rest. A multi-word lookup with no entry becomes *Phrase*. |
| **Meaning** | Up to three definitions, one per part of speech, plus a few synonyms. |
| **My list** | Save any result and it stays in this browser, with its own category chips, A–Z/Newest sort, and a random-word button. |
| **Copy entry** | Puts word, category, translation, example and meaning on the clipboard. |
| **Dark mode** | Follows your system preference on first run, then remembers your choice. |

### There is no built-in word list

Every word is fetched when you ask for it; nothing ships with the app. The only
words that live on your device are the ones you save to **My list**, plus a cache
of recent lookups so a word you already looked up keeps working offline.

## Where the answers come from

| Source | What it is used for |
|---|---|
| [Free Dictionary API](https://dictionaryapi.dev/) (`api.dictionaryapi.dev`) | definition, part of speech, example, pronunciation, synonyms. Based on Wiktionary, CC BY-SA 3.0. |
| [MyMemory](https://mymemory.translated.net/) (`api.mymemory.translated.net`) | the Indonesian translation. |
| `translate.googleapis.com` | fallback translation when MyMemory returns an error message or simply echoes the English word back. |

All three are public endpoints called straight from the page; there is no proxy
and no key. If one is unreachable the app tells you which failure it was:

- **No entry for “…”** — the word was genuinely not found (spelling, or try the base form).
- **Couldn't reach the dictionary** — the request itself failed. A *Retry* button appears.
- **You're offline** — nothing was requested. Words you saved still open.

## Reading it offline

`file://` pages are not treated as a secure origin everywhere, so all storage is
guarded with `try/catch`: the app works even when the browser refuses to store
anything.

| Key | Holds |
|---|---|
| `kataSulit.saved` | the words in My list |
| `kataSulit.cache` | recent lookups (newest 400, oldest evicted) |
| `kataSulit.theme` | `light` or `dark` |

A word in the cache opens from the cache — badge *Cached* — with no request at
all, so previously looked-up words keep working with the network unplugged.
Because everything is local, clearing site data for the page also clears the list;
there is no account and nothing is uploaded anywhere.

## Keyboard

| Key | Action |
|---|---|
| `/` | focus the search box |
| `Enter` | look the word up now, without waiting |
| `Esc` | clear the search box, the result and the URL |
| `#word` in the URL | opens straight to that lookup (bookmarkable, and what a reload restores) |

---

## Screenshots

| | |
|---|---|
| ![Welcome state](shots/01-light-empty.png) | ![Live lookup](shots/02-light-lookup.png) |
| **Welcome** — an empty My list, with example queries | **Live lookup** — `arduous`, fetched from the dictionary and MyMemory |
| ![My list](shots/03-light-my-list.png) | ![Dark mode](shots/04-dark-lookup.png) |
| **My list** — saved words, category chips, saved card | **Dark mode** — `procrastinate` |
| ![Narrow](shots/05-narrow.png) | ![Cached](shots/06-cached.png) |
| **Narrow window** — the card drops under the list | **Cached** — a word looked up earlier, answered locally |

---

## Tests

```powershell
node tests/verify.js index.html       # pure logic + file structure
node tests/audit.js  index.html       # static audit: syntax, CSS, DOM contract, network rules
node tests/render-test.js index.html  # runs the real script against a stubbed DOM + network
node tests/live-e2e.js                # real Chrome, real lookup, then reload (needs a connection)
node tests/capture.js                 # regenerates shots/ (needs Chrome)
```

| Suite | What it proves |
|---|---|
| `verify.js` | No word list or sheet data is left in the file; search normalisation, date formatting, HTML tidying, meaning picking, entry composition, highlighting and slugs all behave; one script block, one style block, no remote assets. |
| `audit.js` | The script parses; CSS braces and custom properties are sound; every `$("#id")` target exists; storage and history calls are guarded; every external link is a known attribution page; all lookups funnel through a single `fetch`; UTF-8 and typography are clean. |
| `render-test.js` | Boots the real script against a stub DOM/network: empty list, debounce, skeleton, cache hit, save/remove, chips, filter self-healing, sorting, deep links, not-found vs. transport error, offline and coming back online, translator fallback and echo rejection, escaping, copy, a corrupted store, and the 400-entry cache bound (164 checks). |
| `live-e2e.js` | In headless Chrome: boots with an empty list, performs a *genuine* lookup of `arduous`, saves it, reloads the page in the same profile and checks that the word, its translation, definition, example and category all came back from `localStorage` — and that opening it needs no request. |
| `capture.js` | Re-renders the six screenshots, and checks the dumped DOM of each shot so a "result" screenshot can never quietly be an error card or a skeleton. |

`tests/api-shapes.js` and `tests/cors-probe.html` are scratch tools used while
choosing the endpoints: the first prints what each API returns for a word, the
second tells you whether a given endpoint allows requests from a `file://` page.

The browser suites need Chrome at
`C:\Program Files\Google\Chrome\Application\chrome.exe`; adjust the `CHROME`
constant at the top of `tests/capture.js` or `tests/live-e2e.js` to suit your
machine. `render-test.js`, `verify.js` and `audit.js` need nothing but Node.

## Implementation notes

- **One request pair per lookup.** The dictionary and the translator are asked
  in parallel with `Promise.allSettled`, so a 404 from the dictionary (a real
  "not found") stays distinct from a rejected request (a retryable failure).
- **Echo rejection.** A translation identical to the query is discarded — that is
  how MyMemory answers words it does not know — and the next translator is tried.
- **Stale answers are dropped.** Every lookup takes a sequence number; a reply
  from a query the reader has already moved on from is ignored.
- **The wait is local, the answer is not.** The 550 ms debounce only delays the
  request; a cached word skips it entirely.
- **One meaning per part of speech,** preferring a definition that carries an
  example, so the card does not turn into a wall of near-duplicates.
- **`[hidden]` wins.** An explicit `[hidden]{display:none !important}` rule keeps
  the chips, list header and shuffle button out of the layout when empty, even
  though their own display values are set later in the sheet.
- Everything that reaches the page is escaped (`&`, `<`, `>`, `"`, `'`) before it
  is highlighted or rendered, so dictionary text can never inject markup.
