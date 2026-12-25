# Kata Sulit Inggris – Indonesia

A single-file browser app for difficult English words: type any word and it
comes back with its **Indonesian translation**, an **example sentence**, and its
**category** — looked up live in a public dictionary.

Sign in and every lookup you make is kept in your account, opens newest-first on
any device, and the whole history downloads in one click as a real Excel
workbook.

**Live app:** <https://kata-sulit.vercel.app/> — hosted on Vercel and already pointed at
the app's Supabase project, so **Sign in** works there once the URL is allowed
in Supabase (see [Deploy to Vercel](#deploy-to-vercel)).

Open `index.html` by double-clicking it. No build step, no server, no
dependencies, no framework, no CDN.

```
kata-sulit/
├── index.html            the whole app — markup, styles and script in one file
├── favicon.svg           logo mark (vector) for browser tabs
├── favicon-32.png        32 px PNG favicon fallback
├── apple-touch-icon.png  180 px home-screen icon
├── icon-192.png          manifest / Android icon
├── icon-512.png          manifest / Android icon, large
├── site.webmanifest      install metadata: name, theme colour, icons
├── vercel.json           Vercel static-deploy config (cache + security headers)
├── .vercelignore         keeps tests, screenshots and docs out of the deployment
├── supabase/schema.sql   the table, row-level security and upsert function accounts need
├── shots/                screenshots of the nine main states
├── tests/                the test suites (Node 22+; only the browser ones need Chrome)
└── README.md             this file
```

---

## What it does

| | |
|---|---|
| **Search** | Type an English word. The lookup starts as soon as you pause for half a second, or immediately on `Enter`. |
| **Translation** | The Indonesian translation: MyMemory and Google's translate endpoint are both asked, and Google's dictionary (`dt=bd`) adds part-of-speech glosses for single words. Echoes, sentence-like answers and a lone MyMemory answer that Google only echoes are rejected; the best source wins. When none is usable, the card says so and offers a Google search for *<word> meaning in bahasa*. |
| **Example sentence** | Taken from the dictionary entry, with the headword marked. |
| **Category** | The part of speech the dictionary reports — Noun, Verb, Adjective, Adverb, and the rest. A multi-word lookup with no entry becomes *Phrase*. |
| **Meaning** | Up to three definitions, one per part of speech, plus a few synonyms. |
| **Account history** | Signed in, every word you look up — with translation, example, category, definition and pronunciation — is kept in your account. The sidebar becomes that history, newest first, with the same category chips. |
| **Download Excel** | One click turns the whole account history into a genuine `.xlsx` file, newest lookup first. |
| **My list** | Signed out, save any result and it stays in this browser, with its own category chips, A–Z/Newest sort, and a random-word button. |
| **Copy entry** | Puts word, category, translation, example and meaning on the clipboard. |
| **Dark mode** | Follows your system preference on first run, then remembers your choice. |

### There is no built-in word list

Every word is fetched when you ask for it; nothing ships with the app. The only
words that live on your device are the ones you save to **My list**, a cache of
recent lookups so a word you already looked up keeps working offline, and a
snapshot of your own account history.

### Accounts are optional

The page carries the app's public Supabase project URL and publishable key, so
**Sign in** sits in the top bar of the live app. Replace or empty those two
values (see [Turn on accounts](#turn-on-accounts-one-time-setup)) and the
account UI disappears: the app then behaves exactly like the local app —
lookup, My list, cache, theme — which is how a checkout or a fork starts.

Signing in is what switches the sidebar from this device's My list to the
account history.

## Accounts, history and Excel

| | |
|---|---|
| **Create an account** | *Sign in → Create account*: email and password (at least six characters). Depending on the project's email settings, a new account either signs in at once or asks you to open the confirmation link first. The live project has confirmation switched off, so a new account is signed in immediately — *Account created, you're signed in* — and its history starts empty. An address that already has an account is told so. |
| **Sign in / out** | Signing in loads the account's whole history from the database. Signing out clears the session and the history view from this browser — the rows stay in the account and the local My list is back. |
| **Reset your password** | *Forgot password?*: enter the email, open the reset link it sends, choose a new password in the dialog that opens, and you stay signed in. |
| **History** | Every word the app resolves for you while you are signed in — including a word answered from the cache — becomes one history row: word, category, Indonesian translation, example sentence, definition, pronunciation, which translator answered, how many times you looked it up, and when you first and last looked it up. Looking the same word up again updates its content, adds to the count and moves it to the top. |
| **Remove from history** | Open a history word and use *Remove from history*: the row disappears at once and is deleted from the database. If the server cannot be told, the row is put back and a message says so. |
| **Download Excel** | The *Excel* button in the list header — shown once the history has something in it — re-reads the history from the account first, then builds and downloads the file in the page. Nothing is uploaded to a third party and nothing is generated server-side. |
| **Offline** | Lookups need the network, as always. A lookup that cannot be recorded is queued on the device and sent the next time the page is online, you sign in, or you look another word up. A removal is applied at once; if the server refuses it, the row comes back and a message says so. The account history is also cached as a snapshot, so a signed-in page opens with content even before the server answers. |

### The Excel file

The download is named `kata-sulit-history-YYYY-MM-DD.xlsx` (today's date) and
contains one sheet, **History**, newest lookup first, with these columns:

| Word | Category | Indonesian translation | Example sentence | Definition | Pronunciation | Times looked up | First looked up | Last looked up |
|---|---|---|---|---|---|---|---|---|
| serendipity | Noun | kebetulan yang menyenangkan | Finding it was pure serendipity. | An unplanned fortunate discovery. | /ˌser.ənˈdɪp.ə.ti/ | 4 | 2026-12-02 11:10 | 2026-12-16 05:40 |

The header row is frozen, bold, white on violet, and carries an auto-filter over
the whole table; the columns are sized for their content, so a definition sits
in its own cell rather than being cut off. *Times looked up* is a real number and
timestamps are written in your local time as `YYYY-MM-DD HH:MM`. The workbook is
written by hand in the page — a stored ZIP container
with the six OOXML parts, CRC-32 checksums and inline strings — so there is no
library, no CDN and no server involved. Readers that open `.xlsx` directly
(Excel, LibreOffice, Numbers, Google Sheets, openpyxl) all read it normally.

## Where the answers come from

| Source | What it is used for |
|---|---|
| [Free Dictionary API](https://dictionaryapi.dev/) (`api.dictionaryapi.dev`) | definition, part of speech, example, pronunciation, synonyms. Based on Wiktionary, CC BY-SA 3.0. |
| [MyMemory](https://mymemory.translated.net/) (`api.mymemory.translated.net`) | one of the two translation sources compared on every lookup. |
| `translate.googleapis.com` | the second translation source, plus its dictionary (`dt=bd`) for single words; a dictionary gloss matching the dictionary's part of speech wins over the sentence translators. |
| Your Supabase project | accounts and your history rows — only when configured and you are signed in. |

All endpoints are called straight from the page; there is no proxy. If one is
unreachable the app tells you which failure it was:

- **No entry for “…”** — the word was genuinely not found (spelling, or try the base form).
- **Couldn't reach the dictionary** — the request itself failed. A *Retry* button appears.
- **You're offline** — nothing was requested. Words already looked up still open from the cache.

## Turn on accounts (one-time setup)

Accounts and history are backed by a free [Supabase](https://supabase.com/)
project. The page talks to its Auth and REST endpoints directly — there is no
SDK — and ships only the project URL and the **publishable (anon) key**, both of
which are meant to be public. The live build already points at the app's
project; the steps below are what to do for a fork or a fresh project.

1. **Create a project** at <https://supabase.com/dashboard> (the free tier is
   enough).
2. **Create the table.** In the dashboard open **SQL Editor → New query**, paste
   the whole of [`supabase/schema.sql`](supabase/schema.sql), and run it. It is
   safe to run again. It creates:
   - `public.history` — one row per user per word, unique on
     `(user_id, word)`, with `times`, `first_seen`, `last_seen`;
   - row-level security policies so each signed-in user can only read, insert,
     update and delete **their own** rows, and the `anon` role gets nothing;
   - `public.record_lookup(...)` — a `security definer` function that upserts one
     lookup: inserts the word the first time, otherwise updates its content,
     adds to `times` and bumps `last_seen`.
3. **Point the project's links at the app.** In **Authentication → URL
   Configuration**, set **Site URL** to your production Vercel address,
   `https://kata-sulit.vercel.app/`, and add the same address to **Redirect
   URLs**. If you sign in from preview deployments too, add a wildcard for them
   (for example `https://*-your-scope.vercel.app/**`). Email links
   (confirmation, password reset) return to this page. Use your own address if
   you attach a custom domain or host a fork, and keep
   `https://subhanaristiadi.github.io/kata-sulit/` in **Redirect URLs** while
   any old reset links may still be opened.
4. **Arrange for email to arrive.** Supabase's built-in SMTP service only
   delivers to addresses that are members of the project — anyone else's
   confirmation or reset mail is silently dropped. Before opening the app to
   other people, either configure **custom SMTP** under **Project Settings →
   Auth → SMTP** (any SMTP provider works), or turn **Confirm email** off under
   **Authentication → Providers → Email** so accounts can sign in immediately
   without a confirmation message. Password reset always needs real mail.

   Do not take this on trust: a sign-up from a new address is accepted, the app
   says the confirmation link is on its way, and with the built-in mailer the
   message never arrives — the project's own settings have to make it true. The
   live project has custom SMTP configured (Gmail, sender *Kata Sulit*), so its
   confirmation and reset mail reaches any address.
5. **Point the page at the project.** The live build already carries this
   project's two public values at the top of the script in `index.html`:

   ```js
   const CLOUD_DEFAULT = {
     url: "https://YOUR-PROJECT.supabase.co",
     key: "YOUR-PUBLISHABLE-KEY"
   };
   ```

   Both are under **Project Settings → API**: *Project URL* and the
   `publishable` key (the older `anon` JWT works the same way). Or leave the
   file untouched and set the same values from a small `<script>` placed before
   the app's script:

   ```html
   <script>window.KATA_SULIT_CLOUD = { url: "https://YOUR-PROJECT.supabase.co", key: "YOUR-PUBLISHABLE-KEY" };</script>
   ```

   `window.KATA_SULIT_CLOUD` replaces the shipped values when it is present, and
   an empty `{ url: "", key: "" }` turns accounts off — that is the seam the
   tests use to point the page at a stand-in server.
6. **Reload the page.** *Sign in* now appears in the top bar.

> **Never put the `service_role` or `secret` key in the page.** It bypasses
> row-level security. The publishable key is meant to be public: it only
> identifies the project, and RLS is what keeps every account's rows to itself.
> The function is granted to `authenticated` only and refuses requests without a
> signed-in user.

Notes that save time:

- Accounts need an **http(s) origin** — the live Vercel site, or a local
  server. Opening `index.html` from `file://` still looks words up and keeps My
  list, but the app cannot use accounts there because email links have to come
  back to a real URL. To check locally, serve the folder with any static server
  and add that address to Redirect URLs as well.
- The page stores its own session and refreshes it automatically when the
  access token is about to expire, so a signed-in reader is not thrown out
  hourly.
- Email links are handled before anything else: a recovery link opens the
  *Choose a new password* dialog with its token stripped from the address bar,
  a dead or expired link explains what the server said, and a `?code=` link
  (PKCE) asks you to open the link in the same browser you requested it in.
  The app uses the implicit flow so links work from any browser.

## Deploy to Vercel

The app is a static site: `index.html` is the only file that needs to be served,
there is no build step, and no environment variables are required. Vercel serves
the repository root as-is; `vercel.json` adds cache and security headers, and
`.vercelignore` keeps the tests, screenshots, docs and local `tmp/` out of the
public deployment.

### From the dashboard (recommended)

1. Push this repository to GitHub (it lives at
   <https://github.com/subhanaristiadi/kata-sulit>).
2. Open <https://vercel.com/new> and import the repository.
3. Keep the static defaults: Framework Preset **Other**, Root Directory `./`,
   and leave Build Command, Output Directory and Install Command empty.
4. Click **Deploy**. Every later push to `main` redeploys automatically. Add a
   custom domain under **Settings → Domains** if you want one.
5. Update Supabase **Authentication → URL Configuration** as in step 3 of
   [Turn on accounts](#turn-on-accounts-one-time-setup) before using **Sign in**
   on the new domain.

### From the CLI

```powershell
npx vercel login
npx vercel --prod
```

The first run links or creates the Vercel project (named `kata-sulit` by
default) and writes a local `.vercel/` folder, which is gitignored. The
production address is `https://kata-sulit.vercel.app/` unless that name is taken
or a custom domain is attached.

### What changes for readers

Accounts, history and the Excel export live in Supabase, so they work on the
new origin unchanged once its URL is allowed in Supabase. The browser session
and the signed-out **My list** are stored per origin, though, so readers coming
from the old GitHub Pages address sign in again on Vercel, and words saved only
in the old browser's My list stay there. Once the Vercel site is verified you
can turn GitHub Pages off in the repository settings; leaving it on keeps old
bookmarks and password-reset links working against the same Supabase project.

## Reading it offline, and what is stored on the device

All storage is guarded with `try/catch`, so the app works even when the browser
refuses to store anything.

| Key | Holds |
|---|---|
| `kataSulit.saved` | the words in My list (signed out) |
| `kataSulit.cache.v2` | recent lookups (newest 400, oldest evicted); the older `kataSulit.cache` is ignored after the translation check changed |
| `kataSulit.theme` | `light` or `dark` |
| `kataSulit.session` | the account session — access and refresh tokens, expiry, user id and email |
| `kataSulit.history` | a snapshot of the account history, so a signed-in page opens with content before the server answers |
| `kataSulit.outbox` | lookups not yet delivered to the server (newest 200) |

A word in the cache opens from the cache — badge *Cached* — with no request at
all, so previously looked up words keep working with the network unplugged.
Signed in, the account's history is the source of truth: the snapshot is only
a fast first paint, and the list is replaced the moment the database answers.
Clearing site data for the page removes the local copies, tokens and cache; it
does not delete rows from the account — remove those with *Remove from
history*, or in the Supabase dashboard.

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
| **Welcome** — signed out, an empty My list, with example queries | **Live lookup** — `arduous`, fetched from the dictionary and MyMemory |
| ![My list](shots/03-light-my-list.png) | ![Dark mode](shots/04-dark-lookup.png) |
| **My list** — saved words, category chips, saved card | **Dark mode** — `procrastinate` |
| ![Narrow](shots/05-narrow.png) | ![Cached](shots/06-cached.png) |
| **Narrow window** — the card drops under the list | **Cached** — a word looked up earlier, answered locally |
| ![Sign in](shots/07-sign-in.png) | ![Account history](shots/08-history.png) |
| **Sign in** — the account dialog, shown once a project is configured | **Account history** — signed in: the sidebar is the history, newest first, with the Excel button |
| ![Export toast](shots/09-export-toast.png) | |
| **Export** — the confirmation after the history downloads as an `.xlsx` | |

The account screenshots are rendered from the real page against a stand-in
project with sample rows, so they never depend on a live account or a
connection.

---

## Tests

```powershell
node tests/verify.js index.html       # pure logic + file structure
node tests/audit.js  index.html       # static audit: syntax, CSS, DOM contract, network rules
node tests/render-test.js index.html  # runs the real script against a stubbed DOM + network
node tests/cloud-e2e.js               # the full account flow in real Chrome against a mock project
node tests/live-e2e.js                # real Chrome, real lookup, then reload (needs a connection)
node tests/capture.js                 # regenerates shots/ (needs Chrome)
node tests/xlsx-sample.js             # writes tmp/history-sample.xlsx from the export builder
```

| Suite | What it proves |
|---|---|
| `verify.js` | No word list is left in the file; search normalisation, date formatting, HTML tidying, meaning picking, entry composition, highlighting, slugs, the ZIP/CRC-32 writer and the OOXML parts all behave; one script block, one style block, no remote assets; no Google Sheets links; the auth redirect parser splits tokens, errors and PKCE codes correctly; the Supabase endpoints and query strings are the expected ones. |
| `audit.js` | The script parses; CSS braces and custom properties are sound; every `$("#id")` target exists; storage calls are guarded; every external link is a known attribution page; all network traffic funnels through a **single** `fetch(` call site; UTF-8 and typography are clean. |
| `render-test.js` | Boots the real script against a stub DOM/network: empty list, debounce, skeleton, cache hit, save/remove, chips, filter self-healing, sorting, deep links, not-found vs. transport error, offline and back online, translator comparison and quality filtering, echo rejection, the Google search offered when no translation comes back, escaping, copy, corrupted stores, cache bound, and the whole account flow — sign in, history load, lookup recorded through the RPC, remove with rollback, export, sign out, recovery link, dead link, PKCE link, expired-token refresh, outbox retry. |
| `cloud-e2e.js` | Serves the real `index.html` from a Node origin that also answers the GoTrue and PostgREST paths, points `window.KATA_SULIT_CLOUD` at it, and drives headless Chrome over the DevTools protocol through the same pages a reader sees: sign in, load history, look a word up (dictionary and translator answered inside the page), remove a word, download the Excel file and inspect its bytes, sign out; then a recovery link, a dead link, a PKCE link and a seeded expired session that refreshes itself. 78 checks. |
| `live-e2e.js` | In headless Chrome against the real APIs: boots with an empty list, performs a *genuine* lookup of `arduous`, saves it, reloads the page in the same profile and checks that the word, its translation, definition, example and category all came back from `localStorage` — and that opening it needs no request. |
| `capture.js` | Re-renders the nine screenshots, and checks the dumped DOM of each shot so a "result" screenshot can never quietly be an error card or a skeleton. |
| `xlsx-sample.js` | Writes `tmp/history-sample.xlsx` with the same builder the download uses, for opening in a spreadsheet app. The generated file has been read back with openpyxl (sheet, filter, frozen pane, styles, UTF-8 values) and converted by LibreOffice. |

`tests/api-shapes.js` and `tests/cors-probe.html` are scratch tools used while
choosing the endpoints: the first prints what each API returns for a word, the
second tells you whether a given endpoint allows requests from a `file://`
page.

Beyond the suites, the live project was exercised once end to end: signing in on
the live site with a real account, looking
`arduous` and `meticulous` up for real and watching both rows appear in
`public.history` (the repeat lookup took `times` from 1 to 2), downloading the
workbook and reading its sheet, removing `arduous` and seeing the server drop
that row, signing out, then opening the page in a fresh browser profile and
finding `meticulous` still in the history. A second run did the whole email
round trip with a disposable inbox: create the account (signed in at once), ask
for a reset link, receive *Reset your password* from the project's own SMTP,
open the link and land in *Choose a new password* with the token stripped from
the address bar, save the new password, then sign in with it while the old one
is refused.

The browser suites need Chrome at
`C:\Program Files\Google\Chrome\Application\chrome.exe`; adjust the `CHROME`
constant at the top of `tests/capture.js`, `tests/cloud-e2e.js` or
`tests/live-e2e.js` to suit your machine. `render-test.js`, `verify.js`,
`audit.js` and `xlsx-sample.js` need nothing but Node; the browser suites use
Node 22+'s built-in `fetch` and `WebSocket`. `cloud-e2e.js` is entirely offline.

## Implementation notes

- **The dictionary and every translation source are asked in parallel.** A
  single-word lookup asks MyMemory, Google Translate (`dt=t`) and Google
  Dictionary (`dt=bd`) alongside the dictionary; a phrase skips `dt=bd`. The
  calls go through `Promise.allSettled`, so a 404 from the dictionary (a real
  "not found") stays distinct from a rejected request (a retryable failure).
- **Translation quality is checked across sources.** A gloss matching the
  dictionary's part of speech wins; agreeing translators keep MyMemory's
  phrasing; a descriptive gloss is preferred for a single word. Echoes
  (including spaced ones such as `on line` for `online`), error messages,
  terminal periods and sentence-length answers are discarded. When Google only
  echoes a word, a lone MyMemory gloss is not trusted, so `internet` offers the
  Google search instead of a wrong translation.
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
- **One `fetch(` in the whole file.** Both services go through one small JSON
  helper (`httpJSON`); the account calls, the history reads and the RPC all go
  through the same one, adding the `apikey` header, the `Bearer` token and the
  JSON body. The audit enforces the single call site.
- **Accounts without the SDK.** GoTrue is spoken to with its plain REST paths —
  `/auth/v1/signup`, `/auth/v1/token?grant_type=password`, `/auth/v1/token?
  grant_type=refresh_token`, `/auth/v1/recover`, `PUT /auth/v1/user`,
  `/auth/v1/logout` — and rows with `/rest/v1/history` and
  `/rest/v1/rpc/record_lookup`. Every call carries the anon `apikey`; data calls
  also carry the user's access token, and the database's row-level security
  decides what that token may touch.
- **The outbox is the offline guarantee.** A lookup that cannot be recorded is
  queued in `kataSulit.outbox` and replayed — coalescing repeated lookups of the
  same word into one call with a `p_times` count — the next time a lookup
  happens, the page comes back online, or the reader signs in. A removal is sent
  straight away and rolled back in the list if the database refuses it, so the
  screen never claims something the database did not do.
- **The export re-reads before writing.** *Excel* fetches the account's history
  from the server first, falls back to a message if it cannot be reached, and
  says *Your history is empty* rather than downloading an empty workbook.
- **Timestamps** are stored as UTC (`first_seen`, `last_seen`) and formatted in
  the reader's local time for the file and the detail panel.
