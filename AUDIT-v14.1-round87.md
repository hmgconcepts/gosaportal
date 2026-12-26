# AUDIT — V14.1 (round 87)

### One template for every class · and every mark the school ever recorded

The two reports this round answers, in the school's words:

> *"Each class at the School-wide assessment columns has different columns — some classes have one,
> another two, another three. Each class should have the same columns."*
>
> *"We are already retrieving some authentic pre-existing records… but not all. The paper exam and
> ca 1 of other classes are not reflecting — only JSS 3's paper exam."*

Both were reproduced in a real PostgreSQL before anything was changed, with the school's own shape:
**4,500 columns of a previous session** (so any ceiling bites), **six classes each owning a
different subset** of this period's headings, and **a full pre-existing record for every learner in
every subject**.

---

## 1. The template was read through a ceiling — which is why every class showed a different set

| Where | The read |
|---|---|
| the sheet (`report-engine.js`) | `.order('position').limit(4000)` |
| the push lookup (`push-ledger.js`) | `.order('position').limit(2000)` |
| the audits (`card-visibility.js`) | `.limit(5000)` |
| the page, five more places | `.limit(4000) / .limit(2000)` |

`position` is **0 for nearly every column**, so "ordered by position" is not an order at all, and
PostgREST's `max-rows` (1,000 by default) applies *after* the limit. The page therefore received an
**arbitrary prefix of the school's own template**: one load got JSS 3's Paper Exam column, the next
did not; one class saw six headings, the next three. That is item 6 exactly, and it is also half of
item 1 — a heading that was not in the prefix cannot print anything.

**Fixed.**
* `SCCols.readAll(db, …)` and `ReportEngine._readPaged()` read `assessment_columns` and `results`
  **in ordered windows, page after page, until the table is exhausted** (1,000 a page, 200,000
  safety stop, reaching it reported). Every card-path read now uses them.
* **32 further reads** across the page and the engine were given a deterministic `order('id')`, so a
  paged read can no longer overlap or skip rows.
* The push lookup reads the template whole, so it can no longer answer *"no such column"* for a
  heading that exists.

## 2. A mark the school recorded had **no cell to print in**

Everything up to round 86 filled a cell the template *already printed*. A class with **no column for
a band at all** had no cell, so the mark in `results` — the authentic CA 1, the paper exam — was
never drawn, however many times Load/Build was pressed. That is the other half of item 1.

**Fixed.** A band the school's record holds and the sheet does not print is **printed anyway**:

* the heading is taken from the school's own template (any class, this period, this subject), at that
  heading's **maximum** — so the mark is scored against the same maximum as everywhere else;
* if no class has the heading at all, the mark still prints with its real figure, and is **not added
  to a total it cannot be scored against**;
* every such cell is flagged **`fromLegacy` / `synthetic`**, so the sheet labels it *"from your
  record"* — never passed off as a pushed mark.

Result, from the reproduction: a JSS 1 sheet that owns only `Assignment` and `C/A 2` now prints
**Attendance · Assignment · C/A 1 · C/A 2 · CBT EXAM · Paper Exam** — the same six headings as JSS 3 —
with `C/A 1 = 7` and `Paper Exam = 30` taken from the school's own record.

## 3. A record for one subject became a row on another subject's sheet

The legacy rows were grouped **without checking the subject on screen**, so an English record could
surface as a Mathematics row. Filtered: a legacy record whose subject is another subject stays on
that subject's sheet.

## 4. One template, one click (items 5 and 6)

New on Report Cards, beside the other repairs: **🔧 The same headings in every class.**

* It takes the **union of every heading of the period** — the school's own maximum, an admin column
  beating a leftover, a school-wide beating a class copy — **plus any band only the school's record
  holds** (the classic `C/A 1`, which exists in `results` and in no class's columns).
* It shows, per class, how many headings it has, and every `(class → heading)` pair that is missing —
  *before* writing anything.
* One press adds the missing headings **as that class's own column**, at the same maximum and
  position. It **never deletes, never renames, never touches a mark** — the suite proves the mark
  count is identical before and after.
* Afterwards every class carries the same headings: `plan.uniform === true`.

---

## Proof (real PostgreSQL, real engine, real RPCs)

```
t135 — one template every class                          ROUND 87 OK — 17 passed, 0 failed
  PASS the template table is bigger than the old 4,000-row ceiling
  PASS the template reader returns EVERY column (4,500+ rows), not an arbitrary 4,000-row prefix
  PASS EVERY class prints the same headings, whatever columns that class owns
  PASS including Paper Exam, C/A 1, C/A 2 and CBT for a class that owns none of them
  PASS C/A 1 prints the school's own mark (7) for a class with no C/A 1 column
  PASS and Paper Exam prints 30 for a class with no Paper Exam column
  PASS both are labelled as coming from the school's record, never as a pushed mark
  PASS EVERY learner of EVERY class prints his authentic CA 1 / C/A 2 / CBT / paper exam
  PASS the plan takes the union of every heading of the period — including one only the record holds
  PASS after the repair EVERY class carries the same headings
  PASS and not one mark was touched
```

**Full gate: ALL SUITES PASS (gate #62)**, exit 0 — including the two browser suites that caught a
mistake of mine in this round: the new paged reader returns an **array**, and four callers expected the
old `{ data: … }` shape, so the machine-column sweep saw zero columns and quietly did nothing. The gate
failed on it (`t124` 3 failures, `t113` 6), the shape was normalised in all four places, and both suites
are green again — t124 37/37, t113 35/35.

Earlier suites re-run and still green: t129 28/28 · t130 13/13 · t131 13/13 · t132 14/14 ·
t133 9/9 · t134 20/20.

**Schema unchanged this round** (998,564 B, md5 `4177099c4f7349ad6246bb171843949e`) — every fix here is
in the JavaScript layer, so this round needs **no paste at all** if round 86's schema is already in.

**Nothing was removed.** Every feature named on the Report Cards page (single card, subject and class
broadsheet, print, machine-column sweep, wrong-class repair, whole-school audit, 🛡 assurance,
↪ re-file, 🔎 proof, and now 🔧 one template) is asserted present by `t134`.

---

## What the school should do, in this order

1. **Paste `database/complete-schema.sql`** (unchanged this round; 998,564 B) if round 86's is not in.
2. **Report Cards → 🔧 The same headings in every class** — read the plan, then press *Add the missing
   headings*. Every class then carries the full template, including `C/A 1` if only the record had it.
3. **↪ Re-file** marks filed under another class, then **🛡 Score assurance** to copy the record's
   cells onto the columns.
4. **🔎 Prove what the card prints**, then **Load / Build**.

---

## Still open, said plainly

1. **The denominator of a partial record** — a missed assessment still counts as zero. That is the
   school's current rule and changing it changes grades and positions, so it needs the
   rank/obtainable/position maths traced together with a per-term switch. Next round.
2. **`sc_report_card_visibility()`** still audits `report_scores` only; it should report the legacy
   cells and the period-held marks the sheet now names.
