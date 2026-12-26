# AUDIT — V13.8 (round 84)

### The write was filing every class's marks into one class's column

Three rounds went into the **read** path: the sheet now reads every container, tolerates a period
spelled by a different page, tolerates a class spelled by an import, and prints every heading that
holds a mark. That work was necessary — and it was not sufficient, because the marks were **not
where the school thought they were**. This round found the fault that produced the report the school
kept sending, word for word:

> "it is only the scores meant for assignments in all classes that are reflected in every class. But
> the scores meant for C/A 2 and CBT exams are not reflecting (**except that C/A 2 for SSS 3 and CBT
> exam for SSS 2 are now reflecting**)."

Assignment reflected everywhere because the school has **one** Assignment heading, school-wide.
C/A 2 reflected on **SSS 3** and CBT on **SSS 2** because those are the containers every other
class's marks were being written into.

---

## Cause 1 — the push resolver had no class filter, only a class *preference*

`public.sc_cbt_push_columns_v3` chose its destination like this:

```sql
select ac.id, ac.max_mark, ac.cbt_assessment_type
  from public.assessment_columns ac
 where sc_period_norm(ac.term) = sc_period_norm(e.term)
   and sc_period_norm(ac.session) = sc_period_norm(e.session)
   and lower(btrim(ac.name)) = lower(btrim(dest))
   and (subject is '' or '*' or matches)
 order by (sc_period_norm(ac.class) = sc_period_norm(e.class)) desc,   -- ← preference
          (ac.subject = '*') asc, ac.created_at asc
 limit 1;                                                              -- ← no class filter
```

`order by (matches) desc` is a **preference**, not a filter: with no column for this class the query
still returned a row — **the first column of that heading in the whole table**. So:

* every C/A 2 push in the school landed in the C/A 2 container that sorted first (SSS 3's),
* every CBT push landed in the CBT container that sorted first (SSS 2's),
* that heading then lit up on exactly one class's sheet — the class that owned the container,
* and the pushes all reported success, truthfully: the marks were written, into the wrong column.

The attendance push (`sc_attendance_push`, line ~14456 of the raw schema) had the identical hole.

**Fixed.** Both resolvers filter:

```sql
and (coalesce(btrim(ac.class),'') in ('','*')
     or sc_period_norm(ac.class) = sc_period_norm(e.class))
```

A mark is now written into **this class's column or the school-wide one — or the push refuses and
names the heading that is missing**. It can no longer be filed into another class's column, and a
class that has no such heading gets a refusal instead of a silent success.

The client resolvers had the same fault and the same fix: `SCCols.writeTarget()` (new),
`bulk-assignment-push.js`'s `destFor()` (another class's heading is no longer a destination), and
`SCCols.pick()` (the grid no longer offers another class's column to a tutor — that is how the marks
were being typed into the wrong container in the first place; display callers that want the old
fallback pass `allowOtherClass`).

---

## Cause 2 — the mark was stamped with the *exam's* period, not the *column's*

```sql
insert into public.report_scores(..., term, session, ...)
select cid, ..., subj, e.term, e.session, ...
```

The row carried the period of the CBT exam. A card reads a **period**; a card set to
`First Term · 2026/2027` reading a row stamped `1st Term · 2026-2027` was refused by round 83's
reader in most cases — and, when the exam belonged to a duplicated/rolled-over period, was refused
correctly and forever.

**Fixed.** The row now carries the period of the **container it sits in**, falling back to the
exam's:

```sql
coalesce(nullif(btrim(col_term),''), e.term),
coalesce(nullif(btrim(col_sess),''), e.session)
```

The column is the report context; a mark inside it belongs to that context.

---

## Cause 3 — `SCCols.periodOk()` promised tolerance and delivered case-folding

Every page that reads the admin's columns goes through this one function — the score grid, the
assignment push, the CBT column picker, the attendance pipe. It folded case, punctuation and spacing,
and nothing else: `1st Term` ≠ `First Term`, so a **column** stamped by the page that created it was
invisible to a page set to the other spelling. The grid showed an empty table over a term of saved
marks.

**Fixed.** It now compares a period the way a person does — the term by its **ordinal**
(`first` = `1st` = `1`), the session by its **years** (`2026/2027` = `2026-2027` = `2026 2027`), a
blank field is unknown and matches. A genuinely different term or session is still different.

---

## Cause 4 — "always have our authentic scores back" had no button

The card reads `results` beside `report_scores` (round 82/83), so the school's own record is not lost
from the sheet. But nothing made that record **visible as a record**, and nothing could put it back
where the grid, the broadsheet, the export and the transcript all read from.

**New server function — `sc_score_assurance(p_class, p_term, p_session, p_dry_run)`** (in
`database/complete-schema.sql`), and a **🛡 Score assurance — get my records back** button beside
the existing card audit:

* it reads the school's own `results` for the class and period, under **every spelling** of the
  class (`JSS1`, `JSS 1`, `J.S.S. 1`) and the period (`1st Term · 2026-2027`);
* it lists **every heading the admin designed** for that class and period, with how many marks each
  holds now;
* it reports how many authentic rows and learners exist;
* on the second click it copies **only the empty cells** into the admin's columns, stamped with the
  **column's** period and `source = 'legacy-backfill'`;
* it **never creates a column** and **never overwrites a mark** — a pushed mark always wins;
* a legacy field with no matching heading is skipped, never guessed: the heading is matched by
  **name** (`C/A 1`, `C/A 2`, `Paper Exam`), because the *category* of "CBT EXAM" is `exam` and a
  category match poured the paper-exam mark into the CBT column (caught by the schema's own
  maximum-mark guard during this round's test — that is why the rule is by name).

---

## Proof — `tools/verification/t132-push-class-safety-and-assurance.mjs` (new, in the gate)

A real PostgreSQL, the school's shape: **C/A 2 and CBT EXAM designed per class** (JSS 1, SSS 2,
SSS 3), Assignment and Paper Exam school-wide, three learners, a real CBT exam per class pushed
through `sc_cbt_push_columns_v3`, an authentic `results` row filed `JSS1` / `1st Term` / `2026-2027`,
and the real report card rendered at the end.

```
JSS 1 C/A 2 push → {"ok":true,…}
PASS the JSS 1 mark landed in JSS 1's C/A 2 column
PASS nothing was filed under SSS 3's C/A 2
PASS the mark is the learner's scaled score (70% of 10)
PASS a class with no C/A 2 column gets a refusal, not a silent success
PASS and nothing was written for it
PASS a column whose period is spelled differently is still found
PASS the mark carries the COLUMN's period ("1st Term"), not the exam's
PASS the assurance report answers
PASS it found the authentic record filed as "JSS1"/"1st Term"
PASS and it lists the headings the admin designed
PASS the missing paper-exam cell was copied from the school's record
PASS with the authentic mark, not a guess (35)
PASS a pushed mark is never overwritten by the backfill
PASS the card prints the pushed C/A 2, the backfilled paper exam and the pre-existing C/A 1

Ada → Mathematics — 9 7 — 35 — 51 / 90 D 1st Credit

ROUND 84 OK — 14 passed, 0 failed
```

`t130` (round 82) and `t131` (round 83) still pass 13/13 each. **Gate #58: ALL SUITES PASS.**

---

## What the school should do, in order

1. **Paste `database/complete-schema.sql` once** (999,925 B, md5 `c06b6e6ca06b8767771baeac0704795b`).
   It carries the two class-safe resolvers, the container-period write, and
   `sc_score_assurance()`. It is the only file to paste.
2. **Report Cards → 🛡 Score assurance — get my records back**, for each class. The dry run
   lists every heading and how many marks each holds; the second click copies the missing cells out
   of `results`. Nothing is created, nothing is overwritten.
3. **Push again** the CBTs that landed in the wrong class's column. They now go into their own
   class's column — and a class with no such heading is refused **by name** instead of silently
   succeeding.
4. **Load / Build.** Every pushed mark, every pre-existing record and the period each belongs to are
   now visible; anything held back is named on the sheet with the period it carries.

---

## Still open (named, not hidden)

* **The marks already misfiled** by earlier pushes are not moved automatically: `sc_score_assurance`
  copies from `results`, and a CBT mark that exists only in `report_scores` under another class's
  column stays there until it is pushed again (the push's own "move, never duplicate" pass clears
  the old row when it rewrites). A dedicated re-file pass is the next step if the school wants it.
* **The denominator** on a partial record is still the school's "a missed assessment counts as zero"
  policy; it needs an explicit per-term switch.
* **`sc_report_card_visibility()`** still audits `report_scores` only — it should read the same
  legacy/period diagnostics the sheet now prints.
