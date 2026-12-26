# AUDIT — V14.3, round 89

**The school's fifteen points, each one answered by code, and each one proved by a test that
runs the shipping files.**

Round 89 is the round of **one name, one heading, every mark**. The single fault behind
items 6–13 was found by reading the merge code, not by guessing: an old "merge duplicates"
retired a duplicate by *renaming* it `C/A 2 · merged 2026-12-20` and pushing it to the end of
the column order. The column was never hidden, so the sheet printed the date, the audit counted
two C/A 2s, the marks stayed in the retired copy, and every repair that followed inherited the
mess. That line is gone.

---

## 1. The root cause (items 6, 7, 8, 9, 10, 11, 12, 13)

| Where | What it did | What it does now |
|---|---|---|
| `assets/js/result-processing.js` → `mergeDuplicates()` | retired a duplicate by writing `name = '<name> · merged ' + today()` and `position: 9999` | calls `SCRepair.tidy()`: **no column is ever renamed**; marks are re-homed into the heading the sheet already prints; a duplicate is deleted only when it is left completely empty |
| `assets/js/column-repair.js` → new `planTidy()` / `tidy()` | — | restores `· merged <date>` names to the school's own name, merges columns that **mean** the same heading (`CA1` + `C/A 1` are one), makes the survivor school-wide, sets Assignment to its maximum of 5 (only when no mark exceeds it), and is **idempotent** — a second run changes nothing |
| `assets/js/report-engine.js` → heading key | folded the *whole* name, so `CBT EXAM · merged 2026-12-21` was a different heading from `CBT EXAM` | every heading key is built from the **base name**; the retired container's marks are read by the heading the sheet prints, and the printed label is the school's own words |
| `assets/js/column-repair.js` → `ensureHeading()` | matched on (role × subject) and **created** a column when it found none — that is where the auto `C/A 1` came from | matched on the **role alone** (`CA1` = `C/A 1`), and **creation is opt-in** (`create: true`). A push that finds no heading **refuses and says so**; only a previewed repair may create one, once, school-wide |
| `assets/js/column-repair.js` → `recoverLegacy()` | planned one heading per (role × subject) | one heading per meaning, subject `*` |

The school's own rule, now enforced in code: **the system cannot create an assessment column.**
`t136` proves it — 0 columns added by a push, exactly 1 added by a previewed repair.

---

## 2. Item by item

**1. Report card, broadsheet, teacher scoresheet.** The three handlers were driven in a real
browser against the school's *broken* template (two Paper Exams, both merged headings, an auto
`C/A 1`, an Assignment out of 20): all three return content, throw nothing, and report no
failure. Beyond that, the reason a sheet could come out empty on this data is removed — the
retired container's marks are now read by the printed heading. `t138` asserts all three.

**2. ➕ "Show their columns here".** Rewritten. It used to *bolt the extra columns onto the
screen*: two columns meaning one heading, nothing saved, back again on the next Load. Now the
mark is **re-filed** — one `UPDATE` of the row's container into the heading the sheet already
prints, the grid reloaded from the database, and a cell that already holds a mark is never
overwritten. No column is created. Pressing it twice moves nothing.

**3. The enhancement pass.** 🧽 **Tidy the template** is new in the End-of-term panel, and
"🛠 Fix all safe issues" now runs it too and reports its numbers. It covers: end-of-term
processing, process-and-publish (numbers re-counted after the repair), build a report card,
remove columns the system created (still never deletes one holding a mark), learners in the
wrong class, whole-school readiness, prove what the card prints, the same headings in every
class, one template for every class, recover every recorded mark.

**4. Google backup stuck at "Stage: folder · 5%".** Three faults, one symptom.
`DataPortability.collectFull()` accepted **one** argument and silently dropped the progress
callback that `drive-sync.js` has always passed — so no progress was ever reported while the
school was read, and the last figure on screen was the folder check. Now: the callback fires
*before* each table, *after every page* (with the rows already in hand), and after the table;
a 4-second heartbeat puts the elapsed time on screen so a slow table and a dead backup no
longer look the same; and a failure inside the read is raised **with the table's name** instead
of freezing the panel. `Table 0/0` is never printed again.

**5. School-wide assessment columns table.** It lists **only school-wide headings**, one row per
meaning — no row ever says "applies to <one class>". A heading saved for one class is still
named *beside* the table (so nothing looks deleted) with the press that fixes it. The Edit
button now finds any heading, not only the ones in the grid on screen — it was silently doing
nothing for school-wide and other-class headings.

**6–11. The per-class audit.** Every heading in the audit table has an **editable name and
maximum** with a Save that writes that one column (`SCRepair.setColumn`); Assignment is out of
**5**; the `· merged <date>` names are restored by 🧽; the auto-created `C/A 1` merges into the
school's `CA1` and is deleted only because it holds no mark; duplicate Paper Exams become one
heading holding both sets of marks; the CBT heading reads `CBT EXAM`.

**12. After merging, the name must stay the same.** Enforced in `planTidy`/`tidy`: the survivor
keeps its own name byte for byte. `t138` asserts `CA1` is still `CA1` after the merge (never
"renamed to the loser's spelling").

**13. "Merge each pair into one column" must not create another bug.** The button now calls the
same idempotent tidy the tests drive. A second run reports *nothing to do*, and a duplicate
that still holds a mark is kept and **named** rather than deleted.

**14. "Recover every recorded mark" — enterprise grade.** It read **one** table. It now reads
four, additively (an existing cell is never overwritten):
1. the legacy `results` sheet (as before);
2. marks stranded in a container the sheet no longer prints (this is where the missing
   **C/A 2** marks were);
3. the **CBT engine** (`cbt_results` × `cbt_exams`), scaled to the heading's own maximum;
4. the **class register**, scored by the very engine the attendance push uses — so a pushed
   figure and a recovered figure agree.
`t136` seeds a CBT result never pushed and a full term of registers, and proves both are
recovered, that the attendance figure is the full mark, and that a third run recovers nothing.

**15. Every file, every repo.** Generator, both branded deployments (`gosaportal`,
`schoolconnectdemo`), the page templates, the patch, the ZIPs — all rebuilt from source and
compared by `tools/audit-repo-parity.py`.

---

## 3. Evidence

| Suite | Result |
|---|---|
| `t138-round89-one-name-one-heading-every-mark.mjs` (new; real Chromium, real page, real modules) | **58 passed, 0 failed** |
| `t136-one-school-wide-template-and-every-mark.mjs` (extended with the two new recovery sources) | **37 passed, 0 failed** |
| `t137-round88-buttons-pushes-and-google-backup.mjs` | **53 passed, 0 failed** |
| `t124-round77-phantom-sweep-classes.mjs` | **37 passed, 0 failed** |
| Full gate #65 (`work/run-all-tests.sh`, **181 suites**) | **ALL SUITES PASS — 0 failed** |
| Repo parity (`tools/audit-repo-parity.py`) | ALL PASS — 36 files across 2 deployments |

What `t138` actually proves, in its own words:

* the report card, the broadsheet and the teacher scoresheet each build without throwing on the
  school's broken template, and report no failure;
* the sheet prints **no** `· merged <date>` heading, prints `C/A 2` exactly once, and reads that
  heading's marks out of the retired copy;
* 🧽 restores both dated names, merges `Paper Exam` (5 + 5 marks) and `C/A 1` → `CA1`, deletes
  only the empty duplicate, sets Assignment to 5, makes every heading school-wide —
  **marks before = marks after**, every mark row is the same row, nothing rewritten;
* a second run changes nothing;
* ➕ Show their columns re-files the stranded mark into the printed heading **in the database**,
  creates no column, deletes no row, rewrites no score, and a second press moves nothing;
* the school-wide table lists no one-class row, still names it, and every heading it lists is
  editable — including one that is not on the screen;
* every audited heading has an editable name and maximum, and no heading is offered with a date
  in its name;
* the page threw nothing at all while every button was driven.

---

## 4. What to press

1. **Report Cards → 🧽 Tidy the template** (once). It previews first: names restored, duplicate
   meanings merged, empty duplicates deleted, marks never lost. Press apply.
2. If Drive still will not take the archive, **Admin → Data → Save this backup to this
   computer** — the archive is built and held before the upload is attempted.
3. The audit table is the place to correct a maximum now: type it, press 💾.
