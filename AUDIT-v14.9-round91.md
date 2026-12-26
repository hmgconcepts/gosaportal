# AUDIT — V14.9, round 91

**Fifteen items. One sentence underneath all of them: “I press it and nothing happens, and
when something does happen it comes back on the next run.”** Both halves of that sentence were
made measurable this round, and both halves are now proved by four new suites:

| suite | what it does | result |
|---|---|---|
| `t140-click-every-repair.mjs` | presses every repair button on the real page against a seeded school; requires a dialog or a progress report, words, and no error — and closes the previous dialog first, so a **left-over dialog can never be mistaken for an answer** | **55 passed, 0 failed** |
| `t141-generate-three-sheets.mjs` | presses *report card*, *class broadsheet*, *teacher scoresheet* and a class with no marks; reads the sheet that actually came out (length, rows, learner names, no `NaN`/`undefined`) | **25 passed, 0 failed** |
| `t142-durable-repairs.mjs` | seeds a named fault, repairs it, measures the database before/after, **presses the same button a second time and requires zero writes** | **29 passed, 0 failed** |
| `t143-pages-clean.mjs` | opens **all 133 pages** in a real browser and records every uncaught exception | **133 pages, 0 exceptions** |

Full gate after the changes: **`ALL SUITES PASS` — 185 suites, 0 failed**.

---

## 1. Why buttons “did nothing” — three distinct bugs, all found by pressing them

`t140` was written first and run against the untouched code. It failed on four controls. Each
failure was a real defect, not a naming mistake:

### 1.1 🧹 Remove columns the system created — refused in silence (items 1, 8)

```js
if(!this._isAdminNow()){ toast('Only an administrator can delete report-card columns.','warning',7000); return; }
```

A toast is not an answer. It expires, it scrolls, and to the person pressing the button it is
indistinguishable from a dead control — and it fired for administrators too, whenever the profile
had not finished loading (the role reads `no role read` in that window). **Now:** the refusal
opens a dialog that names who may run it, says the role could not be confirmed *just now* and why,
and carries **↻ Re-check my role and continue**, which re-reads the role and runs the repair.
The same `_refuse()` pattern now covers 🩺 Recover every recorded mark and 🛠 Fix every issue here.

### 1.2 🧽 Tidy the template and 🔧 Merge each pair into one column — a report read as a plan (items 6, 12)

`ResultProcessing._tidy()` handed its callers the **run report** (`renamed: 4, merged: 2 …`, all
numbers) while every caller read it as a **plan** (`plan.rename.length`, `plan.merge.length`):

* `tidyTemplate()` → `plan.rename` is `undefined` → `Cannot read properties of undefined
  (reading 'length')` → the preview died inside its own `try` → **the button looked dead**;
* `mergeDuplicates()` → `plan.merge` is `undefined` → the guard `if (!plan.merge.length)` was
  true → **“✅ Nothing to merge”** for a school with duplicates on JSS 2, JSS 3, SSS 1, SSS 2 and
  SSS 3 — item 12, exactly.

**Now:** `_tidy()` returns the plan with the run's counts beside it (`marksMoved`, `mergedCount`,
`droppedCount`, `errors`), so “5 name(s) restored · 3 duplicate column(s) merged · 2 mark(s)
re-homed” prints real numbers, and a school with duplicates merges them.

### 1.3 🔎 Prove what the card prints — a helper that never existed (item 7)

`proveSheet()` formatted its counts with `this.n(...)`; `RC.n` did not exist, so the button threw
before it could open anything. One definition now exists and every count on the page uses it.

### 1.4 Six entry points that returned before doing anything (items 7, 11, 12)

`dryRun`, `process`, `mergeDuplicates`, `repairPrepColumns` and the printed audit all began with

```js
const a = this.audit; if (!a) return;      // ← nothing at all happens on a fresh page
```

`printReport()` was worse: it is synchronous, so the guard produced a dead button with no way to
find out why. **Now:** `_ensureAudit()` takes the audit on demand — with a “Reading this class
before anything is changed…” line in the panel and a progress report — and a failure to read the
class opens a dialog that says nothing was changed and offers the retry.

---

## 2. Why repairs “came back on the next run” (items 1, 3, 4, 7, 10, 11)

`t142` seeds a school with a heading the software created, a duplicate `C/A 1`, an `Assignment`
maximum of 20, and two marks that live only on the odd columns. It then measures the fake database
(`report_scores` + `score_quarantine`) instead of believing the dialog.

### 2.1 The same mark was quarantined twice (new bug, found by counting)

`SCDesign.pass()` snapshots every mark into `D` at the top of the pass, deletes some of them, then
asked **that same snapshot** what was “left” under the machine-made heading. A mark already sent to
the recycle bin was therefore quarantined a **second time**, its delete matched nothing, and the
school saw one mark twice in the bin with a quarantine count it could not reconcile. Fixed by
reading the table (`rowsUnder`) before the second step:

```
before: pass 1 → insert quarantine 1, delete 1, insert quarantine 1, delete 0   (2 records for 1 mark)
after : pass 1 → insert quarantine 1, delete 1                                  (1 record for 1 mark)
```

### 2.2 The second press

| repair | first press | second press |
|---|---|---|
| 🛠 Fix every issue here by one click (`fixPanelNow`) | wrote, and named what it did | **0 writes**, “nothing is left” |
| 🔧 Merge each pair into one column | two `C/A 1` → one column, every mark kept | **0 writes**, “Nothing to merge” |
| 🧹 Remove columns the system created | machine heading deleted, marks to the bin | **0 writes**, reads zero |
| 📋 Whole-school readiness → 🔧 Repair everything | wrote, reported by name | **0 writes** |

Mark accounting in all four: `marks on the sheets + marks in the recycle bin = marks before`,
unchanged — nothing is destroyed, and a mark that cannot be moved into one of the school's own
headings goes to the bin, which the report names.

### 2.3 One click means one click (item 8)

The new **🛠 Fix every issue here by one click** button in *School-wide assessment columns* calls
`fixPanelNow()`: it repairs, counts again, rebuilds the published sheets, and reports — no second
press, no preview-only. **🔎 Check first** still exists for “show me before you touch it”, and both
use the same engine (`SCFix`), so the count and the repair can never disagree.

---

## 3. The three sheets (item 9)

`t141` proves generation, not “no exception”:

| sheet | what came out |
|---|---|
| student report card | 12,024 chars, 17 rows, `Termly Report Card — Learner 1`, `ADM/1`, `JSS 1`, no `NaN` |
| class broadsheet | 9,749 chars, 9 rows, “6 students · Class Average 62.1% · every subject out of 70” |
| teacher scoresheet | 8,491 chars, 7 rows, `Subject Broadsheet — Mathematics (JSS 1)` |
| class with no marks | a named explanation (“Learners on this class roster 0 · marks that belonged to them none — 6 marks found belong to other classes”) instead of a blank sheet |

The reason the button *looked* broken is the same reason as §1: these sheets render into the page
(`#re-preview-body`) or a panel, not into a dialog. So `t140` closes any open dialog first and
counts **the page's own words** growing, and the three sheets are measured by `t141`, which reads
the sheet itself.

---

## 4. Every page, not just the report card (items 2, 14)

`t143` opens all **133** pages in a real browser. Six threw while opening — every one a pending bug
of exactly the kind that later reads as “the panel is empty”:

| page | what threw | why |
|---|---|---|
| `admin-data.html` | `Identifier 'DriveSync' has already been declared` | `drive-sync.js` was included **twice**; the browser refused the second copy *and took the whole following script block down with it* (recovery tools included) |
| `admissions.html` | `Cannot set properties of null` | `ADM.load()` wrote into `#adm-list`, which the role pass removes for a non-admin |
| `approvals.html` | same, `#ap-list` | same |
| `certificates.html` | same, `#ct-preview` | same |
| `messages.html` | `Cannot read properties of null (reading 'value')` and later `#msg-log` | same |
| `diary.html` | `Cannot read properties of undefined (reading 'from')` | `sb` is undefined until `config.js` has built the client; the page threw instead of saying so |

Each is fixed at the root: one include, guards that return quietly when their panel is not on the
page, and a diary that says “the database connection is not ready on this page yet” with the way
forward. Then: **133 pages, 0 exceptions.**

---

## 5. Every displayed error, one click (item 5)

The attendance push already created a missing heading on demand. What it did **not** do was offer
that from the report the school actually reads, or repeat the push afterwards. Now:

* the “Subjects with no attendance column — they received nothing” notice carries
  **🔧 Create those N heading(s) and push again**;
* the result dialog carries **🔧 Fix what is listed here and push again** whenever a class failed,
  a subject got nothing, or a registered subject got no row at all;
* both call `fixAttendanceThenPush()`: it creates the headings, re-pushes **the same job** (dates
  and column are cached — the dialog that held them is gone by then), and reports the new state.
  It never guesses a date or a column.

---

## 6. What changed, file by file (item 15)

| file | change |
|---|---|
| `report-cards.html` | `RC.n()`; `_refuse()`; `showPanelDiag()`; `fixPanelNow()`; `fixAttendanceThenPush()`; visible refusals in 🧹 and 🩺; attendance inputs cached so a re-push is possible; a page-wide `error`/`unhandledrejection` handler that **opens a dialog naming the failure** instead of leaving a dead button |
| `assets/js/result-processing.js` | `_tidy()` returns the plan + the run's counts; `_ensureAudit()`; five silent guards replaced; `printReport()` explains itself |
| `assets/js/design-audit.js` | `rowsUnder()` — the “what is left” list is read from the table, not a stale snapshot (kills the double quarantine) |
| `admin-data.html` · `admissions.html` · `approvals.html` · `certificates.html` · `diary.html` · `messages.html` | the six load-time exceptions above |
| `tools/verification/t140…t143` | the four new suites, all registered in `work/run-all-tests.sh` |
| `tools/verification/t113` | the refusal contract updated on purpose: a refusal must now **open a dialog** (it used to assert the opposite — that nothing appeared, which is the behaviour the school complained about) |

Mirrored into `gosaportal` and `schoolconnectdemo`, page templates restored before the gate, and
all three deployments re-cut from the same source.

---

## 7. Numbers

| | round 90 | round 91 |
|---|---|---|
| gate | 182 suites, 0 failed | **185 suites, 0 failed** |
| `schoolconnect-v13.0.zip` | 8,749,885 B / 817 / `44a7674f…` | **8,781,001 B / 821 / `13dc4464…`** |
| `gosaportal-v13.0.zip` | 8,673,457 B / 810 / `3625a362…` | **8,700,399 B / 814 / `98cf7a35…`** |
| `schoolconnectdemo-v13.0.zip` | 8,673,543 B / 810 / `5cc946e2…` | **8,700,490 B / 814 / `7490a7cc…`** |
| `UPGRADE-v13.5-patch.zip` | 1,117,484 B / 47 / `6b4f342c…` | **1,127,132 B / 47 / `ca3e896c…`** |
| schema | unchanged (round 86) | unchanged — this round touches **no** database object |
