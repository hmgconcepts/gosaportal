# AUDIT — V13.2 (round 77)

**What this is.** Every fault in your round-77 list, the *evidence* that named it, the
fix that closed it, and the test that keeps it closed. Nothing here is a promise:
each line points at a file, a line of code, and a suite that fails if the fault comes
back. Where a fault turned out to be something other than what it looked like, that is
said plainly.

The one rule every fix obeys: **a repair must survive a repeat run.** A button that
"appears to fix" and then shows the same faults is treated as a failure, not a fix.

---

## 1. "The report card shows an extraneous subject literally named **subject**" — FIXED

**What was actually happening.** Two different faults were printing the same word.

1. **A junk row in the Subjects table.** Something wrote a `subjects` row whose *name*
   is the word `subject` — the classic signature of an importer reading a spreadsheet's
   header row as data, or an older push writing a column heading back as a subject.
   Because it was a real row, every part of the platform treated it as a real subject:
   the dropdown offered it, the broadsheet gave it a column, the card gave it a line,
   **and it was counted in the learner's maximum** — a card read `144 / 200` instead of
   `108 / 150`.
2. **A row with no subject at all.** `report-engine.js` wrote
   `subject: r.subject || 'Subject'` when it assembled a mark whose row carried no
   subject text. One such row = one subject called "Subject" on the sheet; several =
   the same word repeated, exactly as reported.

**The fix (three layers, so neither source can print again).**

- `assets/js/subject-scope.js` — new `SCSubjects.junk(name)`: the vocabulary a *field*
  has and a subject never has (`subject`, `score`, `total`, `name`, `NA`, `test 1`,
  punctuation-only, `subject 1`…). Real subjects that merely look similar
  (`Data Processing`, `Computer Science`) are untouched. `offerings()` and `forClass()`
  refuse a junk name, so it can never be offered or printed.
- `assets/js/report-engine.js` — `_canonRows()` drops a mark whose subject is junk
  **before** the register is consulted (so a junk *register row* cannot launder it),
  and the assessment adapter no longer invents the word: a row that names no subject
  takes the subject of the **column** it was written into, and if neither names one it
  is counted (`diagnostic.noSubjectRows`) and left off the sheet.
- `report-cards.html` — `RC.sweepInventedColumns()` deletes a `subjects` row whose name
  is a field name **and the marks filed under it**, and only those.

**Proof:** `t124` §2 (card and broadsheet carry no `subject` row; the real subjects are
still there; the total is 108/150, not 144/200) and §6 (the row and its marks are gone
from the database afterwards).

---

## 2. "**Audit the sheets → Remove columns the system created** is unresponsive and fixes nothing; the bugs return" — FIXED

**Two faults, both confirmed.**

1. **The button pointed at a function that did not exist.** `assets/js/result-processing.js`
   drew `onclick="RC.sweepInventedColumns && RC.sweepInventedColumns()"`. There was no
   `sweepInventedColumns` on `RC` — the real names were `ReportEngine.sweepInventedColumns`
   and `RC.purgeMachineColumns`. Because the call sat behind `&&`, the click produced
   **no error, no toast, no change**. That is why it looked unresponsive rather than broken.
2. **The sweep that did exist only swept the harmless ones.** `ReportEngine.sweepInventedColumns()`
   deleted a machine-made heading only when it held **no marks at all**, and merely
   *listed* the ones that did. The headings the school could see therefore survived every
   press — "the bugs return on a repeat" was literally true.

**The fix.**

- `RC.sweepInventedColumns(opts)` now exists on the page (`report-cards.html`) and is the
  same repair the other two doors use — the design audit owns the logic and is *called*,
  not copied: re-file marks into the admin's own heading, quarantine what cannot be
  re-filed, delete the heading, rebuild the published sheets, then **count again**.
- `ReportEngine.sweepInventedColumns()` is hardened for pages without the design audit:
  it calls the one verb when it can, falls back to deleting empty headings and handing
  the carrying ones to `sc_purge_machine_columns`, and returns before/after counts.
- The panel button is now **bound in code** with a visible fallback chain, a progress
  state, and it re-runs the audit so the panel shows the repaired state. If nothing can
  run it says *which script is missing* instead of being silent.
- A new permanent suite, `t125`, bans the whole class of bug: **every `X.y && X.y(…)`
  guard in the shipped code must point at a function that exists somewhere**, and every
  `onclick` in the Report Cards page must resolve on the live page.

**Proof:** `t124` §6 — the sweep removes both machine headings (including the one
carrying marks) and the junk subject, then a **second** run reports zero and deletes
nothing (idempotent). `t125` — 48 guards checked, none dead.

---

## 3 & 5. Detailed, comprehensive broadsheets and cards — and a preview — IMPROVED

Already in place from rounds 74–76 and verified again here: the class broadsheet prints
**every subject the class takes**, including a mapped subject with no marks (as a `—`
column with a dagger, named in the legend — visible, and excluded from totals so no
position moves); the teacher (subject) broadsheet prints the class's own design headings;
the card prints the learner's full load with the school's own headings, per-subject
position, grade, remark, attendance, cognitive/psychomotor ratings, health metrics and
comments.

What round 77 added:

- `RC.sweepInventedColumns()` ends by **rebuilding the published sheets** of every class
  it touched, so the repair is visible on the next card instead of "next time".
- The zero-mark diagnosis is now surfaced where it belongs: `diagnostic.noSubjectRows`
  and `diagnostic.unregisteredSubjects` travel with the context, so a sheet can *say*
  what it dropped rather than silently omitting a line.
- 🩺 **Audit & preview these sheets** (`RC.sheetAudit`) renders the class broadsheet, the
  subject broadsheet and a student card, measures what actually came out, and puts a fix
  beside every finding — the "preview so nothing has to be checked one by one" door.

---

## 4. Full-platform expert audit — FINDINGS LISTED, FIXED

Beyond the items above, the audit found and closed these:

| Finding | Where | Fix |
|---|---|---|
| **A parent button that did nothing**: `CRUD.viewMyChildFees && CRUD.viewMyChildFees()` — the function was never written | `assets/js/templates.js:978` (Fees module) | `CRUD.viewMyChildFees()` implemented in `crud.js`: the family's linked learners, billed / paid / outstanding, period-aware, read-only, and it says *why* it is empty when it is |
| **`RC.unitLabel` did not exist**, so 🔎 *Report card field audit* threw as soon as a learner had a measurement typed in a non-default unit | `report-cards.html` | `RC.unitLabel()` implemented — total function, any casing, any junk |
| **`RC.render()` did not exist** — the "↻ Rebuild the cards" button on the attendance-push receipt | `report-cards.html` | now calls `RC.load()`, the method that actually rebuilds |
| A mark whose row names no subject was labelled "Subject" | `report-engine.js` | takes the column's subject, else counted and omitted (item 1) |
| Class roster matched by **byte equality** (`JSS 1` ≠ `JSS1`) | `report-engine.js`, `report-cards.html` | arm/space/punctuation-tolerant matching on both sides (items 6/7) |
| A card could print **a classmate's marks** when the named learner had none | `report-engine.js` | no own mark, no card — with a reason (item 7) |
| `select('…students.fee_balance…')` named a column the schema does not have | `crud.js` | selects `opening_arrears` + `fee_periods` from `fee_structures`/`fee_payments`; `tools/audit-42703.py` now passes |

---

## 6. "🛠 Build a report card: JSS 1 returns an empty record for every subject" — FIXED

**Cause.** The roster was fetched with `.eq('class', 'JSS 1')` — byte equality. The
register held those learners as **`JSS1`** (or `JSS 1A`, `JSS 1 A`, `JSS 1 (Blue)`).
Zero learners came back, so the grid had no rows — *for that class only*, because only
that class is spelled differently. The marks were never missing; the join was.

**Fix.** `RC.load()` reads the register once and matches the way a person matches a
class (`SCSubjects.key`/`classBase`: arm, space and punctuation tolerant), keeping the
byte-exact set first when it exists so an arm is never merged by accident. When the
tolerant match finds the class under another spelling, **the page says so** above the
grid. When nothing matches at all, the page names the class spellings that *do* exist in
the register instead of showing an empty grid with no reason. The engine's `loadContext`
got the same tolerant class match, so cards and broadsheets follow.

**Proof:** `t124` §3 — three learners filed as `JSS1`, page says `JSS 1`; all three load,
the columns load, and the page reports the spelling it matched.

---

## 7. "Any JSS 1 student's report card generates nothing" — FIXED

**Causes.** (a) The class used for the card was
`outputs-class → learner's class → grid class`; a **stale outputs-class** (left over from
the previous learner) therefore beat the learner's own class, and the engine found none
of that learner's marks in the wrong class. (b) `resolveStudent()` could return a name
with no class, and nothing else looked the learner up. (c) If the named learner had no
row at all, the code fell back to **the whole class's rows** — so a card could print
somebody else's 12 subjects under this learner's name.

**Fix.** A learner lookup by admission number → exact name → closest name
(`ReportEngine._findLearner`); the learner's **own class wins** whenever the chosen class
does not contain him, and the page says which class it used; `renderStudent()` self-heals
the same way if it is called directly; and the class fallback is **gone** — no own mark,
no card, with an honest reason that names the re-file tool.

**Proof:** `t124` §4 — outputs-class deliberately set to `SSS 1`, learner in `JSS1`:
the card is generated (8.5 KB), named for the learner, the toast names the class, and no
phantom subject. `t124` §8 — no page error.

---

## 8. "SSS 1–3 load only *Coding and Robotics* instead of all mapped subjects" — FIXED

**Cause.** `SCSubjects.offerings()` still contained

```js
if (!general && lvl === 'SSS' && dept && sd && sd !== dept) return;
```

a byte comparison of two pieces of free text. A school types `Science` on the roster and
`Sciences` (or `Physical Science`, or `Science `) on the Subjects page, and **every**
departmental subject is deleted; the only survivor is the one subject with a blank
department — Coding & Robotics. Word for word the reported symptom.

**Fix.**

- Synonyms are the same department (`Science`/`Sciences`/`Physical Science`, `Art`/`Arts`/
  `Humanities`, `Commercial`/`Business`/`Commerce`, `Social Science`/`Social Studies`).
- A department narrows **only when both words are ones we understand**. `Science` vs
  `Arts` is a real difference, so the subject is excluded; `Science` vs any word a school
  invented for itself is not a difference the software can read, so nothing is deleted on
  the strength of it.
- **A department belongs to a learner, not to a class.** `forClass()` — the *build*
  dropdown, the class broadsheet's subject list — now returns **every subject mapped to
  that class**, whatever departments this term's roster happens to contain. A learner's
  own card still narrows to his department.

**Proof:** `t124` §5 — SSS 1 lists all five mapped subjects including Physics, Economics
and Coding & Robotics, no subject from another level, and the junk subject is never
offered. `t119` updated to assert the class list and the learner list separately (25
assertions, green).

---

## 9. The fifteen buttons — WIRED, AND POLICED BY A TEST

Each of the fifteen was resolved to its handler and checked on the live page. Two of them
(`🏅 Repair percentages & positions`, `🩺 Audit & preview these sheets`) are drawn in
`report-cards.html` as well as on the exam-report pages; both handlers exist and both
pages were checked. The panel buttons behind **🧹 Sweep** were the broken ones (item 2).

Standing guarantee, from `t125`:

1. every `RC.<name>(` the Report Cards page refers to is a real function **on the live
   page** — this is exactly what failed in item 2;
2. every `onclick` written into the page resolves to a function that exists (127 checked);
3. all fifteen labels are drawn, carry a handler, and that handler resolves — live on
   Report Cards, statically on the exam-report pages;
4. every `X.y && X.y(…)` guard in the shipped code points at a function that exists
   somewhere (48 checked). Two dead ones were found and fixed this way
   (`RC.unitLabel`, `CRUD.viewMyChildFees`).

---

## 10. Remaining and potential bugs — see the table in §4

Everything found by the platform-wide symbol and wiring audit is fixed, and the audit
itself is now a test (`t125`) so the class of fault cannot return silently.

---

## 11. Every file, every repo

- Changed: `assets/js/subject-scope.js`, `assets/js/report-engine.js`,
  `assets/js/result-processing.js`, `assets/js/crud.js`, `report-cards.html`
  (and its byte-identical template copy `assets/templates/pages/report-cards.html`),
  `tools/verification/t119-outputs-and-subjects.mjs` (assertions split into class-list /
  learner-list), new `tools/verification/t124-round77-phantom-sweep-classes.mjs`,
  new `tools/verification/t125-button-wiring.mjs`, `work/run-all-tests.sh` (two new suites).
- All three deployments (`schoolconnect`, `gosaportal`, `schoolconnectdemo`) rebuilt from
  the same source; all three ZIPs re-cut and integrity-tested.
- Checksums live in `CHECKSUMS.md` — never inside the ZIPs, which would be a lie the
  moment the file is rebuilt.

---

## Tests added (both run in the gate)

| Suite | What it proves |
|---|---|
| `t124-round77-phantom-sweep-classes.mjs` | items 1, 2, 6, 7, 8 — including that the sweep is **idempotent**: the second run finds nothing and deletes nothing |
| `t125-button-wiring.mjs` | no button points at a function that does not exist; every guard is real; the fifteen buttons resolve |
