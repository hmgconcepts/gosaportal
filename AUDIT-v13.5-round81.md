# AUDIT — V13.5, round 81

**The complaint, in the school's words:** "We push assignments, CBT, C/A and attendance scores and
it says it worked. Then we fill in the credentials, press **Load / Build**, and the report card is
blank — the old records too, every class, the GOSA portal as well."

This round found the cause, proved it in a real Postgres, and fixed it. Nothing was "adjusted until
the symptom stopped": every fix below is measured by re-counting rows before and after.

---

## 1. THE CAUSE — a status was judged by its spelling

`is_admin()` and `is_staff()` decide who may write a mark. They compared the role with
`lower(btrim(role))` — tolerant — and the status with `status in ('approved','active')` — exact.

A profile saved as **`Active`**, `APPROVED` or `active ` (one trailing space) was therefore
**neither staff nor admin**. The consequences, reproduced in PGlite on the real schema:

| Push | Guard | Result for a status written `Active` |
|---|---|---|
| Attendance (`sc_push_attendance_per_subject`) | `is_staff(auth.uid())` | `{"ok":false,"error":"Staff/admin only."}` |
| Assignment · C/A 1 · C/A 2 · Paper exam (`sc_save_report_score`) | `is_staff(auth.uid())` | `{"ok":false,"error":"Staff/admin role required…"}` |
| CBT (`sc_cbt_push_columns_v3`) | admin **or** the exam's own tutor **or** the subject teacher | **succeeded** |

That asymmetry is exactly what the school described: the CBT push worked and left no marks, the
other pushes were refused, and the report card — correctly — showed nothing, including the records
that were already there.

**Fix** (`database/complete-schema.sql`): both functions now normalise the status the same way they
always normalised the role — `lower(btrim(coalesce(status,''))) in ('approved','active')` — and
`is_admin` matches its six admin roles the same way. `pending`, `suspended`, `rejected` and an empty
status are still refused (proved in `t129`).

## 2. THE ATTENDANCE PUSH COULD NEVER WRITE A ROW

`assets/js/attendance-score-push.js` sent

```js
sb.from('report_scores').upsert({…}, { onConflict: 'column_id,student_id' })
```

`report_scores` has no such unique key. Postgres answers every such write with
*"there is no unique or exclusion constraint matching the ON CONFLICT specification"*, so the whole
push failed row by row. The real guard is the functional unique index
`report_scores_one_row_per_mark`:

```
(column_id, lower(btrim(student_id_ref)), lower(btrim(subject)),
 sc_period_norm(term), sc_period_norm(session))
```

**Fix:** the module now writes the real key — `onConflict: 'column_id,student_id_ref,student_name,
class,subject,term,session'` (the seven-column constraint, which Postgres can name) — and it carries
the learner's admission number, read from the roll the caller already has, plus one pre-read of the
rows that already exist so an overwrite replaces the same row instead of adding a second mark for
the same learner. `result-processing.js` now hands that roll to the plan (`students: stu`).

## 3. A FAILED REPUBLISH WAS ANNOUNCED AS A SUCCESS

`sc_cbt_push_columns_v3` ended with the sentence *"Every mark is visible to the card; the sheet was
republished."* even when the internal republish had returned `{"ok":false,"error":"Staff/admin only."}`.
It now names the failure and tells the operator what to press. The same function also labelled a
heading found **by name** as `matched_by:"category"`, so a tutor could not tell which rule had chosen
the destination; only the category fallback may now claim that label.

## 4. THE PUSH PANEL COULD SAY "PUSHED 12" AFTER WRITING NOTHING

`cbt.html` printed `Number(realWritten || colInfo.results || 0)` — when `written` was 0 it fell back
to the **pre-check** count of results in the exam. The panel now prints the database's own
`saved`/`verified` figures, names every skipped unverified result, every missing destination and a
failed republish, and **throws instead of claiming success when nothing was written**. When the
planner is holding a rehearsal window it says so instead of leaving "Preparing to push…" on screen.

## 5. THE QUESTION NOBODY COULD ASK: "IS THIS MARK REACHABLE?"

Even with the writes fixed, a mark can be in `report_scores` and still be unprintable: a class typed
`JSS1` for `JSS 1`, a row with no term or session, a learner no longer on that class's roll, a
heading from another session.

New: **`sc_report_card_visibility(p_class, p_term, p_session)`** — read-only, staff/admin only —
returns, per heading, the marks, the learners, the subjects, the sources, how many are reachable and
how many are not; and for every unreachable row the **reason**, in words. A new page module,
`assets/js/card-visibility.js`, puts it on Report Cards as the button

> 🧭 **Why is a pushed mark not on the card?**

It also works when the database function has not been installed yet: the same question is answered
in the browser from the same three tables, and the panel says which of the two answered. A CSV of the
audit downloads in one click. It writes nothing, and `t129` proves asking it changes no row.

---

## What was proved, and how

`tools/verification/t129-push-truth-and-visibility.mjs` — **28 assertions, 0 failures**, on the real
`complete-schema.sql` in a real Postgres:

1. seven spellings of an approved status are all staff **and** admin; `pending`, `suspended`,
   `rejected`, `''` are still refused;
2. the attendance push is accepted for a status written `Active` and writes one mark per learner,
   inside the heading's maximum;
3. the old key `(column_id, student_id)` is **still** refused by Postgres (the fault was real), and
   the real key overwrites the same row — one row, the new figure;
4. assignment, C/A 1, C/A 2 and paper exam are all written for that admin; a re-push replaces the
   mark and the reply says a mark was replaced;
5. the CBT push writes both papers, reports `matched_by:"name"` for a heading found by name, and
   never announces a republish that failed;
6. `sc_report_card_visibility` counts the roll, names all six admin headings, reports a healthy class
   as fully reachable, reports a mark stored for a learner who is not on the roll as unreachable
   **with the reason**, changes no row when asked, and refuses a parent.

Run it with:

```bash
cd repos/schoolconnect && node tools/verification/t129-push-truth-and-visibility.mjs
```

## What the school should do next, in order

1. Run `database/complete-schema.sql` once in the Supabase SQL editor (it is idempotent — running it
   twice is safe, `t129` and the schema suites prove it).
2. Sign in again (the status check is evaluated per request).
3. Open **Report Cards**, choose the class, term and session, press **🧭 Why is a pushed mark not on
   the card?** — before pressing Build. It says whether the marks are there and reachable.
4. Press **Load / Build**.
5. Push again. Every push panel now prints how many rows the database wrote and how many it could
   read back; if it wrote nothing it says why instead of claiming success.

## 6. THE ONE SQL FILE HAD REACHED ITS CEILING

Supabase's SQL editor refuses a paste over **1,000,000 bytes**, and after eight rounds of additions
`database/complete-schema.sql` was **1,001,731 B** — 1.7 KB over. The file is what the school pastes,
so this is not a cosmetic limit.

The fix is honest and verifiable: edits are still written, comments and all, in one readable source
(`work/schema/complete-schema.raw.sql`), and `work/build-schema.py` produces the shipped file from it
by dropping full-line comments (the header banner and every version marker are kept) and capping
leading indentation at two spaces. That saves 16.5 KB → the shipped file is **992,348 B**.

Nothing can drift silently: `tools/verify-complete-schema.mjs` applies the annotated source and the
shipped file to two independent Postgres instances and compares **140 tables, 1,749 columns, 321
functions (signature *and* body), 5 views, 56 triggers, 325 policies, 409 indexes, 396 constraints,
1,089 grants** — object by object. It reports *"the rebuilt schema is object-identical to the raw
cumulative schema"*. If a stripped line had fallen inside a string literal, that comparison would
have caught it.

`python3 work/build-schema.py --check` fails if the shipped file is out of date with the source.

## Still open, and stated rather than hidden

- The deeper feature work the round asked for — a combined preview-all across every class broadsheet,
  and the fuller bulk-CBT report — rests on the machinery shipped in rounds 77–80 (`push-ledger.js`,
  `push-matrix.js`, `sheet-audit.js`, `sheet-detail.js`, `school-readiness.js`). This round repaired
  the write path those screens read from; it did not redesign them.
- `tools/audit-v5.py` used to crash standalone at line 181 (`IndexError` on an empty Runtime-parity
  list) and again on line 864 (`_read(None)`), because the two branded mirrors are only parked while
  the gate runs. Both are fixed: a missing mirror is now reported, not fatal, so the audit can be run
  on its own. (Two of its checks legitimately depend on the gosaportal mirror and therefore report as
  failures in a standalone run — the gate restores the mirrors and they pass.)
- Non-hardened `ilike` name lookups remain in `voting.html`, `idcards.html`, `crud.js` and
  `report-engine.js`. They are lookups, not writes, and they are next on the list.
