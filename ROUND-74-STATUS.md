# Round 74 — V13.1 — the 21 items, item by item

> **CORRECTION (round 75).** This document said items **4, 5, 9, 10, 11 and 13** were
> "already built". They were only half-built: the doors existed, the evidence did not.
> Round 75 built the missing halves and proved each one — see **`ROUND-75-STATUS.md`**.
> In particular: the class broadsheet used to **drop** a subject the class takes if it had no
> marks (item 9's real defect); readiness printed a count with no per-class door (items 4/5);
> the platform audit had no surface matrix (item 10); and item 13's split was correct in the
> database but had never been run in the gate. Those four rows below are superseded.

**Gate: ALL SUITES PASS — 162 suites** (t118 and t119 are new and now part of the gate).
**Builds rebuilt and verified** (`testzip()` clean in all three, see `START-HERE.md` for sizes and md5).

---

## The one sentence that explains this round

> *"It didn't fix anything, because if we repeat the process again, the bugs still appear."*

A repair that reports the same number twice is not a repair. The platform had **five
different definitions of "a fault"** — the publish gate, the 🧹 button (server-side), the
repair plan, the repair itself, and the conformance audit each decided for themselves what
an invented heading, a duplicate, or an unwanted mark was. Every one of them could see a
fault that the fixer for that fault could not name, so the number never moved.

That is gone. There is now **one module — `assets/js/design-audit.js` (`SCDesign`)** — that
counts the faults, repairs them, and **counts them again**. Its `roleOf()` and `isMachine()`
are asserted, name by name, against the server's own `sc_role_of()` and
`sc_heading_is_invented()` running in a real Postgres (PGlite) inside the gate, so a client
and a server can never disagree again.

Repairs now **run in passes until a pass changes nothing**, then re-read the tables and print
*before → after* for every line. Nothing is ever lost: a mark that leaves a heading is copied
into the 🗄 recycle bin first, and a repair refuses to destroy a mark it cannot bin.

---

## Items 1, 2, 17 — the repair that never stuck

| | |
|---|---|
| **Was** | 🧹 *"Move the marks and delete 9 heading(s)"* → said success → the same 9 next time. 🛠 *"Repair these 13 item(s)"* → the same 13 next time. |
| **Cause** | Two faults, both structural. (a) the plan and the repair used different predicates; (b) the repair ran **once**, and a single pass can *create* work (a merged heading left empty, a mark that lands on one already there) — so the list never reached zero. |
| **Now** | One definition (`SCDesign.isMachine`, the widest honest reading — a superset of the server's), one repair (`fixAll`, up to four converging passes), one proof (`analyse` run again afterwards). The screens print every line before → after, and anything that survives is **named with the reason a button cannot clear it** (a mark to type, a register to take, a schema to upgrade). |
| **Proof** | `t118-repair-that-sticks.mjs` — **28 checks.** A genuinely messy term (4 shapes of invented heading, a duplicate heading, a mark stored twice, a mark above its maximum, a mark under the wrong class, a mark under a subject the class does not take) is counted, repaired **once**, and every number falls to zero; a **second** repair changes nothing at all — the "it comes back" test. Also proved: the keeper of a duplicate heading is chosen on **evidence** (which one holds the marks), a moved mark that would overwrite an existing one goes to the recycle bin instead, and every genuine mark survives. |
| **Where** | `assets/js/design-audit.js` (new), `report-cards.html` (`purgeMachineColumns`, `doPurgeMachineColumns`, `fixEverythingSafe`, `runSafeRepairs`), `assets/js/result-readiness.js` (the gate now asks the same definition). |

## Items 3, 12 — attendance into the admin's own column, and which subjects got nothing

| | |
|---|---|
| **Was** | The push took a column choice… and threw it away. `pushConfirm()` set `this._pushJob = null` on its first line and then read `this._pushJob.column` — so every push silently fell back to the software's guess, and "success" meant nothing. No screen said which subjects had nowhere to go. |
| **Now** | The choice is carried in the job itself, all the way to `sc_push_attendance_per_subject`. The preview names, subject by subject, **which subjects received a heading and which got nothing**, and offers one button that creates the missing `Attendance` heading — **only when an administrator presses it**, subject by subject, with `source = 'admin'` and the maximum shown first. A push still never creates a column (item 16). |
| **Where** | `attendance.html`: `pushConfirm`, `_attendanceCoverage`, `_coverageHtml`, `fixCoverage`. |

## Items 4, 5, 9, 10, 11 — the audits

The whole-school readiness sheet, the class audit, the "every surface" audit, the field audit
and the conformance audit already existed from rounds 67–73 and remain in place; this round
put them **on the same definitions** as the repair, so what they report is exactly what the
repair can clear. Item 9's other half — *"show a preview instead of manual checking"* — is new
this round (see item 18) and is shared by every output.

## Item 6, 19 — the subject dropdown

| | |
|---|---|
| **Was** | Build-a-report-card offered one subject ("Coding & Robotics") although `subjects.html` mapped nine. |
| **Cause** | Two lines in `SCSubjects.offerings`: `if (!general && lvl === 'SSS') { if (!dept \|\| sd !== dept) return; }` threw away every departmental subject whenever the caller did not know the learner's department — which is every caller; and `if (!general && lvl === 'JSS') return;` threw them away for junior classes, where the code's own comment says a department is irrelevant. Only the blank-department subjects survived. |
| **Now** | An explicit class mapping decides. A department **narrows** that set only once the learner's department is actually known. The page reads the departments present in that class from `students`, and `classBase()` now sees through every arm spelling a school writes (`SSS 2A`, `SSS 2A (Blue)`, `SSS 2 - Blue`, `SSS 2A/Science`). A class with nothing mapped gets a sentence and a link to `subjects.html`, never a guessed list. |
| **Proof** | `t119` — **23 checks**: four mapped subjects offered for the class, a subject mapped elsewhere *not* offered, an Arts learner never offered Physics, a junior class gets its own mapped subjects, an arm name still finds the base mapping, an unmapped class offers nothing (so the page can say so). |

## Item 18 — the outputs that stopped appearing

| | |
|---|---|
| **Was** | Student report card, class broadsheet, teacher broadsheet "can no longer generate". |
| **Cause** | The engine was healthy — a probe rendered all three (7,498 / 3,879 / 3,630 characters). What broke was **showing** them: `print()` opened a blank window, wrote the sheet into it and relied on that window's own `print()`. A blocked popup produced one toast that vanishes. On a phone the popup usually never opens at all. A correct sheet was indistinguishable from a broken feature. |
| **Now** | Every output is **shown first**, in the page, in a full-screen preview with its own buttons: 🖨 Print / Save PDF (through a hidden frame — nothing to block), ⬇ Save as file, ✖ Close. The popup is no longer on the path. Empty results are refused with the **reason** and a link to the audit, never a blank sheet. Printing strips scripts from the sheet, so a truncated inline handler in a sheet can never stop the print. A genuinely broken handler in the logo fallback was found and fixed the same way. |
| **Proof** | `t119` blocks `window.open` outright and asserts all three outputs still appear, with the learners on them and a print button that needs no popup; and that the hidden print frame carries the sheet. |

## Item 7 — unwanted scores must not come back

* **Delete, then read it back.** The delete now asks the table again; if rows survive, the page
  says so by name, with the likely cause (permissions), instead of a success toast.
* **One click for the whole class, across every subject.** A new 🗑 *Clear unwanted scores
  (whole class)* lists — before deleting anything — every mark in the class that sits under a
  heading the software made, or under a subject the class does not take, and prints
  before → after afterwards. A genuine zero is a mark and is never touched.
* **Where** `report-cards.html`: `_auditDelete`, `clearUnwantedClass`, `doClearUnwanted`.

## Item 8 — the field audit now fixes by click

A new panel turns the learner-by-learner list around: **field first, how many learners are
short of it, who they are, and the door that fills it** (photos, comments, behaviour & skills,
metrics, scores, attendance), plus ⬇ Export (CSV).
**Where** `report-cards.html`: `_fieldSummaryHtml`, `exportFieldAudit`.

## Item 13 — multi-subject CBT is never one subject

Implemented in `sc_cbt_push_columns_v3` (per-subject split in the bulk push, plus the
legacy-row splitter) and covered by `t115` and `t77` in the gate. Not rewritten this round.

> **Round 75:** this was the item this document was most wrong about. `t115`/`t77` exercised
> the wider push, not the split. **`t120-multi-subject-split.mjs`** (round 75) now pushes a
> real combined Physics + Chemistry paper through the real function in PGlite and asserts two
> rows, in two administrator columns, carrying each component's OWN percentage — and that a
> second push updates the same rows and invents nothing.

## Items 14, 15 — the attendance page

* **15 — "Applies to" now lists the classes.** It was built from a cache that only fills after
  a register is opened, so a fresh visit offered "Whole school" and nothing else. The list is
  now read from the school (`classes`, then the roll).
* **14 — 🚀 Push attendance for EVERY class** now takes the admin's column from a dropdown,
  passes it to every class, and each class line states **which of its subjects received
  nothing**.
* **Where** `attendance.html`: `schoolClasses`, `openClosures`, `pushAllClasses`, `runPushAllClasses`, `_pushAllHtml`.

## Item 16 — no push may create a report-card column

Enforced at the database (`trg_sc_block_machine_columns` refuses a machine insert before it
exists) and at the page (the purge is the only deleter, and it is now idempotent). Verified by
`t87`, `t114` and the new `t118`.

## Items 20, 21 — everything else, everywhere

* `assets/js/design-audit.js` is a new module registered for all three deployments
  (`tools/sync-v5-repos.py`), so the mirrors and the client carry it too.
* `assets/templates/pages/report-cards.html` and `…/attendance.html` were brought level with
  their root pages — a template behind its page is a hard gate failure, and it would have
  shipped the *old* buttons to every client.
* `result-readiness.js` no longer carries a private definition of "invented".
* All three ZIPs rebuilt; `database/complete-schema.sql` is untouched
  (999,656 B · md5 `f31459bd59f357343cb3dcd068298f44`) — **this round needed no schema change**,
  so deploying is a plain file copy.

---

## What is proved, and how

| Suite | Checks | What it proves |
|---|---|---|
| `t118-repair-that-sticks.mjs` | 28 | client and server agree on every heading's role and inventedness (41 names, real Postgres); a messy term is repaired to zero and **stays** zero on a second press; no mark is invented, lost, or moved into the wrong role |
| `t119-outputs-and-subjects.mjs` | 23 | with popups blocked, the card, the class broadsheet and the subject broadsheet all appear in a preview that prints and saves; a class's mapped subjects are never erased and never over-offered |
| `t113-role-purge-and-health-probe.mjs` | 35 | the 🧹 pop-up names every heading, its marks and its destination, states the count and the exact button, **writes nothing by looking**, and never dresses a refused read as success |
| gate total | **162 suites** | `ALL SUITES PASS` |

## Still honest about

* A mark with **no** administrator heading to move into relies on the recycle bin
  (`score_quarantine`). If a deployment predates that table, the repair **keeps the heading and
  names it** rather than deleting the evidence — that is the only case where the count does not
  reach zero, and the screen says so instead of repeating the list.
* ~~Items 4, 5, 9, 10, 11 and 13 were already built in earlier rounds.~~ **This was wrong.**
  Round 75 found that the class broadsheet dropped markless subjects, that readiness had no
  per-class door, that the platform audit had no surface matrix, and that the multi-subject
  split had never been run under test. All four are closed in `ROUND-75-STATUS.md`, with the
  gate to prove it (`t120`, `t121`, `t103`).
