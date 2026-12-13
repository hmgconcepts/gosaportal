# Audit of the twelve instructions — School Connect V12.94

Every line below says what was asked, what the build does now, and **how that is
proven**. Nothing here is a claim without a gate behind it.

| # | Instruction | What the build does now | Proof |
|---|---|---|---|
| 1 | Pushes must never create a column; pre-existing scores overwritten **after a warning** | Every write path (`sc_push_attendance_per_subject`, `sc_cbt_push_columns_v3`, `sc_cbt_bulk_push_exam_v2`) refuses and names the missing heading. The client sends `p_create_missing:false` everywhere (`report-engine.js`, `report-engine` single-exam push, `bulk-assignment-push.js`). Overwrite is confirmed first (`SCPush.plan` / `preview`). | `t94` 12/0 (push to an unknown heading creates nothing), `t92` 35/0, `t91` 12/0, `t96` 19/0 |
| 2 | Bulk CBT push must push every score, with a comprehensive report | Adaptive chunking (a timeout splits the batch, a single exam that still times out is named), per-exam rows written/verified, then the **report page**. | `t93` 9/0, `t96` 19/0 |
| 3 | Multi-subject CBTs split into each subject | `sc_cbt_push_columns_v3` splits per subject; the browser passes no subject filter. | `t93` 9/0 |
| 4 | Categories (assignment / midterm / CA) route to their own pre-existing column | Purpose → column routing (`cbt_assessment_type`), no auto-create, no learner omitted, detailed report. | `t94` 12/0 |
| 5 | Only `complete-schema.sql` is run by the school | Single file, **999,885 B** — under the 1 MB editor cap; parts are a verified fallback. | `verify-complete-schema` ALL PASS, `split-schema` byte-identical |
| 6 | After the live log, a full report page **and a scoresheet preview** | `ReportEngine.showBulkCBTReport()` — stats, one row per exam (class, subject, purpose, written, verified, note), missing headings named, failures named, CSV download, **👁 Preview** per row that prints the real subject broadsheet. | `t96` 19/0 |
| 7 | A teacher's own push must actually reach the card | Column ownership is one rule across the server and every page (`column-scope.js`); the grid loads school-wide columns; the single-exam push ends on the report page with a preview. | `t95` 13/0, `t87`/`t88` wiring gates, `audit-wiring` ALL PASS |
| 8 | Bulk push of **all** assignments for all classes and subjects | `bulk-assignment-push.js` — one pass, cumulative per learner per class/subject, scaled to the column max, every row read back, missing headings named. | Synthetic check: 8/10 + 5/10 → **13/20** on a 20-mark column; `audit-wiring` |
| 9 | Subject broadsheet: repeated students, blank columns, phantom columns | One row per learner per subject (spellings folded), school-wide columns reach the sheet, `'*'` normalises to empty, phantom headings are never created. | `t95` 13/0 |
| 10 | Editable grading scale, optional on the report sheet | Bands (threshold, letter, remark) editable on the Report Cards page; checkbox controls printing on every card. | `test-inline-scripts` 593/0; bands drive `grade()` and `_print()` |
| 11 | Class broadsheet: repeated students, blank columns, unregistered subjects | Identity = admission number (else folded name); unregistered, mark-less subjects dropped **and named in a footnote**. | `t95` 13/0 |
| 12 | Update every file in all repos | `sync-root-pages.py --reverse --apply` + `sync-v5-repos.py`; `audit-v5` runtime-parity covers all three trees. | `audit-v5` **513/0** |

## Round 59 — what the audit of the audit found

**A real arithmetic error, now fixed and proven.** Every attendance percentage was
divided by *the days a clerk opened the register*, not the days the school was open.
45 school days marked on 40 → every learner scored out of 40; a child present 38
times printed 95% instead of 84%. The denominator is now the school calendar
(Mon–Fri less declared closures, never below the days recorded). New:
`school_holidays`, `sc_school_days()`, and **🏖 School closures & holidays** on the
Attendance page. Proven by `t97` (**13/0**).

**A dead button.** **📅 Days attendance was NOT taken** called `AT.openCoverage()`,
which did not exist — pressing it threw. It exists now.

**The report no longer dies with the modal.** **📊 Last push report** on the CBT
page, or `cbt.html#last-push-report`, reopens the last push's report. `t96` now 23/0.

**The schema is back under the cap** — 996,254 B after a lossless indentation pass.

## Remaining gaps (stated, not hidden)

* ~~Attendance has no per-day board and no late-arrival time capture.~~ **Built in
  round 60**: `sc_attendance_board()` + **📅 Attendance board (learners × days)**,
  and `attendance.time_in` is now captured, shown and preserved. Proven by `t98`
  (**18/0**).
* The report page is a **modal with a linkable hash**, not a separately routed page
  with its own URL path.
* Broadsheet folding is proven against a synthetic reproduction of your PDFs
  (`t95`), not against your live database.

## Gates that back this document

`t89` 17/0 · `t90` 6/0 · `t91` 12/0 · `t92` 35/0 · `t93` 9/0 · `t94` 12/0 ·
`t95` 13/0 · `t96` 23/0 · `t97` 13/0 · `t98` 18/0 ·
`audit-handlers` 1681/0 unreachable · `audit-v5` 513/0 · `audit-wiring` ALL PASS ·
`audit-template-drift` 69/69 · `test-inline-scripts` 594/0 ·
`audit-schema-completeness` COMPLETE (144 tables, 5 views, 312 functions) ·
`verify-complete-schema` ALL PASS · schema **999,523 B**
