# AUDIT — V13.0 (round 73)

**Date:** 8 November 2026 · **Gate:** `bash work/run-all-tests.sh` → **ALL SUITES PASS, 160 suites**
(log `/tmp/suite30.log`) · **Schema:** unchanged this round, 999,656 B, md5
`f31459bd59f357343cb3dcd068298f44` · **Workspace:** 79.7 MB of a 128 MB budget.

This round is about one sentence in the school's own words:

> a subject must appear on a class's report cards and sheets **only if it is mapped to that
> class on `subjects.html`**; extraneous subjects must be deletable and must never return;
> headings must agree across classes; and there must be an audit that shows every card's
> headings per class against what the admin defined — **and that actually fixes what it
> reports**, instead of reporting the same list for ever.

---

## 1. The Subjects page is the source of truth (items 1, 16, 25)

### What was wrong

Every surface decided a class's subjects from **the marks that existed**. `subjects.classes`
existed in the database and nobody read it. So a mark pushed by mistake under Business Studies
for a JSS 1 learner printed a Business Studies line on that learner's card for ever, and round
64's rule — *"a mark is evidence the learner sits the subject"* — actively protected the
extraneous subject from every repair. That rule is now **retired**: it was written before the
school could map a subject to a class, and it preserved exactly what the school complained about.

### What changed

| file | change |
|---|---|
| `assets/js/subject-scope.js` | new `classBase()`, `mappedClasses()`, `mappingSays()`; `offerings()` returns early when `mappingSays(subject, class) === false`. |
| `assets/js/report-engine.js` | the card's subject filter drops a row whose subject is **explicitly unmapped** for that class *before* the `anyMark` forgiveness. Unmapped (`null`) subjects keep the old forgiveness. |
| `assets/js/result-readiness.js`, `school-readiness.js`, `report-engine.js`, `report-cards.html` | every `select()` on `subjects` now fetches `classes`. |
| `report-cards.html` | choosing a class narrows the subject drop-down to what that class takes (`RC.onClassChange()`), with a note saying so. |

The rule, in full:

* `subjects.classes` empty or null → `mappingSays()` returns **null** → level/department rules
  apply exactly as before. **Nothing regresses for a school that has not mapped anything.**
* non-empty → `true` (offered) / `false` (not offered). `false` beats a mark.
* arms are tolerated: `"JSS 1A"` reads the `"JSS 1"` mapping (`classBase()`), and
  `"JSS 2A"` mapped against class `"JSS 2A"` also matches `"JSS 2"` (both sides normalised).

### The audit (item 25 → item 12)

`assets/js/subject-conformance.js` (new) — `SCConformance`:

* `audit(term, session)` — per class: the registered subjects, the extraneous subjects **with the
  marks they hold**, learner by learner; the headings on the cards vs the admin's design;
  headings the software created; learners with nothing; totals.
* `html(report)` — the printable report.
* `deleteExtraneous(term, session)` — deletes the offending `report_scores` rows, **permanently**,
  then re-runs the audit. Run twice, it says *"No extraneous subject marks to delete."*
* `isMachineName(name)` — the same door the insert trigger uses.

Button: **🧪 Subject & heading conformance** on the report-card page. Uses the school's own
vocabulary, names the subjects, and offers one click for the whole school.

---

## 2. Attendance (items 4, 5, 8, 19)

| what the school asked | what now happens |
|---|---|
| attendance taken twice a day | a day holds two sessions; `summarise()` decides per class whether the register really carries two slots — **half the days** with AM+PM is enough, so a class marked twice on Monday–Wednesday is not scored out of half the term. A learner whose own marks carry no slot at all is credited **both** sessions (no afternoon register was ever opened for him, so he cannot be marked absent for it). |
| the term's total possible attendance on the card | the card now prints the term's own count beside the recorded figure: `12 / 12 sessions (6 / 6 days) · out of the term's 18 sessions (9 days)`, computed from the academic period's dates **less the school's own holidays** (`school_holidays.day`, class-scoped), Monday–Friday only. The published figure is **never rewritten** — the term total is added, not substituted. |
| a column chooser before pushing | **🗓 Push attendance scores** on the report-card page: class, period, term dates, and a drop-down of **the headings the school already created** (attendance headings first, everything else below). Nothing is created. |
| the same score in every subject | the per-subject pass writes one row per subject, all carrying the same figure (`sc_push_attendance_per_subject`, `p_column` = the chosen heading). |
| bulk push per class | **Push for every class this term** in the same panel: runs class by class, one row per class in the result, and never aborts the batch on one bad class. |
| the list of subjects that received nothing | printed twice: before the push (from the plan's `missing_columns`) and after (from the server's `missing_destinations`, plus every registered subject that received no row at all). |

## 3. Pushes (items 6, 7, 11)

* **Multi-subject split** already existed and is proved by the bulk-push suites; nothing was
  re-implemented.
* **Column drop-down before a push** — the bulk CBT screen's `be-destination` lists only the
  school's own headings, with the role and maximum of each; blank/`__exam__` means "use the exam's
  own". Assignments are CBT papers with the assignment purpose, so they travel through the same
  door and the same drop-down.
* **A printed report of every pushed score** (new): after a batch, `readPushedScores()` reads the
  rows back **from the ledger** — the table the card reads — and `pushedScoreTableHtml()` prints
  learner · admission · class · subject · heading · mark, capped at 600 rows on screen. The CSV
  download now carries every one of those rows first, then the per-exam summary. A failed
  read-back says so; it never prints an empty table as though nothing was written.

## 4. Audits that fix (items 9, 10, 12, 14, 15, 17, 18)

### The single "every surface" audit

**🧾 Audit everything (and fix it)** on the report-card page runs six checks that used to live on
six screens and prints them on one page, one row per class:

1. subjects and headings vs the Subjects page (`SCConformance`)
2. readiness per class (`ResultReadiness`)
3. blanks, learner by learner
4. unwanted marks — extraneous subjects, over-maximum figures, duplicates
5. commentary — comments, affective and psychomotor ratings
6. the school roll-up

**🔧 Fix everything that can be fixed** runs, in order: delete extraneous marks → merge duplicate
headings / cap over-maximum / re-file mis-filed marks → create the empty record for every blank →
purge machine-made headings (marks to the recycle bin). Then it **counts everything again** and
prints **before → after** for each line, with `−n` in green and `+n` in red. Anything still listed
is named as needing a person — a comment to write, a register to take, a mark to enter.

### Whole-school readiness fixes (items 17/18)

`SCSchoolReadiness.fixAll()` — new button on the readiness screen: repairs through the publish
gate's own `fixAll()` (one definition of a repair, not two), then audits the school again and
prints before → after, including the honest case where the count went **up** because new marks
arrived while the repair ran.

### Blanks, listed and filled (item 14)

`ResultReadiness.auditClass()` now returns two things per field, because they are two faults:

* **`n`** — the field is **empty** (only a person can fix this);
* **`absent`** — the **record does not exist**, so the learner is invisible on the class-comments
  screen (a button can fix this).

`fixMissingFields(term, session, class)` creates the empty record for `report_comments`,
`affective_traits`, `psychomotor_traits` and `student_term_metrics`, **never writes words or a
rating into it**, and reports what is left. The register is never invented: a missing attendance
line stays named as a missing attendance line.

---

## 5. The proofs

| suite | assertions | what it proves |
|---|---|---|
| `tools/verification/t116-subject-mapping.mjs` (new) | **40** | a mapped subject prints and an unmapped one does not (real cards, real engine); an unmapped-but-not-forbidden subject keeps the old forgiveness; the conformance audit names the extraneous subject per class and per learner; the delete removes it; **the second audit reads zero**; the class→subject cascade narrows correctly; arms are tolerated. |
| `tools/verification/t117-attendance-blanks-push-report.mjs` (new) | **37** | two sessions a day and the half-day case; one figure per learner across every subject; the subject that received nothing is named; the card prints the term's 18 sessions from the calendar (holiday excluded, no UTC day); every blank field per learner, with the fixable half closed by one call and the rest reported; the printed report of every pushed score and its CSV. |
| `tools/verification/t76-report-reads-back.mjs` | 20 | (existing) the pushed attendance figure still prints exactly as pushed. |
| `tools/audit-42703.py` | 199 files, 140 tables | no client selects a column the schema does not have. |
| `tools/audit-scoring-surfaces.py` | 15 files, 133 pages | **0 findings** — no typed period anywhere, no invented column, no silent overwrite. |
| `tools/audit-school-day.py` | 18 checks, 3 deployments | every calendar day is the school's day, not UTC's. |

---

## 6. What is left open

| item | state |
|---|---|
| **26** — every file across every repo | done for this round: generator, both mirrors, template copies, the three ZIPs, the docs and the service-worker cache all carry V13.0; `audit-repo-parity.py` (36 files) and `audit-template-drift.py` (71 pages) pass. It is re-run at the end of every round by definition. |

Nothing else from round 72's open list is unaddressed.
