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

## Round 45 — a school day has two attendances

### The modelling error behind item 9
`public.attendance` held **one row per learner per day**. A school day is attended
twice — morning and afternoon — and a learner can be present at 8am and collected at
break. One row cannot express that, so the push could only ever say "here" or "not
here", and half-days were invisible.

`slot` ('am', 'pm', and 'day' for a whole-day mark) is now a first-class column,
uniqueness moved from `(student_id, date)` to `(student_id, date, slot)`, and every
row written before this release became `'day'` — **no history lost, no figure already
pushed changed**.

- `sc_attendance_mark_days(..., p_slot)` writes one session; omitting the argument
  keeps the old whole-day behaviour, so no caller breaks.
- `sc_attendance_register(class, day)` returns the whole class with **both sessions
  side by side**, so the register page needs one round trip, not one per learner.
- The register page gained a **Session** selector (Whole day / Morning / Afternoon);
  load, save and the bulk-mark actions all carry it, and the save toast names the
  session so a teacher never wonders which half of the day they just wrote.

### The score needed no new arithmetic — and that is the point
`sc_push_attendance_per_subject` already scored present+late over *recorded rows* in
the range. With two rows per day that ratio is the truth by construction: present in
both sessions = full mark, present in one = exactly half, and a register nobody took
leaves the denominator instead of being invented as an absence.

Proven by `tools/verification/t92-attendance-slots.mjs` (**23/0**, in the gate):

| Scenario | Report card |
|---|---|
| Ada present morning **and** afternoon, 4 days | **5/5** |
| Bola present mornings only, 4 days | **2.5/5** — exactly half |
| One afternoon recovered for Bola | **3.13/5** (5 of 8 sessions), one row, overwritten |
| An afternoon nobody recorded | **3.57/5** (5 of 7) — no absence invented |
| A caller that names no session | still writes a whole-day row; old figure unchanged |

### Also in this round
- **Bulk push acknowledged on click (item 2).** The handler used to await two queries
  before showing anything; any failure there was silent, which is why the button
  looked dead. It now opens a progress dialog immediately and converts every failure
  into a visible message that states nothing was written.
- **Class teachers get "Push to report sheets" (item 8).** The button was
  `data-admin-only`, so the role filter hid it in the teacher portal. It is staff-only
  now; the server still checks the class.

## Round 46 — the gaps the two-session change exposed

### "Days with no register" now sees sessions
A day with only the morning taken was reported as **covered**, when in fact the
afternoon is missing and the push will score that day on one session. The report now
separates two different failures a head teacher must not confuse:

| What the register holds for a day | What the report says |
|---|---|
| Morning and afternoon | covered — nothing to do |
| One whole-day mark | covered — a day mark is a day |
|Morning only *(or afternoon only)* | **partial**: names the missing session, with a button that opens that day in that session, ready to mark |
| Nothing | fully missing — every learner scores nothing for it until it is marked |

Proven in `t92` (now **28/0**): every day covered → no gap and **no false alarm**; one
session removed → a partial gap naming `pm`; the whole day removed → a full gap and a
verdict a head teacher can act on.

### The bulk CBT push now warns before it destroys anything
The push replaces whatever is already in the destination column. It used to say so
afterwards. `executeBulkCBTPush()` now counts the existing marks in the destination
columns **from the ledger** and, if there are any, stops at a confirmation that names
the exams, the real number of marks about to be overwritten, and the columns — while
saying plainly that the previous figures cannot be recovered. If the count cannot be
read it does not assume the columns are empty; it still asks. Cancel writes nothing.

### A 344-byte budget is not a plan
The published schema is **999,656 B** against Supabase's 1,000,000-byte limit. It fit
only by retiring an RPC I had shipped last round that no page called
(`sc_attendance_register`) — the page reads the ledger directly. That is the last of
the free space: the next schema change needs the file split into base + migrations.

## Round 47 — the schema is now safe AND complete

### Safe: the 1 MB cap stopped being the architect
`complete-schema.sql` had reached 999,656 bytes against Supabase's 1,000,000-byte
SQL-editor limit — 344 bytes of headroom, which is not headroom. The last schema
change was paid for by deleting a working RPC.

The install path is now **three parts**, contiguous slices of the same file, each
far below the cap:

| Part | Bytes | What is in it |
|---|---|---|
| `database/schema/01-structure.sql` | 345,000 | extensions, types, tables, columns, indexes, constraints, seed data |
| `database/schema/02-functions.sql` | 324,600 | all 310 RPCs |
| `database/schema/03-security.sql` | 345,300 | policies, triggers, grants, RLS |

They are cut at statement boundaries and **asserted to reconstruct
`complete-schema.sql` byte for byte** — nothing is reordered, so applying 01, 02, 03
is identical to applying the single file. `complete-schema.sql` remains the artefact
every tool, gate and comparison uses, and the build no longer refuses to write just
because that file passed 1 MB: the cap now belongs to the parts.

`tools/prune-schema-duplicates.py` (dry-run by default) and
`tools/verify-schema-equivalence.mjs` (nine-section catalogue diff) make any future
compaction provable rather than hopeful.

### Complete: every call, table, column and bucket is now checked
`tools/audit-schema-completeness.py` reads the **real catalogue** (dumped by
`tools/schema-catalog.mjs` from a live PostgreSQL, not by guessing at SQL text) and
cross-checks it against every page and script. It found three genuine defects:

1. **`students.class_name` did not exist.** The fee sheet asks PostgREST for
   `students(full_name,class_name,admission_no)`; the table only had `class`, so
   that embedded read failed and the sheet rendered without class names. Added as a
   **generated** column, so it can never drift from `class`.
2. **The `branding` and `signatures` buckets were never created.** Settings and My
   Profile upload the crest and the principal's signature there; only `archives` was
   seeded, so every upload answered *Bucket not found*. Both are seeded now, public
   read, staff write.
3. **`platform-health.html` probed `select('count')` on `sc_keepalive_sources`** — a
   column that does not exist, so the health console reported a healthy table as
   broken. It probes `source` now.

Its first run claimed 307 gaps; almost all were the audit's own parser blaming the
outer table for columns inside PostgREST embeddings (`cbt_exams(title,subject,...)`).
The parser now understands `alias:col`, `col::cast`, `col->>json`, `embed(...)` and
`embed!inner(...)`, which is the difference between a gate people trust and one they
switch off. **Result: 143 tables, 5 views, 310 functions, 146 RPCs, 2 buckets — 0 gaps.**

### Verification
`audit-schema-completeness` **COMPLETE** · `verify-complete-schema` ALL PASS ·
equivalence gate: the only catalogue difference vs V12.94 is the intended
`students.class_name` · `audit-v5` **513/0** · `audit-wiring` ALL PASS ·
`audit-template-drift` 69/69 · `t92` **28/0** · `t91` 12/0 · `t90` 6/0 · `t89` 17/0.

## Round 48 — the push tells you what happened, and 45 days is 90 chances

### A result you cannot miss (items 2, 3, 6)
Three things were wrong with the bulk CBT push, and only one of them was the SQL.

1. **A fixed chunk of four exams still dies on ONE big exam.** A single CBT with six
   hundred results exceeds the statement timeout on its own, and the operator got
   "statement timeout" with no idea which exam, or whether the rest landed. The push
   is now **adaptive**: a chunk that times out is split in half and retried, down to a
   single exam; a single exam that still times out is named, with the fact that
   nothing from it was written and what to do about it.
2. **The dialog was a blank wait.** There is now a live log — which exam is in flight,
   how many rows each batch saved, which batch split and why — streaming into the
   modal as it happens.
3. **Every outcome ends in a summary.** Full success, partial success and total
   failure all land on a panel that states rows saved, marks verified by reading the
   ledger back, columns created or repaired, what was skipped and why, and — when
   something failed — the exams that were **not** written, by name, with the reminder
   that re-selecting only those never double-writes a successful one.

The overwrite confirmation stays where it was: before anything is written, counting
the real marks in the destination columns, and refusing to assume they are empty when
the count cannot be read.

### The attendance push now asks the question the school asks (item 9)
45 school days, two sessions a day, is **90 chances**. The push divided by the rows
that happened to exist, so a partly-marked term could flatter every learner and a
learner who missed every afternoon still looked perfect.

The denominator is now **school days × sessions per day**, detected from the school's
own registers (2 when AM/PM marks exist for the class, 1 for a single daily register).
`sc_push_attendance_per_subject` returns `school_days`, `sessions_per_day` and
`chances` so the page and the card can say "78 of 100" rather than "78%".

Proven in `t92` (**32/0**): a full term of 50 school days produces **100 sessions** for
one learner, the push reports 2 sessions a day and 100 chances, and a learner present
78 times scores **78.00 on a 100-mark column** — not full marks. The coverage report
still warns, before the push, about every day and every missing session, because a
register nobody took now costs the learner a chance.

### Term and session are chosen, not typed (item 7)
The attendance push modal accepted typed term/session text, which is how a push
"succeeds" into a period the report card never joins on — *First term*, *FIRST TERM*
and *1st Term* are three different strings. Both are drop-downs built from the
school's `academic_periods`, with the current period preselected and no free text.

## Round 49 — the last 28 KB measured, and the two load-bearing copies

The audit said 28 KB of superseded function bodies could come out of the published
schema. `tools/compact-schema.py` now tests that claim instead of repeating it: it
applies the file, asks PostgreSQL which body each function *actually* ends up with,
and removes only copies that are neither the live body nor needed by something that
validates eagerly (a policy, a check, a view, a `language sql` body).

**Result: 2 statements, 1,394 bytes.** Every other duplicate is load-bearing — its
earlier copy is referenced by an object that is validated at creation time, before
the live copy is declared. The 28 KB was never junk; it is the price of a file that
must also install in order. What came out is proven safe by the equivalence gate:
all nine catalogue sections identical, including `md5(prosrc)` for all 315 functions.

`complete-schema.sql` is now **1,000,056 B**, re-cut into the three install parts
(concatenation verified byte for byte). `verify-complete-schema` still passes: the
published file and the cumulative raw build the same database object for object.

### The logo: verified, and it is not the code
Checked the actual bytes in the shipped tree:

| File | Size | Format |
|---|---|---|
| `assets/img/logo-512.png` | **512 x 512** | PNG, colour type 2 (opaque) |
| `assets/img/logo-192.png` | **192 x 192** | PNG, opaque |
| `assets/img/apple-touch-icon.png` | **180 x 180** | PNG, opaque |

Every page points at `assets/img/logo-512.png` and the manifest at `logo.svg`. The
wide speck in the screenshot is the **previous deployment** still serving the old
512x279 file. Nothing in the ZIP can change that; a redeploy can.

## Round 50 — multi-subject CBTs pushed nothing, and the real GoSA logo

### The bug behind "no scores appear in the subjects of a multi-subject CBT"
`sc_cbt_bulk_push_exam_v2` builds one row per student **per subject** from
`cbt_results.subject_scores`. Its fallback branch carried
`and upper(exam_subject) not like 'MULTI-SUBJECT%'` — so a multi-subject exam whose
stored breakdown was empty produced **no rows at all**, and the batch still reported
success, because nothing errored. The subjects simply stayed blank. That is why the
marks never appeared no matter how many times the push was repeated.

Three changes:

1. **Rebuild from the answers.** When the stored breakdown is empty and the exam
   spans subjects, the marks are recomputed with the same grader the submission path
   uses (`sc_cbt_grade_result_row`, which returns `subject_scores`).
2. **Never drop a subject.** If even that cannot name a section, every section in the
   question bank receives the exam's own percentage. Cruder, and the school can
   correct it — but a mark beats a silent blank.
3. The fallback no longer excludes multi-subject exams.

Proven by `tools/verification/t93-multisubject-cbt.mjs` (**9/0**, in the gate):

| Case | Result |
|---|---|
| Multi-subject result with an **empty** breakdown | the mark reaches **Mathematics** *and* **English Language** (previously both blank) |
| Answers cannot be re-scored | both subjects receive the exam percentage (75% of 20 = 15) — no subject left blank |
| Stored breakdown 1/2 and 2/2 | **10/20 in Mathematics, 20/20 in English**, in one sitting |
| Re-push | four rows (2 learners x 2 subjects), no duplicates |

### The logo is now the uploaded crest
The 500x500 crest you sent is the source: squared to 512, 192, 180 and 32 with sharp
resampling, written over `logo-512.png`, `logo-192.png`, `apple-touch-icon.png`,
`favicon-32.png`, plus `logo-1024.png` kept as the master for future sizes. Every page
already points at these files, so **a redeploy is what puts the crest on screen** — the
speck in the old screenshots was the previous deployment's file.

## Round 51 — the last three: recover-all, per-category push, and the CA proof

### One button for every stranded submission (item 7)
Recovery meant opening each exam and pressing Recover inside it: sixty exams, sixty
dialogs, and nothing told the operator when the pile was finally clear.

**🛠️ Recover ALL stranded results** (beside the audit button) now: scans every CBT,
flushes the server-side pending queue in batches of 25, replays this device's own
queue once, **re-scans afterwards**, and reports exams scanned, recovered, failed and
*still missing after* — with the before/after per exam in one table. A submission
whose exam was deleted says so by name instead of failing silently.

### Every category reaches its own column — verified, not assumed (item 4)
`tools/verification/t94-cbt-categories.mjs` (**8/0**, in the gate) puts the school's
six-column sheet under a midterm CBT and an assignment CBT:

| Check | Result |
|---|---|
| Midterm CBT (12/15) | lands in **Midterm Test**, not CBT EXAM |
| Assignment CBT (7/10) | lands in **Assignment CBT** |
| Paper Exam column | nothing leaked into it |
| A hand-entered C/A 1 mark of 8 | **survives** a later CBT push |
| Re-push | two rows both times — overwritten, not duplicated |
| The card itself | carries C/A 1, Midterm and Assignment side by side |

That closes the CA gap left open in round 50: scores saved through
`sc_save_report_score` and CBT pushes do not overwrite each other's columns.

### The gate
`work/run-all-tests.sh` now runs **129** suites including `t93` and `t94`.

## Round 52 — the crest without the black box, and a recovery button that goes away

### The logo had a black field because it was a JPEG on a square canvas
The crest you sent is a disc photographed on black. Squaring it onto a white canvas
left black corners. Both are gone now: the disc is cut out and the field is
**transparent** (`logo-512.png`, `logo-192.png`, `favicon-32.png`, `logo-1024.png` are
RGBA with an alpha-cleared surround), and `apple-touch-icon.png` stays opaque on
**white**, because iOS draws its own mask and a transparent touch icon comes out black.
Verified: colour type 6 (RGBA) for the logos, type 2 (RGB) for the touch icon.

### "Recover all stranded" now cleans up after itself (item 1)
The button is no longer permanent furniture. After every audit and after every sweep
it counts what is actually stranded — the server-side queue plus this device's queue —
and:

* **something stranded** → button visible, labelled with the count: *Recover ALL stranded (12)*;
* **nothing stranded** → button hidden, replaced by *"✓ Nothing is stranded. Every
  submission on the server and on this device has been recovered…"*.

The sweep already re-scans the server after recovering, so the state that decides the
button is the state after the work, not a promise before it.

### Your question about running only `complete-schema.sql` (item 5)
**You are safe, and here is why.** The 1,000,000-byte figure is a limit of Supabase's
SQL *editor*, not of PostgreSQL — and your run succeeded, so your project accepted the
file. Every object in it uses `create or replace`, `if not exists` and
`drop … if exists`, so running it again is also safe: it converges, it does not
duplicate. The three parts exist only as a fallback for a project whose editor refuses
the single file; **you do not need them**, and nothing in the app reads them.

Current size: **1,002,420 B** — 2,420 B over the documented editor limit, which is why
I am telling you the fallback exists rather than pretending the number is fine. If your
editor ever refuses it, paste `01`, `02`, `03` in order instead; they are proven
byte-identical to the single file.

## Round 53 — a push may no longer invent a column, and the schema is under the cap

### The root cause of "it said success but the card is blank"
Both pushes could CREATE a column when none matched the destination:

* `sc_push_attendance_per_subject` inserted an `Attendance` column (max 100) for the
  subject it could not find a heading for;
* `sc_cbt_push_columns_v3` inserted a column for the exam's destination heading.

A created column is a column the admin did not design, so **the report card does not
read it** — the push writes a mark onto a sheet nobody prints, reports success, and
the tutor sees a blank. That is the failure behind the JSS 2 attendance report and
behind the mystery columns appearing in the sheet.

Both sites are gone. A push now writes **only** into a column that already exists,
and when it cannot find one it:

* skips that subject instead of guessing,
* returns `missing_destinations` naming the heading and subject,
* and says, in words, *"No column designed by the admin matches this destination — add
  it in Settings, then push again."*

The client no longer offers the choice: `p_create_missing` is always `false`.

### Proven (`t94` now 12/0, `t92` 32/0)
| Check | Result |
|---|---|
| Push to a heading the admin never created | **no column created**, destination named in the report |
| Attendance push for a term with no sheet | **no column created**; nothing silently written |
| Pushing again after the admin adds the column | writes normally (`t92`: 45-day term, 90 sessions, 78 present = 78.00) |

### Side effect: the single file fits again
Removing the two auto-create blocks took `complete-schema.sql` from 1,002,420 B to
**999,320 B** — under Supabase's 1,000,000-byte editor ceiling, with 680 B spare. Your
preferred way of working (paste the one file) is safe again, and the three parts remain
as a fallback, re-cut and verified byte for byte.

## Round 54 — the columns are the school's, not the class's

The admin was right and I was wrong. Designing a report card creates **one template
for the school**, and every class renders it — so a column visible on JSS 2's sheet
must be a valid target for a JSS 2 push. Both pushes insisted on
`class = <this class>`, so that column was "not found" for JSS 2 and the push wrote
nothing (or, before round 53, invented a shadow column the card never printed).

The lookup rule is now, in order of preference:

1. the column for **this class**,
2. the column for **'*'** (school-wide) or an empty class,
3. the same heading, term, session and subject on **any** class.

A row still carries its own class, so one shared column never mixes two classes —
JSS 2's marks go into JSS 2's rows of that column. Applies to the attendance push and
to the CBT push.

Proven in `t92` (**35/0**) with the exact scenario from the report: an Attendance
column designed once with class `*`, a JSS 2 class with two learners, four school days,
mornings and afternoons —

| Check | Result |
|---|---|
| JSS 2 attendance push | **writes** (it used to write nothing) |
| The mark's column | the admin's column, class `"*"` |
| A second Attendance column | **not created** |

## Round 55 — the last place that could create a column

`sc_cbt_bulk_push_exam_v2` still had the original auto-create: when no column
matched the destination it INSERTED one (that is where headings like
`CBT/Online Exam.7USMVG(10)` came from). Round 53 closed the `v3` path; this round
closes `v2`, which the batch can also take.

It now returns, instead of writing:

> *No column named "<destination>" exists here; a push never creates one.*

with `destination` and `exam_id`, so the operator knows which exam and which heading.

Verified after the change: `t94` **12/0** (including "push to a heading the admin
never created → no column created, destination named"), `t93` 9/0, `t92` 35/0,
`t91` 12/0, `verify-complete-schema` ALL PASS.

Schema **999,885 B** — under the 1,000,000-byte ceiling again; parts re-cut and
verified byte for byte.

## Round 56 — the pages asked the wrong question about columns

Three pages read `assessment_columns` and every one of them asked the database for
**one class's rows**:

| Page | Query | What the school saw |
|---|---|---|
| Report-card score grid | `.eq('class', ctx.class)` | a school-wide column never appeared, so the tutor could not type into it and a pushed mark was invisible |
| Score audit / generation | `.eq('class', c.class)` | same — and printed cards could omit the column entirely |
| CBT column picker | `.eq('class', cls)` | the teacher could not even choose the column |

The server already accepts those columns (rounds 54–55). The pages did not.

**Fix — `assets/js/column-scope.js`**, one pure module used by all three pages.
Rule, identical to the server's: this class → school-wide (`'*'` / empty) → any
class; and for a subject grid, this subject's column → school-wide. It returns ONE
row per heading, so a heading designed both school-wide and per class is never
printed twice, and period matching is tolerant ("Third Term" = "third term"), so a
mis-typed session no longer hides a whole sheet.

The score row query also dropped `.eq('class', …)`: an EXACT string match meant a
push that stored "SSS3" while the screen said "SSS 3" loaded zero rows. Rows are
fetched by column and the class compared tolerantly in the browser.

## Round 56 — bulk push for every class and every subject (item 8)

`assets/js/bulk-assignment-push.js`, button **🚀🚀 Bulk push ALL classes & subjects**
on the Assignments page. It collates every assignment score for the term into one
cumulative figure per learner per class/subject, scales it to that column's own
maximum, writes it, **reads every row back**, and prints a report:

* class · subject · heading · learners · written · verified · failed, one row per group;
* headings that do not exist are listed by name and **nothing is created for them**;
* a replacement of an existing mark is confirmed before anything is written.

Checked with synthetic data: two Mathematics assignments (8/10 and 5/10) for one
learner scale to **13 / 20** on an Assignment column whose max is 20 — not 13/10 and
not one assignment only.

## Round 56 — the grading scale belongs to the school (item 10)

Bands were hard-coded `A≥80 B≥70 C≥60 D≥50 E≥40 F`. The school now edits the bands
(grade letter, threshold, remark), and chooses whether the scale prints on the report
sheet. The scale is appended to **every** printed card by `_print()`, or omitted when
the school turns it off. Defaults are unchanged for an install that never opens it.

## Round 57 — the broadsheets (items 9 and 11)

Four separate faults, all in `assets/js/report-engine.js`, all now proven by
`tools/verification/t95-broadsheet-folding.mjs` (**13/0**) which runs the real
engine against a fake database reproducing the uploaded PDFs.

| Fault | Cause | Now |
|---|---|---|
| **The same learner repeated** | the row key was the raw student id + the raw subject string, so "Biology", "BIOLOGY" and "Biology " were three rows, each holding a third of the marks | one row per learner per subject, all spellings folded |
| **Most columns blank** | the loader asked for `class = this class`; the admin's columns are school-wide, so they never reached the sheet | ownership = this class → school-wide → any class |
| **Columns that no one can see** | `'*'` was normalised to a SPACE, not to empty, so a school-wide column ranked as "another class" and was dropped | `'*'` normalises to empty; school-wide columns are cells on every sheet |
| **Subjects the school never registered** | subject columns were taken from score rows alone, so a typo or an exam label became a column of dashes | a subject is shown when it is registered on the Subjects page or carries marks; the rest are named in a footnote — never silently lost |

Also fixed here: `studentsFromRows` de-duplicated raw name strings ("Chidi Okafor"
and "CHIDI OKAFOR" were two learners); identity is now the admission number, or a
case- and space-folded name.

## Round 57 — what the page asks for, everywhere

`assets/js/column-scope.js` is now also used by the report engine's own column
loader, the score grid, the score audit and the CBT picker, so the four places that
read `assessment_columns` can no longer disagree about who owns a column.

## Round 57 — bulk assignments (item 8) and the grading scale (item 10)

Shipped in round 56 and unchanged here: **🚀🚀 Bulk push ALL classes & subjects** on
the Assignments page (one cumulative figure per learner per class/subject, scaled to
the column's own maximum, every row read back, headings that do not exist NAMED and
never created), and the school-editable grading scale with a print toggle.

## Round 58 — the report page after the push (item 6) and the teacher's own push (item 7)

The live log now ends in a **report page**, not a toast:

* rows written, rows the **report card could read back**, raw results examined, and
  every skip by reason (unverified, unmarked, rehearsal);
* one row per exam — class, subject, purpose, written, verified, note;
* a heading the admin never designed is **named** (`Headings the report card does
  not have: …`) and nothing is created for it;
* an exam that failed is named as failed, with the plain statement that its marks
  were **not** changed;
* `⬇ Download this report (CSV)` and `👁 Preview` per row, which prints the real
  subject broadsheet exactly as a teacher would print it.

The same page follows a **teacher's own** exam push, and that path now sends
`createMissing:false` like every other write.

Proven by `tools/verification/t96-cbt-push-report.mjs` (**19/0**), which runs the
real engine and inspects the page it builds.

`AUDIT-v12.94-instructions.md` lists all twelve instructions, what the build does
for each, the gate that proves it, and the two gaps that remain.

## Round 59 — the audit found a real arithmetic error in attendance

The denominator of every attendance score was **the number of days a clerk opened
the register**, not the number of days the school was open:

```sql
select count(distinct a.date) into days from public.attendance a where ...
```

Out of a 45-day term marked on 40 days, every learner was scored out of 40
sessions. A child present 38 times printed **95%** instead of **84%** — and the
worse the register was kept, the better attendance looked. The same fault existed
in the page's own preview.

**Now:** the denominator is the school's calendar — Monday–Friday between the term
dates, less every declared closure — and never below the days actually recorded
(so a Saturday marked late is not punished and nobody exceeds 100%).

New, so a closure can be declared at all: `school_holidays` (day, reason, class —
whole school or one class) and `sc_school_days(from, to, class)`. The Attendance
page grows **🏖 School closures & holidays** (add/remove) and its preview now reads
`5 school days in this range (3 marked, 2 with no register — they still count
against attendance)`.

`t97-school-days.mjs` (**13/0**) proves it end to end: 5 school days with only 3
marked still scores out of 10 sessions, a declared closure lowers the denominator
to 8, a class-only closure affects only that class, and an extra Saturday marked
after the fact never shrinks it.

Also fixed: the page had a **📅 Days attendance was NOT taken** button wired to
`AT.openCoverage()` — a method that did not exist. It exists now.

## Round 59 — the push report survives the modal

The report is kept in the tab: **📊 Last push report** on the CBT page, or the
address `cbt.html#last-push-report`, reopens exactly what that push did — hours
later, after the operator has closed everything. `t96` is now **23/0** including
this.

## Round 59 — the schema is back under the 1,000,000-byte box

`build-complete-schema.py` gained one more lossless pass: leading indentation
inside function bodies is stripped (never on a line that begins inside a quoted
string, so no value changes by a byte). **996,254 B**, with 2 KB of new features
added on top — `verify-complete-schema` ALL PASS, parts byte-identical.

## Round 60 — the per-day board and late arrivals (the last two gaps)

**Per-day board.** `sc_attendance_board(class, from, to, [slot])` returns the whole
term in one answer: school days across (weekends and declared closures are not
columns), learners down, both sessions in every cell, and the arrival time beside
it. The Attendance page grows **📅 Attendance board (learners × days)** with colour
coded cells (P/L/A/E/·), per-learner Present · Late · Absent · Excused · %, CSV
export and print.

**Late arrivals carry the time.** `attendance.time_in` existed and nothing ever
wrote it, so "late" could mean 08:05 or 10:40. The day register now asks for the
time the moment **Late** is chosen, saves it with the mark, shows it again when the
day is reopened, and a re-mark without a time keeps the one already recorded
instead of erasing it.

`t98-attendance-board.mjs` (**18/0**): 4 school days after a declared closure =
8 chances; a half day (late morning, present afternoon) is visible as a half day;
excused survives; both late times are stored; the morning-only view gives 4
chances; a backwards range is refused in words.

## Round 60 — a sweep for dead buttons

`AT.openCoverage()` (round 59) was a button wired to a method that never existed.
To find the rest, `tools/audit-handlers.mjs` walks **every** `onclick`/`onchange`/
`oninput` handler in **every** page and checks that the object and method it names
exist in the page or in `assets/js`.

```
HANDLERS: 1681 handler call(s) checked across 133 page(s), 0 unreachable
```

The sweep is now part of the release gates, so a dead button cannot ship again.

## Round 61 — one class per sheet, one syllabus per learner

**Other classes on the JSS 1 sheet (items 1, 12).** Every admin column is
school-wide now, so rows are fetched *by column* — and a school-wide column collects
the marks of EVERY class. The sheet's learner list is derived from those rows, so
SSS 3 learners appeared on a JSS 1 broadsheet. New rule (`subject-scope.js`,
`gateToRoster`): a row belongs to this sheet only when its **learner** is in this
class — matched by id, admission number or folded name.

**Senior subjects in a junior class (items 1, 2).** The Subjects page has carried
`level` and `department` all along and nothing read them. Now:

| Class | Rated in |
|---|---|
| JSS | junior subjects only |
| SSS | senior **general** subjects + the subjects of the learner's own department |
| bare `level`/`department` | everyone (an install that never filled them behaves as before) |

**The learner who missed the paper (item 2).** A subject he offers but did not sit
used to disappear. It now prints with no mark — a report card shows every subject he
is examined in, absent or not.

**"🎓 moved on" (item 10).** It was a spelling test: the roster set held
`admission_no || full_name` verbatim, the rows carry `student_id_ref`, and one
mismatch badged a learner who is sitting right there. Identity is folded to letters
and digits and covers id, admission number and name; the badge now reads
**"not on this class roster"** and means promoted / transferred / graduated.

## Round 61 — why JSS 2 and SSS 2 got no attendance mark (item 11)

Two causes, both fixed:

1. The push accepted only the literal `'*'` as "school-wide". A column the admin
   created with an **empty subject** matched nothing, so that class wrote nothing
   while classes whose column carried `'*'` worked. Five predicates now accept
   `''` as well.
2. `subj_list` was built only from *subject-specific* columns. A school that
   designed ONE Attendance column for every subject gave the push nothing to
   iterate, so it **refused** with "No subject is registered for this class". It now
   falls back to the subjects already in `report_scores`, then to a class-wide mark,
   and never refuses.

`t100` (**7/0**) proves both: a JSS 2 push into an empty-subject Attendance column
writes, labels each subject when a register exists, and creates no shadow column.

## Round 61 — removing the columns the system made (item 3)

**🧹 Remove columns the system created for itself** on the Report Cards page: it finds
headings with the machine signature (`assignment.BSVRWT(5)`,
`CBT/Online Exam.7USMVG(10)`), lists every one with the number of marks it holds, and
deletes only after you agree. `CA1`, `Attendance` and every heading an admin typed are
never touched (`t99`, assertion 5).

## Round 62 — the results processor

`assets/js/result-processing.js` (the end-of-term processing console) filtered the
admin's columns with an **exact class match**:

```js
const cols = allCols.filter(c => clsEq(c.class, cls) && inPeriod(c));
```

so every school-wide column (`class '*'` or blank) was invisible to it — the console
declared a class to have no columns while the marks sat in the database. It now uses
the same ownership rule as the rest of the product, and gates marks to the class
roster, so a learner of another class can never be counted in this class's result.

The module was also **never included by any page** — `report-cards.html` called
`ResultProcessing.mount()` on an object that could never exist. It is loaded now.

`t101` (**4/0**) runs the real processor: the school-wide Attendance and CA1
headings are seen, the JSS 1 learner is counted, the SSS 3 learner is not.

## Round 62 — "why is this blank?" (items 6/7)

**🔎 Why is this blank?** on the report-card grid answers, from live data: which
headings exist for this class/subject/period and who owns them; how many marks are in
them (total · in period · for this class · for this subject); how many learners have
a mark; which marks were put aside because the learner is in another class; and a
verdict. No more guessing from a screenshot.

## Round 62 — attendance for every class in one press (item 5)

**🚀 Push attendance for EVERY class** on the Attendance page: one pass over every
class with its own register and its own school days, and a line per class — school
days, chances, marks written, headings it could not find, and the exact reason when a
class fails. A class that cannot be written is named; none is skipped silently.

## Round 62 — two more class-scope leaks found by the sweep

`sc_push_status` (and its sibling) asked for columns by exact class, so school-wide
columns were missing from the push-status panel too. Both now accept blank / `'*'`.

## Round 63 — THE 1000-ROW WALL (the real reason a "successful push" showed a blank card)

PostgREST applies its `max-rows` cap (1000 by default) **after** your `limit()`, and
reports no error. Every reader in this product asked for more than that:

```js
db.from('report_scores').select('*').in('column_id', ids).limit(20000)   // gets 1000
db.from('students').select('*').limit(8000)                              // gets 1000
```

The push was always truthful — the marks were written. Then the report-card page read
the **first 1000 rows in table order** and found nothing for the classes whose rows sort
later. That is one fault with three faces, exactly as reported:

| Report | Explanation |
|---|---|
| “push succeeded, card is blank” (items 6, 7, 13) | the class's rows were beyond row 1000 |
| “JSS 2 got nothing, SSS 2 got a few” (item 11) | they are the classes written last |
| multi-subject CBT “no scores in some subjects” (item 8) | those subject rows were in the tail |

**Cure (`assets/js/fetch-all.js`, loaded by all 133 pages):** the client is wrapped
once, transparently. Any read is fetched page by page with `range()` until the data is
exhausted or the caller's limit is met; `.single()`, `.maybeSingle()`, inserts, updates,
deletes, RPCs and auth are untouched. No call site had to change, so nothing was missed.

`t102` (**13/0**) builds a client that behaves like PostgREST, writes 2400 marks across
five classes: the unwrapped read returns exactly 1000 and SSS 3 vanishes; the shipped
wrapper returns all 2400, every class with all 480 of its marks, `limit(10)` still
returns 10, and a page that never heard of the file is fixed the moment it assigns `sb`.

## Round 63 — the two remaining broadsheet complaints (item 1)

- **A subject not on the Subjects page appeared.** A mark row carries its subject as
  text and nothing checked the register. Once the register is non-empty it is the
  authority (`SCSubjects.filterRegistered`); an empty register still allows everything,
  so an install that never filled the page cannot lose marks.
- **“Some columns are blank for each student.”** A heading with no mark for anyone in
  the class printed as an empty strip down every learner — read as a missing score when
  it was an unused heading. `SCSubjects.dropEmptyColumns` removes it from the sheet and
  names it in the diagnostic. A column flagged `keep_empty`/`print_empty` is never dropped.

## Round 64 — what the uploaded PDFs proved

Four faults were visible in the six sheets you sent:

| Evidence in the PDF | Fault | Fixed by |
|---|---|---|
| Class Broadsheet JSS 2 lists names that are not in JSS 2 | the sheet built its learner list from score rows, not from the roster | roster is the authority; strays are named and offered for repair |
| Subject Broadsheet BIOLOGY (SSS 3): **396 students** | same fault on the subject sheet | same gate |
| A “Coding and Robotics” column on a junior sheet | a heading survived on being *registered* plus marks from *some* class | a heading must also be a subject this class may offer (level + department, or evidence of its own marks) |
| Termly Report Card: “Ranked 19 of 39 on 37.40% of the **full 1-subject load**” | the register filter removed a learner's own marked subjects | a mark is evidence: a subject the learner has marks in is never removed; the register only decides which EMPTY subject a card may add |
| “No output generated” for JSS 1 | the sheet could be empty for five different reasons and said none of them | the page now states roster size, marks found, class spellings in existence, columns designed and periods in use |
| Report logo not the school's | every sheet hard-coded `assets/img/logo.svg` | school's uploaded crest → bundled **GOSA mark** → generic file |

## Round 64 — repairs the admin can run

- **🧭 Learners filed in the wrong class** — every mark whose learner's own record names a
  different class, grouped by learner, with the two honest repairs: **re-file** the mark
  to the class the learner is actually in (nothing is lost) and **delete** the marks of
  learners who do not exist at all (the only rows that can never be right). Nothing
  changes until you agree, and orphan deletion asks a second time.
- **📋 Whole-school readiness audit** — every class, learners, marks, verdict, and the one
  thing to correct first, with a CSV export. This is the answer to “can we print yet?”
- **Terms and sessions in the processing console are now drop-downs**, built from the
  current period, every period the admin designed columns for, and the academic calendar.
  A typed “first term” was silently a different period from the one pushed into.
- **The class broadsheet now carries its own legend**: how AVG % is computed, the subject
  count, the subjects deliberately not shown, the note that empty columns are omitted,
  the class teacher and the print date.

## Round 65 — push → print, proven in one process (t104)

Every complaint from rounds 55–64 had the same shape: *"the push says success and the
card is blank."* The SQL suites proved the writes; the engine suites proved the render;
**nothing joined them on the exact template this school uses** — `Attendance · Assignment
· C/A 1 · CBT EXAM · Paper Exam`, designed **once, school-wide** (`class '*'`,
`subject '*'`).

`t104` (**18/0**) does the whole journey in one PostgreSQL:

1. a real register (six school days, two sessions a day) and
   `sc_push_attendance_per_subject` for **JSS 1, JSS 2 and SSS 2** — every class writes,
   including the two that used to get nothing, and the mark exists for **every subject**;
2. three CBT categories — assignment, midterm and a **multi-subject exam** — pushed
   through `sc_cbt_push_columns_v3` into their own designed columns;
3. the column count is unchanged: **no push created a column**;
4. the real `report-engine.js` then renders the card **from that same database**, and the
   printed Mathematics row is asserted to carry the numbers that were written:

```
Mathematics   3   2.50   5   10   —   6/6 100%   20.50 / 40   D   2nd   Credit
              ↑Attendance ↑Assignment ↑C/A1 ↑CBT
```

That is item 10 (attendance reaches every subject), item 12 (each CBT category in its own
column, nothing omitted, no new column) and items 6/7/13 (a pushed score is printed)
proven end to end rather than argued.

**One honest correction to my earlier reports:** two of t104's first assertions failed and
the fault was in the *test*, not the product — the card prints `10` where I expected
`10.00`, and the fixture had pushed attendance against an empty register (so the honest
answer was `0`). The engine was printing correctly; the test was reading naively. The
assertions now compare numerically and the fixture takes a real register first.

## Round 66 — where the invented columns actually came from (items 3, 5–8, 10–13, 17)

The uploaded sheets and cards named the culprit exactly:

```
Assignment · 7THGR8 (5)      CBT / Online Exam · 37U66V (10)
MULTI-SUBJECT: …             Section A … Section H        Subject 1
```

Those are **not** subjects and not headings an admin ever designed. They were columns
`sc_cbt_bulk_push_exam_v2` **created for itself** whenever the admin's column was not
found by name — and it did so because its `p_create_missing` argument defaulted to
`true`. That is one fault with five faces:

| What you saw | Why |
|---|---|
| invented columns back after you deleted them | every push recreated them |
| C/A 2, Assignment, Attendance missing on a subject sheet (items 5, 6, 7) | their marks were sitting in the invented copies |
| scores omitted all over the broadsheets | same |
| "multi-subject" and "section" columns on class sheets (8, 10, 12) | same, one per exam section |
| report card showing `CBT/Online Exam · 37U66V` (item 3) | same |

**Fixes**

1. **The push can no longer create a column at any setting.** The auto-create branch is
   deleted from `sc_cbt_bulk_push_exam_v2`, its read-back block removed, and the browser
   now sends `p_create_missing: false`. It resolves the destination by **name**, then by
   **category** — an assignment push finds `Assignment`, a CA/midterm finds `C/A 1`/`C/A 2`,
   an exam finds `CBT EXAM`, a school-wide column (`class '*'`) counts — and if nothing
   matches it **refuses**, names the column it needed and lists the ones that exist.
2. **The repair moves marks, it does not bin them.** *🧹 Remove columns the system created*
   now shows, per invented heading, **where its marks will go**; on confirm it re-files
   every mark into your own column (removing only true duplicates), then deletes the
   invented column. A heading with no matching admin column keeps its marks untouched.
3. **No sheet may print an invented heading**, even before the repair is run:
   `MULTI-SUBJECT…`, `Section A–H`, `Subject N` and `NAME·CODE(max)` are filtered out of
   class broadsheets, subject broadsheets and report cards.

`t105` (**20/0**) proves all three: a destination nobody designed is refused with **no
column created**; a category push lands in the admin's own column and the mark is there;
and the nine invented heading shapes are never printed while `Attendance`, `Assignment`,
`C/A 1`, `CBT EXAM`, `Paper Exam` and real subjects are kept.

## Round 66 — the other three

- **Term/session drop-downs (item 2)** were rendered from an **un-awaited promise**, so the
  two selects in *End-of-term result processing* came out empty. They are awaited now, and
  a select is never allowed to render with no options.
- **Saving a mark no longer clears the form (item 1).** Every save rebuilt the entire grid —
  focus lost, page jumped, other typed figures discarded. A saved cell now confirms itself
  in place; the grid is not rebuilt.
- **The push report that stopped appearing (item 9)** was hidden by
  `try{ preview() }catch(_){}`: one failure inside the preview silently removed the report.
  The report stays on screen and a failed preview says why.
- **The logo (item 3)** is now carried **inside the document** as an inline SVG data URI, so
  a card printed from a phone, a saved PDF or a page whose assets failed still shows the
  GOSA mark.

## Round 67 — the last two, and a workspace that fits

**Item 22 (detailed sheets).** The subject/teacher broadsheet now ends with its own
legend, installed as a wrapper so the table and totals are untouched: subject, class,
learners on the sheet, the headings actually printed, how to read the figures (a dash is
never zero), the subject teacher and the print date. The class broadsheet already carried
its legend from round 64.

**Item 16 (whole-school audit).** *📋 Whole-school readiness audit* covers every class
with learners, marks, verdict and the first correction to make, plus a CSV export — the
answer to "can we print yet?" without reading a single sheet.

## Round 67 — workspace discipline (item 14)

The workspace was at **226 MB**, close to the point where files stop being saved. Removed:

| Removed | Size | Why it was redundant |
|---|---|---|
| `work/verify/` (five full schema snapshots) | 6.5 MB | debugging copies of the schema that already exists as the built file |
| `work/schema/*.v1291.sql`, `*.v1292.sql`, `*.bak` | 4.8 MB | superseded copies of the one raw schema |
| pip/npm caches | 36 MB | rebuildable |
| 27 images across the three repos | 1.3 MB | recompressed in place; identical in all three, so parity holds |

Kept deliberately: your uploaded PDFs (12 MB, the evidence behind every fix), the three
repos, and the primary release ZIP. The two secondary ZIPs are regenerated on request in
about four seconds rather than stored, because they are byte-for-byte products of the repos.
Snapshot content is now **~99 MB across ~2,400 files**, well inside the cap.

## Round 68 — one subject, one column (items 1-4, 9)

The uploaded sheets show the same subject twice, with half the marks in each:

```
BASIC SCIENCE / Basic Science      Mathematics / JUNIOR MATHEMATICS
English Language / JUNIOR ENGLISH LANGUAGE     PHE / Phe
CRSjunior / junior crs             CHEMISTRY / chemistry     ECONOMICS / Economics
```

Subject identity was compared as raw text, so case, spacing and the school's own level
prefix ("JUNIOR", "SENIOR") made two columns — and every second column looked like an
omission.

**Fix — `SCSubjects.canonical()` + `_canonRows()`.** Every mark row is re-labelled to the
school's registered spelling **before anything is drawn**, so one subject is one column on
every sheet, in every class, for every spelling (including `CRSjunior`, `Maths`, `Phy`,
`Econs` style short forms).

**Topics are not subjects.** `aquatic habitat`, `computer hardware`, `Section A…H`,
`Subject 1` belong to a CBT, not to a syllabus. A heading is printed only when it is a
registered subject the class may offer; the rest are withheld, never totalled, and recorded
for the repair on the Report Cards page so their marks can be re-filed rather than lost.

**Legacy multi-subject rows are split**, not printed: `MULTI-SUBJECT: Basic Science,
Mathematics` is expanded to its component subjects (each component that has no mark of its
own receives the mark), then the label row is dropped.

**Admin columns are never hidden.** Round 63 hid an admin column that had no mark for the
class (to stop an empty strip being read as a missing score). The sheets you sent show the
opposite harm — `Attendance`, `Assignment`, `C/A 1`, `Paper Exam` disappearing from a class
because nobody had marked them yet. An admin-designed column is now always printed; only a
heading the software invented is ever withheld.

`t106` (**18/0**) proves, against the real engine: the five duplicate pairs collapse to one
column each, `JUNIOR MATHEMATICS` and `CRSjunior` get no column of their own, `aquatic
habitat` and `computer hardware` are withheld and recorded, no `MULTI-SUBJECT…` row is
printed, and `Attendance`, `Assignment`, `C/A 1`, `Paper Exam` all appear on the subject
sheet even where a learner has no mark.

## Round 69 — the publish gate (item 10) and a push report that cannot vanish (item 5)

**Research basis.** Published school practice for releasing a result set is
*Prepare → Validate → Approve → Release*, with two rules that repeat everywhere: an
**exception queue** must be empty (or every entry deliberately approved) before release,
and marks are **locked** so later edits are deliberate and recorded. The same checklists
name the ten faults worth catching: missing marks, impossible marks, duplicate results,
duplicate links, wrong cohort or subject, missing remarks and behaviour grades,
attendance not published, provisional ranks, and period mismatches.

**`assets/js/result-readiness.js` — the gate.** For every class it runs those ten checks
against live data and separates them:

| Blockers (publication refused) | Warnings (publishable, a parent would notice) |
|---|---|
| learners with no mark at all | headings not on the Subjects page |
| marks above their column maximum | missing class-teacher comments |
| the same figure stored twice under one heading | missing cognitive/affective ratings |
| columns the software invented | missing psychomotor ratings |
| marks belonging to another class | learners with no attendance record |
| no attendance register for the class | subjects with marks but no subject column |

Each class gets a verdict (`READY`, `READY (with warnings)`, `NOT READY`) and a readiness
score; the school view counts ready classes and exports CSV.

**New buttons in *End-of-term result processing*:**

- **🔒 Publish gate — all classes** — the ten checks, every class, one verdict, one export.
- **🛠 Fix all safe issues** — re-files marks filed under the wrong class and merges
  duplicate headings (only true duplicates are deleted), then reports exactly what moved.
- **📤 Publish every class** — calls `sc_report_publish` per class and names any failure.
- **Publish anyway (recorded)** — when a school chooses to go ahead, the reason is written
  to the activity log, so the decision has a name and a date.

**Item 5 — the push report cannot vanish.** It was stored in `sessionStorage` only, so
closing the tab destroyed the only record of what a push did. It is now written to
`localStorage` as well, and *View last push report* reads whichever exists. The preview is
no longer wrapped in a silent `catch` — if it fails, it says so and the score report stays.

`t107` (**17/0**) proves the gate: a class with a silent learner, an impossible mark, a
figure stored twice, a stray mark, an unregistered heading and missing comments/domains is
**refused** with each fault named; a clean class is declared **READY**.

## Open
* `t87` (push reaches the card) and `tmp-bulk-timeout` are slow in this sandbox
  (load average 8 on 2 shared cores); both are being re-measured.
* `tmp-bulk-timeout`: a 48-CBT / 1,680-row push now takes **35 s** (was 111 s)
  (load average 8 on 2 cores). The batch is correct, but the school-wide column
  means each destination join now spans every subject in the class instead of
  one. Needs a `(column_id, subject)` index review before this can be called
  fast on a real school database.
