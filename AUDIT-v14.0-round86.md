# AUDIT — V14.0 (round 86)

### Every class · every heading · every push — and the school's own record, whole

This round did not start from the old explanations. It started by **building the school** in a real
PostgreSQL and looking at what the sheet printed: six classes, the school-wide template the admin
designed (Attendance · Assignment · C/A 1 · C/A 2 · CBT EXAM · Paper Exam), the leftover per-class
containers the pre-84 pushes really left behind, a full pre-existing record for every learner in every
subject, and a CBT push of every purpose for every class through the real RPC.

The very first render reproduced the school's report exactly:

```
BEFORE   Mathematics   7  —  —  8  9  30   54 / 95      ← Attendance held the C/A 1 mark
                                                        ← Assignment and C/A 1 printed dashes
AFTER    Mathematics   —  7  7  5 12  30   61 / 95      ← every heading, every class, same figures
```

Six causes, each found by reading the code against that output. All six are fixed.

---

## 1. The school's own record was read as **one unordered, capped request**

`report-engine.js` asked for `results` with `.select('*').limit(30000)` — and the page's three other
readers with `.limit(5000)` — **with no `ORDER BY`**. PostgREST answers that with whichever N rows it
returns first. Three terms × every subject × every learner passes 30,000 easily, so the sheet received
an arbitrary slice: the classes inside it printed their authentic marks and every class outside it
printed dashes — and which classes those were changed between requests. That is the school's report,
word for word: *"only the pre-existing paper exam for JSS 3 reflects."*

**Fixed:** one reader, `ReportEngine._readPaged()`, asks for an **ordered window** and keeps asking
until the table is exhausted (1,000 rows a page, 200,000 safety stop, the stop reported if reached).
Every bulk read on the card's path goes through it — the legacy record, the marks of the period, and
the page's three `results` reads (`RC._allResults()`). *Proved:* t134 reads 24 rows across 5-row pages
and gets all 24, no duplicate.

## 2. A heading took **another heading's band** — which is why C/A 1 was blank

The assessment band a heading belongs to was decided by a chain of regexes, and a heading that matched
none of them was handed **the first band nobody had used**:

```js
else field = ['ca1','ca2','cbt','project','paper'].find(x => !used.has(x)) || 'project';
```

On a six-heading template **Attendance** therefore became `ca1` before C/A 1 was looked at, and the
pre-existing record — which fills the first *empty* cell of a band — poured the authentic **C/A 1 mark
into Attendance** while C/A 1 printed a dash.

**Fixed:** `ReportEngine.headingBand(name)` — a pure classifier that answers the band a heading *means*
(`C/A 1 · CA 1 · C.A. 1 · CA1 · First CA · Test 1 · Continuous Assessment 1` → ca1; `CBT EXAM · Midterm ·
Quiz · C/A 3` → cbt; `Paper Exam · Examination · Terminal · Theory · Objective` → paper; `Assignment ·
Project · Practical · Homework` → project; `Attendance` → attendance, its own band) and answers **''**
for anything it does not know, so an unknown heading gets a band of its own and can never take another
heading's mark. The legacy fill now requires the cell to *mean* the legacy field.

## 3. The client's column lookup **excluded every school-wide heading**

`SCPush.columnFor()` kept only columns whose `class` equalled the exam's class **byte for byte**. A
heading designed for the whole school is stored with class `'*'`, so the function answered *"No column
exists for JSS 1 · First Term · 2026/2027"* while the column sat right there — the preview refused a
push the server would have made correctly, and every caller that asks "what exists?" was told the
school-wide headings did not exist.

**Fixed:** this class's column, the school-wide one and a blank one are all the same heading; another
class's column is still not. And the admin's own column now outranks a leftover push container, in the
lookup, in the engine's heading order and in the SQL resolver.

## 4. The SQL resolver compared a heading's **name byte for byte**

Every other comparison in that resolver is tolerant (`sc_period_norm` for term, session, class,
subject) — the **name** was not. An exam whose heading was written `CA 2`, `C.A. 2` or `CA2` could not
find the admin's `C/A 2`: the push refused, or (before round 84) landed elsewhere.

**Fixed:** the name is compared the way the rest of the resolver compares things, and a destination
that *means* the same heading (same purpose **and** same ordinal) is recognised — while the round-70
contract stands: a destination **nobody designed** is still refused, by name. `C/A 2` can never land in
`C/A 1` (the ordinal guard).

## 5. A leftover container's **maximum** was printed instead of the admin's

A mark read from a per-class leftover (max 10) printed under the heading the admin designed (max 20):
a 60% mark printed `6` and was counted out of 20. **Fixed:** the admin's heading is chosen first, and a
mark is carried onto that heading's maximum (60% of 10 = 60% of 20 = 12). The sheet says nothing new —
it prints the mark the pupil earned.

## 6. The school-wide headings were **gone from the admin panel** (item 5)

The panel was rendered from the grid's narrowed column list, from which round 84 had (correctly)
removed another class's columns. So the moment the school owned a heading on one class only — which
every pre-84 push left behind — **CBT EXAM, Paper Exam, C/A 2 and Attendance disappeared from the panel
as if deleted**, and the admin had no way to see or repair them.

**Fixed:** the panel now lists **every heading of the period** (display only) with an **Applies to**
column — *School-wide* / *this class* / *another class* — and a notice naming the headings that belong
to another class. The grid still writes only to this class's column or the school-wide one.

---

## What was restored (item 4)

Nothing was removed this round; two things that had been **hidden by earlier fixes** are back:

| Feature | State |
|---|---|
| Every admin heading visible on Report Cards, including a class-specific one | **restored** — panel lists all, labelled by ownership |
| The grid's own honest refusal to write into another class's column | kept (a write must never go there) |
| Unordered ceilings on the school's record | **removed** (this round) — ordered paging instead |
| 🧹 machine-column sweep · 🧭 wrong-class learners · 📋 whole-school audit · 🛡 score assurance · ↪ re-file · 🧭 why is a mark not on the card · single card · subject broadsheet · class broadsheet · print | all present, asserted by t134 |

**Added (item 3 — enterprise):** **🔎 Prove what the card prints.** For the class and subject on
screen it runs the very loader the sheet runs and prints, per heading: how many learners have a mark,
of which came from the school's own record, an example figure, **which column it was read from**, and
every mark held back with the reason. It is the card's own read of the database, not the push's claim —
so "the push said success and the card was blank" can no longer be argued about, only shown.

---

## Proof

```
t134 — every class, every heading, every push            ROUND 86 OK — 20 passed, 0 failed
  PASS C/A 2 reached ALL SIX classes, not one
  PASS CBT EXAM reached ALL SIX classes, not one
  PASS “CA 2” finds the admin's “C/A 2” heading
  PASS an unknown heading falls back to the SAME purpose, never to another one
  PASS EVERY class prints every heading …
  PASS the Attendance cell (first mark column) is EMPTY — it no longer steals the C/A 1 mark
  PASS the ADMIN PANEL shows every heading of the period …
  PASS the paged reader returns EVERY row of the record (24 of 24 across 5-row pages)
  PASS every pre-existing feature is still on the Report Cards page
```

Every earlier suite still passes — including the two contracts this round had to keep
(`t105`: a destination nobody designed is refused; `t94`: every CBT category reaches its own column;
`tmp-cbt-bulk-push`: auto-create off reports a clear error).

**Gate:** full suite re-run — **ALL SUITES PASS (gate #60)**, exit 0, 60 suites, round 81 28/28,
round 82 13/13, round 83 13/13, round 84 14/14, round 85 9/9, round 86 20/20.

**Schema:** rebuilt to **998,564 B** (md5 `4177099c4f7349ad6246bb171843949e`) — inside the 1,000,000 B paste cap with ~1.4 KB to spare; `verify-complete-schema.mjs` reports
the rebuilt file **object-identical** to the raw cumulative schema (140 tables, every function body
compared). Room
was made by converting the long block comments inside the push resolver to line comments, which the
builder drops (a comment is not behaviour; `verify-complete-schema.mjs` compares function bodies with
comments normalised).

---

## Still open, and said plainly

1. **The denominator of a partial record.** A learner with no mark in a column still counts it as zero
   against the full obtainable. That is the school's *current* rule; changing it changes grades and
   positions, so it needs the rank/obtainable/position maths traced together and a per-term switch the
   admin sets. Next round's first item.
2. **`sc_report_card_visibility()`** still audits `report_scores` only; it should report the legacy
   cells and the period-held marks the sheet now names. The schema now has the room for it.
