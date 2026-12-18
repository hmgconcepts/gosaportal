# ROUND 75 — V13.1

**What this round was for:** items **4, 5, 9, 10, 11 and 13** of the 21. Rounds 73 and 74
closed the ones that were quietly broken (headings, invented columns, the repair that
re-created what it deleted). This round closes the ones that were *only half-built* — the
ones where a button printed a count instead of a fix, and the one where a class sheet
printed a gap as if it were an absence.

Gate at the end of the round: **ALL SUITES PASS — 164 suites**, with three new suites (t120, t121, t122).

| # | Your words | Status | The command that proves it |
|---|---|---|---|
| 4 | Whole-school readiness: comprehensive, unambiguous, instructive, fixes by click | **done** | `node tools/verification/t121-sheets-and-audits.mjs` §2 |
| 5 | Audit this class: same, for one class | **done** | same suite §2 |
| 9 | Audit every class sheet, subject sheet and report card; preview; class sheet shows **all** subjects with scores | **done** | same suite §1 and §3, plus `t103` |
| 10 | Full-platform audit across every surface | **done** | same suite §4 |
| 11 | Every sheet detailed, comprehensive, unambiguous | **done** | same suite §1/§3 |
| 13 | A multi-subject CBT splits into its component subjects | **done** | `node tools/verification/t120-multi-subject-split.mjs` |
| 3 | Attendance push: admin column, show which subjects got nothing, let us fix them | **done** | `node tools/verification/t122-attendance-chosen-column.mjs` |
| 12 | Single **and** bulk attendance push choose the column from a dropdown | **done** | same suite |

---

## 1. The class broadsheet now prints every subject the class takes (items 9, 11)

This was the real defect behind "the class broadsheet must show all subjects with their
scores". The engine built its columns from *the marks it found*. A subject the class takes
but for which no mark has been entered yet simply **vanished** — so a sheet could show four
of seven subjects and read as complete.

It now cannot. `ReportEngine.renderClass` builds the column list from three sources, in this
order:

1. **the marks** (`report_scores` for this class/term/session),
2. **the subjects registered and mapped to this class** on `subjects.html`,
3. **the subjects the class takes that still have no mark** — printed as a column of dashes
   with a **†** on the heading, named in the legend, and **excluded from every learner's
   total, maximum, average and position** so no rank moves.

The legend now ends with the sentence the school asked for:

> **Every subject this class takes is on this sheet.** Columns marked † have no mark
> recorded yet — the subject is still being taught, and the dashes are not zeroes.
> They are **NOT counted in anyone's total or maximum**.

**The safeguard that makes this safe.** A † column is added only when `subjects.html` says
in so many words that *this* class takes *this* subject (`SCSubjects.mappingSays(...) === true`).
A subject that is merely registered, with no class mapping, is **not** evidence — that is how
a primary-school "Coding and Robotics" subject once appeared on a JSS 2 sheet in round 64. The
gate proves it has not come back: `t103` asserts `Coding and Robotics` is still absent from the
JSS 2 sheet *and* `Mathematics`/`Basic Science` are present, in the same run.

## 2. Readiness now ends in a button, not a number (items 4, 5)

Round 74 made every finding in the readiness list carry its own fix button. This round fixes
the two things that made that still useless at scale:

* **The school-wide sheet is a work queue.** Every class row now has a **Next step** column
  and an **Open this class** button. One press opens that class's readiness panel: blockers
  first, then warnings, each with the door that clears it, and a footer with
  **↻ Count again** and **🛠 Fix all safe issues**.
* **The doors are honest about absence.** Every fix button checks that the door it names is
  actually on this page before it fires; if it is not, it says so by name rather than closing
  the modal silently.

The door map is unchanged and complete: invented columns → `RC.purgeMachineColumns`;
over-max / duplicate columns / stray marks → `RC.fixEverythingSafe`; missing comments →
`RC.openComments`; missing fields → `RC.fieldAudit`; unregistered headings → `subjects.html`;
learners with no marks at all → named, with no door, because there is nothing to press.

## 3. The three sheets are audited by looking at them (items 9, 11)

New door: **🩺 Audit & preview these sheets** on the report-card page.

It does not count rows. It **renders** each sheet — class broadsheet, subject (teacher)
broadsheet, student report card — through the same engine that prints them, then measures
what came out: learners on it, subject columns, `—` cells, † headings, length in characters.
A sheet that renders under 400 characters is reported as *empty*, not as *fine*.

On top of that it runs `SCDesign.analyse`'s findings (invented headings, duplicate columns,
over-max marks, extraneous marks), and appends the mapping check that item 9 was actually
about: **"all N mapped subject(s) printed"**, or the names of the ones that did not.

Every ✗ row carries **Fix**. The footer carries **Preview class sheet**, so the answer to
"show me a preview instead of me checking by hand" is one click.

## 4. The full-platform audit walks the surfaces by name (item 10)

`🧾 Audit everything (and fix it)` now contains a **fourteen-surface matrix** — one row per
surface, each with what it has, what it needs, a note, and its own fix:

Report-card headings · Continuous assessment · Assignments · Attendance · CBTs ·
Report-card comments · Class & principal comment · Cognitive domain · Psychomotor domain ·
Mid-term · Student report card · Class broadsheet · Teacher (subject) broadsheet ·
Single & bulk CBT push.

A printed surface is judged by **rendering it**, not by counting rows in a table — because
"there are 40 marks in the database" was never the same claim as "the sheet prints them".
The footer keeps **🔧 Fix everything that can be fixed** for the deep repair.

## 5. A multi-subject CBT is never one subject (item 13)

Proven, not assumed. `t120` runs the real `sc_cbt_push_columns_v3` against a real PostgreSQL
(PGlite) with a real combined Physics + Chemistry paper and asserts:

* one candidate who sat both components gets **two rows, one under each subject**, each in
  that subject's own administrator-designed column — never one row called "MULTI-SUBJECT";
* **the figure in each column is that component's own percentage**, scaled to that column's
  own maximum (75% of a 40-mark column = 30 for Physics; 50% = 20 for Chemistry). The old
  failure was the paper's overall 62.5% copied into both columns; the suite asserts the two
  figures differ by more than a mark, so that cannot pass again;
* pushing the same exam a **second time updates the same rows** and creates nothing — no new
  mark, no new column, no machine heading;
* a **legacy** paper whose results carry no per-subject figures but whose questions are
  sectioned by subject is split the same way, into the same two columns.

## 5b. The attendance push now obeys the administrator's column (items 3, 12)

This round also closed the two bugs that were carried over from round 74, and found two more
of the same family while proving it. The old code read the chosen column off a field it had
already cleared, so **every confirmed push sent `p_column = null`** — the dropdown was
decoration and the server fell back to its own guess.

What `t122` (27 assertions, real page, real buttons) now proves:

* the dropdown is built from the school's **own Attendance headings** — not a typed box;
* the column chosen is the column **sent**, on the dry run *and* on the confirmed push;
* pressing the same push twice sends the same column twice — no drift on the repeat;
* the preview names the subjects that would receive **nothing** (`Chemistry` in the fixture),
  says it in words rather than as an empty list, and offers one button that creates a heading
  for exactly those subjects — and that button refuses a teacher and works for an
  administrator, marking the heading `source='admin'` (never a machine heading, item 16);
* when the chosen heading differs from the one the **card's own** attendance figure is written
  into, the preview **names both** instead of letting two headings disagree in silence.

Two further defects were found and fixed by that suite, and would have gone on lying quietly:

1. the **preview's** dry run was also built from the cleared field, so the preview described
   the server's default heading while the push used the chosen one;
2. **`attendance.html` never loaded `assets/js/subject-scope.js`**, so `SCSubjects` was
   `undefined` on the page and every coverage report — single and bulk — answered
   *"no subjects mapped on subjects.html"*. A confident, silent, wrong answer. The script is
   now loaded, and the coverage list is the real one.

## 6. What was corrected in the record

`ROUND-74-STATUS.md` claimed items 9, 10, 11 and 13 were "already built". They were partly
built: 13 was correct in the database and unproven; 9/10/11 had the doors but not the
evidence. That document now carries a correction at the top pointing here, and the items it
overstated are marked **closed in round 75**.

## 7. Honest limits — what is still not a press of a button

* **A comment cannot be invented.** Missing comments are found and listed; writing them needs
  a person.
* **A mark that was never entered cannot be pushed.** Those subjects now *print* (with †) so
  the gap is visible — but somebody has to enter the mark.
* **`t121` runs the page with a stubbed database.** It proves the doors open, the matrix
  names all fourteen surfaces, the sheets render and every finding has a fix. It cannot prove
  a real school's data is clean; `t104`, `t105`, `t118` and the publish gate do that against a
  real PostgreSQL.

---

## The files this round changed

| File | Change |
|---|---|
| `assets/js/report-engine.js` | `renderClass`: `_offer` → `subjects` → `_markless` → `displaySubjects`; † headings; legend sentence; mapping-gated markless columns |
| `assets/js/result-readiness.js` | `fixFor` / `fixButton`, a fix per finding, "Next step" + "Open this class" in the school table, new `RR.openClass` |
| `report-cards.html` | `_surfaceChecks` / `_surfaceHtml` 14-surface matrix wired into `everythingAudit`; new `RC.sheetAudit()` and its **🩺 Audit & preview these sheets** button |
| `assets/templates/pages/report-cards.html` | kept in step with the page |
| `tools/verification/t120-multi-subject-split.mjs` | **new** — 23 assertions |
| `tools/verification/t121-sheets-and-audits.mjs` | **new** — 32 assertions |
| `tools/verification/t122-attendance-chosen-column.mjs` | **new** — 27 assertions |
| `attendance.html` | loads `subject-scope.js`; `pushRun`/`pushConfirm` carry the chosen column; the preview names both headings |
| `assets/templates/pages/attendance.html` | kept in step |
| `tools/sync-v5-repos.py`, `work/run-all-tests.sh` | both new suites registered, so all three deployments carry them |
| all three ZIPs | rebuilt (below) |

## The builds

Sizes and md5s for the current cut: **`CHECKSUMS.md`** (workspace root) or **`/md5`** on the
download door — deliberately not repeated inside the builds.

`database/complete-schema.sql` is **unchanged** this round — 999,656 B, md5
`f31459bd59f357343cb3dcd068298f44`, identical in all three ZIPs. The database was already
right about multi-subject papers; the proof was what was missing.

## Deploy

Unzip over the site → run `database/complete-schema.sql` (still non-destructive) →
**Ctrl+Shift+R** → Admin → **Subjects**: map every subject to the classes that take it.
That mapping is what makes item 9 possible at all: an unmapped subject is not printed on that
class's sheets, because the platform cannot know it is taught there.

Then, on the report-card page:

**🧾 Audit everything (and fix it)** → **🔧 Fix everything that can be fixed** →
**🩺 Audit & preview these sheets** → **🧪 Subject & heading conformance** (should read zero) →
**🗓 Push attendance scores** → **🔒 publish gate** → **🏫 school readiness**.

Press **🩺** and **🏫** a second time after the repairs. They must read the same or better —
that is the repeat test you have been asking for since round 70, and it is now enforced in the
gate by `t118`.
