# AUDIT — V13.9 (round 85)

### The re-file, and the state of every pending item

Round 84 stopped the pushes from filing a mark into another class's column. The marks written
**before** it are still in the wrong place, and the card cannot print them as this class's marks
because the container belongs to another class. This round moves them, and closes the rest of the
open list.

---

## 1. ↪ Re-file marks filed under another class (the pending task from round 84)

New button on **Report Cards**, beside the two audits: **↪ Re-file marks filed under another class.**

* It reads the columns, the marks and the roll for the class and period chosen on the page.
* It builds a **plan** — pure function `SCCardVisibility.planRefile(cols, scores, roster, ctx)` —
  and shows it *before* writing anything: each mark, the column it is in now (with that column's
  class), the column it will move to, and the mark itself.
* A mark moves only when **all** of these hold: the learner is on **this** class's roll; its
  container belongs to another class **or** carries another period; a destination exists — the
  heading for **this class**, else the school-wide one, matched by heading **name** and tolerant of
  period spellings.
* It **never overwrites**: a destination that already holds a mark for the same learner and subject
  is a **conflict**, reported by name and left exactly where it is.
* A heading with no column for this class is **named**, not dropped.
* Nothing is deleted. The commit step updates `column_id`, `term`, `session` and the row's class text
  to follow the destination, so the card reads it immediately.

Proved by `tools/verification/t133-refile-misfiled-marks.mjs` (9 assertions, pure, real shapes):

```
plan: {"move":2,"conflict":1,"keep":2} → Ada Obi:c2s3→c2j1, Bola Eze:c2s3→c2j1
conflicts: Ada Obi the destination already holds a mark (15)
PASS a JSS 1 C/A 2 filed under SSS 3 moves into JSS 1's C/A 2
PASS and so does a second learner's, into the same heading
PASS a mark already in the school-wide Assignment column is left alone
PASS the misfiled CBT is a CONFLICT, not an overwrite
PASS an SSS 3 learner's mark is not this class's business
PASS with no column of that heading for this class the mark is NAMED, never silently dropped
PASS the move follows the heading, not the spelling
PASS the plan changes nothing by itself

ROUND 85 OK — 9 passed, 0 failed
```

---

## 2. The full pending list, and where each one stands

| Pending item (named in earlier rounds) | State after round 85 |
|---|---|
| **Marks already misfiled under another class's column** | **DONE** — ↪ Re-file, with a plan, conflicts named, nothing deleted (t133) |
| **Push files into another class's column** | **DONE (round 84)** — SQL resolvers (CBT + attendance), `SCCols.writeTarget`, `bulk-assignment-push.destFor`, `SCCols.pick` (t132) |
| **A mark carries the exam's period instead of its column's** | **DONE (round 84)** — the row now carries the container's period (t132) |
| **`1st Term` ≠ `First Term`, `JSS1` ≠ `JSS 1`, `2026-2027` ≠ `2026/2027`** | **DONE (rounds 83/84)** — engine reader, `SCCols.periodOk`, SQL resolvers (t131, t132) |
| **Pre-existing `results` records blank after Load/Build** | **DONE (rounds 82/83)** — read beside `report_scores`, per empty cell, per learner row (t130, t131) |
| **"Always have our authentic scores back"** | **DONE (round 84)** — `sc_score_assurance()` + 🛡 button: dry run, then copy the empty cells in; no column created, no mark overwritten (t132) |
| **The sheet must say why a mark is not printed** | **DONE (round 83)** — orange sentence with the period the missing marks carry + the audit button |
| **Workspace on "Updating…"** | **DONE (round 83)** — 748 MB → 62 MB; browser and npm store outside the tree; `tidy.py --check` fails on a heavy disk, a stray `node_modules` or any symlink |
| **The denominator on a partial record** | **OPEN — deliberately.** A learner with no mark in a column is printed against the full obtainable of the template. That is the school's current rule ("a missed assessment counts as zero"). Changing it changes **grades and positions**, so it needs its own tracing through `rankCohort` → `obtainable` → the position and average maths, and a switch the school sets per term. Half-doing it would silently re-grade a term. **Next round, first item.** |
| **`sc_report_card_visibility()` audits `report_scores` only** | **OPEN** — it should also report the legacy cells the sheet filled and the period-held marks. The evidence is already in `SCCardVisibility.local` + the engine's `diagnostics`; the RPC needs the same, and the schema is at 999,925 B of a 1,000,000 B paste cap, so the space has to be found first (see below). |

---

## 3. A constraint that now binds the next rounds

`database/complete-schema.sql` is **999,925 B** against Supabase's **1,000,000 B** single-paste cap:
**75 bytes of head-room**. Round 84's function had to be rewritten twice to fit (`sc_score_assurance`
was first cut at 8 KB over). Any further SQL work needs space made first — the honest options are

1. move the remaining long `create or replace function … $$` bodies whose comments the builder cannot
   strip into a second file **only if** the school is willing to paste twice (they are not: the
   one-paste promise is a standing rule), or
2. fold duplicated helpers (there are several `sc_normalize_name`-shaped wrappers) into one, which is
   a mechanical, testable change and is the plan for round 86.

Until then, new behaviour goes in the JavaScript layer (as this round's re-file did), which needs no
paste at all.

---

## 4. What the school should do, in order

1. **Paste `database/complete-schema.sql` once** if round 84's has not been pasted yet
   (999,925 B, md5 `c06b6e6ca06b8767771baeac0704795b`).
2. **Report Cards → ↪ Re-file marks filed under another class**, for each class. Read the plan, then
   move. Conflicts are listed and left alone.
3. **🛡 Score assurance**, per class, to bring the school's own `results` cells onto the columns.
4. **Load / Build.**
