# V12.89 — "success" must mean the card changed

Round 35. Seven complaints, one theme: the screen said **success** and the report
card said something else. This release makes every push **show the old mark, warn
before it is replaced, write the mark, rebuild the published sheet, and then read
the row back** — and it makes a poor network unable to submit a learner's paper.

Run `database/complete-schema.sql` once, then hard-refresh (or use **Update now**).

---

## 1. "Bulk Push CBT Scores → Official Report Cards" was refused as a rehearsal

**What you saw:** a prep/rehearsal refusal on a perfectly good CBT, so no mark
ever reached the column.

**Why:** a report column remembers *which exam created it* in
`assessment_columns.cbt_assessment_type`. A column born from a rehearsal kept
that label for ever, and the report-score guard believed the label instead of
asking whether a rehearsal still owned the column.

**Now:** the bulk push heals a stale label **only when no rehearsal exam owns
that column** — it checks `cbt_exams` for a prep exam pointing at the same class,
term, session and column name, and refuses to touch the label if one exists. The
guard itself is unchanged and still refuses a genuine rehearsal column
(`t26`-style prep suite still passes: a prep column is refused entry into
`report_scores`).

**Trade-off:** a column created by a rehearsal and *never* claimed by another
push keeps its label. If the school then wants an official exam in it, the push
clears the label once and says so (`healed_columns` in the result card).

Everything else in bulk push is as before — same 8 arguments, same upsert key,
same `least(round(pct/100*max,2), max)` scaling, same refusal of rehearsal
**exams** at the results stage.

---

## 2. A push now shows you the old marks before it writes (items 1, 2, 4, 5)

`SCPush` v2 is a three-step ledger used by assignments, CBT, attendance and the
bulk CBT screen:

| step | what you see |
|---|---|
| **plan** | every row classified: `＋ new`, `＝ unchanged`, `⟳ OVERWRITE` (with a note when the existing mark is from another term) |
| **preview** | a table, learner by learner: *On the sheet now* → *Will become*, a yellow warning, and a button that says how many marks it will replace |
| **confirm** | the write through the authorised RPC, then the published sheet is rebuilt (`sc_reports_recompute` + `sc_terminal_rank`) and the row is read back |

Cancelling writes **nothing**. A double click cannot write twice — the job is
cleared the moment confirm runs.

The **CBT single-exam push** now goes through the same preview. The write itself
still happens in the server pipeline (that is where the guards live), so a
rehearsal exam is still refused there.

**Assignments:** **🧮 Collate ALL subjects** reads every `assignment_scores` row
for the class/period, groups by subject and learner, resolves *that subject's own*
Assignment column, scales to its max mark, and pushes the lot through one preview.

---

## 3. Attendance, per subject (item 4)

* New table `report_subject_attendance` — one row per learner **per subject**:
  present, total, percent, and the scaled score with the column it went to.
* `sc_push_attendance_per_subject(...)` reads the register once, applies the
  learner's attended days to each subject taught in the class, and — where a
  subject has its own **Attendance** column — scales the percentage into that
  column's max mark and writes it through `report_scores`. It refuses an empty
  register and a missing term/session instead of writing zeroes, and it has a
  **dry run** that writes nothing and returns exactly what it would write.
* The attendance page shows that dry run **before** anything is written: which
  subject, which learner, which percentage, which score, which column.
* The report sheet now prints an ATTENDANCE cell **on every subject row**, using
  the per-subject figure when one exists and the card figure otherwise.

**Trade-off:** a school register is daily, not per period, so every subject in a
class carries the same attended days unless the school marks a subject's register
separately. The sheet says where each number came from.

**Missing days** are still collatable and markable from both pages
(`📅 Days attendance was NOT taken` → pick a day → mark P/L/A/E).

---

## 4. Report cards per student, per class, and per **department** (item 3)

**🏷️ Bulk Print — DEPARTMENT** resolves every learner in a department from the
live roll, groups them by class, prints one card per A4 page in **one** job, and
**names the learners who have no marks** before it starts instead of quietly
shrinking the job. Learners who have left are not printed and not chased.

The sheet also refreshes itself: before a card renders, the engine compares the
newest mark behind it with the newest build of the sheet and rebuilds when the
marks are newer — so "I pushed and the card still shows the old figure" cannot
happen on a page that was left open.

---

## 5. A poor network can no longer submit a paper (item 6)

**What happened:** papers were submitted during an outage. Three faults: the
grace timer trusted `navigator.onLine` (which is *true* on a connected Wi-Fi with
no internet); `submit()` marked the paper done before it tried to send; and an
outage ate the learner's minutes.

**Now** the paper has a delivery state machine — `draft → frozen → queued →
sending → delivered / refused`:

* with no connection a send is **queued**, never attempted — `submit()` is not
  even called;
* the frozen paper lives in a durable outbox on the device, keyed to the sitting,
  and the payload joins the existing retry queue;
* it retries on a timer, when the connection returns, when the tab comes back and
  on the next boot — idempotently, by `client_ref`;
* only a server acknowledgement produces **"Delivered"**, with a reference the
  invigilator can quote;
* time lost to an outage is credited back — at most 10 minutes per outage and
  30 minutes per sitting — and logged with a reason a tutor can read.

**Trade-off:** a learner who closes the browser during an outage keeps their
answers and the paper still sends, but the sitting continues where it stopped
(bounded by the same caps). Nothing about a bad line can send the paper *for*
them, and nothing about it can lose the paper either.

---

## 6. Suite coverage (all new, all green)

| suite | proves |
|---|---|
| `t81-subject-attendance.mjs` | the per-subject table, the dry run, the scaled mark, the read |
| `t82-push-overwrite.mjs` | plan → preview → confirm → rebuild → read-back, cancel writes nothing, a refusal is reported as a refusal |
| `t83-cbt-network.mjs` | an outage queues (never submits), the outbox survives a reload, only an ack says "delivered", outage credit is bounded |
| `t84-department-cards.mjs` | a department resolves, nobody is silently dropped, a learner who left is not printed |

Two existing suites were brought in line with the new contract rather than
loosened: `t79-page-pushes` now drives preview → confirm on both pages, and
`t69-cbt-boot-credit` asserts the *stricter* send guard.

---

## 7. Schema

`database/complete-schema.sql` — verified object-identical to the raw cumulative
schema (`ALL PASS`), still one file:

* `report_subject_attendance` (+ index, RLS, staff policies, select-only grant);
* `sc_push_attendance_per_subject(...)`, `sc_subject_attendance(...)`;
* `report_cards.updated_at` + `sc_updated_at` trigger (the sheet's own build
  stamp, so "the marks are newer than the sheet" is answerable);
* the bulk CBT batch heals a stale rehearsal label **only** when no rehearsal
  exam owns the column.

---

## 8. Files that changed

* Schema: `database/complete-schema.sql`, `database/complete-schema.manifest.json`
* Modules: `assets/js/push-ledger.js`, `assets/js/report-engine.js`,
  `assets/js/attendance-fill.js`, `assets/js/term-context.js`
* Pages (+ their templates): `attendance.html`, `assignments.html`,
  `report-cards.html`, `cbt-exam.html`
* Tools: `tools/patch-round36-schema.py`, `tools/patch-round36-attendance.py`,
  `tools/apply-round36-network.py`, `tools/apply-round36-department.py`,
  `tools/patch-t79-preview.py`, `tools/sync-v5-repos.py`
* Both mirrored deployments re-synced (`gosaportal`, `schoolconnectdemo`)
* Suites `t81`–`t84`, and `t69`/`t79` updated
