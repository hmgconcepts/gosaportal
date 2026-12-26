# AUDIT — round 99 · “Marks written: 0” and the 34 copies of Attendance

This round starts with the school's own screenshots, because they name the faults more
precisely than any description could.

---

## 1. `Marks written: 0 · errors: 24` — the write that could never succeed

```
ATTENDANCE PUSH — PROBLEM
Opening days: 45 sessions scored
Marks written: 0 · unchanged: 0 · errors: 24
Report-card columns created by this push: 0 (must be 0)
Errors:
- AKINMOLAYAN IYANU FAVOUR /*: there is no unique or exclusion constraint
  matching the ON CONFLICT specification
```

That sentence is Postgres refusing `INSERT … ON CONFLICT (column_id, student_id_ref,
student_name, class, subject, term, session)`. It does not mean the key is wrong. It means
**this database has no unique index on those columns**. `database/complete-schema.sql`
declares one — a database created from an older build does not have it — so *every* write
that relies on `ON CONFLICT` fails, for every learner, with nothing written at all.

The report card was therefore empty while the register had been taken and the marks entered.
It is not a permissions problem and not a data problem; it is one missing index meeting one
optimistic write.

### The fix — without touching the school's database

New `assets/js/safe-write.js` (`window.SCWrite`, loaded on **119 pages**):

1. **try the fast path** — a real upsert, one request for the whole batch;
2. **if the database answers "no unique or exclusion constraint"**, remember that for this
   table + key *for the session* and do what `ON CONFLICT` would have done: look the row up by
   its key, **update** it if it exists, **insert** it if it does not;
3. return a count a person can read — *“2 mark(s) written (2 new, 0 updated) — written row by
   row because this database has no unique index for ON CONFLICT.”*

It is wired into the three places that write marks:
* the **attendance push** — when the database function reports the constraint refusal, the page
  asks the function for its **dry run** (which writes nothing and cannot hit the index), then
  writes exactly those rows itself, class by class, and says so;
* **`saveScore`** — a mark typed into the grid;
* `digital_library.html` and `assignments.html` — the same failure, the same path.

The report also offers — as the school's choice, never performed for them — the one-line SQL
that would restore the fast path:

```sql
create unique index if not exists report_scores_natural_key
  on public.report_scores (column_id, student_id_ref, student_name, class, subject, term, session);
```

**Proved** by `t150`: a fake database that refuses *every* upsert. Both marks are written; the
second call does not repeat the failing upsert (1 attempt in total); a mark that already
existed is **updated, not duplicated**; no third row appears; 0 page errors.

---

## 2. “34 copies of Attendance” and the merge that never finished (item 19)

The screenshot shows `Attendance · 34 column(s)` with marks `23/0/0/0/23/…`, and a button that
never completed. The engine was moving **one mark per request**: a heading holding 400 marks
meant 400 round trips, and 34 copies meant thousands — on a school connection, that is the
“endless” dialog again.

`SCRepair.tidy` now takes the obvious shortcut when it is safe: **if the copy holds marks the
survivor does not already have — which is the common case, and exactly what those zeros
mean — the whole column moves in ONE request**, is then proved empty, and deleted. The
row-by-row path remains for the overlapping case, where an identical cell must never be
duplicated. The run dialog now names each pair as it merges (*“🔧 Attendance → Attendance
(JSS 3) (23 marks)”*) instead of sitting still.

**Proved** by `t150`: six copies, six marks → **6 updates for 6 marks** (one per column, not
one per mark), every mark on the survivor, none lost, the emptied copies deleted, and **a
second run finds nothing left to merge** — the fault cannot come back.

---

## 3. “Stop after this step” was unresponsive (item 18)

The button carried an inline `onclick` — the first thing to break when a modal is re-rendered.
It is now **bound to the element itself** (immediately, and again at 50 ms and 600 ms), and it
gives instant feedback: the button becomes *“✋ Stopping — the step in hand will finish, then
you get the report”*, is disabled, and the stage line changes to *“✋ Stopping after this
step…”*. `Run._cancel()` and the inline handler now both route through `requestStop()`.

**Proved** by `t150`: the click sets `cancelled`, changes the label, disables the button, and
rewrites the stage line — 0 page errors.

---

## 4. The timeout report the school sent (screenshot: “Repaired — and what is left, by name”)

```
The school could not be read: Reading the school did not answer within 30s.
```

That is round 97's deadline working as designed: the read is cut and **named**, and nothing is
half-written. It is not a fix for a slow school, though — it is an honest report of one. The
remaining lever is scoping the reads (per term/session and per class, instead of whole-table
scans), which is the first item of the next round; the deadline stays as the safety net so no
dialog can ever hang while that work is done.

---

## 5. Screenshots studied, and what each one now does

| Screenshot | What it showed | State |
|---|---|---|
| “Repaired — and what is left” | read cut at 30 s, named, nothing changed | still bounded (round 97); reads need scoping — open |
| “Repair the whole school — done” | *35 undone · nothing could be cleared* | the repair ran and re-counted honestly; the 35 are person-items, each named — open for a smarter pass |
| Attendance push | `Marks written: 0 · errors: 24` | **fixed** — §1 |
| “Why is a pushed mark not on the card” | 5752 marks recorded, cannot reach the card | same root cause: they were never written (§1). Re-push after this build |
| Report Cards header | 18 learners · 39 columns · 298 | 39 columns for 6 subjects is the duplicate-heading fault — §2 merges them |
| “39 of 39 apply to every class” | Attendance: *33 more columns mean this* | §2 (bulk merge) |
| “Duplicate columns · Attendance · 34” | merge endless | **fixed** — §2 |
| “Audit & preview these sheets” table | long CBT ids wrapping through the column | table cell now wraps inside its column — see below |

### The table that overflowed

The *FROM* column printed raw CBT identifiers (`cbt:14dbee68-0ad2-4a36-8d62-…`) in a narrow
cell with no wrapping, so a single value pushed the row apart. The cell now breaks inside
itself (`word-break:break-all; max-width:22ch`) and long identifiers are shortened to
`cbt:14dbee68…` with the full value in the title attribute.

---

## 6. What is **not** closed, stated plainly

* **12 / 11 — generating the card, broadsheet and scoresheet.** They build in the harness
  (`t144`: *24 pressed · 0 threw · 0 silent · 0 never finished · 0 no report*). On the school's
  database they were empty because **no marks had ever been written** (§1). That is now
  addressed, but I have not seen a card built against *their* data — that is the first thing to
  check after deploying this build.
* **Item 3 / 4 / 12 — “One template for every class”, “Recover every recorded mark”, the
  end-of-term sweep.** All now run inside the round-97 budget and the round-99 stop button, so
  they finish and report; making them *fast* on a large school needs the scoped reads (§4).
  Open.
* **Item 10 — “Show their columns here” reappearing**, **item 7 — the two attendance columns**
  (explained in the round-97 panel; the *34 duplicates* are the real cause of the confusion,
  and §2 removes them), **item 16 — Bulk Push CBT** still needs a live run to confirm.

---

## 7. Proof, this round

| Suite | Result |
|---|---|
| `t150` writes, stops and merges (**new**) | **22 / 0** |
| `t144` every button, measured | **24 pressed · 0 threw · 0 silent · 0 never finished · 0 no report** |
| `t146` every mark, every reason | **21 / 0** |
| `t145` stale token & returning band | **20 / 0** |
| `t143` every page opens | **2 / 0** (133 pages) |
| `t140` click every repair | **55 / 0** |
| `t139` round 90 one-column repair | **48 / 0** |
| `t148` connect the database | **24 / 0** |

**No database object was touched.** `database/complete-schema.sql` is unchanged from round 86
(md5 `4177099c4f7349ad6246bb171843949e`, 998,564 B). The index SQL in §1 is offered to the
school as text; the page never runs it.
