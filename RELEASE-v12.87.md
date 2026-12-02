# Release note — V12.87 · 8 November 2026

**Round 34.** Five reports, five root causes, none of them where the symptom
appeared. Every fix is proved by a suite that fails on the old code, and the
database file is **unchanged in size** — this round needed no SQL at all.

| # | What you reported | What was actually wrong | Where it was fixed |
|---|---|---|---|
| 1 | The New-and-returning panel's **class, term and session load nothing** | The panel's `<script>` opening tag had been corrupted to `t>`, so the browser rendered the whole engine as text and `FeeTypes` never existed | `school-fees.html` (tag restored, loader rebuilt) |
| 2 | **Transcripts, rubrics, flyer, document builder** — errors and gaps | Every one of them collects content through `data.<key>` fields that the save routine **threw away** for non-generic modules; transcripts were delivered to the staff only; transcripts and rubrics had **no way to print**; the flyer forgot every choice on reload | `crud.js`, `flyer.html` |
| 3 | **Psychomotor** — filled, saved, gone | The same discarded `data.*` values; the reader wanted `ratings.Punctuality` as a number while the form produced `data.punctuality = "5 - Excellent"` | `crud.js`, new `assets/js/domains.js` |
| 4 | **Affective** — filled, saved, gone | Identical to 3 (they share one engine), and the form showed blanks on reopen because it never read `ratings` | same |
| 5 | The learner's **bell says no notifications** | The bell only ever read the `notifications` table; school **announcements** live in their own table and were never shown to a learner | `notifications.js` |

---

## 1. The class fee structure panel — three empty dropdowns

### What the bursar saw
Under *Fees → Class Fee Structure → 🆕 New and returning learners*, the Class,
Term and Session boxes were empty, and **Show this class** did nothing.

### Why
The page's engine was not in a `<script>` block at all. The V12.86 edit left
the file saying

```
</script>
t>
/* V12.86 — FeeTypes: … */
const FeeTypes = { … };
```

so the browser displayed the entire engine as **paragraphs of source code** on
the page and no `FeeTypes` object was ever created. `FeeTypes.init()` was
wrapped in a `try/catch`, so the failure was completely silent.

### What is fixed
* the tag is restored, so the panel runs;
* the three loaders were rebuilt to be **unfailable**: classes are read from
  `classes`, then from the learners' own records, then from the school's class
  ladder; term and session from `academic_periods`, then `lookups`, then the
  school's current period, then the three standards — a single failing source
  can no longer empty a list;
* the **current** term and session are pre-selected, and changing any box
  reloads the panel (no button needed, though the button still works);
* the panel now lists **every learner of the class with the bill that learner
  will actually receive** (new or returning), which is the question the two
  price lists exist to answer;
* a period saved as `first term` is matched when `First Term` is chosen (the
  three fields were compared three different ways — one of them
  case-sensitively);
* adding an extra fee with no term or no session is **refused with a reason**
  instead of being saved invisibly;
* a database without the new `class_fee_extra` table shows a warning and still
  renders the class bill, instead of killing the panel;
* with no database connected the panel says so instead of showing three dead
  boxes.

### The check that will catch this class of fault again
`tools/audit-every-page.py` now fails on **JavaScript that is not inside a
`<script>` tag**. It is the only check that could have seen this: the file is
valid HTML (the code is a text node) and the inline-script parser only looks
inside script tags.

---

## 2. Transcripts · Rubrics · Flyer · Custom document builder

### 2.1 The fault nobody could see: `data.*` values were discarded
Twenty-two of the **admission form's** fields, all seven **affective** fields,
all six **psychomotor** fields, and most of the transcript, rubric and document
fields are declared as `data.<key>`. The form collected them, the save routine
copied them into a `dataObj` … and then only forwarded `dataObj` for *generic*
modules. For every ordinary module the object was dropped on the floor. The row
was created with a name and a date and nothing else — which is exactly
"*I filled every field, saved, and it was gone*".

**Fixed** (`crud.js`): a module whose table really has a `jsonb data` column now
receives those values, merged with anything already stored so an edit cannot
wipe a key the form does not show. The set of such tables is declared in
`CRUD.DATA_TABLES` and checked against the shipped schema by a new audit.

### 2.2 A transcript now reaches the learner it was written for
A generic record defaults to `audience = 'private'`, which the database reads as
"the author and the staff". A transcript exists to be **handed to the learner and
their parent**, so it was invisible to exactly the people it was for.

**Fixed:** when the record names a learner with a portal account, the row is
addressed to that account (`recipient_id`). Other learners still cannot see it.
When the learner has no account yet, the row stays with the staff — the school
is never told a document was delivered when it was not.

### 2.3 Transcripts and rubrics can now be printed
Both registers could be created, edited, exported as CSV and… that was all.
A transcript that cannot be printed is not a transcript; a rubric that cannot be
handed to a class is not a rubric.

* **🎓 Print transcript** — letterhead, learner, admission number, class,
  session, term, cumulative average, one row per subject, remark, two signature
  lines, issue date and a short reference. Nothing is invented: if the register
  has no subject summary the sheet says so in words.
* **📐 Print marking sheet** — the rubric as a grid: one row per criterion, one
  column per level of the chosen scale (1–4, A–F, 1–10 or Pass/Merit/Distinction),
  with a place to write the learner, the marker and the date.

### 2.4 The flyer survives
The page called `Super.flyer.html()` and reached into `Super.flyer.PALETTES`
with no guard, so a missing designer left a blank preview and a palette could
throw. It also forgot everything on reload.

**Fixed:** guarded rendering and palette handling with a visible explanation
instead of a blank area; **the design is remembered on the device** as it is
typed; **Save this design** stores it in the school's own records (module
`flyer`) and **Saved designs** reloads it for editing or printing; the print
window's pop-up block is reported instead of failing silently.

### 2.5 The custom document builder
Its token substitution already worked — `[NAME] [CLASS] [TERM] [SESSION]
[DATE] [REFERENCE] [SCHOOL] [PRINCIPAL] [PROPRIETOR] [EXAM_OFFICER]`. What was
missing was the ability to see what it produces before an incident: the same
`data.*` fault above meant the body of a document was stored, but the learner,
class, term and session were not. Now they are, so the tokens fill.

### 2.6 A new audit: every CRUD module against the real database
`tools/audit-crud-modules.mjs` reads `CRUD.SCHEMA` **and** the shipped
`database/complete-schema.sql` and compares them: 59 module definitions, 136
tables. It fails when

* a form field names a column the table does not have (a save that would fail
  with 42703);
* a `data.*` field points at a module that is neither generic nor registered,
  i.e. values that would be discarded;
* a module points at a table that was never created.

It found the three real defects above (admissions, affective, psychomotor) and
nothing else: **110 checks, 0 failures** after the fix.

---

## 3 & 4. Affective and Psychomotor — one engine, one shape, one screen

Both pages are the same engine with a different trait list, and both had the
same two faults:

1. **the values were discarded** (see §2.1);
2. **three different shapes for one number**: the form wrote
   `data.punctuality = "5 - Excellent"`, the readers looked for
   `ratings.Punctuality = 5`, and the report card printed whichever arrived.

### The single source of truth — `assets/js/domains.js`
A new shared engine that owns the answer:

| Responsibility | What it does |
|---|---|
| **Canonical shape** | `ratings = { Punctuality: 5, Neatness: 4, … }` — the number |
| **Normaliser** | reads `ratings`, `data`, `"5 - Excellent"`, `5`, `"5"`, `"Excellent"`, `verbal_fluency`, `Verbal Fluency` — every shape this product has ever written |
| **One writer** | saves **both** shapes so old and new readers agree |
| **One period rule** | a row saved as `first term` is found under `First Term` |
| **One grid** | every learner of the class at once, with the saved rating pre-selected and ✓ *on record* |
| **One preview** | 👁 **Preview for the whole class** — every learner, every trait, average and band, and a flag on any cell that differs from the database |
| **Outputs** | ⬇ CSV and 🖨 print (letterhead, one row per learner, scale legend) |
| **Proof** | after saving it **reads the rows back** and repaints from the database, then tells you how many came back identical — the toast cannot claim a save that did not happen |

### On the pages
`affective_traits.html` and `psychomotor_traits.html` now open with the
whole-class panel, keep the ordinary list/form below it (nothing removed), and
gain the **⭐ Bulk fill (class)** dialog that had been written in V10 but was
never reachable from any page.

### The report card
`report-engine.js` used `.eq('term', …).eq('session', …)` and printed the raw
object, so a row saved as `first term` never matched and `data` keys printed as
`punctuality`, `verbal_fluency`. It now reads by learner, matches the period the
way the rest of the product does, normalises through the same engine, and prints
the twelve traits **in the school's order with their proper names** (Games &
Sports, Crafts / Handiwork, Drawing / Painting, Music / Singing) — a dash where
the tutor has not rated, "Not rated" only when the learner has nothing at all.

---

## 5. The learner's notification bell

### What was wrong
The bell only ever read the `notifications` table. Nothing in the product writes
there for a learner except a direct message from staff: **announcements,
broadcasts and calendar notices live in their own tables** and were never
mirrored into the bell. A school posting three announcements a week still showed
its learners *"No notifications yet"*. Two smaller faults hid behind it: the
empty state was indistinguishable from a **failed query**, and the audience
filter silently dropped everything when the profile had not loaded yet.

### What is fixed
* the feed **merges notifications and announcements**, newest first with
  **pinned** announcements on top, labelled 📢 / 📌;
* the audience rules are the same ones the database uses — a learner sees
  `all` / `students` / their own rows and **never** a staff-only notice; a
  teacher sees the reverse. Nothing is widened;
* an announcement is marked read **on the device** (no extra table, no extra
  write, no free-tier cost) and stops appearing;
* the empty state now says *"Nothing new right now"* and explains what will
  appear there, with a link to the announcements page;
* a failing query says **"Could not load notifications"** — a different fact,
  shown as a different message;
* if only one source fails, the bell shows the other instead of an error;
* the **badge counts what the bell shows** (unread notifications **plus**
  unread announcements) and is repainted the moment the bell is opened;
* the two-minute poll stays on the single cheap `sc_poll_bundle` call, never
  runs while the tab is hidden, and **never runs during a CBT sitting**
  (`SCNet.isExamMode()`), so a learner is not interrupted and the free tier is
  not billed for background refreshes mid-exam.

---

## 6. What was NOT done, and why

* **The database file is byte-for-byte the same size (999,951 B of a
  1,000,000 B paste limit).** Every fix above is client-side or uses columns
  that already existed. The only SQL change is the closing status line, which
  now reads `V12.87 ok` (same length). Nothing was added to the schema, so
  nothing had to be cut from it.
* **Announcement read-state is per device, not per account.** Storing it on the
  server needs a table (a row per user per announcement) and roughly 400 bytes
  of schema that do not exist under the paste cap. The trade-off is stated in
  the UI: the bell is the same on every device you sign in on, and "read" is
  remembered where you read it.
* **The browser suites need a real Chromium.** This round added five suites
  that run in **jsdom** precisely so the fixes are provable in any sandbox; the
  older browser suites still need `work/chromium-env.sh` (the sandbox has no
  root, so their shared libraries are unpacked into `~/.local/sysroot`).
* **The flyer is not generated as an image or PDF file.** It prints, which is
  what a school needs for a handbill or a poster; a PNG/PDF download would need
  a canvas renderer larger than the whole remaining schema headroom is worth.

---

## 7. Files changed

| File | Change |
|---|---|
| `school-fees.html` (+ template) | `<script>` tag restored; `FeeTypes.init/_classes/_periods/_fill/_notice/load/add` rebuilt; learner-level bill preview; period matching fixed |
| `assets/js/crud.js` | `DATA_TABLES`, `TRAIT_MODULES`, `traitKey/traitValue`; `_saveInner` forwards and merges `data.*`; writes `ratings` beside `data`; `openForm` reads `ratings`; transcripts addressed to the learner; `printTranscript` and `printRubric`; list actions for both |
| `assets/js/domains.js` | **new** — the canonical trait engine, normaliser, whole-class editor, preview, CSV and print |
| `affective_traits.html`, `psychomotor_traits.html` | whole-class panel, reachable bulk-fill button, engine loaded |
| `assets/js/report-engine.js` | domains read by learner, period-matched, normalised, printed in canonical order |
| `assets/js/notifications.js` | merged feed, announcement read-marks, honest empty/error states, badge, exam-quiet polling |
| `assets/js/net-resilience.js` | `SCNet.isExamMode()` |
| `flyer.html` (+ template) | guarded rendering/palettes, design persistence, save/load designs, print blocked-popup message |
| every page (109 root pages → all 133 in each deployment) | boot calls guarded: a missing library can no longer stop `CRUD.init` and leave a page on "Loading…" |
| `tools/audit-every-page.py` | orphan-JavaScript check |
| `tools/audit-crud-modules.mjs` | **new** — 59 module definitions checked against the shipped schema |
| `tools/verification/t70…t74` | **new** — 108 assertions across five suites |
| `tools/build-complete-schema.py` | closing status line `V12.87 ok` |

---

## 8. Verification

`bash work/run-all-tests.sh` — the log of the run this release ships on is
`work/gate-v12.87.log`.

| New suite | Assertions | What it proves |
|---|---|---|
| `t70-fee-types-panel.mjs` | 18 | the panel's engine exists; class/term/session fill; the current period is pre-selected; three fallback sources keep the lists usable; both bills render (₦30,100 / ₦38,100); every learner is listed with their bill; a periodless fee is refused; a database without the extras table degrades gracefully |
| `t71-domains-roundtrip.mjs` | 32 | every historical shape is read; one save writes `ratings` **and** `data`; reopening pre-selects what was saved; `first term` matches `First Term`; the preview lists every learner and flags differences; the save is verified by reading back; an empty table is reported, not invented |
| `t72-notification-bell.mjs` | 22 | announcements reach the learner's feed; staff-only notices never do; pinned first; marking an announcement read never calls `notif_mark_read`; the empty and error states are different messages; the badge counts what the bell shows; an older database behaves exactly as before |
| `t73-registers-and-documents.mjs` | 24 | `data.*` fields reach the data column of an ordinary module; both trait shapes are stored; a transcript is addressed to the learner and not broadcast; a learner without an account stays staff-only; the transcript and the marking sheet print with no unfilled token |
| `t74-flyer-design.mjs` | 12 | the preview draws; the design survives a reload; a missing designer is explained; an unknown palette warns instead of throwing; the design is saved as a record and can be reloaded |
| `audit-crud-modules.mjs` | 110 checks | every form field matches a real column; no `data.*` value is discarded; every module's table exists |

### The gate

```
bash work/run-all-tests.sh        →  ALL SUITES PASS   EXIT=0
```

**107 suites, 0 failures** — the 101 that shipped in V12.86 plus the six added here
(`t70`…`t74` and the CRUD module audit). The full log is `work/gate-v12.87.log`.

Two things the gate caught while this release was being prepared, both fixed
rather than excused:

* **109 root pages still called `PWAInstall.init()` unguarded.** The first pass
  of the boot fix had reached only part of the tree, and the suites that load a
  real page surfaced it as `ReferenceError: PWAInstall is not defined`. Every
  page is now guarded, and the guards were carried into the templates with
  `tools/sync-root-pages.py --reverse --apply` so clients get them too.
* **`ecosystem-products.html` drifted from its root page** after that reverse
  sync. The template is a client alias of `ecosystem.html`; it was re-copied and
  the drift audit is back to `ALL PASS — 68 template(s)`.

> **Sandbox note (not a product issue).** Six suites in the gate need a real
> Chromium and one needs `pglast`; after a sandbox reset those are absent, so
> they fail for environmental reasons only. `work/chromium-env.sh` plus
> `pip install pglast` restores them, and the run above was made with both in
> place. Nothing in the product depends on either.

Older suites re-run unchanged and still pass, including `t68` (affective
round-trip), `t69` (CBT boot credit), the 32-assertion V12.86 round-32 suite and
the whole-schema verifier (**ALL PASS**, 136 tables, 290 functions, 390 indexes,
383 constraints, 320 policies, 54 triggers, 1,052 grants).

---

## 9. Deployment — in order

1. **Database.** Supabase → **SQL Editor** → **New query** → paste the whole of
   `database/complete-schema.sql` → **Run**.
   *Success:* the last row says `V12.87 ok` and there is no red error.
   (This round adds no tables or columns; re-running is still the right first
   step because it refreshes the API's view of the schema.)
2. **Wait 20 seconds, reload once.** The service-worker cache name changes to
   `sc-builder-v12.87-20261108-1`, so every device fetches the new JavaScript by
   itself. If a device looks stale, close the tab and open it again.
3. **Fees → Class Fee Structure.** The panel now fills itself. Pick a class,
   check that the term and session show the **current** period, and press
   **Show this class**.
   *Success:* two bills (returning / new) and every learner of the class with
   the bill they will get.
4. **⭐ Affective Domain.** Pick the class — the current term and session are
   pre-selected — enter the whole class, press **💾 Save all**, then press
   **👁 Preview for the whole class**.
   *Success:* the toast says the rows were **read back**; reopening the page
   shows the same numbers; the preview lists every learner.
5. Repeat on **🏃 Psychomotor Domain**.
6. **Academic Transcripts.** Open an existing row → **🎓 Print transcript**.
   *Success:* a letterheaded sheet with the learner, admission number, subjects
   and signature lines. If the learner's email is linked to a portal account,
   that learner can now see the transcript; if not, the office keeps it.
7. **Grading Rubrics.** Open a row → **📐 Print marking sheet**.
8. **Marketing flyer.** Change a heading, reload the page.
   *Success:* the heading is still there. Press **💾 Save this design**, then
   **📂 Saved designs** to reload it.
9. **The bell.** Sign in as a learner, post an announcement as staff, open the
   learner's bell.
   *Success:* the announcement is there, marked 📢 (or 📌 if pinned), badged, and
   it stops appearing after it is opened.

---

## 10. Honest note on how this round was verified

Every defect above was reproduced first, then fixed, then proved by a suite
that fails without the fix. The two that could so easily have slipped again —
the discarded `data.*` values and the panel whose engine was rendered as text —
are now guarded by **automated audits** (`audit-crud-modules.mjs` and
`audit-every-page.py`) that run in the same gate as the tests, so the next
person to touch either area is told immediately rather than a term later by a
teacher who lost an evening's work.
