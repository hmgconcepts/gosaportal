# AUDIT — V13.3 (round 78)

## "Virtually every authentic record for every subject for every class disappears"

**Your words:** *"When I fill every credential under the section (Build a report card) and
click on load/build, virtually every authentic or correct pre-existing record for every
subject for every class can no longer be seen. Do a full and deep analysis, auditing and
diagnosis so that we can always have our authentic scores or records safe. Ensure that on
the GOSA portal every authentic record is there. Identify and highlight the causes and fix
it. Ensure your approach is robust, all-inclusive, self-contained and seamless."*

**The short answer.** Nothing was deleted. Not one mark was lost from the database. Every
one of the records you could not see was sitting in `report_scores` (or in `results`) the
whole time — and it was **filtered out of the display** by seven comparisons that each
treated a *label* as a *test*. This document names all seven, shows the reproduction, and
records the fix and the proof.

**The one rule every fix obeys:** no authentic mark may become invisible because of how
something is spelled, when it was written, or which class-name variant the roster uses.
Where a mark genuinely cannot be attributed to a subject, it is **shown and counted** —
never deleted, never disguised as a subject.

---

## 1. How this was diagnosed (not guessed)

A forensic harness was built that loads the **real** `report-cards.html` in a real browser,
stubs only the database, and then does exactly what you do: choose a class, choose a
subject, press **Load/Build**, then render the class broadsheet, a learner's card and the
teacher's sheet.

The same four authentic marks — Ada 8 + 33, Bola 9 + 30 — were then stored in **fourteen
different shapes**, each one a situation that exists in a real school's database:

| # | Storage shape | Before the fix |
|---|---|---|
| 1 | baseline (everything tidy) | all four show |
| 2 | the Subjects page was never filled in | **grid empty (0 of 4)** |
| 3 | register says "Maths", the marks say "Mathematics" | **grid empty (0 of 4)** |
| 4 | the Subjects page maps no class to this subject | **card / broadsheet / teacher sheet: "no records"** |
| 5 | columns are per-subject rather than school-wide | all four show |
| 6 | columns carry the class instead of `*` | all four show |
| 7 | columns have a **blank** term and session | **card / sheet: "no records"** |
| 8 | columns belong to **another session** | **card / sheet: "no records"** |
| 9 | the **marks** have a blank term and session | **grid empty (0 of 4)** |
| 10 | marks stored with `subject = '*'` | **card / sheet: "no records"** |
| 11 | marks stored with a **blank** subject | **card / sheet: "no records"** |
| 12 | marks spelled `"MATHEMATICS "` | all four show |
| 13 | the page asks for `JSS 1A`, the roster says `JSS 1` | **broadsheet collapses, roster lost** |
| 14 | the marks live in the legacy `results` table only | **grid: 0 columns, 0 cells — history invisible** |

After the fix, **all fourteen shapes show all four marks** on the grid and on the sheets.
That is now enforced by two suites in the gate:

- `tools/verification/t126-nothing-disappears.mjs` — the engine, all fourteen shapes, 85
  assertions;
- `tools/verification/t127-reports-page-matrix.mjs` — the real page in a real browser, all
  fourteen shapes, 70 assertions (it presses Load/Build for you).

---

## 2. The seven causes, and what each one did

### Cause 1 — A blank period was treated as a *different* period

`report-engine.js` compared a column's `term`/`session` to the term on screen with
`SCTerm.periodEq`, which compares **text**. A column whose period was empty — every column
created before the period was enforced, every column a push created from another page,
every column imported from a spreadsheet — therefore failed the comparison. When those
were the only columns, `inPeriod` came back **empty**, `configured` became `false`, and the
sheet fell back to the legacy `results` table, which is empty. The card then printed
**"No result records found"** over a full term of marks.

**Fix:** a blank field is a **wildcard** (unknown, so it matches). A period that is present
and different is still honoured, and a real mismatch is still named. (`perOK` / `_fieldOk`
in `assets/js/report-engine.js`.)

### Cause 2 — A mark with a blank period was dropped by the grid

The Build-a-report-card grid ran its own period test on every fetched mark. A mark imported
or pushed without a term/session failed it and was never drawn — an empty cell over a mark
that exists.

**Fix:** a mark with a blank period belongs to its column and is drawn. (`renderGrid`,
`report-cards.html`.)

### Cause 3 — A subject spelling was treated as identity

Three places compared the subject with **byte equality after trimming**:

- the grid kept a mark only when its subject matched the subject on screen, so "Maths" on
  the register against "Mathematics" on the marks blanked every cell;
- `report-engine.js` narrowed the column list to `sameTxt(c.subject, ctx.subject)` and, when
  that matched nothing, returned an empty sheet;
- the subject dropdown was built only from the Subjects page, so a class the page had not
  mapped offered **nothing to load**.

**Fix (all three):**

- the grid matches **loosely** (normalised prefix), and a mark that still does not match is
  **drawn anyway with a † and the spelling it was filed under** — evidence is never hidden;
- the engine narrows loosely and, if nothing matches, uses the period's own columns and
  reports it rather than returning a blank sheet;
- the dropdown falls back to **the subjects that already carry saved marks for this class**,
  and says so. Nothing is invented: every entry in that list is a subject your school
  actually recorded a mark under.

### Cause 4 — A mark with no subject was dropped instead of carried

Round 77 correctly stopped inventing a subject called "Subject". It also **threw the row
away**, and the marks went with it: `subject = '*'`, a blank subject, or a heading that is
not a subject.

**Fix:** such a mark is attributed, in order, to (1) the subject of the **column** it sits
in; (2) otherwise it stays class-wide, and its **figure is printed at the foot of the
sheet**, learner by learner, with the column it was written into. It is also listed in the
audit with the one action that re-files it. The word "Subject" still never appears as a
subject.

### Cause 5 — A mapping that excludes everything emptied the sheet

When the Subjects page maps nothing to a class, the "this subject is not ticked for this
class" filter said *no* to **every** row. The class had a complete set of marks and every
sheet said "no records".

**Fix:** an exclusion is respected only when something survives it. If the mapping would
exclude every recorded subject, every subject is shown and the sheet says why. Nothing is
deleted either way; the audit still names the subjects your mapping excludes.

### Cause 6 — The roster compared class names for equality

`_rosterFor()` matched the class name **exactly**. A page asking for `JSS 1` against a
roster that spells it `JSS 1A` produced an **empty roster**, and an empty roster made the
class sheet bail out with "no sheet was produced" over marks that were present.

**Fix:** the base class answers for its arms and an arm answers for its base
(`JSS 1` ⇄ `JSS 1A` ⇄ `JSS 1 Blue`); a genuinely different class still never matches.

### Cause 7 — History with no columns had nowhere to be seen

A school that entered marks before report-card columns existed keeps them in `results`.
With no `assessment_columns` row the grid printed "Add at least one column" — and a term of
real results became invisible from the only page that shows marks.

**Fix:** the saved results are printed **read-only** from `results` with their figures, and
one sentence that says where they live and what to do next. Nothing is deleted when columns
are created later.

---

## 3. What you can now do on the page (self-contained, no SQL)

**Reports → Report Cards → 🔒 Prove nothing is missing** (next to "Why is this blank?")

One press, and it prints a receipt:

- **marks saved** for this class and period (from `report_scores`),
- **marks on this screen right now**,
- **marks not in a cell here — each with its reason, in words**, and the learner, the
  subject it was filed under, the column and the figure,
- **older saved results** shown read-only.

It changes nothing. It is a count, not a repair — the school's own words were *"prove it"*.

**And on every sheet**, a footnote appears whenever anything could not be printed:
*"N marks could not be printed on this sheet: … They are **kept**, not lost — Report Cards →
🧾 Audit everything lists every one and puts it back in a click."* A subjectless mark lists
its **figures** there, so the number is visible even when its subject is not known.

---

## 4. What was *not* done (deliberately)

- **No mark was deleted, moved or rewritten** to make a sheet look right. Every fix is a
  *read* rule.
- **No subject was invented.** A mark with no subject is counted and listed, never printed
  as a subject called "Subject".
- **No cross-learner arithmetic.** Cells are still keyed by the learner and the column; a
  mark is never printed under another learner's name.
- **No history revival.** A mark whose own term/session says another period is still not
  printed as this term's mark. Columns may be borrowed from another period (with a note);
  marks may not.

---

## 5. The tests that keep it closed

| Suite | What it proves |
|---|---|
| `t126-nothing-disappears.mjs` | 14 storage shapes × (class sheet, learner card, teacher sheet): all four marks printed, no "Subject" row invented, subjectless marks counted with their figures |
| `t127-reports-page-matrix.mjs` | the same 14 shapes through the **real page**: Load/Build, the grid's cells, the three sheets, no `*` in the subject list, legacy history printed |
| `t106-subject-identity.mjs` | one subject is one column; topics are never columns (unchanged, still green) |
| `t107-publish-gate.mjs` | a broken class is still refused (unchanged, still green) |
| `t119`, `t121`, `t124`, `t125` | outputs, audits, phantom sweep, every button wired (unchanged, still green) |

Both new suites are in `work/run-all-tests.sh`, so a repeat of any of these seven faults
fails the gate — the only definition of "fixed" this project accepts.

---

## 6. If a mark still does not appear

Four sentences, in order:

1. Press **🔒 Prove nothing is missing**. If the count says *"Every mark saved for this
   class and period is on this screen"*, nothing is missing and the figure is on a sheet.
2. If it lists marks, read the **Why** column: it names the subject it was filed under and
   whether its period is blank. Selecting that subject shows it.
3. If a mark is genuinely in the wrong subject, type the correct figure on this screen — the
   save replaces **that** row; nothing else is touched.
4. If a sheet still prints a footnote, that footnote is the list: **🧾 Audit everything**
   names each entry and offers the one action that re-files it.
