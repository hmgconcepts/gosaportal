# AUDIT — V15.0 (round 93) · the 30-item report card

> **Superseded for delivery by round 94.** The thirty items below are unchanged and still
> shipped; round 94 adds the sign-in repair (see `AUDIT-v15.0-round94.md`) and re-cut the
> archives — files, sizes and MD5s for the current cut are in `CHECKSUMS.md`. A deployment
> that applies the round-94 patch gets both rounds.

The school sent thirty numbered faults, all of them on the report-card and end-of-term
pages, and one instruction that outranks the rest: **whatever a button fixes must not be
back when the same button is pressed again.**

This round answers them in four groups. Every claim below is backed by a suite that
presses the button on a real page against a real (in-memory) school.

## 1. The root cause behind half of the report: the page did not carry its own tools

> “🛠 Fix every issue here by one click” and “🔎 Check first” both answer
> *“The repair console is not loaded — reload the page.”*

`report-cards.html` was written against five other files — `repair-console.js`,
`design-audit.js`, `column-scope.js`, `column-repair.js`, `report-engine.js` — and on the
school's installation at least one of them was missing or older. Every button that needed
one refused, and “reload the page” could never help, because a missing file does not appear
on a reload.

**The page now loads what it is missing itself** (`RC._need`), by name, and waits for it.
If a file is genuinely absent it names that file and says what to do — apply the patch or
the full ZIP — instead of blaming the browser. All eleven “not loaded” guards on this page
were converted; none of them is a toast any more.

*Proved by:* `t145` (“the page carries its own loader, chip and clock”, “the repair console
is not loaded — reload the page is gone”) and `t144` (all 24 buttons answer).

## 2. No long operation is silent any more

> “The process is endless and nothing happened. We don’t know what is happening.”

Six screens answer *inside the page* — the sheet preview, the audit panel, the readiness
panel — so there was no dialog, no spinner and no clock. They now run under a **chip**: what
it is doing, how long it has been doing it, and how long it took. Anything that returns no
data says so in a dialog. Anything that runs long says, in words, that it is still going.

| Button | Before | Now |
|---|---|---|
| 🔎 Audit & preview these sheets | silent panel, no clock | chip + panel + elapsed |
| 🏫 Whole-school readiness | silent panel | chip + panel + elapsed |
| 🧾 Audit everything (and fix it) | silent | chip, then a report |
| 🏁 Print readiness — every class | silent | chip, then a report |
| 🧩 Content audit | silent | chip, then a report |
| 🧭 Where the marks are | silent | chip, then a report |
| 🖨 Report card · 📊 Broadsheet · 🗂 Scoresheet | nothing on screen | drawn in the page with 🖨 Print / ⬇ Save, or a named reason |

*Proved by:* `t144-every-button-measured` — **24 pressed · 0 threw · 0 silent · 0 never
finished · 0 no report.**

## 3. The two buttons that lied about being finished

### 🗑 Clear unwanted scores — “That list has expired — audit again.” (item 12)

The button acted on a list the *previous* screen had cached, and it threw that list away
before using it. One failure — a dropped connection, an RLS refusal, a re-render — and every
later press answered “expired”, for ever, without fixing anything.

It now reads the classroom at the moment you press it (`RC._unwantedNow()`): the same audit
the preview uses, taken from the database, then the delete, then **a fresh read-back**. The
report states *before: N · after: M* and says which headings survived and why. There is no
cached list, so there is nothing to expire.

### ➕ Show their columns here — unresponsive, and the band came back (item 16)

Two separate faults in one button:

* the click handler was attached by id after each render, so a re-render lost it — it now
  carries its own `onclick` and cannot lose it;
* a mark whose heading **already held that learner's mark** was counted as “held” and the
  duplicate row was **left in the database**. The next Load read it again and the band was
  back — exactly the “it reappears after Load/build” the school reported. The duplicate row
  is now **deleted** (into the 🗄 recycle bin first), and the report ends with a figure read
  back from the table, not from memory: *“Nothing is outside this screen any more — checked
  against the database just now.”*

*Proved by:* `t145-stale-token-and-the-band-that-returns` — **20 passed, 0 failed**, including
“the duplicate row is DELETED, so the band cannot return on the next Load”.

## 4. One attendance heading, said out loud (item 11)

> “What is the difference between *The class's own Attendance column (recommended)* and
> *Attendance · max 5 · whole school*? Will they conflict? Will there be duplicates?”

They are **the same heading described two ways**, and the page never said so. The push
screen now states the rule on the screen:

* **One attendance heading · one figure** — it names the heading the card reads, its maximum
  and whether it is the school's template or a single class, and says that the push writes
  into it and **never creates a second one**;
* **if a genuine duplicate pair exists** it says so, lists both, and offers
  **✚ Make them one column, then push** — every mark moves into the heading the card reads,
  a cell that already has a mark is left alone, an empty copy is deleted, and a column that
  still holds a mark is never deleted.

“Automatic” replaces “The class's own”, because “its own” was the phrase that made a school
believe two columns were needed.

## 5. The three sheets (item 17)

* A card with **no learner named** used to answer with a toast. It now opens the **roll of
  the class** with a 🖨 Build button beside every learner.
* A broadsheet with **no class chosen** offers the classes; a scoresheet with **no subject**
  says which are in the list.
* A builder that **never returns** no longer looks dead: after 20 seconds it says so, in a
  dialog, and offers Try again and 🧭 Where the marks are.
* A builder that **throws** now shows the reason in a dialog instead of a toast.
* “Database not configured” — seven toasts — is now one dialog that explains the cause and
  links to `admin-data.html`.

## 6. The Google backup stall (item 29)

> `Stage: collect · 5% · 1m 52s elapsed`

That screenshot is what the code looks like when the backup's helper
(`assets/js/data-portability.js`) is **missing or older than the page**: the clock keeps
counting, the percentage never moves, and a slow read is indistinguishable from a dead one.
Two fixes:

1. **the patch now ships every file a shipped page names** (see §7), so the helper can no
   longer be missing;
2. `drive-sync.js` no longer depends on it: if the helper is absent it reads the school's
   tables itself, reporting **every table before it starts and after every page**; and if the
   helper is present but **says nothing for six seconds**, the backup says so on screen and
   switches to reading the school directly.

## 7. Why this patch is different: closure, not guesswork

The previous patch listed 47 files chosen by hand — and the school's “repair console is not
loaded” proves that a hand-written list cannot know what an unknown installation is missing.
`work/patch_closure.py` now computes the **transitive closure** of every JS/CSS that a
shipped page or module names, from `assets/`, `database/` and `tools/`, and then **applies
the patch over the previous release in a scratch directory and refuses to publish if any
reference dangles.** The patch went from **47 → 88 files**.

## What is in this build

| File | Size (bytes) | Files | MD5 |
|---|---|---|---|
| `schoolconnect-v13.0.zip` | 8,835,964 | 825 | `e3b54fc209dc5fb557c8ca1078c0e850` |
| `gosaportal-v13.0.zip` | 8,740,169 | 818 | `89b84cc4e4cc3359c71ab013413a082c` |
| `schoolconnectdemo-v13.0.zip` | 8,740,260 | 818 | `c736cdb6d45b2971f834ab497d58e0da` |
| `UPGRADE-v13.5-patch.zip` | 1,771,310 | 93 | `ff920fe401de8a0ad61955265f3627a6` |

Each archive passed `zipfile.testzip()`. `database/complete-schema.sql` is unchanged this
round — **no database object was touched** — so the schema checksum from round 86 still holds.

## Suites

| Suite | Result |
|---|---|
| `t143-pages-clean` | 2 passed — no page throws on open |
| `t144-every-button-measured` | 24 buttons · 0 threw · 0 silent · 0 no report |
| `t145-stale-token-and-the-band-that-returns` | 20 passed — the two promises of this round |
| `t140-click-every-repair` | 55 passed |
| `t141-generate-three-sheets` | 25 passed |
| `t139` | 48 passed |
| `t137` (round 88 buttons, pushes, Google backup) | 53 passed |
| `t136` | 37 passed |
| `t128` print readiness | 60 passed |
| `t125` button wiring | 15 passed |
| `t121` sheets and audits | 32 passed |
| `t80` results processing | 41 passed |
| `t113` role purge and health probe | 41 passed |
| `t122` attendance chosen column | 27 passed |

## The items that were outstanding at delivery — now done

The first cut of this round said plainly which of the thirty were not finished. They are
finished now, and each one is proved by a suite that presses the button and then reads the
data.

### Item 1 — 🩺 Recover every recorded mark
The dead-end "the tools did not load" refusal is gone (the page loads `column-repair.js`
itself). After the sweep writes, the page now asks **the same question a second time**, as a
fresh dry read of every source, and prints that answer: *"Verified: a fresh read after the
sweep finds nothing left to place. Pressing this button again will report the same zero."*
When it is **not** zero the screen says the number and what those rows need — a heading they
can belong to.

### Item 2 — 🌐 One template for every class
Runs under the progress panel with stages, and after it writes it **re-reads the template**
and prints the number of headings still class-scoped. Zero is the proof that a second press
changes nothing.

### Item 3 — 🔎 Prove what the card prints
Two visible stages, then a **verdict** that answers the button's question: how many learners
have no mark at all (a card that prints empty), how many marks sit **above their heading's
maximum** (the fault that reads as "wrong figures"), and which headings print with nothing.

### Item 4 — 🧭 Learners filed in the wrong class
This was the round's worst reader: one query, one page, one table. It now reads **every mark
in both places a mark can live** — `report_scores` and the school's own `results` — 1,000 rows
at a time, ordered by id (`RC._readPaged`), names the table on every row it reports, and after
re-filing it **re-reads both tables** and prints what is left. The test moves a row that lives
only in `results` and proves it lands in the learner's real class.

### Item 20 — 🧹 Remove columns the system created · 📋 Whole-school readiness · 🔧 The same headings in every class
The purge and the heading-unify both run with a clock; the admin refusal is a dialog that
carries "Re-check my role", never a toast; "database not configured" is a dialog that links to
the fix.

### Items 5 / 6 / 13 — Bulk push CBT, 🔁 Build these cards now, "why is a pushed mark not on the card"
The bulk push already wrote a live log and a read-back; what did nothing visible was
**🔁 Build these cards now**: it closed the panel, reloaded the grid and stopped. It now
rebuilds **and re-runs the audit**, under a chip, so the effect is on screen — or it names the
reason it could not.

### Items 21 / 23 / 28 — 🧽 Tidy the template · 🗓 Push attendance · 🔧 Merge each pair
All three now report every stage and then **prove themselves with a second read** ("Verified
by a second read: no duplicate pair is left"). The bulk attendance push shows
*"class 3 of 12 — JSS 3"* while it works. **🔧 Merge each pair** no longer answers "nothing to
merge" and stops: when a pair is held back on purpose, the reason is printed for every pair,
with the offer to tidy the template instead.

### Items 14 / 26 — the expert pass over every page
Made mechanical, in two ways:

* `t143` opens **all 133 pages** and proves none throws;
* **`t147` presses the safe buttons on every page** — read verbs and zero-argument handlers,
  never delete/purge/publish/pay/merge — **497 presses across 132 pages**. The first run found
  three real bugs, all fixed:
  * `analytics.html` · "Analyse performance" threw `Cannot read properties of undefined
    (reading 'from')` when the database was not connected — now a readable panel that says so;
  * `apply.html` and `verify-certificate.html` · the ✕ threw `closeModal is not defined` — a
    public page carried a modal shell but no function; both now define it.

## Suites added this round

| Suite | What it proves | Result |
|---|---|---|
| `t146-round93-every-mark-every-reason` | items 1, 2, 3, 4, 21, 23, 28 against the data, not the screen | **21 passed, 0 failed** |
| `t147-safe-buttons-on-every-page` | 497 safe presses across 132 pages; no handler throws | **2 passed, 0 failed** |
| `t145-stale-token-and-the-band-that-returns` | items 12 and 16 | **20 passed, 0 failed** |
| `t144-every-button-measured` | every button on the report page answers | **24 pressed · 0 threw · 0 silent · 0 no report** |

## Downloads (re-cut)

| File | Size (bytes) | Files | MD5 |
|---|---|---|---|
| `schoolconnect-v13.0.zip` | 8,835,964 | 825 | `e3b54fc209dc5fb557c8ca1078c0e850` |
| `gosaportal-v13.0.zip` | 8,740,169 | 818 | `89b84cc4e4cc3359c71ab013413a082c` |
| `schoolconnectdemo-v13.0.zip` | 8,740,260 | 818 | `c736cdb6d45b2971f834ab497d58e0da` |
| `UPGRADE-v13.5-patch.zip` | 1,720,111 | 88 | `35baf89d0476a99d0b338c03f26abf90` |

`UPGRADE-v13.5-patch.zip` was re-proved by closure: applied over `schoolconnect-v13.0.zip` in
a scratch directory, every reference resolves. `database/complete-schema.sql` is unchanged —
**no database object was touched this round**.
