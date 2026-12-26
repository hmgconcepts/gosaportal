# AUDIT — round 100 · “the GoSA zip showed the School Connect site”, and the hour

This round answers three questions the school asked more than once, and each one turned
out to be structural rather than cosmetic.

---

## 1. Item 1 — one archive per deployment, and nothing from another school in it

**What you saw.** You uploaded `gosaportal-v13.0.zip` to the GoSA repo, opened the site,
and got the School Connect product page.

**Why.** It was not a file from the wrong repository. Every client archive took its
`index.html` from the **vendor's marketing homepage**, so the first thing a parent, a head
teacher or an inspector saw at the school's own address was an advertisement for our
product, with the school's name only in the browser tab. Two more leaks sat underneath it:

* `assets/templates/pages/*.html` were copied into each archive **without rebranding**
  (only the ID-card template was rebranded). Those templates are what the report engine
  renders from at runtime — so a GoSA page could print "School Connect Demo School" from a
  template copy. That is exactly "one repo's file in another repo's zip".
* the demonstration college's archive carried test harnesses whose fixtures named
  *God of Seed Academy*, a school that is not its own.

**What changed.**

| | before | now |
|---|---|---|
| front door (`index.html`) | the School Connect product homepage | the school's own portal landing — its name, motto, one Sign-in button, the modules it actually uses |
| page templates | copied verbatim | rebranded with the same substitution as the page they mirror |
| workbench (`tools/`, root scripts) | copied verbatim | rebranded; `tmp-*.mjs`, logs and caches never shipped |
| the generator's own archive | the product homepage | the school landing as well (staged for the cut, then put back, so the workspace tree is untouched) |

**Proof — `t151-archive-separation.mjs`, 60 checks, 0 failures.** For each of the three
archives it opens `index.html` and `login.html` and asks whose they are, scans every page,
config, manifest and template for another school's name, checks the front door has a way to
sign in and no link to a page it does not ship, resolves every local link inside the
archive, and confirms the three front doors are three different pages:

```
gosaportal          God of Seed Academy — Portal
schoolconnect       School Connect Demo School — Portal
schoolconnectdemo   School Connect Demonstration College — Portal
```

---

## 2. Item 2 — the processes that took an hour

**The arithmetic.** Every repair on the report-card page read `report_scores` in full, in
windows of 1,000 rows, **waiting for each window before asking for the next**. Forty
thousand marks is forty sequential round trips; the publish gate reads the same table two
or three times per press (once to analyse, once to fix, once to verify). At a second or
two per request on a school's connection that is not a slow button — it is an hour.
Two more faults rode along: `select('*')` transferred every column of every row, and
`limit(50000)` silently **truncated** a bigger school, so an audit could analyse a school
that was not the school.

**What changed — `assets/js/data-plane.js` (`SCData`), the one way to read.**

* **four windows in flight** instead of one at a time;
* **a count first**, so it asks for exactly the pages that exist;
* **narrow selects** — the nine columns the page uses, not the whole row;
* **a run cache** — the same query twice in one run costs nothing the second time, and
  **every write forgets the table it wrote**, so a repair's own verify pass can never be
  answered from the picture taken before the write;
* **a per-page deadline with one retry**, and a sentence when a page will not answer
  ("`report_scores page 7 did not answer within 20 s`") instead of a spinner for ever;
* **progress on every read**, reported to whichever dialog or chip is on screen.

Wired into `SCCols.readAll`, `SCRepair.readAll`, `SCDesign.gather` (the shared reader
behind the publish gate, audit-everything, unwanted scores and readiness), the mark band on
the grid, and the report-card Load (which now starts a fresh epoch, so nothing is ever
answered from a previous Load).

**Proof — `t152-read-plane.mjs`, 13 checks, 0 failures**, against a fake server with 30 ms
of latency per request and 20,000 marks with two fat columns:

```
old reader  737 ms in 21 requests   (one window, wait, next window)
new reader  280 ms in 21 requests   (four windows at once)  → 2.6× faster
```

* every mark arrives, none twice, the same rows the old reader returned;
* 20,000 marks in **280 ms** on a 30 ms server;
* the same read again inside the run: **zero requests**;
* a write forgets the table, so the next read is fresh;
* only the nine asked-for columns travel (the two padding columns do not);
* the audit gather returns all 20,000 — no 50,000-row truncation.

---

## 3. Item 3 — “Show their columns here” that kept coming back

**Two faults in ten lines.**

*It read the whole table.* `select('*').limit(20000)` on every Load of every subject — the
most expensive thing the page did, before the grid could draw. It is now a cached, narrow,
parallel read.

*It asked the wrong question.* The band asked only “is this row drawn **right now**?”, not
“can it **ever** be drawn for this class?”. So every mark belonging to **another subject's**
heading counted as “outside” on this subject's sheet. Pressing ➕ then re-filed those marks
into *this* subject's heading — a real change to a colleague's marks — and the band came
back the moment another subject was opened, for ever.

**The rule now.** A mark is in the band only when the heading it sits in **cannot print for
this class at all**: the heading is gone, it belongs to another term or session, or it is
tied to another class. A mark in another subject's heading is **not** listed — it prints on
that subject's sheet — and the button will never touch it.

**And the proof is the rows themselves.** The old check counted rows still sitting in the
columns the band named; every row that moved had just *left* those columns, so the count was
zero whether the move worked or not. The moved rows are now read back **by their own id**
and each is checked against the same rule. The dialog says so:

> **Verified, mark by mark:** every mark this button moved is now in a heading this class
> prints — read back from the database by its own id, not from a list on the screen.
> Pressing Load / Build again will not bring the band back.

Every line of the band now carries its reason (“its heading is tied to JSS 3”, “its heading
belongs to another term or session”), so the admin sees why rather than a count.

---

## 4. Items 5–10, 13 — “always a progress report”

The dialogs already had stages and a clock; what they could not do was report **the read**,
because fourteen functions each had to remember to pass a callback. Now the dialog registers
itself with the read plane, and every table read — whoever started it — appears as:

```
· read 8,000 of 20,000 mark(s) from report_scores · 2.1 s
```

The in-page audit chip does the same. A run cannot be silent any more, and when it ends the
dialog releases the reporter.

---

## 5. Item 11 — the two Attendance columns

They are **one heading described two ways**, and the labels now say so on both pages:

* **“Automatic — the one Attendance heading the card reads (recommended; no column is ever
  created)”** — writes into the heading the card already reads for this class.
* **“· school template (every class)”** — the same heading, described by who reads it.
* **“· only JSS 2”** — a heading tied to one class, and the push says so if you aim it at
  another.

The explainer now spells out that neither choice adds a second heading, that each class's
marks stay their own rows, and that a genuine duplicate is merged by 🧽 Tidy the template or
🧹 Remove columns the system created — a mark is never deleted to do it.

---

## 6. What is not closed, stated plainly

* **Items 5–10, 13, 15 — “it fixes nothing and the same error returns.”** The read is now
  2.6× faster, cannot be answered from a stale copy, and every pass verifies itself against
  the database. What I still cannot prove from here is a repair against **your** data: the
  suites use the harness. If a figure returns after this build, the dialog now names the
  marks and the reason, and that sentence is what to send.
* **Item 14 — generating cards, broadsheets and scoresheets.** In the harness all 24 buttons
  answer (`t144`: 24 pressed · 0 threw · 0 silent · 0 never finished · 0 no report). On your
  site the cards were empty because, as round 99 found, **no mark had ever been written** —
  the database refuses `ON CONFLICT`. That is fixed in round 99's `safe-write.js`; deploy
  both, press 🗓 Push attendance scores, and the cards have figures to print.
* **Item 16 / 8 / 12 — sweeping every page.** Every suite that presses buttons
  (`t144`, `t140`, `t146`, `t143`, `t148`, `t145`, `t139`) is green after this round's edits;
  that is a sweep of behaviour, not a promise about every school's data.

---

## 7. Proof, this round

| Suite | Result |
|---|---|
| `t151` archive separation (**new**) | **60 / 0** |
| `t152` read plane (**new**) | **13 / 0** |
| `t150` writes, stops and merges | **22 / 0** |
| `t144` every button, measured | **24 pressed · 0 threw · 0 silent · 0 never finished · 0 no report** |
| `t146` every mark, every reason | **21 / 0** |
| `t145` stale token & returning band | **20 / 0** |
| `t143` every page opens | **2 / 0** |
| `t140` click every repair | **55 / 0** |
| `t139` round 90 one-column repair | **48 / 0** |
| `t148` connect the database | **24 / 0** |

**No database object was touched.** `database/complete-schema.sql` is unchanged from
round 86 — md5 `4177099c4f7349ad6246bb171843949e`, 998,564 B.
