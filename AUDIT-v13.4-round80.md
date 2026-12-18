# Round 80 — V13.4 — the print gate, the blank marks, and the card that never appeared

**Version 13.4** · built on 13.3 (which is built on 13.2 / 13.0) · nothing was removed,
everything listed here is an addition or a replacement of a broken rule.

This round answers eight items. Two of them were bugs the school could reproduce on the
live portal; the rest were the audits the school asked to be able to trust. Every claim in
this document is measured by a test that runs on the real pages in a real browser, and by a
**re-count of the database after the fact** — the only definition of "fixed" this project
accepts.

---

## 1. Item 5 — "we cannot generate a report card for any student in any class"

### The two causes

**(a) A name could be answered with a different learner.** `resolveStudent()` looked the
typed name up and, whenever the answer had more than one row, returned `rows[0]` — the first
row the server happened to send. The caller then did `name = stu.full_name`, so the learner
the admin typed was silently replaced by somebody else. The card was then built from the
wrong name: it came out empty (no marks under that name), or — worse — it came out carrying
another learner's marks. Two learners with the same name, one name typed with a stray space,
an admission number that also matches a surname: all three landed there.

Now the lookup is an identity check, not a preference:

| Step | Rule |
|---|---|
| 1 | exact admission number → that learner, and only that learner |
| 2 | exact name → that learner |
| 3 | partial name → that learner **only if exactly one** row really carries the name |
| 4 | a name shared by several learners → **refused**, with every candidate named (name + admission number + class) and the sentence *"type the admission number — no card is built from a guess"* |
| 5 | the resolved row may only rename the request when it *is* the same person (folding, containment, or the admission number matches); otherwise the build stops with **"printing one learner's marks under another learner's name is never allowed"** |

The same identity guard was added to the two other places that stamped a class onto a
document from a name (`crud.js`: transcript printing and document printing) — they now use a
row only when the name is exactly that learner's.

**(b) A sheet that was built could still reach no screen.** Every output goes through one
door, `_showOutput()`, which renders into the full-screen overlay `#re-preview`. In a page
whose shell creates its own stacking context, that overlay can sit *behind* the page: the
card exists and the admin sees nothing — no message, no error, no sheet. That is the failure
mode this project never allows. The door now has three destinations, in order:

1. the overlay, **measured** (`getBoundingClientRect()`, both axes > 200 px, not
   `display:none`) — not assumed;
2. if the overlay is not really on screen: it is closed and the same sheet is rendered into
   an **inline panel** at the top of the page, with its own 🖨 Print / ⬇ Save / ✖ Close and
   one sentence saying why it is there;
3. if even that fails: a panel that names the learner, class, term, session **and the
   exception**. Never silence.

A second cause was closed at the same time: the card is now rebuilt for the class where the
learner's marks for **this** term and session actually live (`_classWhereMarksLive`) before
the page is allowed to say "no marks". It reports what it did in a toast, and it never mixes
a second learner in.

### The proof

`t128-print-readiness.mjs` §1 drives the real page: three learners in two classes each get a
card, each card carries **that** learner's own marks and **that** learner's name; with the
preview engine disabled (the exact symptom: the screen stays blank) the sheet still appears,
in the inline panel, with the sentence explaining why. §5 covers a name shared by two
learners: the page answers with a panel naming both admission numbers, and renders **no**
card.

---

## 2. Item 6 — "the 'push attendance for EVERY class' popup offers one column only"

**Cause.** `loadColumnsFor('*', …)` asked the scope helper for columns that fit *one* class
and one role. For "every class" the helper answered with the columns that belong to no class
in particular — i.e. the school-wide ones. The admin's own headings (Assignment, C/A 1,
C/A 2, CBT Exam, Paper Exam) are designed against JSS 1, or JSS 2, or a department, so they
were filtered out before they ever reached the dropdown. The popup was honest and useless:
it offered "each class's own Attendance column (recommended)" and nothing else.

**Fix.** For the whole-school push the list is no longer narrowed: **every heading of the
period** is offered. `_columnOptions()` then de-duplicates by name (one option per heading,
not one per class that shares it), ranks the attendance headings first, and labels each
option with its maximum mark, its role, and its scope — "every class", or up to four class
names. When the database genuinely holds no heading for the term it says so in words
("no admin heading is designed for this term yet") instead of showing an empty list.

**Proof.** `t128` §4: six admin headings spread over `*`, JSS 1 and JSS 2 — all six appear in
the popup.

---

## 3. Item 7 — "the marks on the admin's own columns are blank after Load/Build"

**Cause.** The grid asks for the columns that belong to the selected class and subject, then
asks for **marks in those columns**. A mark saved against a heading that belongs to a
different class, or another subject, is therefore invisible: it is not on the screen, it is
not counted, and the sheet's dashes look like lost data. That is what the school saw —
authentic marks, still in the database, missing from the screen.

**Fix (nothing deleted, nothing invented).** `RC.load()` now performs a second read of
`report_scores` for the period *without* a column filter. Rows that belong to this class and
this period but to a column the screen is not showing are kept in `this._outside`, and the
grid draws an **amber band** under the table:

* how many marks are in that position;
* learner · subject · column · mark, one line each;
* a button **"Show these columns"** (`#rc-show-outside`) which adds exactly those columns to
  the grid and re-renders — the figure lands in a cell, editable, and a save still replaces
  that one row.

Every period's columns are also cached (`_allColsCache`) so a subject switch cannot ask the
database twice.

**Proof.** `t128` §2: all six admin headings are columns with values in cells, and a mark
saved against a heading designed for another subject is counted, listed, and brought on
screen by one click (the figure `19` appears in a cell afterwards).

---

## 4. Items 1, 2, 4 — "every class print-ready", "see a preview without checking one by one", "detailed, unambiguous sheets"

Three new controls, beside the existing audits (nothing was removed):

**🏁 Print readiness — every class** (`RC.printReadiness()`) — one line per class:

* learners on the roll;
* subjects mapped to the class;
* subjects **with** marks, and the subjects with none named;
* columns with marks;
* whether the **class broadsheet** was actually rendered, and how many subjects it printed;
* whether a **learner card** was rendered with marks;
* whether the **teacher sheet** was rendered with marks;
* **which required fields each sheet is missing** (new column, from
  `ReportEngine.sheetFields(kind, html)` run over the rendered HTML);
* **READY**, or the exact blocker.

It measures twice: from the database (counts) and from the **rendered sheets** (a sheet that
renders empty is not ready, however good the counts look). The rows appear progressively,
class by class, so a 30-class school is not left staring at a blank modal.

**🖨 Preview every class** (`RC.previewEveryClass()`) — every class's broadsheet
concatenated into **one landscape preview**, one class per page. This is the "see it without
checking one by one" control; it prints as one job.

**🛠 Fix all safe issues** (`RC.fixAllSafe()`) — runs only the repairs that cannot destroy
anything: `SCDesign.fixAll()`, `ReportEngine.sweepInventedColumns()` (which removes the
*invented* "Subject" column only), and a **read-only count** of ghost sheet rows (rows whose
learner no longer exists) — counted and named, never deleted from here. It finishes by
offering **"count readiness again"**, so the before/after is the proof.

**Sheet fields.** `ReportEngine.sheetFields(kind, html)` answers `{kind, present, missing,
rows, complete}` for `class`, `subject` and `card`: the class sheet must carry the school
name, the class, the term, the subject column, the totals and the positions; the learner card
must carry the learner, the class, the term, each subject, the total, the average, the
position, the teacher's comment, the head's comment, the domains and the signature line. The
readiness table shows the missing ones per class.

**Proof.** `t128` §3: both classes are measured, both are READY with a rendered broadsheet, a
rendered card and a rendered teacher sheet; the class sheet is audited for its required
fields and the card carries the total and the position.

---

## 5. Item 3 — "audit the whole platform, highlight the findings, then fix deeply"

**🧩 Content audit (what is written)** (`RC.contentAudit()`) is the missing half of every
other audit. Marks are only part of a card; the rest is the assignment score, the C/A series,
the CBT push, the attendance figure, the paper exam, the teacher's comment, the head's
comment, the class comment, the cognitive (affective) rating and the psychomotor rating.

The audit counts each of those for the chosen class and period — how many learners have each
role filled, how many cards carry each comment, how many have each domain rated — and prints
the gap **with where that role is entered** (Report Cards → comments; Attendance → push;
Assignments → push). It writes nothing.

That closes the loop the school asked for: *ready* (print readiness), *visible* (the amber
band), *complete* (content audit), *correct* (the sheet-field audit), and *proven* (a
re-count after every repair).

---

## 6. Item 8 — nothing was dropped

Every control that existed before this round still exists, with the same id and the same
handler: 🔍 Audit this class, 🔒 Publish gate — all classes, 🛠 Fix all safe issues,
🗓 Push attendance scores → existing columns, 🔎 Audit the sheets, 🏫 Whole-school readiness,
🔎 Audit / Clear Unwanted Scores, 🗑 Clear unwanted scores (whole class),
🗓 Push attendance scores, 🧾 Audit everything (and fix it), 🧪 Subject & heading conformance,
🧹 Sweep Ghost Report Sheets, 🏅 Repair percentages & positions, 🩺 Audit & preview these
sheets, 🔎 Report card field audit. Two were rebuilt underneath (Fix all safe issues, Report
card field audit now feeds the readiness table), and three were added (🏁 Print readiness,
🧩 Content audit, 🖨 Preview every class).

`t125-button-wiring.mjs` (every button points at a function that exists) and
`audit-wiring.py` (every control reaches code) are both in the gate and both green.

---

## 7. What is still honest about the data

* A dash on a sheet still means **that role was not recorded**. Nothing is invented to fill
  it, and the content audit is how you see it once for the whole class.
* A subject ticked OFF on the Subjects page is still **not printed as a column**, and its
  marks are still counted and named.
* A mark whose own term/session says another period still is not printed as this term's
  mark.
* The ghost-sheet step in "Fix all safe issues" **counts** ghost rows; it does not delete
  them. The deleting sweep remains the separate, confirmed 🧹 button.
* `report_scores` still has no uniqueness guard on
  `(column_id, student_id_ref, class, subject, term, session)` — the schema is unchanged this
  round (md5 `f31459bd59f357343cb3dcd068298f44`). A duplicate row is still *shown*, not
  silently merged; the sweep and the publish gate name it.

---

## 8. The tests that keep it closed

| Suite | What it proves |
|---|---|
| `t128-print-readiness.mjs` | five sections, real browser: a card for every learner in every class with **that** learner's marks; the inline fallback when the preview cannot be seen; a shared name refused with the candidates named; the admin's six headings all editable with their saved marks; a mark outside the screen counted, listed and brought on screen by one click; every class measured READY from the rendered sheets; the content audit naming every role; the whole-school attendance popup offering all six headings |
| `t126`, `t127` | nothing the school recorded may disappear — 14 storage shapes, engine and page |
| `t124`, `t125`, `t121`, `t119` | phantom subject, button wiring, sheets and audits, outputs |
| `audit-v5.py` | the 513 platform assertions (all green) |

`t128` is in `work/run-all-tests.sh`, so a repeat of any of these faults fails the gate.

---

## 9. If a card still does not appear

1. Press **🏁 Print readiness — every class**. The class line says READY or names the
   blocker. If it says READY, the card renders and the fault is on the screen — the inline
   panel will have caught it.
2. If the panel says *"matches N learners"*, type the admission number. Two learners share a
   name; nothing is guessed.
3. If the panel says *"the database answered with a different learner"*, the name you typed
   is not the name in the register — the panel shows the one it found, and builds nothing.
4. If the grid shows an amber band, those marks are in a column this screen was not showing.
   Press **Show these columns**.
5. If a role is missing on the printed sheet (a dash where the teacher's comment should be),
   press **🧩 Content audit (what is written)** — it names the role and the page it is
   entered on.

---

## 10. Delivery — the pane stopped saying "Updating…"

**Symptom.** The workspace pane sat on *"Updating…"* and its download buttons never became
usable.

**Cause, measured.** The pane re-uploads **every file in this tree** after each turn, and its
download buttons are dead until that upload finishes. The tree was **52.3 MB / 872 files**:

| what | size |
|---|---|
| `repos/schoolconnect` (the source of truth) | 24.7 MB |
| **three deployment ZIPs** | **25.3 MB** |
| `work/` (gate, build, brand seeds) | 2.2 MB |

The ZIPs are the churn: their bytes only change when the code does, and a reader downloads
them once per release — not once per turn. They were being uploaded every turn for nothing.

**Fix.**

1. The three builds are now written to `.cache/builds`, which the pane does **not** upload,
   and the **download door** serves them from there — `HEAD`, `Range`/resume, real
   `Content-Length`, `Content-Disposition: attachment`, and the md5 beside every file. If a
   fresh sandbox has no builds, the door rebuilds them from source on request (`/rebuild`,
   about six seconds). The **0.52 MB upgrade patch stays in the workspace root**, where the
   pane lists it, and so does every document.
2. **The builder is now deterministic.** `zipfile` stamps each entry with the file's
   modification time, so the same source rebuilt a minute later hashed differently — which
   makes any printed checksum a lie on a fresh sandbox. Entries are written with a fixed
   timestamp, in sorted order: a forced re-cut reproduces the file byte for byte
   (`t123` fails if it does not).
3. The invariant is a test, not a promise: `t123` now fails if any deployment ZIP appears in
   the synced tree, if the tree exceeds 40 MB, if the builds are not where the door serves
   them, if a rebuild changes the bytes, or if `START-HERE.md` stops explaining why the
   builds are not in the pane.

**Now.** the tree the pane uploads is **28.1 MB / 871 files** — a 46 % cut, with nothing
removed and nothing undownloadable. The door answers on the preview named *Downloads*
(port 8787). `t123` — 42 assertions — is green.
