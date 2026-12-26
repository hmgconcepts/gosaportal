# AUDIT — V14.5, round 90

**Seventeen items. One theme: the page was counting faults with one rule and repairing them
with another. Everything below is proved by `tools/verification/t139` (48 checks) and by the
full gate — `ALL SUITES PASS`, 182 suites, 0 failed.**

---

## 1. The root cause behind items 6, 7, 9, 10, 11

`SCCols.pick` folded a heading by **name AND subject**:

```
headingKey(c) + '|' + norm(c.subject)
```

So the school-wide `C/A 1` (`subject = '*'`) and the Mathematics `C/A 1`
(`subject = 'Mathematics'`) were **two different headings** and both reached the grid — one
carrying the marks, one blank. That is item 10 ("C/A 1 appears twice") and the two rows in
item 7's *Marks per column*. And a heading that existed only on another class was filtered out
(`classRank === 2`), so the admin's `C/A 2` was not merely empty — it was invisible (items 7,
9, 10).

**The fix (one rule, one place).** `column-scope.js` now exposes

* `headingIdentity(c)` — a heading is its **MEANING** (`SCCanon.roleOf`: ca1, ca2, assignment,
  cbt, exam, attendance), not the subject a copy carries; a heading the school invents itself
  (`Project work`) keeps its subject, so two genuinely different columns stay two;
* `fold(columns, ctx, {fullness})` — **one row per heading**, keeping the row that *holds the
  marks* (the grid re-folds after the marks are read, so the visible column is the one with the
  data), and naming the copies rather than hiding them;
* `all(db)` — pages the column table properly, so no screen reads it through a 4,000-row
  ceiling (item 1: nine call sites in `report-cards.html`, two in `attendance.html`).

`pick()` is now `fold().columns`, so the grid, the CBT picker and the sheet all inherit it.

## 2. A mark-destroying bug found while proving it (items 8, 12, 13, 14 — and the school's "my marks vanished")

`SCRepair.tidy` chose the surviving row of a duplicated heading as *the school-wide row, then
the fullest*. On a real school the fullest row is the one a **push** created (`source = auto`),
so the admin's own row was merged away and the only `C/A 1` left was stamped `auto`. Then
`SCDesign.isMachine()` swept every row whose source said `auto` — **24 marks into the recycle
bin and C/A 1 gone from the card.** t139 reproduces it in 1.2 s.

Two lines fixed:
* `column-repair.js` — the survivor is the **admin's row**, and the marks are **moved into it**
  (re-homed, never rewritten). Widening writes the empty class, the spelling every existing row
  uses — a repair must not invent a second spelling for one fact.
* `design-audit.js` — a row whose **name is the school's own vocabulary** (`C/A 1`, `C/A 2`,
  `Assignment`, `CBT EXAM`, `Paper Exam`, `Attendance`) is **merged, never swept**, whatever its
  `source` says. Only a name that means nothing to the school can be an invention.

## 3. Items 8, 12, 13, 14, 11 — one repair, one progress dialog, one report, and a re-count

* **`assets/js/repair-console.js` (new).** `SCRun` — a progress dialog that cannot look frozen:
  live clock from the first second, progress bar, **one line per stage with its own count**, a
  rolling log of what is being touched, and a cooperative ✋ stop. `SCFix` — `diagnose` (the
  same list every panel shows), `run` (named passes), then **`diagnose` again**.
* **`fixAllSafe` no longer exists as a second engine.** The print-readiness button called a
  different "fix all safe issues" from the publish gate, and it skipped the template tidy and
  never re-counted. It now returns `this.fixEverythingSafe()` — one repair for every entry
  point: publish gate, sheets audit, whole-school readiness, the panel.
* **`SCSchoolReadiness.fixAll`** ("🔧 Repair everything that can be repaired") ran `RR.fixAll`
  and re-audited a *different* model of the school. It now runs the same console, with the same
  progress dialog, and prints the same report.
* The report has three parts — *what each pass did* · *what changed, kind by kind (before →
  after)* · *what is left, why a button cannot clear it, and which button can* — and the last
  line is the second count. **A second press changes nothing: `changed === 0`.**
* **Item 11:** every row of the school-wide table carries its own 🌐 (heading → every class,
  marks re-homed), and the table now lists **one row per heading the admin created**, with a
  truthful *Applies to* — "School-wide", or the class it is stuck on (item 9's Assignment and
  C/A 2 are on that table again).

## 4. Items 5, 15, 16, 2, 3

* **5 — ➕ Show their columns here.** The target is looked up in **every heading of the period**,
  not only the columns on screen; a heading stuck on one class is made the school's own **first**
  (it already existed — nothing is created), then the marks are re-filed and the grid reloaded,
  so the band cannot come back on the next Load. The rows are **re-read from the database**
  before any move (a band row built from a count has no id, and an UPDATE by a missing id
  matches nothing and reports success — that is why it "did nothing"), and a mark is never
  "moved" into the column it already sits in.
* **15 — 🗄 Recycle bin** has **♻ Restore all**: each held mark goes into the column of yours that
  means the same thing, by role; a mark already on the sheet is cleared rather than duplicated;
  a kind you have no heading for is named (never invented); the bin is counted again at the end.
* **16 — 🗓 Push attendance scores.** Every missing-destination subject now has one press that
  creates that attendance heading once, for every class, at the admin's explicit instruction
  (logged), then re-previews the push with every subject covered.
* **2 — 🩺 Recover every recorded mark** sweeps in **passes until a pass places nothing**, reports
  every pass and its sources, and ends with a re-count of what is still unplaced and why.
* **3 — Google backup that "stays in one spot".** The elapsed clock now starts **before** Google
  is asked anything; `getToken` has a 150 s watchdog with a sentence that says what to do (the
  sign-in window is blocked inside an embedded pane — open the portal in its own tab); the
  folder check has a ceiling; the sign-in library has a 30 s ceiling. A step that never answers
  can no longer look like a step that is working.
* **1 — the sweep of every page.** Two real defects found by the gate and fixed: `guide.html` was
  linked from both branded deployments (`guide.html#contact` — the stripper only matched the
  bare spelling, so the link survived into clients that do not ship the page), and `t52` waited a
  fixed 5.2 s for a repaint instead of waiting for the condition (it failed on a loaded sandbox
  and passed on the next run — a flake is a bug).

## 5. Proof

| | |
|---|---|
| new suite | `t139-round90-one-column-one-repair-one-report.mjs` — **48 checks, 0 failed** |
| full gate | **`ALL SUITES PASS` — 182 suites, 0 failed** |
| t128 / t138 (rounds 79 / 89 contracts) | **60 / 58 checks, 0 failed** — the round-89 behaviour is preserved, and the one contract the school changed ("show their columns") is re-stated in the test |
| builds | `schoolconnect-v13.0.zip` 8,749,885 · 817 · `44a7674f…` · `gosaportal` 8,673,457 · 810 · `3625a362…` · `schoolconnectdemo` 8,673,543 · 810 · `5cc946e2…` |
| patch | `UPGRADE-v13.5-patch.zip` 1,117,484 · 47 · `6b4f342c…` |
| workspace | 27.6 MB / 838 files as handed over |
