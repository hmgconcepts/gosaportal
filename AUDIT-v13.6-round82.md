# AUDIT — V13.6 (round 82)

### The read path: why C/A 2 and CBT reached no class, and why the school's own records went blank

Round 81 fixed the **write** path — a push that said success really wrote, `is_admin()`/`is_staff()`
accepted `'Active'` as well as `'active'`, attendance stopped upserting on a key that did not exist,
and each CBT purpose got its own column. The school pressed Load/Build again and reported the same
two things:

1. **Only assignment scores appear. C/A 2 and CBT exam scores do not** — in every class, from
   every push.
2. **Every authentic pre-existing record is blank after credentials + Load/Build. Only JSS 3's
   paper exam survives.**

Both were true, both were on the **read** side, and both were reproduced in a real PostgreSQL
(PGlite) with the shipped `database/complete-schema.sql` and the real `assets/js/report-engine.js`
before a line was changed.

---

## The reproduction (before the fix)

Six admin columns, exactly as a school designs them:

| Heading | class | subject | max |
|---|---|---|---|
| Assignment | `*` | `*` | 10 |
| C/A 2 | `JSS 1` | `*` | 10 |
| C/A 2 | `*` | `*` | 10 |
| CBT Exam | `JSS 1` | `*` | 20 |
| CBT Exam | `*` | `Mathematics` | 20 |
| Paper Exam | `*` | `*` | 40 |

Four marks pushed for **Ada Obi (JSS 1, Mathematics)** — Assignment 8 into the school-wide column,
C/A 2 = 7 into the **school-wide** C/A 2, CBT 18 into the **subject-specific** CBT column, Paper 33 —
plus her authentic pre-existing `results` row (C/A 1 = 9, exam = 35). The printed card said:

```
Mathematics    8    —    18    33    —        59 / 80    B    1st    Very Good
```

* **Assignment ✔, CBT ✔, Paper ✔**
* **C/A 2 = 7 — missing.** The mark was in `report_scores`, the push was honest, and the card
  showed a dash.
* **C/A 1 = 9 and exam = 35 — missing.** Nothing from `results` reached the sheet.
* **The total still divided by the C/A 2 maximum**: `59 / 80`, not `59 / 70`. The sheet was
  printing a denominator that included a column it had thrown away — an under-count presented as
  a total.
* `loadAssessmentRows` returned **1 row** for the context although **4** `report_scores` rows and
  **1** `results` row existed for that learner.

---

## Cause 1 — the sheet de-duplicated its columns *before* deciding what to read

`loadAssessmentRows()` collapsed `allCols` to **one column per (heading name + subject)**:

```js
const _keep = new Map();
allCols.forEach(c => {
  const k = _head(c.name) + '|' + _head(c.subject);
  const cur = _keep.get(k);
  if (!cur) { _keep.set(k, c); return; }
  if (_rank(c) < _rank(cur)) _keep.set(k, c);      // class 0 > school-wide 1 > other 2
});
allCols = [..._keep.values()];
```

That was meant as a **display** tidy-up — print “C/A 2” once, not once per column the school
happens to own. But the same list then supplied **the ids the sheet would ever fetch**:

```js
const ids = cols.map(c => c.id);
```

So when a school owned both a class-specific `C/A 2` (empty) and a school-wide `C/A 2` (holding
the class's marks), the ranking kept the **empty** one, deleted the full one from the id list, and
the mark's `column_id` had **no heading anywhere on the sheet**. `renderStudent` then built the
subject's cells from `cols` and asked `g.scores.get(c.id)` — a lookup that could not succeed.

Why **Assignment** always worked: there is normally only one Assignment column (school-wide), so
nothing was discarded. Why **CBT** sometimes worked: the two CBT columns differed in *subject*
(`JSS 1`/`*` and `*`/`Mathematics`), which is a different de-dupe key, so both survived. Why
**C/A 2** never worked: the school has a class-specific copy *and* a school-wide copy of the same
heading — the exact shape the collapse destroys.

**This is not one school's data.** Any school that edits a heading per class, or that adds a
school-wide heading after a per-class one (or the reverse), gets a column whose marks are invisible
while its maximum is still counted.

### The fix

* **Every column of the period is read.** `colsRead` = every column of this term/session; `ids`
  comes from `colsRead`, not from the printed headings. Nothing the school designed is unreachable.
* **Headings are still de-duplicated for printing** — but by name, per sheet (`cols`), preferring
  the subject's own column, then the class's own column. A subject sheet prints “CBT Exam” once;
  a whole-class grid keeps the subject in the key.
* **A heading takes its figure from whichever container holds the mark.** For each printed column,
  if its own id has no score for this learner, `_sibVal()` looks at the sibling columns with the same
  folded heading name, prefers the one whose class matches the learner's, and uses that value —
  recording where it came from.
* **The row filter agrees with the reader**: a mark whose column is a sibling (not a printed
  heading) is still this subject's mark, so it is no longer filtered out of the context.

---

## Cause 2 — the pre-existing records were replaced, not merged

```js
let normalized = assessmentPack.configured ? assessmentNormalized : legacyNormalized;
```

One ternary. The moment the school owned **any** assessment column — the normal install — the
sheet read `report_scores` and **nothing else**. `results` is where every mark that pre-dates the
template lives (paper exam, C/A 1, C/A 2, attendance marks from before the school used Report
Cards). Those records were not deleted, not flagged, not reported: they were simply not read, so
every cell they filled printed a dash.

That is precisely the pattern the school described:

* **JSS 3's paper exam showed** — those marks had been pushed at some point, so they existed in
  `report_scores`.
* **Every other class's paper exam and C/A 1 did not** — they existed only in `results`.
* The marks were never lost; Load/Build simply refused to look at them.

There was a second, subtler half. Groups (one per learner × subject) were built **only from
`report_scores` rows**, so a learner nobody had pushed for produced **no row at all**, whatever
`results` said. His card was dashes from top to bottom.

### The fix

* `results` is read alongside `report_scores` for the same class/term/session (period-tolerant, the
  same rule the rest of the engine uses), keyed by the **learner** — `results` carries only
  `student_id`, so the admission number and name are resolved from the register first. (A record
  keyed by a blank admission number can never match the row it belongs to; that was the first draft
  of this fix and it silently did nothing.)
* **A pushed mark always wins.** The legacy record fills only a cell the template left **empty** —
  it never overwrites, never averages, never converts.
* **A learner with a pre-existing record keeps his row**, even if no push ever touched him.
* The marks are **counted**: `legacyFill` (cells) and `_legacyRowsAdded` (rows) travel with the
  context, and the sheet prints one green sentence naming them — *“N learners on this sheet have
  records that pre-date the report-card template and M marks printed from that record. Nothing was
  converted, replaced or deleted.”* A silent resurrection is no better than a silent loss.
* The original `results` rows are **untouched** — the sheet reads them, it does not migrate them.

### A third fault found on the way

`token(c.name)` turned **“C/A 1”** into `c_a_1`, which **none** of the engine's band regexes match
(`ca_?1`, `ca_?2`, `ca_3|cbt|midterm`, `exam|paper`). So C/A 1 and C/A 2 were filed under **each
other's** band, and `/project|practical|assignment/` grabbed the C/A columns on some spellings. The
headings printed correctly but the per-band totals, the legacy fill and the rank/grade maths
worked from the wrong band. The tokeniser is now told that `C/A`, `C.A.` and `CA` are the same word.

---

## Proof — `tools/verification/t130-read-path-legacy-and-containers.mjs`

A real PostgreSQL (PGlite) with the shipped schema, the real engine, the real renderer. It builds
the six-column shape above, pushes four marks, writes two authentic `results` rows (one for a
learner who was never pushed for), renders the real card and asserts the **printed text**:

```
Ada  → Mathematics 8 9 7 18 33 — 75 / 90 A 1st Excellent
Bola → Mathematics — 6 5 — 28 — 39 / 90 E 2nd Pass

PASS Assignment 8 (school-wide column) prints
PASS C/A 2 7 written into the SCHOOL-WIDE C/A 2 prints — the container that used to be discarded
PASS CBT Exam 18 written into the SUBJECT-SPECIFIC CBT column prints
PASS Paper Exam 33 prints
PASS C/A 1 = 9 from the PRE-EXISTING `results` record prints beside the pushed marks
PASS a learner whose whole record pre-dates the template keeps all three marks (6/5/28)
PASS his row is not a row of dashes
PASS the context carries every learner with a record
PASS every container is read; headings are de-duplicated for printing only   (7 read · 6 printed)
PASS a heading prints once on a subject sheet, not once per column
PASS every mark found a subject — nothing unattached
PASS Ada totals 75 of 90 (8+9+7+18+33)
PASS the sheet names the pre-existing record it printed from

ROUND 82 OK — 13 passed, 0 failed
```

Ada's row is the **counter-proof**: on the same sheet, in the same subject, one card now carries a
school-wide assignment, a **legacy** C/A 1, a **school-wide** C/A 2, a **subject-specific** CBT and
a school-wide paper exam — the exact four shapes that used to disappear — and adds up
(8 + 9 + 7 + 18 + 33 = 75) against its stated maximum.

Bola's row is the second counter-proof: **nothing was pushed for him**. His card used to be dashes
in every column. It now prints his school's own record.

---

## What the school will now see

| Before | After |
|---|---|
| C/A 2 marks written into the school-wide C/A 2: blank, total still divided by its maximum | printed, and the total is the sum of what is printed |
| CBT marks in a subject-specific CBT column | printed, beside the school-wide CBT column when the school owns both |
| Pre-existing paper exam / C/A 1 for every class but JSS 3: blank after Load/Build | printed, with a green line saying the mark came from the school's own pre-existing record |
| A learner with no pushed marks: a card of dashes | his row, from the record the school already had |
| C/A 1 and C/A 2 filed under each other's band | each in its own band (tokeniser: `C/A` = `C.A.` = `CA`) |

Nothing was removed. No heading was dropped, no mark converted, no record migrated, no data
invented: the sheet reads more than it did, and it says what it read.

---

## Still open / next suspects

* **The denominator on a partial record.** A learner with no mark in a column is printed against
  the full obtainable of the template (Bola: 39 / 90, not 39 / 60). That is the school's normal
  report-card rule — a missed assessment counts as zero — but it is a **policy**, not an accident,
  and it is the next thing to make explicit on the Report Cards page (a per-term switch:
  “divide by the full template” or “divide by the columns this learner sat”).
* **`card-visibility.js`** reads the same two shapes; it now sees the same marks through the engine,
  but its own audit sentence has not yet been re-worded to mention the pre-existing-record count.
* **Broadsheet / preview-all** go through `renderClass`; the container fix is in
  `loadAssessmentRows`, so they inherit it — worth its own assertion next round.
