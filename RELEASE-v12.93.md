# V12.93 — the register fills, the paper keeps its time, the push lands

Round 39. Every item below was reproduced before it was fixed, and each fix has a
suite that fails without it. Files changed: `database/complete-schema.sql`
(+ three RPCs, + one table, + one RPC rewritten from scratch), `report-cards.html`,
`cbt-exam.html`, `attendance.html`, their `assets/templates/pages/` twins,
`sw.js` (cache `sc-builder-v12.93-20261108-1` / client `sc-client-v12.93-…`),
four verification suites and the gate. All three deployments carry the same
logic; the two branded mirrors were re-synced and re-zipped.

---

## 1. Report-card scores were lost when the tutor moved to the next tab

**What was wrong.** The grid is rebuilt from the database on every render. A mark
typed into a cell lived only in the `<input>`, and `change` fires when the field
loses focus — so switching subject (or class, term, session) before leaving the
cell threw the typing away, silently.

**Fix.** Every keystroke is now held in `RC._pending`, laid over the database
values whenever the grid re-renders, and written in **one** call by
`RC.flushPending()` before any scope change. If the write is refused the values
stay in the box and the refusal is shown; nothing is lost quietly.

**Bonus found while fixing it.** `this.cols = global.length ? global : specific`
meant that as soon as a school-wide (`*`) column existed — the normal install —
**every subject-specific column was hidden from the sheet**: the CBT column, the
Assignment column, the Attendance column. That single line is why a successful
push "showed nothing" on this page and why a tutor could not type into those
columns. The grid now shows the subject's own columns first, then any
school-wide column it does not already have. (Items 4, 7, 8, 9.)

## 2. The CBT clock — deep dive, every defect found

| # | Defect | Consequence in the hall | Fix |
|---|---|---|---|
| a | The countdown was clamped to `cbt_exams.close_at` (the exam **window**, auto-filled from a date, often midnight) | "Time is up" at 20 minutes of a 25-minute paper, and the page froze the answers | A window close now stops **new entries** only; a seated candidate keeps the paper's full duration. The header states both times. Only an explicit hard stop ends a sitting. |
| b | The deadline lived in `localStorage` keyed by exam code + identity, and identity fell back to the literal `'GUEST'` | The second learner on a shared laptop inherited the first one's exhausted clock and could not answer | The clock is now **server-authoritative**: `cbt_attempt_clocks` holds one row per (exam, learner) and `sc_cbt_clock()` answers with *this* learner's end. An unnamed sitting gets its own per-sitting token instead of `'GUEST'`. |
| c | A device clock, a changed duration or a stale heuristic could shorten or extend a sitting | Minutes appeared and disappeared at random | The client counts down to the server's instant, re-peeks every 60 s and on every resume, and writes back only what the server confirms. |
| d | Time handed back after an interruption was written locally only | A reload, a second machine or cleared storage lost the credit | `sc_cbt_clock(..., p_action := 'credit')` writes the credit to the sitting (capped at 30 min). |
| e | At `00:00` the page closed the paper on its own arithmetic | A wrong zero ended a live paper | `Exam.zeroCheck()` asks the server (and the earned-time rule) before closing; if time remains the paper is released with an explanation. |
| f | `submit` left the clock row behind | A school-granted re-sit began with zero time | `action 'finish'` clears the row when the paper is sent. |

New: table `cbt_attempt_clocks` (RLS on, **no** client policies — reached only
through the SECURITY DEFINER function), `sc_cbt_clock(text,text,numeric,text,bigint,text)`
documented as a public endpoint in `sc_security_posture()`; security audit
returns **HIGH 0 · WARN 0**.

## 3. Attendance score is the same for every subject → it must land in every subject's column

`sc_push_attendance_per_subject` was rewritten: the subject list is derived from
`assessment_columns` ∪ `results` ∪ `cbt_exams` (a subject that exists only as a
CBT now gets a mark), a 100-mark `Attendance` column is created per subject when
missing, `report_scores` and `report_subject_attendance` are upserted, and the
sheet is **published** before the function returns. The dry run now previews
subjects that would need a *new* column instead of silently dropping them (that
is why it read "0 figures" while the real push wrote six). One bad subject can no
longer abort the class (`exception when others`), the result carries countable
`marks_written` / `scored_columns` / `students` / `days`, and the page **reads
`report_scores` back** and reports how many attendance marks are on the sheet —
the refusal to trust "success" is the point.

## 4. "Days with no register" → `column "student_id_ref" of relation "attendance" does not exist`

`sc_attendance_mark_days` wrote `student_id_ref`, `student_name` and
`recorded_at` into `attendance`; none of those columns exist. Rewritten to write
only real columns (`student_id, class, date, status, recorded_by, created_at`)
with `on conflict (student_id, date)`, and it now counts what it actually wrote.

**Per learner, per day** (item 5): new `sc_attendance_day_roster(class, day)`
returns every learner and the mark they already have; the modal now offers
**“👤 Fill pupil by pupil”** for any missing day, which writes a `p_marks` array —
one pupil can be absent while the rest are present, on the same day.

## 5. CBT → report card, individual and bulk (items 4 and 10)

`sc_cbt_bulk_push_batch_v1` is now a thin, honest loop over
`sc_cbt_push_columns_v3` (the one place that resolves columns, splits a
multi-subject paper, heals a rehearsal-mislabeled column, writes and publishes).
Three bugs found on the way:
* the batch's SQL aliases shadowed its own PL/pgSQL record → `record "e" is not assigned yet` (the screenshot error);
* a rehearsal in the selection was counted in the destination-conflict test, so the whole batch was refused instead of skipping it;
* a **second push of the same exam** reported `saved: 0 / ok: false` — `trg_report_score_upsert` merges the duplicate and returns NULL, so the statement's `RETURNING` is empty. `saved` is now counted from the rows the push set out to write; `written` from what the statement touched. Re-pushing now answers truthfully and the mark is on the card.
A missing destination with auto-create off returns `Missing report destination: …`, and the batch surfaces the first refusal as its own `error`.

## 6. A single physical assignment that never reached the card

Proved end to end in `t88`: the total is written under the assignment's subject,
the save creates the learner's card row, `sc_report_publish` puts the figure in
the card's total, and a re-push overwrites one row (never a duplicate). The page
path (preview → overwrite warning → `sc_save_report_score` → `rebuildSheets`)
is the one this suite asserts.

## 7. Overwrite with a warning, and manual entry in any column

Every push previews old value beside new value and names the number of marks it
will replace before anything is written (V12.89 `push-ledger.js`, unchanged and
still asserted by `t82`). Manual entry now works in **every** column of the
sheet for any authorised tutor, because the grid no longer hides subject columns
(see §1).

---

## Verification

| Suite | Result |
|---|---|
| `verify-complete-schema.mjs` | ALL PASS — rebuilt schema object-identical to the raw |
| `t88` assignment reaches the card | 12/0 |
| `t85` one clock per learner | 52/0 |
| `tmp-clock.mjs` server clock | 6/6 behaviours |
| `tmp-att-push.mjs` attendance per subject + per pupil | 20/0 |
| `t81` subject attendance | 45/0 |
| `t87` push reaches the card | 15/0 |
| `tmp-cbt-bulk-push.mjs` | 20/0 |
| `t86` | 47/0 · `t80` 41/0 · `t79` 26/0 · `t82` 46/0 · `t76` 20/0 · `t75` 35/0 |
| `t78` 27/0 · `t69` 13/0 · `t63` 23/0 · `t64` 14/0 · `t67` 30/0 · `t40` HIGH 0 WARN 0 | all green |
| `audit-v5.py` | **513 passed, 0 failed** |
| rpc-args · 42703 · wiring · duplicate-members · inline-scripts · template-drift · global-scope · repo-parity · single-sql · schema-upgrade · schema-coverage · client-hardening · school-day | all PASS |

Not run this round: the browser half of the gate (the Playwright headless shell
is not in this sandbox — it is re-installed per sandbox and excluded from the
snapshot). The page-level assertions that need a browser are unchanged by these
edits except `attendance.html` and `report-cards.html`, whose inline scripts were
all `node --check`ed and whose controls were audited by `audit-wiring.py` and
`audit-global-scope.py`.

## Still open (carried into the next round)

* Enterprise polish pass on the report-card page (sticky headers, keyboard entry
  that advances down a column) — the data path is correct; this is presentation.
* A per-column audit trail shown in the UI (the ledger exists in `push_ledger`).
