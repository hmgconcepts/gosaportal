# V12.90 — the clock is one number, and it belongs to the candidate

**Released:** 8 November 2026
**Supersedes:** V12.89
**Scope:** CBT timing (every subject, every device), attendance score confirmation, all mirrors, schema, service worker, ZIPs.

---

## 1. The attendance score is one number, on purpose

The school asked why a student's attendance score was the same for every subject.

It is the same because there is one register. `attendance.html` records **one
daily register per student** and pushes it once
(`sc_push_attendance_per_subject`); `sc_subject_attendance` then mirrors that one
score into every subject's attendance column (`report_subject_attendance`,
delivered in V12.89). Nothing in the schema — not `cbt_exams`, not
`subject_minutes`, not any per-subject duration — carries a separate attendance
figure, so there is nothing to diverge.

This is correct and deliberate: a student is present or absent for the school
day, and every subject that day sees the same truth. If the school ever wants a
per-subject register (a subject taught in a separate stream, for example), the
place to add it is a `subject` column on the register — not a second number
invented at report time. Suite `t81` (45 checks) holds this in place.

---

## 2. CBT timing — every bug found, and what replaced it

The report had three parts: a 25-minute paper showing **0:00 at about twenty
minutes**; then **0:00 that blocked the paper entirely**; then a candidate **on a
machine another candidate had used who could do nothing at all**. They were one
object — the deadline — with five separate faults.

### ① A resync re-based the clock on the paper's *window*, not the candidate's time

```js
this.deadline = this.now() + Number(state.seconds_left || 0) * 1000;   // V12.89 and before
```

`sc_cbt_window_state` returns `seconds_left` as **how long until the PAPER
closes**, and returns **null** on a paper with no closing time. `Number(null ||
0)` is `0`, so the deadline became *now*: the paper died at 00:00 the instant a
connection event fired. A paper with a 20-minute window and a 25-minute length
was also clamped to 20 — the "time up at twenty minutes" report.

Resync runs on `online`, on `connectionchange` **and on every
`visibilitychange`** — that is, every time the candidate looked away.

**Now:** the clock is `start + the paper's own length`, capped only by a closing
time the **school typed** (`close_at`). `seconds_left` is never used as the
candidate's clock.

### ② The clock could move backwards and never forwards

**Now:** one number with one write path. `shiftDeadline()` is the only way it
changes, and it only ever moves forward (an interruption credit, or a skew
correction applied to the deadline *and* the clock).

### ③ The skew correction moved the clock but not the deadline

The correction silently added or removed exactly the skew from the candidate's
remaining time.

**Now:** `next - prev` is applied to both, so no minute is invented or lost.

### ④ `'anon'` — the identity fallback shared a paper between learners

`deadlineKey`, `lockKey`, `outboxKey`, the draft key and the cleanup keys all
fell back to `'anon'` when no admission number was typed, which is the normal
case for an open paper. Two candidates on one laptop therefore shared **one
clock, one draft, one client reference and one device lock**: the second learner
inherited the first learner's expired 00:00, or was told they were already
sitting.

**Now:** `identityRef()` — admission number, else the name the candidate typed,
else `guest`. No key is ever shared, and the delivery module installs the same
fallback if it loads before today's clock block.

### ⑤ A freeze was irreversible

`freezePaper()` made the options unclickable and there was no path back, so a
wrong 00:00 locked the paper for the rest of the sitting even after the clock
was corrected.

**Now:** `recoverClock(why)` un-freezes, restores every control, removes the
"Time is up" card, logs `clock_recovered` for the tutor and tells the candidate
in words: *"Your clock was corrected — you still have N minute(s)."*

### ⑥ Reloading after the paper ended gave a fresh paper (found while fixing ①)

V12.89 honoured a saved sitting only when its deadline was still in the future —
so a candidate who reloaded after their time had run out received a **brand new
full-length clock**. The opposite is now true: a sitting that provably belongs to
this learner, this paper and this length *is* this sitting, even when its end has
passed — and `recoverClock` re-derives the end from `started_at + length +
handed-back minutes`, which is what un-sticks a device already poisoned by the
old build.

### ⑦ The next learner on a used machine could not even open the paper (database)

This one was not in the page. `sc_cbt_close(start, close, duration)` derives a
closing instant from `start_at + duration`, and the **public getter refused entry
the moment it passed**. A class rotating through one machine was told the paper
had closed minutes after it opened.

**Now:** `sc_cbt_entry_close()` draws the line where it belongs.

| the school's intent | what happens |
|---|---|
| a closing time the tutor **typed** (`close_at`) | hard stop: entry ends and every sitting ends at that instant |
| a close the server **derived** (`start + duration`) | entry ends one paper-length after it, so the queue can still start; a candidate who has begun keeps their own full duration |

The submission guard already allowed exactly this much grace (`close + duration
+ 2`), so the page and the database finally agree.

### The invariant the whole page now obeys

> **A sitting is `start + the paper's length + the minutes handed back`. Nothing
> but a closing time the school typed may shorten it, and nothing at all may take
> it away while time remains.**

The header states it: `2 subjects · one clock · 25 min · started 09:14 · ends
09:39 (school time)`. Every subject in a multi-subject paper shares that one
clock; when a paper does carry per-subject minutes
(`subject_minutes`, `subject_times` or `sections[].minutes`) the sitting is their
**sum**, so every subject gets its own time.

---

## 3. What was updated

- `cbt-exam.html` and `assets/templates/pages/cbt-exam.html` (byte-identical)
- `database/complete-schema.sql` (+ `sc_cbt_entry_close`, window state, getter)
  — 999,788 bytes, inside the 1,000,000-byte SQL Editor cap
- `sw.js` → `sc-builder-v12.90-20261108-1` (clients: `sc-client-v12.90-…`)
- `tools/apply-round37-cbt-clock.py`, `tools/patch-round37-cbt-entry.py`
- `tools/verification/t85-cbt-clock.mjs` — **new**, 48 checks
- `tools/sync-v5-repos.py` ships this note to every repo
- both client repos, README, ZIPs

## 4. Proof

| suite | result |
|---|---|
| `t85-cbt-clock` (new) | **48 passed** — one clock, never shortened, never shared |
| `t69-cbt-boot-credit` | 13 passed |
| `t83-cbt-network` | 35 passed |
| `t81-attendance-score` | 45 passed |
| `t67-network-resume` | 27 passed (rewritten: a reconnect corrects the clock, never the countdown) |
| `t52`, `t51`, `t78`, `t79`, `t80`, `t82`, `t84` | 13, 25, 27, 26, 41, 46, 27 passed |
| schema apply / upgrade / coverage | object-identical, upgrade-safe, every table and RPC covered |
| **full gate (`work/run-all-tests.sh`)** | **ALL SUITES PASS — 117/117** (`work/gate-v12.90.log`) |
| repo parity | 36 files, ALL PASS |
| platform audit | 513 passed, 0 failed |

The new suite executes the shipped arithmetic — extracted from the shipped page,
not retyped — and asserts, among others: `seconds_left: null` and
`seconds_left: 20` cannot shorten a sitting; ten look-aways and ten resyncs
change nothing; a skew correction moves the deadline with the clock; a derived
window close does not end a sitting while a typed close does; two learners on one
device get two clocks and two locks; a poisoned 00:00 is released with its time
intact; and reloading after the end grants no free minutes.

---

## 5. For the exam officer

1. Set a **closing time** only if the paper must stop at a fixed instant for
   everyone. Leave it empty and each candidate gets the full paper from the
   moment they start — including the second and third candidate on one machine.
2. The header now shows the length, the start and the end. If those do not match
   the timetable, the paper's duration is wrong — not the clock.
3. A candidate who reports 00:00 with time left should simply reload: the page
   heals the clock from what they earned and says so on screen.

### Note for whoever runs the regression gate

The gate now caps each suite at ten minutes and re-runs a suite whose process
died without printing a single line — on a 2 GB sandbox a PGlite boot of the
full schema is occasionally killed outright, and that is not a regression. Any
suite that fails an assertion still prints, and still fails.
