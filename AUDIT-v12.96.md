# Round 71 · V12.96 — the school's own headings, and nothing else

This round answered 20 complaints. Most of them turned out to be **one** defect wearing
different clothes, so the fix is one rule enforced at three levels (database, engine,
screens) rather than twenty patches.

> **The rule.** A report card shows the headings the school designed, in the order a
> Nigerian card prints them, for **every** subject row, and it prints a dash where a mark
> is absent. Software never invents a heading, never invents a maximum, and never aims a
> push at a heading the school did not design. If the school designed nothing, the push
> **refuses by name** — it does not create anything.

---

## 1. What was actually wrong (evidence, not theory)

| # | Complaint | Root cause found |
|---|---|---|
| 12, 13, 18 | JSS sheets print `SENIOR CRS`, `SENIOR ENGLISH LANGUAGE`; SSS sheets print `JUNIOR MATHEMATICS` | **A temporal-dead-zone bug inside a `try{}catch{}`.** `renderClass` called `SCSubjects.forClass(…,{class:klassName})` about 25 lines *above* `const klassName = …`. The identifier threw, the catch swallowed it, `_offer` stayed `null`, and `_mayOffer()` answered "everything is offered" for every subject. The filter was never running at all. |
| same | — | A second, independent cause: the Subjects page stores **level in the name** (`SENIOR CRS`, `JUNIOR MATHEMATICS`, `BASIC SCIENCE`), while its `level` column is blank. `levelOfSubject()` treated blank as "offered everywhere". It now reads the name when the column is empty. |
| 15, 16, 17 | Columns differ per subject; `Paper Exam` missing; `CBT / Online Exam` present; attendance column over its own maximum | The card was laid out from **each row's own** `_assessmentCells`, so two subjects could print two different layouts. Attendance pushed the raw **register days** (e.g. `15`) into a 5- or 65-mark column, and a hard-coded `ATTENDANCE (sessions)` pseudo-column was printed beside the real one. |
| 2, 10, 20 | 🧹 "Remove columns the system created" does nothing, no pop-up | It only recognised the old dotted `NAME.CODE(10)` shape. The heading the school actually sees — `CBT / Online Exam` — was not "machine made", so the plan came back empty and the empty plan produced only a toast. A dead button that reported success. |
| 19 | Height/weight "Save and read back" unresponsive | Any throw before the first toast (no context because the sheet had been opened from another tab, empty roster, RPC absent from an older schema) left the handler silently rejected. |
| 5, 8, 9 | Attendance push had no real choice of destination, and scored nothing sensible | The column picker listed headings the software had made; the figure was days-not-sessions; there was no "how many days did the school open" concept at all. |
| 6, 7 | Assignment/CBT push could pick a heading by typing a number into a prompt | `pushToChosen` was a numbered `prompt()` over every row of `assessment_columns`, including invented ones, with no maximum shown. |

## 2. What now exists

### Database (`database/schema/03-security.sql`)

| Function | What it guarantees |
|---|---|
| `sc_role_of(name)` | One role table, mirroring `report-canon.js` exactly: a heading reads as `attendance · assignment · ca1 · ca2 · cbt · exam`, or `''` for an ordinary subject column (`CREATIVE ARTS` is not a role). |
| `sc_heading_is_invented(name, source)` | Recognises `CBT / Online Exam`, `TOTAL / ACTIVE MAX`, `ATTENDANCE (sessions)`, `NAME.CODE(10)`, `<role> · CODE`, and any row whose `source` says auto/system. Never flags a design. |
| `sc_canon_column(class, term, session, role)` | The admin's heading for that role — **`NULL` when the school designed none**. This is the refusal primitive: every push calls it and stops when it answers `NULL`. |
| `sc_purge_machine_columns(dry_run)` | One click. Moves each invented heading's marks into the admin heading for the same role, deletes only what it has emptied, **keeps and names** any heading with no counterpart, and reports `deleted_columns · moved_marks · kept_headings` per heading. Dry by default. |
| `sc_attendance_push(class, term, session, opening_days, overwrite, dry_run)` | Sessions = `opening_days × 2`; score = present-or-late ÷ chances × **the attendance column's own maximum**, to 1 dp; one row per learner *or* a named skip reason; update-then-insert (the `report_scores` unique key is an expression index, so `on conflict (columns)` cannot name it); returns `missing_attendance_column` instead of creating one. |

`sc_cbt_default_destination()` — a role-free "just find something" helper — was **deleted**.
It was the mechanism by which `CBT / Online Exam` was invented. `exec_cbt_push` and
`push_one_cbt` now resolve by role and refuse with `no_report_column`.

### Engine (`assets/js/report-canon.js`, wired into `report-engine.js`)

`SCCanon` is the single source of truth for the client: `roleOf`, `roleLabel`,
`roleForPurpose`, `inventedName`, `machineMade`, `layout` (one heading per role, canonical
order, then any other design, with machine headings named in `dropped`), `layoutMax`,
`resolve` (a column or `null`), `attendanceFigures`, `attendanceScore`.

`renderStudent` now takes its layout from `data.canon`, so **every subject row carries the
same headings and the same maxima**, a missing mark prints `—`, `applyCanonTotals()`
recomputes each row's total on that shared denominator (which is what makes ranking
honest), and the hard-coded `ATTENDANCE (sessions)` column is suppressed whenever the
school has an attendance heading.

### Screens

* **Report cards** — 🧹 now calls `sc_purge_machine_columns`, shows the plan before it acts,
  and always answers: succeeded, refused, "nothing to remove", or the exact reason the
  check could not run. 🛠 *Fix all safe issues* now runs three steps and reports each with
  its own numbers: re-file and de-duplicate → clear invented columns → rebuild the
  published sheets.
* **Attendance** — the push destination is a drop-down of the school's own headings,
  attendance first and each labelled with its role and maximum, with invented headings not
  offered at all. New *opening days* concept drives the 180-chance model.
* **Assignments** — *push into a chosen column* is a proper modal drop-down (role, maximum,
  class, term) with the Assignment heading preselected.
* **CBT** — the bulk modal's destination is built from `SCCanon.layout(assessment_columns)`:
  one option per designed heading, labelled with role and max. The auto-create checkbox and
  max-mark input are gone, replaced by a green "no column will ever be created" notice; a
  preview row is only pre-checked when a heading resolves, and the missing-heading text says
  the push is refused.

## 3. Proof

`tools/test-v12-96-canon.mjs` — **83 assertions, all passing**, in the real schema:

```
1. sc_role_of() reads a heading the way a school writes it        22 assertions
2. sc_heading_is_invented() separates a design from a machine     15
3. sc_canon_column() finds the admin heading — and refuses        7
4/5. purge: dry first, move-and-delete, keep orphans, no dangles  14
6. attendance push: 4 of 180 chances → 0.1 of 5, refuses without a column  10
7. report-canon.js: one layout, role-first cells, dashes, 90 days 14
```

Two defects were found **by that test, in code written minutes earlier** — worth recording
because they are the same class of bug this codebase keeps producing:

1. `\b` in the SQL role table silently matches nothing. PostgreSQL ARE uses `\y` for a word
   boundary; `\b` is not it. So `ATTENDANCE (sessions)` had no role and the purge wanted to
   keep it. Fixed (`\y`), and the test now pins the multi-word headings.
2. `update public.report_scores rs set score = score` is ambiguous inside a plpgsql body:
   the column and the variable share a name. The local is now `v_score`; the column keeps
   its name; the JSON key the screen reads is still `score`.

## 4. What this round did **not** finish

Honest list — updated at V12.97 (see the section at the end for what has since closed):

* **Item 1 / 3 / 4 (expert audit of every sheet)** — closed for the report card, the class
  broadsheet and the subject broadsheet, which are now audited by
  `t104-push-then-print.mjs` (36 assertions) on every gate run. A written per-class review
  of a live school's own data is still a human task, not a test.
* **Item 11 (SSS offered-subject rules)** — **closed** in V12.97: the offered list is read
  from the Subjects page, so an offered subject the learner missed prints with dashes.
* **Item 14 (end-of-term result processing)** — **closed** in V12.97: `RR.planFixes()` shows
  exactly what each repair would touch before anything runs.
* **Item 5/6 UI surfacing** — closed: attendance and assignment drop-downs, the rewritten CBT
  bulk modal, and the single CBT push, which prints *"Destination column: … · max N"* in its
  preview and refuses by name when the school designed no heading.

## 5. Deploying this round

1. Paste `database/complete-schema.sql` into Supabase → SQL editor → Run.
   (999,988 B · md5 `67bc76215a467a43b473cc04a7827441`, identical in all three repos.)
   Installing it twice changes nothing — that is a gate.
2. Hard-reload every open tab (Ctrl+Shift+R) — `report-canon.js` is a new file.
3. Admin screens, in this order: 🧹 (remove invented columns) → 🛠 (safe repairs) →
   🗓 (attendance push with opening days) → 🔒 (publish gate) → 🔎 (audit) → 🏫 (readiness).

---

# V12.97 — the broadsheets audited the way the card was

The same audit that found the card's defects (section 1) was then run over the **class
broadsheet** and the **subject broadsheet**, which had never been checked at all. Both had
the identical disease, plus three defects of their own.

## What the audit found

| Sheet | Defect | Consequence |
|---|---|---|
| Class broadsheet | Each subject cell was a **percentage** while the TOTAL beside it was the **sum of the raw marks**, under a hard-coded caption *"Max obtainable per subject: 100"* | A reader who added the row got a different number from the TOTAL in the same row. On a school whose design totals 80, every learner was measured against 100. |
| Class broadsheet | The **attendance column was missing entirely** | A parent could not see the register figure on the ranking document at all (item 4). |
| Class broadsheet | The legend — the paragraph that explains what each column means, which subjects were left out and why — **was never rendered** | The source read `... '</p>' + _legend` **inside** a template literal, so `+ _legend` was printed as literal text and the explanatory block was dead code. Every sheet was published without it. |
| Subject broadsheet | Laid itself out with `assessmentLayout(sorted)` — **each row's own cells** | Two learners whose marks arrived from different pushes printed two different column sets under one header. |
| Subject broadsheet | The de-duplication fold merged only the five legacy fields | A mark that lived only in a designed heading (a real *C/A 2*, a *Paper Exam*) was **dropped** from the folded row and printed as a dash, on a sheet the school could see was wrong. |
| Subject broadsheet | Totals were recomputed from the legacy fields, not the design | A designed heading was invisible in the total. |
| Attendance push (`sc_push_attendance_per_subject`) | An unreachable branch still promised `'Attendance (new)'`, `'will_create': true` | Dead code, but it told any auditor reading the function that the software creates columns. It cannot and it must not. |

## What now holds

* **Every row adds up.** The cells are the marks the school awarded; TOTAL is those marks
  added; AVG % is TOTAL ÷ (subjects × the design's maximum) — one denominator for every row,
  which is what makes a ranking document fair. The caption states the design explicitly:
  *"Every subject is out of 80 (the school's own design: Attendance 5 + Assignment 5 + C/A 1
  10 + CBT EXAM 20 + Paper Exam 40)"*.
* **The legend renders**, and says in words what a cell is, what the dash means, which
  subjects were left out and why, and who signed the sheet.
* **The attendance column is on the class broadsheet** when the school designed one, capped
  by its own maximum.
* **The subject sheet uses the school's design** — one header, the same headings and maxima
  for every learner, dashes where nothing was recorded, and the fold keeps designed cells.
* **A subject that was taught and missed now appears.** The offered list is read from the
  Subjects page (the registry), not from the marks: a learner who was absent for a subject
  the class sat prints that subject with dashes, while a subject registered for the whole
  school but never taught in this class stays off.
* **A safe repair says what it will touch before it touches it.** `RR.planFixes()` counts the
  work read-only — marks filed under the wrong class (with examples), duplicate headings for
  one subject, invented headings and where their marks would go — and the 🛠 button becomes
  *"Repair these N item(s)"*. The invented-column step of the repair now **performs** the
  purge instead of pointing at another page, which is why the gate kept reporting it.

## Proof

`tools/verification/t104-push-then-print.mjs` — **36 assertions, 0 failed** — now renders the
real class broadsheet, the real subject broadsheet and the real report card from a database
written by the real RPCs, and asserts: the row adds up; AVG % uses the shared denominator;
no attendance figure exceeds its column; every rostered learner is on the sheet; the design's
headings are printed and no machine heading is; a missing mark prints as a dash; and a senior
card carries the senior + general subjects while never carrying a junior one, including the
subject the learner missed.

---

# V12.97 — the closing pass: every open item, and the gate that hid one

This pass closed the items the previous sections listed as open, and then found that the gate
itself had been lying. Both are recorded here.

## 1. The gate could print `FINAL_EXIT=0` over a failing suite

`work/run-all-tests.sh` reported through a `FAILED` array and exited on its length, but the
seventeen suites in the `t95 … t111` block (plus `audit-handlers.mjs`) counted their failures
into a shell variable (`fail`) that no later line read. A red suite therefore changed nothing:
the run reached the end, printed **ALL SUITES PASS**, and exited 0.

It was not theoretical. In the first gate of this pass `t106` failed four assertions —

```
FAIL Attendance is printed on the subject sheet
FAIL Assignment is printed on the subject sheet
FAIL C/A 1 is printed on the subject sheet
FAIL Paper Exam is printed on the subject sheet
SUBJECT IDENTITY FAILED: 13 passed, 4 failed
```

— and the run still ended `FINAL_EXIT=0`. Those seventeen suites now go through the same
reporting helper as every other suite, so a failing suite names itself and fails the gate.

The `t106` failure was real, and the engine was not at fault: the harness loaded
`report-engine.js` alone, without `report-canon.js`, so `SCCanon` was absent, the school's
design was invisible and the sheet fell back to the five legacy headings. Every page loads the
canon first; the harness now does too (17/0).

## 2. What the closing pass changed

| # | Item | Before | Now | Proof |
|---|---|---|---|---|
| 5 | attendance — the admin heading must carry a **score** | `attendance.html` pushed through `sc_push_attendance_to_reports` and `sc_push_attendance_per_subject` and named no heading | the page also calls **`sc_attendance_push`**, which resolves the admin heading by **role**, scales the percentage onto that heading's own maximum, creates no column and refuses by name when the school designed none. The confirmation prints *“The score lands in the admin heading “Attendance” (max 5)”* with sample learner marks, or says plainly there is no heading to carry the score while the published figure is still saved. The legacy per-subject pass runs **after** it, for subjects with an attendance column of their own | t112 §1–§5 (44 assertions) |
| 7 | a single CBT push must name the heading on the **non-preview** path | that path reported only `N row(s) saved` | `pushCBTToResults` returns `{column, maxMark, written}` on both paths, prints the heading by name, records it in `_lastCBTPush`, and the CBT page prints what the push actually used — and never claims a push that was refused or only previewed | t112 §7 |
| 11 | a senior card must carry a taught-but-missed subject | the offered list was read from the marks | read from the Subjects registry (cached in `_subjectRegistry`), gated by class evidence: the subject prints with dashes | t104 §7 (36 assertions) |
| 12 / 13 / 18 | level, department and class mapping had no UI | `subjects.html` was a bare CRUD list | a **“🧭 Who studies what”** panel reads `level`, `department` and `classes` back, counts the blanks (*“3 subjects with no level — offered to every level”*), lists every subject with `✏️ Fix`, and states **class by class** what that class's sheet will print, using `subject-scope.js` itself | t112 §6 |
| 14 | the safe repair must say what it will touch | it ran blind | `RR.planFixes()` counts the work read-only — wrong-class marks with examples, duplicate headings, invented headings and where their marks would go — and the 🛠 button becomes *“Repair these N item(s)”* | `report-cards.html`, `result-readiness.js` |
| 19 / 20 | the 🧹 pop-up and the 🏫 sheet were proved only as pure functions | node fixtures, no browser, no role | **t113** drives the real page in Chromium: the plan names every invented heading, its marks and the admin heading they move to, and offers the delete only when something can move; a refused call names the fix and never says “nothing to remove”; a teacher, a parent and a student press 🧹 and the server is never asked, no pop-up opens, the refusal is said in words; the readiness sheet renders its verdict and its four buckets | **t113 — 35 assertions, 0 failed** |
| — | `sc_push_attendance_per_subject` still carried an unreachable `'Attendance (new)' / 'will_create: true'` branch | dead code that told any auditor the software creates columns | deleted; `complete-schema.sql` **999,871 B · md5 `61c63071aa269fcc6cf62556138ec097`, object-identical, installs twice unchanged** | `verify-complete-schema.mjs` ALL PASS, `test-v12-96-canon` 83/0 |

## 3. The suite, at the close of the pass

`bash work/run-all-tests.sh` → **156 suite runs, all PASS, `FINAL_EXIT=0`** (`/tmp/suite22.log`).
Two of them are new: `t112` (44) and `t113` (35). Thirty suites call the real report engine, the
real schema or a real Chromium; the rest are audits over the shipped source.

## 4. Where this leaves the twenty items

Every item on the list now has an executable proof, and the proofs run on every gate:

* `t104` (36) — what is pushed is what is printed: class sheet, subject sheet, senior card.
* `t106` (17) — one subject is one column, on the school's own design.
* `t112` (44) — the admin heading carries a **score**, and the Subjects page shows who studies what.
* `t113` (35) — the roles are enforced where the school presses the buttons.

The one thing no sandbox can prove is a live Supabase project reading a real school's marks.
`t113` proves the page, the roles and the renders against the shipped source; the last mile —
paste, hard-reload, 🧹 → 🛠 → 🗓 → 🔒 → 🔎 → 🏫 — is still a human act on the real database.
