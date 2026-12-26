# AUDIT — V14.2 (round 88)

### One template for the school · every recorded mark recovered · every push a destination

The school's ten points, and the one fault underneath all of them:

> *"Under 'Applies to' I see **JSS 2 (another class)**, **SSS 1 (another class)** … This
> should apply to all classes."*
>
> *"Some classes have one column, another class two, another three."*
>
> *"Only the assignments reflect in every class; C/A 2 and CBT exam do not — **except
> C/A 2 for SSS 3 and CBT exam for SSS 2**."*
>
> *"Only JSS 3's paper exam reflects; the paper exam and C/A 1 of other classes do not."*

**A COLUMN SAVED FOR ONE CLASS IS INVISIBLE TO EVERY OTHER CLASS.**

The administrator's panel has always been titled *"School-wide assessment columns (admin
only)"* — but its **+ Add column** button inserted `{ ...this.ctx }`, and `this.ctx`
carries the class **on screen**. Every heading the admin added while looking at a class
was stamped with that class and belonged to it alone. Everything the school reported
follows from that one line, mechanically:

| The school's report | What the line did |
|---|---|
| "JSS 2 (another class) … this should apply to all classes" (item 8) | the panel prints the column's own `class` — which is one class |
| "each class has a different set of columns" (item 6) | each class's template **is** whatever it happens to own |
| "only C/A 2 for SSS 3, CBT exam for SSS 2" (items 2, 3) | a push for any other class finds **no destination** and the server refuses it — correctly |
| "successful" popup, nothing on the card (item 2) | the batch verdict was `saved > 0`: one class landed, five were refused, the headline said success |
| "only JSS 3's paper exam" (items 1, 7, 9) | the stored marks of every other class had **no cell on their own sheet** |
| CBT EXAM / Paper Exam / C/A 2 / Attendance "no longer there" (item 5) | they were there — held by one class, and the panel of another class showed them as "another class" |

Nothing was ever deleted, and no mark was ever lost (item 9). Every mark the school
recorded is still in the database — filed under a heading that one class could see.

---

## What this round changes

### 1. `+ Add column` is school-wide (items 5, 6, 8)

It now inserts `class = ''` — one heading that serves every class, every subject, for the
period. The panel gained a plain-English count — *"**N** of **M** heading(s) apply to every
class… **K apply to ONE class only**"* — and the badge now reads *"JSS 2 — one class only ·
press 🌐"* instead of pretending to be a school-wide column.

### 2. 🌐 One template for every class (items 2, 3, 5, 6, 8) — `assets/js/column-repair.js`

A previewed, counted repair. For every heading of the period it makes **one school-wide
column**:

* a mark in a per-class copy is **moved into** the school-wide heading first;
* a cell that already exists in the school-wide heading is **never overwritten** — the
  duplicate is left exactly where it is and **named** in the report;
* a duplicate column is retired **only when nothing is left in it**;
* nothing is renamed, nothing is re-scored, and the ledger is counted before and after.

After one press every class resolves every heading to the same column, which is what makes
the pushes land for **every** class.

### 3. 🩺 Recover every recorded mark (items 1, 7, 9)

`results` is the table every mark that pre-dates the template lives in. The recovery reads
it whole, resolves each row to its learner (student id → admission number → folded name),
and writes each band into the school-wide heading for that band — `ca1 → C/A 1`, `ca3 →
CBT EXAM`, `exam → Paper Exam` — **only where the cell is empty**, with `source='recovered'`.
A typed mark, a pushed mark, or a mark recovered earlier is never replaced. Running it
twice recovers nothing (proved idempotent).

After it, the authentic paper exam and C/A 1 print for **every** class **through the
admin's own columns** — not through the safety net.

### 4. A push always has a destination (items 2, 3)

* `SCPush.columnFor({… create:true})` — the assignment/attendance/CBT push asks
  column-repair for the heading: the school-wide column, or **one** school-wide column
  created at the school's own maximum. Never another class's column, never one clone per
  class.
* The CBT push resolves (or creates) the heading **before** the server pipeline runs, and
  the modal names the destination of every exam in the batch.
* The batch verdict now speaks for the **whole** batch: *"⚠ NOT every exam went through —
  N exam(s) were refused while M row(s) from the others were saved."* A push can no longer
  say "successful" while five classes got nothing.

### 5. Every remaining capped read of the template (items 1, 6)

Six more reads still ordered by `position` (0 for nearly every column) or left **unpaged**
— where the server's `max-rows` silently truncates:

| Where | Was | Now |
|---|---|---|
| `report-engine.js` bulk-push modal | `.order('position').limit(2000)` | `_readPaged(… order:'id')` |
| `report-engine.js` report picker | **unpaged** `.order('position')` | `_readPaged` (whole template) |
| `result-processing.js` the class audit | `.order('position').limit(2000)` | `order('id').limit(200000)` (client auto-pages) |
| `cbt.html` full-edit exam | `.order('position').limit(2000)` | `order('id')`, whole |
| `assignments.html`, `digital_library.html`, `punctuality.html` | `.order('position').limit(500)` | `order('id')`, whole |

### 6. Nothing was removed (item 4)

Every `RC.*` the page calls is asserted to be **defined** (no dead button), and a fixed
inventory of every feature on the page — single card, class and subject broadsheet, print,
machine-column sweep, wrong-class repair, whole-school audit, 🛡 assurance, ↪ re-file,
🔎 proof, 🔧 one template, the scale editor, add/edit/delete a heading — is asserted
present in **both** page copies. The round adds two buttons and removes none; a
function-by-function diff against the shipped V14.1 page confirms it (`fns(before) −
fns(now) = ∅`). `drive-sync.js`'s internal `xhrUpload` is **kept** and now used as the
fallback upload for a proxy that refuses a resumable session.

### 7. The Google backup (item 10)

Two things made a big school's backup fail, and neither was Google's:

1. **The whole archive was one string in one request** — `JSON.stringify(env)` plus a
   hand-built multipart body meant the JSON existed three times in memory at once, and
   Google caps a simple upload at 5 MB. The archive is now serialised **in pieces** into a
   Blob (peak = the largest table) and uploaded through a **resumable session** — a dropped
   connection resumes where it stopped.
2. **A failed upload lost the backup.** It now says what Google said, in words (*session
   expired* / *permission refused* / *rate-limited* / *connection dropped* / *Google's own
   5xx*), keeps the archive, and offers **“⬇ Save this backup to this computer”** — a
   backup you can save is never a backup you have lost. The retention sweep no longer stops
   at the first refused delete.

---

## Proof — real PostgreSQL, real engine, real RPCs

```
t136  one school-wide template, every recorded mark recovered, every push a destination
      ROUND 88 OK — 25 passed, 0 failed
  six classes, each heading saved for one class, a CBT mark already pushed into SSS 2's
  column, and a `results` record for every learner and subject
  the plan finds every one-class heading and says the template is NOT uniform
  a push never writes into another class's column: it gets a school-wide one of its own
  the repair runs without error and NOT ONE MARK IS LOST (before == after)
  after the repair EVERY heading applies to EVERY class
  EVERY class resolves EVERY heading — assignment, C/A 2, CBT, attendance, paper — to
    the same school-wide column
  the preview finds the marks with no cell; the recovery writes every one of them;
    running it again recovers nothing
  EVERY learner of EVERY class prints his authentic C/A 1, CBT and paper exam
  every class prints the same headings (Attendance · Assignment · C/A 1 · C/A 2 · CBT EXAM
    · Paper Exam), and JSS 3 prints Paper Exam from its own column, not twice
  the CBT mark pushed into SSS 2's column still prints — nothing overwritten

t137  the repairs are on the page, every feature kept, and the Google backup survives
      ROUND 88 UI/BACKUP OK — 53 passed, 0 failed
  the piecewise archive parses back to exactly the envelope that was sealed, SHA-256 and all
  the resumable upload survives a dropped connection, a 429 and a 308, with real byte progress
  every failure names Google's reason and leaves a downloadable archive
  no dead button; every feature present in both page copies
```

Full gate: **gate #63**.

---

## What the school does, in this order

1. **Report Cards → 🌐 One template for every class** → *Make them school-wide*. Every
   class then carries the same headings, and every heading says *School-wide*.
2. **🩺 Recover every recorded mark** → *Recover them now*. The authentic paper exam and
   C/A 1 come back for every class, into the admin's own columns.
3. **↻ Load / Build** — then push the CBT / assignment / attendance scores again if you
   wish: each push now finds its destination for every class.
4. **Admin → Data → Back up now** — and if Drive refuses, press *Save this backup to this
   computer*.

**No schema paste is needed**: this round changes no database object (998,564 B, md5
`4177099c4f7349ad6246bb171843949e`). Every fix is in the page and the JavaScript that the
page runs.

---

## Still open, said plainly

1. **The denominator of a partial record** — a missed assessment still counts as zero.
   Changing it changes grades and positions, so it needs the rank/obtainable maths traced
   with the school. Next round.
2. **`sc_report_card_visibility()`** still audits `report_scores` only; it should also
   report the marks that live only in `results` (now recoverable in one press).
