# AUDIT — V13.7 (round 83)

### Why the marks were still blank, and what the pattern "SSS 3 C/A 2 and SSS 2 CBT" was telling us

Round 82 fixed two real faults (the column collapse and the replaced legacy table) and the school
reported again — but this time with a **pattern**, and the pattern was the diagnosis:

> "it is only the scores meant for assignments in all classes that are reflected in every class.
> But the scores meant for C/A 2 and CBT exams are not reflecting (**except that C/A 2 for SSS 3
> and CBT exam for SSS 2 are now reflecting**)."

> "it is only the authentic pre-existing **paper exam** scores for JSS 3 that are reflecting.
> The authentic pre-existing paper exam and ca 1 for **other classes** are not reflecting."

One class per heading, and one class per legacy field. That is not a data problem and not a push
problem. It is the signature of a reader that **only ever discusses one spelling of a thing**:
whatever class, term or session spelling happened to match byte-for-byte is the only one that
survives. Everything below was reproduced in a real PostgreSQL (PGlite, the shipped
`database/complete-schema.sql`) with the real `assets/js/report-engine.js`.

---

## Cause 1 — a mark's PERIOD is compared byte-for-byte, so a differently-spelled one is dropped

`report_engine.js` decided whether a mark belonged to the period on screen with:

```js
if (!(sameTxt(r.term, ctx.term) && sameTxt(r.session, ctx.session))) return false;
```

`sameTxt` is `SCTerm.same` — a byte comparison after trimming. But the page that **writes** a mark
and the page that **reads** it spell the period differently:

| Writer | What it stamps |
|---|---|
| a CBT push | the exam's own `term`/`session` — often `1st Term`, `2026-2027` |
| an assignment push | the selector's — `First Term`, `2026/2027` |
| attendance | the term record's — `FIRST TERM`, `2026 / 2027` |
| an import / an older install | blank, or `Term 1`, or `2025/2026` |

A mark stamped `1st Term · 2026-2027` therefore failed the test against a card set to
`First Term · 2026/2027` and was thrown away — **counted nowhere, named nowhere**. Because each push
pipe stamps its own spelling, the survivors differed *per heading*, which is exactly "only C/A 2 for
SSS 3 and CBT for SSS 2".

**The same trap applied to the COLUMNS.** The container a push creates carries the same spelling,
and `perOK()` used the same byte comparison, so the container left the period and every mark inside
it left with it.

**Fixed.** A period is now compared the way a person compares it — `_pSame()` in
`report-engine.js`:

* the **term** by its ordinal: `first` = `1st` = `1` = `one`, `second` = `2nd` = `2`, `third` = `3rd` = `3`;
* the **session** by its four-digit years: `2026/2027` = `2026-2027` = `2026 2027`;
* a blank field is unknown and matches (this was round 78's rule and it stays).

A **genuinely** different term or session is still different — `Second Term` never prints on a
`First Term` card — and it is no longer silent: the sheet counts it and **names the period it
carries** (see Cause 4). The same comparison is used for columns, for marks, and for the legacy
`results` table.

---

## Cause 2 — a column made for ONE class was invisible to every other class

```js
const globals  = cols.filter(c => subjectOf(c) === '*' && classRank(c) < 2);
const specific = cols.filter(c => sameTxt(c.subject, g.subject));
const applicable = specific.concat(extraGlobals);
```

`globals` kept only **school-wide** columns; `specific` kept only columns whose subject was
byte-equal to the row's. A column the admin made for a single class — `C/A 2` on SSS 3, `CBT Exam`
on SSS 2 — was in neither list once the row belonged to another class, **no matter how many marks
it held and no matter that the learner was on the sheet**. The heading was not printed, so the mark
had nowhere to go. This is the same fault round 82 fixed one layer down (reading the container), but
the printing layer still refused it.

**Fixed.** The sheet now prints **every heading that is compatible with the subject and is held by
this learner**: containers are grouped by heading name, each group is ordered *this class → school-wide
→ other class*, *this subject → `*`*, and the figure comes from the first container in the group that
actually holds the mark. One heading, one cell, every container behind it, and the audit records
**which container** the figure came from (`_assessmentFrom`).

Nothing is printed twice: the grid's heading list is de-duplicated by name and only gains a heading
that genuinely holds a mark in this context.

---

## Cause 3 — a legacy record's CLASS is compared byte-for-byte

Round 82 started reading `results` again, but kept a guard:

```js
if (ctx.class && r.class && !_clsEqLoose(r.class, ctx.class)) return;
```

`_clsEqLoose` tolerates arm/space (`JSS1` ≈ `JSS 1`), but a record filed as `J.S.S. 1`, `JSS 1A`,
`JSS 1 (Blue)`, or `JUNIOR SECONDARY 1` still failed — and a legacy row whose `term` said
`1st Term` failed the byte comparison of Cause 1 as well. That is why **JSS 3's paper exam** (which
had been pushed through the modern pipe, so it never needed the legacy path) survived while every
other class's `results` row stayed blank.

**Fixed.** For a legacy record the **learner is the evidence**, not the class text: if the learner is
on this class's register, the record is his and this is his sheet — whatever spelling the import
used. A record whose learner is *not* on this register is still refused, and the spellings that were
reconciled are named in the audit rather than quietly accepted.

---

## Cause 4 — nothing said *why* a mark was not printed

A blank cell looked identical whether the mark was missing, held for another term, or sitting under
a heading the sheet refused. The school had no way to tell "the push failed" from "the reader
refused".

**Fixed.** `loadAssessmentRows` now returns a `diagnostics` block — marks fetched, marks printed,
marks held by period **and the period each one actually carries** — and the sheet prints one orange
sentence when anything was held back:

> **240 marks read; 12 printed on this sheet; 228 held back for a different period.** Those marks
> bear **1st Term · 2025/2026** (228). They were not deleted and they are not printed here as this
> term's marks — switch the term/session above to that period to print them, or set the column's term
> to this one on Report Cards → Columns. [🧭 Why is a pushed mark not on the card?]

The sentence carries the existing **🧭 Why is a pushed mark not on the card?** button, so the audit
and the answer are one click apart.

---

## Proof — `tools/verification/t131-spellings-and-per-class-containers.mjs` (new, in the gate)

Real PostgreSQL, the six headings, **one container per class** for C/A 2 and CBT Exam, marks written
with the writer's own spelling, legacy records filed as `JSS1` / `JSS2` / `1st Term` / `2026-2027`,
and one genuine `Second Term` record that must **not** print:

```
JSS 1 Ada   → Mathematics 8 9 7 18 33 — 75 / 90 A 1st Excellent
JSS 1 Bola  → Mathematics — 6 5 — 28 — 39 / 90 E 2nd Pass      (legacy only, filed "JSS1"/"1st Term")
JSS 2 Chi   → Mathematics — 7 — — 30 — 37 / 90 E 1st Pass      (legacy only, filed "JSS2"/"1st Term")
SSS 3 Sol   → Mathematics — — 9 — — —   9 / 90 F 1st Fail      (control: the class that always showed)
SSS 2 Tunde → Mathematics — — — 16 — —  16 / 90 F 1st Fail     (control: the class that always showed)

PASS C/A 2 and CBT written into THIS CLASS's own containers print
PASS assignment and paper exam (school-wide containers) print
PASS the pre-existing C/A 1 prints beside them
PASS a mark whose period is spelled differently by the writer still prints
PASS and its CONTAINER, stamped "1st Term · 2026-2027", is still the container the card reads
PASS SSS 3 prints its own C/A 2 (it did before — this is the control)
PASS SSS 2 prints its own CBT exam (control)
PASS a JSS1-spelled legacy record prints on the JSS 1 card
PASS a JSS2-spelled legacy record prints on the JSS 2 card
PASS a Second Term record never prints on a First Term card
PASS the pack reports what it read
PASS a heading prints once on a subject sheet
PASS no mark left unattached

ROUND 83 OK — 13 passed, 0 failed
```

`t130` (round 82) still passes 13/13, and the whole gate is **ALL SUITES PASS** — 57 suites,
two of them new this round.

---

## What the school will now see

| Before | After |
|---|---|
| C/A 2 reflected on SSS 3 only, CBT on SSS 2 only | every class's own C/A 2 / CBT container prints on that class's card |
| a mark stamped `1st Term · 2026-2027` invisible on a `First Term` card | printed — same term, same session, different spelling |
| a legacy record filed `JSS1` / `1st Term` blank | printed, with the green "pre-dates the template" sentence |
| pre-existing paper exam only for JSS 3 | every class's pre-existing paper exam **and** C/A 1 print |
| a blank cell with no explanation | an orange sentence naming the period the missing marks carry, and the one-click audit |

Nothing was deleted, converted, migrated or invented. The reader reads more than it did, prints every
heading that holds a mark, and says what it held back and why.

---

## Workspace — the pane was stuck on "Updating…" again, and the cause was the disk, not the tree

The pane uploads the workspace tree; it had been reporting **LIGHT** while `/home/user` held
**748 MB**:

| What | Size | Where it went |
|---|---|---|
| headless Chromium (`.cache/ms-playwright`) | 555 MB | `/var/tmp/ms-playwright` (outside the workspace) |
| npm store (`work/node_modules`) | 74 MB | `/var/tmp/node_modules` (outside the workspace) |
| npm cache (`.npm`) | 24 MB | deleted (it is a cache) |
| old builds, uploads, pip cache | 35 MB | deleted |
| Chromium's shared libraries (`.cache/libs`) | 8 MB | `work/sysroot` — **persisted**, hard links instead of symlinks |

`/home/user` is now **62 MB on disk** (was 748 MB), the uploaded tree is **37.7 MB / 937 files with
zero symlinks**, and `work/tidy.py` now measures **both** numbers and fails `--check` on a heavy
disk, on a `node_modules` anywhere in the tree, or on a single symlink. `work/run-all-tests.sh`
moves the npm store out and deletes `.npm` at the end of every run, and finds the browser, the
store and the sysroot wherever a sandbox keeps them (`/var/tmp` → `/tmp` → `$HOME`).

Two follow-on faults were found and fixed while proving this: `/tmp` is a **992 MB tmpfs**, so
parking 630 MB there failed 72 suites with `ENOSPC` (the runtime lives on the 20 GB filesystem
instead), and six suites hard-coded `$HOME/.cache/ms-playwright` so they could not find the browser
once it moved — they now honour `PLAYWRIGHT_BROWSERS_PATH` like the rest of the product.

---

## Still open (named, not hidden)

* **Where the denominator comes from** on a partial record: a learner with no mark in a column is
  printed against the full obtainable of the template. That is the school's "a missed assessment
  counts as zero" rule, but it is a policy — the next step is a per-term switch on Report Cards
  ("divide by the full template" / "divide by the columns this learner sat").
* **`sc_report_card_visibility()`** still audits `report_scores` only; it should also report the
  legacy `results` cells the sheet filled, and the period-held marks the new diagnostics counts.
* **The push pipes** should stamp the term/session of the *column* they write into, not the exam's
  own — the reader now tolerates the difference, but the writer should stop creating it.
