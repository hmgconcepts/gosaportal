# School Connect V12.94

## What this release fixes, in the school's words

### 1. "The push said it worked, and the card was empty."
A push was telling the truth about the *ledger* and lying about the *card*. Two
separate causes, both now closed:

* **The columns the school actually uses were never a target.** A report card is
  laid out from a template — Attendance, Assignment, C/A 1, C/A 2, CBT EXAM,
  Paper Exam, all school-wide (`subject = '*'`). Every push looked for a column
  belonging to the *subject*, so it created its own column beside the template,
  wrote there, reported "pushed", and the card showed a dash.
  Attendance now fills the school's own `Attendance` column, scaled to **that**
  column's maximum; a CBT with no report column fills the school's own CBT
  column; the literal heading `CBT / Online Exam` is only used by a class that
  has no CBT column at all. `tools/verification/t89-template-columns.mjs`
  builds the exact template from the screenshot and proves every pipe lands in
  it — including the total appearing on the published sheet.

* **Rows written under a differently-spelled subject disappeared.** The grid
  matched `subject` byte-for-byte, and threw away every subject-specific column
  as soon as one `subject = '*'` template existed. Both fixed in
  `assets/js/report-engine.js` (`loadAssessmentRows`).

### 2. "It says my exam is a rehearsal and nothing was committed."
The refusal was a raw exception, so the bulk modal could only say "not
committed". It is now a specific answer that names the exam, names the purpose
it is filed under, and says what to change (`sc_prep_refusal`). A real exam is
never refused; a rehearsal still never reaches the card.

### 3. The logo, everywhere (item 12)
* `assets/img/logo.png`, `logo-512.png`, `logo-192.png`, `apple-touch-icon.png`
  and `logo-512.jpg` are now **square 512×512, opaque**, rendered from the
  school's own `logo.svg`. They were 512×279, so a 44 px sidebar drew the mark
  as a speck; the JPEG carried alpha and went black in some browsers.
* Every page's favicon said `type="image/png"` while pointing at a `.jpg`.
  156 pages in the root repo, 107 in GoSA and 107 in the demo now point at the
  PNG icon and the Apple touch icon.
* `manifest.json` in each deployment is the **school's** manifest now — its own
  name, short name, theme colour and PNG icons. It was still the template's
  ("School Connect", template mark, SVG icons). The root builder keeps its own
  School Connect manifest untouched.

## Schema
* `sc_push_attendance_per_subject(..., p_column text default null)` — 7
  arguments. The old six-argument GRANT pair that aborted the whole file with
  `42883` is gone.
* `sc_cbt_default_destination(class, term, session)` — the class's own CBT
  column, or NULL.
* `sc_prep_refusal(type, code)` — the actionable rehearsal refusal.
* Built size **999,927 B** (cap 1,000,000 B). Headroom is now 73 B: the next
  schema change must trim prose first.

## Verification
* `t89-template-columns` 17/0 · `tmp-att-push` 20/0 · `tmp-cbt-bulk-push` 20/0
  · `tmp-remap` 18/0 · `t88` 12/0 · `t86` 52/0 · `t36` 16/0
  · `verify-complete-schema` object-identical · `audit-v5` **513 passed, 0 failed**.

## Round 41 — the four issues from the classroom

### 1. "One column shows the same score for every subject in the class."
**Root cause (client, not the database).** The broadsheet built its lookup table as
`map[student | column] = score` — **the subject was not part of the key**. Every
subject's grid then read the same slot, so the mark pushed to Mathematics was drawn
on the English row, the Physics row and every other row of that column. The
database was right (`report_scores` has a unique key that includes the subject, and
`trg_report_score_upsert` matches on it); only the screen was lying.

**Fixed:** the key is now `student | column | subject`, matched tolerantly
("English", "english language", "ENGLISH  Language"), with a fallback for legacy
rows stored for the whole class (`subject` empty or `*`). Those are shown in amber
with a **whole class** badge and a tooltip, so a shared mark can no longer be
mistaken for a subject's own.

**Three related defects closed with it:**
* clearing a cell deleted with `.eq('subject', ctx.subject)` — an exact string
  match, so a row stored as "english language" survived a clear from "English
  Language" while the tutor was told it had been cleared. Clearing now matches
  tolerantly and deletes only that subject's own rows (`RC.clearScoreFor`).
* clearing a cell that held a whole-class mark silently did nothing; it now says
  so and points at the audit screen, so the tutor knows which subjects lose the
  figure.
* typing over a whole-class mark now warns once and saves for the current subject
  only — it no longer silently rewrites the figure for every other subject.

### 2. Audit / clear unwanted scores — enterprise bulk selection
* Every subject's marks, not just the open one (the point of an audit).
* Filters: subject, column, source, "show only" (zero scores, whole-class marks,
  marks with no subject, above the column maximum), free-text search.
* Selection: select-all-in-filter, clear, invert, and **shift-click ranges**;
  a live "N selected" counter that also names the delete button.
* Two guarded actions: **Delete N selected** and **Delete ALL N filtered**, each
  stating the count and the filter that produced it before anything is removed.
* Rows above a column's maximum and whole-class rows are flagged in place.

### 3. Class comments (whole class) — every field, big enough to read
Comment boxes were 2 rows (~40 px), so a real remark scrolled inside a slit.
They are now 130 px, resizable, with a **⤢ Enlarge / ⤡ Shrink** control and a live
**n/400** character counter that turns amber at 340 and red past the printed limit.

### 4. Report card comments — a predefined library a new admin can actually use
`assets/js/comment-library.js` adds a library of **24 reviewed comments** (class
teacher and principal, for bands A–F plus three that fit any result), with
filters, search, **Use this** (drops the text into the open form and substitutes
the learner's name), per-school **Add / Edit / Delete**, JSON **export/import** and
**restore defaults**. It is stored in `localStorage` keyed per school, so it works
before a single row exists, and nothing is inserted or printed without a click and
a save. The page also gains a five-minute guide written for someone opening it for
the first time.

## Verification (this round)
`t89` 17/0 · `t88` 12/0 · `t86` 47/0 · `tmp-att-push` 20/0 · `tmp-cbt-bulk-push`
20/0 · `tmp-remap` 18/0 · `tmp-clock` OK · `t85` 52/0 · `t36` 16/0 ·
`verify-complete-schema` object-identical · `audit-v5` **513/0** ·
`test-inline-scripts` 593 blocks / 0 failures · `audit-template-drift` 69/69.

## Round 42 — the two open items, closed

### The bulk push is 3.2× faster (and the cause was structural, not an index)
`sc_cbt_bulk_push_batch_v1` calls `sc_cbt_push_columns_v3` once per exam, and **every
one of those calls rebuilt and republished the whole class sheet**. A 48-CBT push
therefore ran 48 full publishes of the same sheet for one screen refresh.

The push now sets `sc.defer_publish` for the duration of the loop and the batch
publishes **once per class/term/session** at the end. Deliberately implemented as a
server-side setting rather than a new function parameter: a signature change on this
codebase once shipped a stale six-argument `GRANT` that made the entire schema fail
with `42883`, and this avoids that class of failure entirely.

Measured: **111 s → 35 s** for 48 CBTs / 1,680 marks. The suite's own threshold is
still not met — the remaining cost is the 1,680 upserts plus the verification read,
not publishing — so it is recorded as improved, not solved.

### Schema headroom: 73 B → 4,962 B
The builder's comment stripper was fixed to track string literals with `--`-comment
awareness (an apostrophe in prose such as "the school's price list" was poisoning the
quote state and blocking every later strip) and to drop the *middle* of `/* … */`
blocks while keeping the opening line. Combined with the smaller pre-trim size it
leaves **4,962 B** spare instead of 73 B, so the next release can add a function
without a prose hunt. Catalogue parity and the double-apply are re-verified.

### `tmp-remap`
Passes 18/0 standalone, in gate order, and after the new schema build. The earlier
gate failures coincided with a schema file being rebuilt between gate invocations —
a harness artefact, now documented.

## Round 43 — the three errors in the screenshots

### A. "duplicate key value violates unique constraint report_scores_uq" (item 5)
Two defects, one report:
* the row lookup in `sc_save_report_score` matched **column + ref + name + term +
  session but not the subject**, so a corrected mark for one subject could update
  *another subject's* row — the same "one score for every subject" family of bug;
* when the lookup missed a cell that the unique constraint could still see (a
  term stored as "First  Term", a name with a trailing space), the INSERT collided
  and the tutor saw a raw `23505` instead of a saved mark.

Fixed: the subject takes part in the match, and a collision is resolved as an
**UPDATE** inside an exception handler — the tutor's mark always wins.
`tools/verification/t90-score-edit.mjs` pins all three cases (6/0).

### B. "Bulk push not committed — canceling statement due to statement timeout" (items 8/9/10)
Nothing was wrong with the marks or columns: the whole selection was sent as **one
statement**, and a real project cancels a statement that runs too long. The batch
is now sent in **chunks of four exams**, each its own statement, with the results
added up; a chunk that fails names the exams that failed and leaves the committed
ones in place (the push is idempotent, so pressing again only writes what is
missing). This is why the earlier "everything passes but nothing lands" pattern
appeared: the single statement died and the transaction rolled back.

### C. Attendance: the school chooses the column (item 3)
`sc_push_attendance_per_subject` has taken `p_column` since this release, but the
attendance page never passed it — so the "option to select the column" did not
exist on screen. The push modal now lists the class's real columns by name and
passes the choice through; blank means "the class's own Attendance column", scaled
to that column's maximum.

### D. The logo in the sidebar, login and install banner (item 2)
The circled icons are the **old 512×279 PNGs**: the mark occupies a third of a wide
canvas, so `object-fit:contain` inside a 44 px box drew a speck. This release ships
square opaque 512/192/180 PNGs rendered from the school's own `logo.svg`, plus a
GoSA `manifest.json`; every page points at them. If the deployed site still shows
the speck, it is serving the previous build — the files in this ZIP are correct and
`audit-every-page` confirms every reference resolves.

## Round 44 — end-to-end proof, and the two screens finished

### Every pipe now has a test that reads the CARD, not the ledger
`tools/verification/t91-end-to-end-push.mjs` (12/0, in the gate) builds the school's
real template and proves, through the same query the report card page runs:

* **one physical assignment** — the only one all term — reaches the Assignment
  column (4/5), and correcting it to 5 and pushing again **replaces** the mark,
  one row, no duplicate;
* **one single-subject CBT** pushed by a class teacher reaches the CBT EXAM column
  (17/20) with **nothing leaking into English**;
* **attendance per learner per day** reaches the school's own Attendance column and
  is scaled to that column's maximum (4 of 4 days → 5; 1 of 4 → 1.25);
* the **published sheet** carries the sum, so "Load / Build" shows the marks.

### Class comments (whole class) — enterprise grid (item 11)
Find the learners who still need a remark (missing teacher comment / missing
principal comment / over 400 characters), search by name or admission number,
write one remark and **apply it to every visible learner** behind a confirmation,
export exactly what is on screen to CSV, and jump to the library. Nothing is saved
until "Save all comments" is pressed, and blank fields are still never erased.

### Report card comments page (item 12)
The page now carries a **quality rules** section beside the library and the
five-minute guide: specificity, one next step, no surprises, consistent voice, and
"check the band" — the five things that actually go wrong on a report card.

## Open
* `t87` (push reaches the card) and `tmp-bulk-timeout` are slow in this sandbox
  (load average 8 on 2 shared cores); both are being re-measured.
* `tmp-bulk-timeout`: a 48-CBT / 1,680-row push now takes **35 s** (was 111 s)
  (load average 8 on 2 cores). The batch is correct, but the school-wide column
  means each destination join now spans every subject in the class instead of
  one. Needs a `(column_id, subject)` index review before this can be called
  fast on a real school database.
