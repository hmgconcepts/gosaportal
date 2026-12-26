# UPGRADE — V13.5 (round 81)

Install time: about 10 minutes. Nothing is deleted, no column is renamed, and running the schema
twice is safe (proved by `t129` and by the schema idempotence suites in the gate).

---

## 1. The database (required — this is where the bug lived)

Supabase → **SQL Editor** → paste the whole of **`database/complete-schema.sql`** → **Run**.

The shipped file is now **992,348 bytes** (down from 1,001,731). Supabase refuses a paste over
1,000,000 bytes and the schema had reached that ceiling, so `work/build-schema.py` now produces the
shipped file from the annotated source by dropping its prose comments. Not one object changes:
`node tools/verify-complete-schema.mjs` proves it object by object (140 tables, 1,749 columns, 321
functions including their bodies, all 325 policies and 1,089 grants).

What it changes:

- **`is_admin()` / `is_staff()` now read the status the same way they already read the role.**
  A profile saved as `Active`, `APPROVED` or `active ` used to count as neither staff nor admin, so
  attendance, assignment, C/A 1, C/A 2 and paper-exam pushes were refused while the CBT push went
  through. Both are now `lower(btrim(status)) in ('approved','active')`. `pending`, `suspended`,
  `rejected` and blank are still refused.
- **`sc_cbt_push_columns_v3`** reports the truth: a heading found by name is no longer labelled
  `category`, and a republish that failed is no longer announced as a success.
- **`sc_report_card_visibility(class, term, session)`** is new: it answers, per heading and per
  learner, whether every stored mark can reach the report card, and names the reason when it cannot.
  Read-only, staff/admin only.

## 2. The site files

Copy these over your deployment (same paths as in the ZIP):

```
cbt.html
report-cards.html
assets/templates/pages/report-cards.html
assets/js/card-visibility.js                  ← new file
assets/js/attendance-score-push.js
assets/js/result-processing.js
```

Then hard-refresh once (**Ctrl+Shift+R**) so the service worker does not serve the old scripts.

Order matters only in that the schema should be run **before** the first push you make after the
upgrade.

## 3. What changes for the people using it

| Where | Before | Now |
|---|---|---|
| Push attendance / C/A / assignment as an admin whose status reads `Active` | "Staff/admin only." | The push runs |
| Attendance → score (report processing) | every row refused by Postgres | rows written, re-pushes replace the same row |
| CBT push panel | could say "Pushed 12 result(s)" after writing nothing | prints rows **written** and rows **read back**, and names every skip |
| Report Cards | no way to tell a stored mark from an unprintable one | **🧭 Why is a pushed mark not on the card?** lists both, with reasons, and downloads as CSV |

## 4. Re-pushing over existing marks

It overwrites — and warns first. The confirmation window lists each mark with the old value beside
the new one, and the reply from `sc_save_report_score` names the marks it replaced. A second push of
the same numbers never creates a duplicate row: the seven-column key plus the functional unique index
`report_scores_one_row_per_mark` make that impossible.

## 5. Verify it yourself, in three minutes

```bash
cd repos/schoolconnect
node tools/verification/t129-push-truth-and-visibility.mjs
```

Expect: `ROUND 81 OK — 28 passed, 0 failed`.

On the live site: Report Cards → choose class, term, session → **🧭 Why is a pushed mark not on the
card?** The panel prints how many marks are stored for that period, how many headings they sit in,
how many are reachable, and every one that is not — with the reason. If it says *"no marks are
recorded for this class and period"*, the push genuinely wrote nothing and its own panel will now
tell you why.

## 6. Rollback

Copy back the previous `cbt.html`, `report-cards.html`, `assets/js/attendance-score-push.js`,
`assets/js/result-processing.js` and delete `assets/js/card-visibility.js`. The schema can stay: the
new function is additive, and the two permission functions become *more* correct, not less — leaving
them in place cannot lock anyone out who could write before.
