# School Connect V12.92 — the push proves itself

Round 38. The school reported the same thing in several forms, and every one of
them turned out to be a **different** fault on the same road:

> "Bulk push CBT scores … ❌ Bulk push not committed — This is a prep
> (rehearsal) assessment and may never be written to a report card."
>
> "It says successful. The report card still shows the old marks."
>
> "A tutor pushed his own paper and a new column appeared."
>
> "Attendance must land in the attendance column of every subject."
>
> "Days with no attendance are not listed anywhere."

Each one was reproduced against the shipped schema **before** it was fixed
(`tools/verification/t87-push-reaches-the-card.mjs`, 15 checks), so the fixes
below are proved, not declared.

---

## 1. The rehearsal dialog — the guard was reading the wrong thing

`sc_report_guard_prep` (and the trigger behind it) refused a mark because the
**destination column** carried `cbt_assessment_type = 'prep'`. That label is a
leftover from the first rehearsal that ever created the column — and it stayed
there for the life of the term. From then on the column silently rejected
**every** mark written into it, including a real exam's, which aborted the whole
batch with the dialog in the screenshot.

The guard now reads the **source of the mark**: `cbt:<exam id>` is resolved to
that exam's purpose. A rehearsal is still refused (exactly as before, with a
message a tutor can act on); a real paper is not. A column that a rehearsal once
created is also **healed in place** (`healed_columns`), so the label cannot
mislead the next operator either.

## 2. "Success" that nobody could check

Every writer now **reads its own rows back inside the same transaction** and
returns `verified` beside `saved`. When the two disagree the function says so
instead of returning `ok: true`:

```json
{ "ok": true, "saved": 1, "verified": 1, "created_columns": 1, "healed_columns": 0,
  "sheet": { "ok": true, "rebuilt": 1, "with_scores": 1, "ranked": 1 } }
```

## 3. The report card's own sheet was never published

The printed page reads the **published snapshot** (`report_cards`). The push only
wrote the ledger (`report_scores`). The browser was supposed to publish
afterwards, but it called `sc_reports_recompute`, which only **repairs** sheets
that already exist — it never creates the first row — and every failure was
swallowed by `catch (_) {}`. That is precisely "it says success and the card
shows the old marks".

`sc_report_publish(class, term, session)` is now called **by the server, inside
the write**: it generates one sheet row per learner from the ledger, repairs it,
and re-ranks it. The browser calls it too (and falls back to the old RPC on an
older database), so a push that lands a mark lands the printed figure with it.

## 4. An assignment push could not replace an existing mark

`sc_save_report_score` looked for the row it was about to replace with
`term = 'First Term'`. A row stored as `first term` was invisible to that search,
so the INSERT hit the period-normalised unique index and the OLD mark stayed on
the card. Worse, a tutor was refused permission to replace a mark another teacher
had typed, and the page still said "pushed".

The period is now matched **normalised**. A push replaces a push; a mark typed by
hand is still protected from a colleague (an administrator may replace anything),
and every replaced cell is returned with its **old and new value**, so the page
can show what changed:

```json
"replaced": [ { "student_name": "Ada Obi", "subject": "Mathematics",
                "old_score": 11, "new_score": 15, "old_source": "cbt:…" } ]
```

The preview-before-write already exists (`SCPush.plan` → *"3 will be
OVERWRITTEN"* with every old value beside the new one); this is the same proof
**after** the write.

## 5. A rehearsal in a batch no longer loses the real papers

Ticking one practice paper used to stop the entire batch: the tutor re-selected
and pushed again, and the real papers never moved. The rehearsals are now **set
aside and named**, and every real paper in the same selection is pushed. A
selection made up entirely of rehearsals is still refused, with the remedy.

## 6. Days with no register

Under **Attendance** there is a new **🗓️ Days with no register** button. It lists
every school day in the term with no register, collated from the server
(`sc_attendance_missing_days`), and any of them — one, several, or all — can be
marked Present / Late / Absent / Excused in one press
(`sc_attendance_mark_days`). A marked day is never overwritten by this tool.

A term's attendance figure is *present ÷ school days*, so an unmarked day counts
as absent for the whole class. Until now the school could not even see which days
those were.

## 7. "Where are the marks?"

A new panel on **Report Cards** (🧭 *Where the marks are*) answers, from the
database, per subject: which column is actually used, its maximum, how many
marks are in it, the last source, when it was last pushed — and whether the
published sheet is **behind** the ledger (`sc_push_status`). If it is behind, the
panel offers to rebuild it on the spot.

---

## The size problem, solved honestly

The Supabase SQL Editor refuses a file over 1,000,000 bytes, and V12.91 shipped at
**999,988** — twelve bytes of headroom. V12.92 needed ~8 KB of new SQL, so room
had to be made rather than borrowed:

* the **132 release markers** (`insert into public.sc_install_state …`) were
  rewritten as **one** statement — same keys, same details, same `on conflict`,
  same order — freeing **7.4 KB**;
* the three functions that changed were **replaced in place** rather than
  re-defined at the end of the file, because a second copy of a 10 KB function
  costs 10 KB of the cap and changes nothing at runtime.

The builder now prints both savings on every build, and
`verify-complete-schema.mjs` still proves the shipped file is **object-identical**
to the cumulative source (137 tables, 1,714 columns, 307 functions, 55 triggers,
322 policies, 398 indexes, 388 constraints) and applies **twice** without error.

## Repository hygiene

Four pages that exist in no generator template and are linked from nothing —
`hmg_digital_products.html`, `school_fees.html`, `school_products.html`,
`status_manager.html` — were removed from `gosaportal` and
`schoolconnectdemo` (683 files each now), and the one stale reference in
`FEATURES.md` was corrected.

---

## Still open after this round (stated plainly)

* **CBT timer** — the two reported symptoms (a learner blocked at `00:00` with
  time left, and a second learner on the same machine) are covered by
  `t78-cbt-timer-freeze` (27 checks) and `t69-cbt-boot-credit` (13 checks), which
  both pass, so the fault has not been reproduced from the reports yet. It needs
  a reproduction that follows one device from learner A to learner B.
* **Results processing per student / class / department** — the terminal
  generator (`sc_generate_terminal_reports`) and the repair engine exist and now
  run from every push; a department-level roll-up screen does not.
* **Height / weight persistence** — V12.91's fix (`RC.saveMetrics`, multi-unit,
  read-back on reopen) is unchanged and still covered by `t86` (47 checks).

---

## Verified on this build

| | |
|---|---|
| Regression gate | **ALL SUITES PASS — 119/119** (`work/gate-v12.92-run4.log`) |
| New suite | `t87-push-reaches-the-card` — **15/15** |
| Platform audit (`audit-v5.py`) | **513 passed, 0 failed** |
| Security posture (t40) | **HIGH 0 · WARN 0 · INFO 54** |
| Repo parity | **36 files, ALL PASS** (both deployments) |
| Shipped schema | **999,831 bytes** / 16,030 lines · object-identical, applies twice |
| Schema md5 | identical in all three repositories |
| Packages | `schoolconnect-v12.92.zip` (695) · `gosaportal-v12.92.zip` (689) · `schoolconnectdemo-v12.92.zip` (689) |
