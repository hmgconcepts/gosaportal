# School Connect — V12.88

**End-of-term results processing, and the nine complaints from the results room.**

V12.88 is the release where "pushed successfully" and "the report card shows nothing"
stop being possible. Every push now writes a row the report card can actually select,
reads that row back, and shows the operator the learner-by-learner result. The whole
of a class's results can be audited, processed and proved from one screen.

Version is stamped across the generator (`repos/schoolconnect`), the branded mirror
(`repos/gosaportal`) and the demo mirror (`repos/schoolconnectdemo`). Schema cap is
unchanged: `database/complete-schema.sql` is **999,874 bytes** (limit 1,000,000).

---

## What each complaint really was

### 1. "Next is results processing for all students"

There was no *place* called results processing. A class teacher assembled the answer
by hand from six screens — scores, affective, psychomotor, comments, attendance,
height/weight — and each of them could be quietly empty. Print was the moment of
discovery.

**Now:** `assets/js/result-processing.js` + a console on the report-card page
(`#rc-processor`). For one class and one period it answers *"is this class ready to
print?"* in one screen:

* marks per column, per learner, with a bar for each column's coverage;
* learners with **nothing at all**, learners missing a column (named, not counted);
* missing affective, psychomotor, comments, height/weight, attendance;
* duplicate columns and rehearsal-typed columns;
* the period itself, spelled the way the rows spell it.

Then it runs the school's own `sc_reports_recompute` **dry first**, publishes
positions with `sc_terminal_rank`, and **reads `report_cards` back** so the numbers on
the console are the numbers on the sheet. `ready` (can the school process this class)
and `complete` (would a parent be happy with any sheet from it) are deliberately
different answers.

Two repairs are offered, and both are safe by construction:

| Repair | What it does | What it never does |
|---|---|---|
| **Clear the rehearsal type** | nulls `cbt_assessment_type` on a column | touches no mark |
| **Merge duplicates** | copies rows into the fullest column, renames the duplicate `· merged <date>`, position 9999 | deletes nothing |

### 2. "Comments and height/weight should be as robust as the domains"

True, and worse than reported: height, weight, blood pressure, vision, genotype and
blood group had **no editing surface of their own**. They existed only inside a modal
on the report-card page, and one of that modal's two reads matched on `student_id`
alone — so a learner whose row carried only *name + admission number* got dashes.

**Now:**

* the metrics modal reads **all three identities** (id, admission number, name) and
  the period through `SCTerm.periodEq`, so `"first term · 2026-2027"` matches
  `"First Term · 2026/2027"`;
* saving validates real human ranges — height 40–250 cm, weight 2–250 kg, BP `NN/NN` —
  and **reads the row back** before it says "saved";
* a new CRUD module `student_term_metrics` (Height / Weight / Health) gives the data
  screens the same list, form, export and read-back as the two domains, with the same
  student picker and the same RLS rule (`metrics_teacher_write`);
* `health.html` carries that list, so the page that owns health now owns the figures
  the report card prints;
* comments have a **whole-class** entry screen (`💬 Class comments (whole class)`) with
  an automatic band suggestion from the learner's average, and blanks never erase
  what is already saved.

### 3. "Pushing assignments, CBT or attendance says success but the card shows nothing"

One root cause, five disguises: **the push wrote a row the report card could not
select or could not see**, and nobody read it back.

* comparisons were byte-equal (`eq`), so `"first term"` never matched `"First Term"`
  and `"JSS3"` never matched `"JSS 3"`;
* a teacher with no `academic_periods` row pushed rows with `term:''`,
  `session:''` — permanently invisible;
* sidecars were found by `student_id` only;
* upserts were counted as written whether or not the server accepted them.

**Now:** one definition of the term (`SCTerm`), one column resolver (`SCPush.columnFor`),
one write-and-prove path (`SCPush.save` / `pushAndShow`). A push with no period
writes **nothing** and says why. Every push reports *written* and *confirmed by
read-back* separately, and names the learners that could not be found again.

### 4. "A tutor pushed his own exam and got a NEW column"

The column lookup only ever matched `subject = '*'` columns, so a subject's own
column was invisible; the batch then created one. Now the subject's own column wins,
the school-wide column is the fallback, and the refusal (when neither exists) lists
the periods and names that do.

### 5. "Bulk Push CBT Scores throws this error" (the screenshot)

> ❌ Bulk push not committed — This is a prep (rehearsal) assessment and may never be
> written to a report card.

One rehearsal exam in the selection killed the whole batch, and the message named
neither the exam nor the way forward. Now:

* the **preview separates** rehearsal exams before a batch exists, lists them by code,
  and offers **"Send these N to the prep report"** — which is where a rehearsal
  belongs;
* if one is force-selected, the batch **stops before the server sees it** (so the
  other exams are not lost with it) and names it;
* a rehearsal may still never enter a report card — that safety rule is intact;
* success is **proved** by reading the destination column back, per learner, on a
  screen that can be printed.

### 6. "Attendance push says success, nothing appears" + "which days was it not taken?"

The attendance RPC wrote fields the sheet did not read, and the sheet recomputed
attendance from the raw register instead. The push now writes the figure the sheet
prints, the sheet **prefers the published figure**, the SQL refuses a period-less
push, and collisions on `('', class, term, session)` are impossible.

For the tutor: `assignments.html` carries **📅 Days attendance was NOT taken** — every
working day in the term, registers taken, and the exact dates with no register.

### 7. "One physical assignment all term, pushed 'successful', card blank"

Reproduced exactly: a teacher whose `cp` was `{}` pushed `term:''`, `session:''`. The
rows existed and were never selectable. The old code also fell back to row-by-row
writes on *any* RPC error — including a refusal — then toasted "pushed" without
reading one row back. Now the period is resolved or the push refuses, the destination
column is resolved subject-first, and no learner is called pushed until their row has
been read back.

### 8. "At 20 minutes of 25 it says time up — and the student can carry on"

Two faults.

**a) The paper never closed.** The banner was cosmetic: every option stayed live, so
the attempt finally submitted could differ from the attempt the clock ended. Now time-up
is a state: `Exam.timeIsUp()`, `Exam.freezePaper()`, `Exam.answersToSend()`. Option
labels stop accepting clicks, text boxes go read-only, **the palette and question tabs
stay live** so the candidate can still review, and what is graded and sent is the
snapshot taken at 0:00.

**b) A second student on the same machine inherited the first student's clock.** The
deadline was restored on the strength of the exam code alone. A saved sitting is now
honoured only when learner **and** paper **and** duration all match; otherwise a clean
full clock starts and the stale keys are removed. A device clock more than ten minutes
away from the school's is reported, never obeyed.

> Note on this patch: it was written in round 34 and then **lost** — `tools/sync-root-pages.py
> --apply` promoted a stale template over `cbt-exam.html` and removed 6 KB of it,
> because content inside an existing inline script is invisible to its id/handler/script
> checks. It has been re-applied (`tools/apply-item8-timer.py`) and the sync tool now
> **refuses any promotion that shrinks a page by more than 400 bytes** unless
> `--force-promote` is given.

### 9. "Update every file across all repos"

Root pages, `assets/templates/pages/` (all 68 mirror clean), both branded mirrors
(via `tools/sync-v5-repos.py`, which now also carries the three new modules and the
six new suites), schema, tools and release notes. Deliverables:
`schoolconnect-v12.88.zip`, `gosaportal-v12.88.zip`, `schoolconnectdemo-v12.88.zip`.

---

## New verification

Six suites, wired into `work/run-all-tests.sh`, all passing:

| Suite | What it proves |
|---|---|
| `t75-period-and-push` | one definition of the term; a period-less push writes nothing; the subject column wins; "pushed" means read back |
| `t76-report-reads-back` | the sheet prints what was pushed — through differently-spelled periods, stale rows, sidecars keyed by name + admission number |
| `t77-cbt-push-prep-and-columns` | a rehearsal is separated, named and redirected; a tutor's own column is the destination; success is proven |
| `t78-cbt-timer-freeze` | the paper closes at 0:00, the frozen paper is what is sent, a second learner gets a full clock |
| `t79-page-pushes` | attendance and assignment pushes reach the sheet, and no push calls itself successful without a read-back |
| `t80-results-processing` | the console audits, repairs without touching a mark, processes dry-then-live, and survives a half-finished class |

## Trade-offs, stated plainly

* **A push may now refuse.** A teacher with no current period, or a column that does
  not exist for their subject, is stopped with an explanation instead of writing a row
  nobody can read. Fewer "success" toasts, fewer lost marks.
* **"Complete" is stricter than "processable".** A class can be processed with gaps;
  it is only called complete when comments, domains, metrics and attendance are all
  present. The console says which it is, in one line.
* **The rehearsal rule is unchanged.** A prep exam still cannot enter a report card.
  What changed is that the school is now told *which* exam, *why*, and *where it
  belongs* — and offered the one click that does it.
* **Duplicate columns are retired, not deleted.** They are renamed and moved to the
  end of the column order, so marks inside them survive for inspection.
* **One extra CRUD module.** `student_term_metrics` appears in the data screens; it
  writes to the table the report card already reads, so nothing is duplicated.
