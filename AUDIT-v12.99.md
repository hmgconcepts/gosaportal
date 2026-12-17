# AUDIT — V12.99

**Round 72 · the "fixes that do not persist" round.**
This document records what was actually wrong, what was changed, how it was proved, and
what is still open. Nothing here is a description of intent; every claim names the file
and the test that holds it.

---

## 0. The evidence of record

The report that opened this round had two halves, and they turned out to be the same
fault seen from two angles.

1. **A screenshot.** `🚀 Bulk push could not open / The bulk push screen could not be
   built. **cr is not defined**` — thrown from both doors: *🛠 Build a report card →
   🚀 Bulk Push CBT Scores* and *CBT page → 🚀 Bulk Push CBT Scores → Official Report
   Cards*.
2. **A sentence.** "🧹 Remove invented columns → *Move the marks and delete 9 heading(s)*
   changes nothing; if we repeat the process again, the bugs still appear."

Both are honest reports. The first was a crash. The second was a loop the software
could not exit, and the loop was not in the button — it was in the design of the purge.

---

## 1. `cr is not defined` — one name read outside its function

`report-engine.js` built the bulk-push screen in `_openBulkCBTExportModalInner()`,
fetching the school's assessment columns into a local called `cr`, and stored them on
`this._bulkCBT.columns`. The preview panel is drawn by a **different** function,
`refreshCBTBulkPreview()`, and two of its lines still read the builder's local:

```js
const _adminCol = CC.resolve(cr.data || [], {}, _role);   // ReferenceError
const _ac       = CC.resolve(cr.data || [], {}, _r);      // ReferenceError
```

Because `openBulkCBTExportModal()` wraps the build in a `try/catch` that renders a
failure modal — a good decision made in V12.94 — the ReferenceError was not silent: it
became the screenshot. Both buttons call the same method, so both doors showed it.

**Fix.** `refreshCBTBulkPreview()` now opens by reading the columns once, from the
object that owns them:

```js
const _cols = (this._bulkCBT && this._bulkCBT.columns) || [];
```

and both destination resolutions use `CC.resolve(_cols, …)`. No refetch: an async
refetch inside the preview would let the preview and the push disagree about the
destination, which is a worse fault than the crash.

**Proved by** `tools/verification/t115-bulk-push-both-doors.mjs` (19 assertions). It
loads the real `report-canon.js` + `subject-scope.js` + `report-engine.js`, stubs only
the DOM and the two reads, and drives *both* doors. It also asserts that the word `cr`
does not survive anywhere inside the preview function, so a future edit cannot quietly
bring the crash back.

### 1a. A second fault found while proving the first

The same preview could not find a heading the school had defined **once for the whole
school** (`class = '*'`): the column lookup demanded class equality, so every row said
*"No heading for this purpose — create it on the Report card page first"* while the
heading sat on that very page. Fixed in the same function (`_classOk`): `''` and `'*'`
now match every class.

---

## 2. "It changes nothing, and the bugs come back" — four separate causes

### 2.1 The purge had no way out for a heading with no counterpart

`sc_purge_machine_columns` moved an invented heading's marks into the admin heading for
the same **role**. A heading whose name says nothing about its role — the classic
`MATHEMATICS.GOSA01(10)`, `PHYSICS·CBT` — has no counterpart, so the function **kept**
it, by name, for ever. Correct as a safety decision (deleting would destroy marks),
fatal as an outcome: the audit counted it again on every run.

**Fix — a recycle bin, not a shrug.** New table `score_quarantine` and a new branch in
the purge: a heading that cannot be re-homed has every mark copied into
`score_quarantine` (with learner, subject, figure, class, period and the heading it came
from), then its marks are deleted from the sheet, then the heading is deleted. The sheet
is clean, the audit is clean on the next run, and nothing is destroyed — the school can
read the bin, restore a mark into a column of its choosing, or forget it.

The bin is a first-class surface: **🗄 Recycle bin** on the report-card page
(`RC.openQuarantine()`), with per-row *Restore into…* (a dropdown of the school's own
non-machine columns, never a new heading) and *Forget*, plus *Forget everything*. A
restore refuses to double-write: if the target column already holds a mark for that
learner and subject, the held copy is simply cleared.

### 2.2 Nothing stopped a new machine heading being created

The purge was cleaning up after a leak that was still running. A `BEFORE INSERT` trigger
now closes it:

```sql
create trigger trg_sc_block_machine_columns before insert on public.assessment_columns
  for each row execute function public.sc_block_machine_columns();
```

`sc_block_machine_columns()` returns `NULL` — the row is dropped, quietly — when the
row is machine-made: its `source` is one of `auto / system / generated / cbt auto`, or
its name has a shape only software produces (`NAME.CODE(10)`, `ROLE·CODE`,
`MULTI-SUBJECT…`, `Section A`, `Subject 1`). A heading the school *types* by hand is
always allowed — even an unwise name is the school's own decision, and the purge offers
to remove it by name later. A push that tried to create
`CBT / Online Exam` now writes nothing instead of creating a column, which is item 3's
*"under no circumstances should a new column be automatically created"*. The admin's own
headings insert normally.

### 2.3 "Duplicate" meant one thing to the audit and another to the repair

This is the mechanical reason the publish gate's number never moved.

| where | the key it used |
|---|---|
| `analyse()` — the audit | `subject + heading` |
| `planFixes()` — the plan | `subject + heading + term + session + **class**` |
| `fixAll()` — the repair | `subject + heading + term + session + **class**` |

A school-wide `C/A 1` (`class='*'`) beside a `JSS 2` `C/A 1` is **one heading seen
twice** — exactly the fault — but the repair's key said "different", so it merged
nothing, and the audit's key said "duplicate", so it reported the same group on every
run. Pressing *Repair these 13 item(s)* could not change the number 13 by construction.

**Fix.** One function, `dupKey()`, in `result-readiness.js`, used by the audit, the plan
and the repair. The class is not part of the key; the period is.

### 2.4 Two faults were counted by nobody, and one was repaired by nobody

- *the same figure stored twice under one heading* (`doubleStored`) was reported as a
  blocker and had **no repair at all**;
- *marks above their column's maximum* (`over-max`) likewise.

**Fix.** `planFixes()` now counts both and names examples; `fixAll()` now has a step for
each: keep the newest of two identical figures and drop the ghost; cap an over-maximum
mark to the maximum (and name the learners it capped). The plan's `total` is now exactly
the repair's own work list.

### 2.5 The repair now proves itself

`fixAll()` re-reads the plan **after** it has run and prints the remaining count, counted
again rather than remembered:

> *Nothing is left to repair.* The plan was re-read after the repairs and found zero
> items — pressing this button again will say the same thing.

or, if something is left:

> **N item(s) are still open after the repair.** … Anything left here is a fault this
> repair deliberately does not touch on its own (enter the missing marks, take the
> register, or name the destination column).

**Proved by** `tools/verification/t114-purge-recycle-bin.mjs` (27 assertions): the dry
run changes nothing; the real run moves the mark with a counterpart, bins the mark
without one, and deletes all three machine headings; **the second run finds no heading,
moves nothing, deletes nothing and does not grow the bin**; no figure is lost (marks on
the sheet + marks in the bin = marks that went in); the trigger drops a machine heading
but not an admin heading; a non-administrator is refused by name.

---

## 3. Housekeeping this round had to do first

The single-file paste the school uses has a hard ceiling: Supabase's SQL editor refuses
more than 1,000,000 bytes. Adding the recycle bin pushed the built file over it. The old
tool (`strip-schema-comments.py`) could not help — it removes *top-level* `--` lines, and
almost all of the prose in this schema lives inside `$$ … $$` bodies, where a comment is
part of `prosrc` and cannot be removed without rewriting the function. It was worth 940 B.

What actually bought the room was dead weight: the schema has grown by appending later
revisions, and **nine functions were defined twice**, the earlier copy superseded and
thrown away by Postgres the moment it read the next one. Moving the surviving definition
into the first position (never merely deleting the first copy — that broke the build once,
because a `revoke execute` ran before any definition existed) and rebuilding recovered
enough for the new table, the trigger and the purge branch.

- `tools/tighten-schema.py` — reports duplicate definitions and the headroom; `--apply`
  still needs review, and its own docstring says so.
- `database/complete-schema.sql` — **998,873 B**, under the cap, `node
  tools/verify-complete-schema.mjs` → *object-identical to the raw cumulative schema*.
- The quarantine list/restore/forget API lives in the client (RLS on
  `score_quarantine` restricts it to administrators), deliberately: three SQL functions
  cost 3.4 KB of a 1 KB budget, and the table is a better interface than an RPC here.

---

## 4. What this round did NOT do

Honesty about scope, because the next round starts here:

1. **Items 1 / 25 — the subjects page as the source of truth.** A subject must appear on
   a class's cards only if it is mapped to that class on `subjects.html`. The engine
   still builds a subject row from the marks that exist. Not started.
2. **Items 4 / 5 / 8 / 19 — attendance.** The twice-daily model, the term's total in the
   card header, the column chooser before a push, the bulk push per class, and the list
   of subjects that received nothing: the SQL exists (`sc_attendance_push`), the chooser
   does not.
3. **Items 6 / 7 / 11 — CBT split, assignments and the push report.** Splitting exists
   (`sc_cbt_push_columns_v3`); the dropdown-before-push and the printed report of every
   score pushed do not.
4. **Item 14 — the field audit** still lists; it does not yet fix.
5. **Item 15 — deleting unwanted scores** is still one row at a time.
6. **Items 9 / 12 / 10 — the broadsheets and the full expert audit.** Not started.
7. **Item 26 — every file across every repo.** This round touched the generator, its
   template copy, the schema and two new suites; the ZIPs and the two branded mirrors are
   rebuilt in the housekeeping step, not by this change itself.

---

## 5. Files changed

| file | change |
|---|---|
| `assets/js/report-engine.js` | `_cols` fix in `refreshCBTBulkPreview` (item 13); school-wide heading lookup (items 3/11/25) |
| `assets/js/result-readiness.js` | `dupKey()`/`dupGroups()` shared by audit, plan and repair; two new repairs; `remaining` proof; quarantine reporting |
| `report-cards.html` | plan dialog lists the two new repairs; purge dialog reports the recycle bin and no longer offers "no heading has an admin counterpart"; `RC.openQuarantine()` and its restore/forget actions |
| `assets/templates/pages/report-cards.html` | mirrored |
| `database/schema/03-security.sql` | `score_quarantine`, `sc_block_machine_columns` trigger, quarantine branch in `sc_purge_machine_columns` |
| `database/complete-schema.sql` | rebuilt, 998,873 B, equivalence gate green |
| `tools/tighten-schema.py` | new: duplicate-definition report + headroom check |
| `tools/verification/t114-purge-recycle-bin.mjs` | new · 27 assertions |
| `tools/verification/t115-bulk-push-both-doors.mjs` | new · 19 assertions |
| `tools/verification/t113-role-purge-and-health-probe.mjs` | updated for the `quarantined` outcome |
| `tools/test-v12-96-canon.mjs` | the legacy fixture stands the door down while it seeds machine headings (the pre-V12.99 state the purge exists for) |
| `tools/audit-v5.py` | the CBT guard check counted *duplicate definitions*, not guards; it now asks whether every `candidate` declaration is initialised |
| `sw.js` | cache `sc-builder-v12.99-20261108-1` |
| `work/run-all-tests.sh` | both new suites registered (158 total) |
