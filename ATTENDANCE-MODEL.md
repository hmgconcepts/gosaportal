# How schools actually take attendance — and what the product must therefore do

*Written for this round (item 9). Nothing here is invented policy: it is the practice a
Nigerian secondary school actually follows, and each practice is followed by the rule the
product now enforces.*

---

## 1. The register is taken **twice a day**, not once

A Nigerian day school marks a register in the **morning** (assembly / first period) and again
in the **afternoon** (last period before closing). Boarding schools add a night check. The
two marks are kept separately because they answer different questions:

* the morning mark is about **punctuality and presence**;
* the afternoon mark catches the learner who came in the morning and was collected at break,
  or who left after break and never came back.

**Consequence for the product.** A school day is **two attendance opportunities**. A term of
**90 opening days is 180 possible attendances** — this is the number printed on the card
header and the denominator used for the score. Marking "whole day" writes both halves; the
register supports `am` / `pm` / whole-day, and a learner present in the morning only scores
half a day, which is the truth.

## 2. Attendance is a **scored component** of the report card, not decoration

Most schools carry attendance as a small scored component (commonly 5, 10 or 20 marks),
sometimes inside the affective/psychomotor block, sometimes as its own column. A parent
reads "3 / 5" not as "three days" but as a mark.

**Consequence for the product.**

* The **register figure** (days, sessions, percentage) belongs in the card **header**.
* The **score** belongs in the attendance **column**, scaled to that column's own maximum:
  `score = clamp(present ÷ chances) × column_max`, to one decimal. Four sessions out of 180
  in a 5-mark column is **0.1**, not 4 and not 15.
* Attendance can never exceed its column maximum, whatever the register says. The database
  function and `SCCanon.attendanceScore` enforce the same formula independently.

## 3. Attendance is **bulk**, per class, and re-run many times

Registers are completed daily by the class teacher; the *push* to the card happens at the
end of the term, then again after the last corrections, and sometimes again after a
mistake is found. It must therefore be:

* **per class** (one button per class, plus "every class" for the whole school);
* **idempotent** — re-pushing updates the same row, never adds a second one;
* **non-destructive by default** — an existing mark in the attendance column is *kept*
  unless the operator asked to overwrite, and every learner gets a named outcome
  (`written` / `kept` / `skipped: no register`).

## 4. Days the school did not open are not absences

Holidays, public holidays, mid-term breaks, examination days for other classes, and days
the register was simply never saved. Two schools with the same registers can score very
differently depending on which denominator is used, so the denominator must be **stated**,
not inferred: `p_opening_days` is an input, and the push warns that days with no saved
register will count as *not present*.

**Consequence for the product.** The attendance push asks for opening days (or reads the
term's calendar), computes `chances = days × 2`, and reports `days`, `sessions`, `chances`,
`percent` and `score` per learner so the arithmetic is visible rather than trusted.

## 5. Late is not absent, and excused is not present

Standard practice: **Present**, **Late** (arrived but after the register), **Absent**
(unexplained), **Excused** (sick leave, approved travel, school representation).
`present + late` count toward the attendance figure; `excused` is recorded but not scored;
`absent` is neither.

**Consequence for the product.** The push counts `present` and `late` together and says so.
The register keeps all four states, and the report shows the breakdown.

## 6. The half-session problem (why the header shows sessions *and* days)

A school that opens 90 days and sees "171 / 180 sessions" on a card is looking at the truth;
a school that sees "171 / 180 days" is looking at a bug. The card prints **both**
(`171 / 180 sessions (86 / 90 days)`), and the pseudo-column that used to print raw session
counts inside a mark column (`ATTENDANCE (sessions)`, max 65) has been deleted from the
design and is now cleaned up by 🧹.

## 7. Advanced features this implies, and where they now live

| Practice | Feature | Where |
|---|---|---|
| two marks a day | `attendance.slot` (`am` / `pm`), unique `(student_id, date, slot)` | schema, register UI |
| 180 chances per term | opening-days input → `chances`, `percent`, `score` | `sc_attendance_push`, `SCCanon.attendanceScore` |
| attendance is scored | score scaled to the **admin's** attendance column maximum | same, plus the canonical card layout |
| bulk, repeatable | per class and "every class", update-then-insert, per-learner report | attendance page, bulk runner |
| never invent a column | `missing_attendance_column` refusal | `sc_attendance_push` |
| days with no register | named warning before the push, "days with no register" browser | attendance page |
| punctuality separate from attendance | `punctuality` role accepted as an attendance-role heading | `sc_role_of`, `SCCanon.roleOf` |
| parents need the detail | header figures + per-day history | register / parent view |

## 8. What a school should see after this round

On the class register page: a class, a date, a slot, four states per learner, a "days with no
register" browser, and one push button whose destination is a drop-down of the school's own
headings — attendance first, each labelled with its role and maximum.

On the report card: `ATTENDANCE 3 / 5` under a header that says `171 / 180 sessions (86 / 90
days)`, beside Assignment, C/A 1, C/A 2, CBT exam and Paper exam — the same six headings, in
the same order, on every subject row of every learner in the class.
