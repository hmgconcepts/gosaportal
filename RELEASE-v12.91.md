# V12.91 — the report card shows what the school recorded

**Released:** 8 November 2026
**Supersedes:** V12.90
**Scope:** the student photo on the report card, the signature every admin can
give, height/weight/health metrics that persist and print, a field audit of the
whole sheet, CBT marks that land in their own subject column — in the schema, the
root pages, both page templates, both client repos, the service worker and the
ZIPs.

---

## 1. The photo on the report card is the photo on the ID card

The sheet printed `photo_url` raw. A Google Drive share link — what nearly every
school pastes — is a *page*, not an image, so the card showed a broken-image
glyph; a learner whose identity lived only on the students row showed an empty
box. The digital ID card has resolved this since V11.6 through
`Super.idcard.driveDirect()` (share link → thumbnail endpoint) with
`driveAlt()` (lh3.googleusercontent.com) as the second chance.

The report card now calls **the same functions**, from the same module, in the
same order, and falls back to an initial-letter avatar only when both hosts fail:

```js
photoUrl(person)  → {raw, primary: driveDirect(raw), alt: driveAlt(raw)}
photoBlock(...)   → <img src=primary onerror→alt onerror→avatar>
```

One pipeline, two documents. `report-engine.js` renders the learner row from
`report_scores` **and** the `students` record, so a sheet whose score row carries
no photo still finds one.

## 2. Every administrator can give a signature — not only a teacher

`profile.html` showed the signature card only for `role === 'staff' | 'teacher'`.
A bursar, registrar, head teacher, dean or principal — all `admin` — never saw
the box, so the feature existed and was unreachable. `sc_signature_save` never
gated on role; only the UI did.

The card now appears for anyone who teaches **and** for every administrative role
`App.isAdminRole()` recognises (including a school's own custom admin role names).
For an admin who does not teach, the heading reads *My official signature* and the
help text explains that it prints on the reports, letters and certificates issued
under their name.

## 3. Height / weight / health metrics — saved means saved, in any unit

Five separate faults produced "I saved it and it is not there":

| fault | what happened |
|---|---|
| single unit | the modal wrote `height_cm` only; a school measuring in inches had to convert by hand |
| period written literally | a row saved as `first term` was invisible to a screen asking for `First Term` |
| write key | the row was stamped with `SC_PROFILE.id`, `undefined` for many admins |
| policy | `metrics_teacher_write` demanded `recorded_by = me` **and** a teaching link |
| no read-back | nothing ever proved the write landed |

**Now**

- **No single unit.** Height in `cm · m · mm · in · ft · ft+in`; weight in
  `kg · g · lb · st`. The figure typed and its unit are stored beside the
  canonical cm/kg, and the sheet prints **both** (`52 in (132.1 cm)`).
- **One atomic server function** `sc_metrics_save(jsonb)`: resolves the learner
  (id → admission number → name + class), refuses a blank period or an
  unregistered learner *with a reason per row*, range-checks, converts, computes
  BMI and a nutrition screen, upserts on `learner + normalised period`, and
  **returns the rows it wrote**.
- **`sc_period_norm()`** — an SQL twin of `SCTerm.norm` — backs the unique index,
  the trigger and every read, so `First Term`/`first term`/`1st Term` are one
  period in the database, not three.
- **One writer for staff** — `metrics_staff_write` replaces
  `metrics_teacher_write`; a tutor, a nurse or any admin can record a measurement
  and see the one already there.
- **Advanced observations** are stored too: head circumference, MUAC, hearing,
  dental, allergies, disability, immunisation, nutrition note (one `vitals`
  jsonb), plus next review date and who measured it.
- **The screen reads back.** After saving, `RC.saveMetrics()` re-reads through
  `sc_metrics_list` and shows what the server now holds; anything unreadable is
  named. `RC.openMetrics()` reads through the same function, so a row saved
  yesterday appears with its unit today.

## 4. The report card is audited, field by field

`sc_report_field_audit(class, term, session)` answers, per learner: is the photo
there, the name, the admission number, the class, gender, date of birth, the
marks (measured against the **configured** columns), the class-teacher and
principal comments, attendance, the affective and psychomotor domains, the health
metrics, and the next-term date — each with the page that fills it, plus a
percentage and a verdict.

`Report Cards → 🔎 Report card field audit` renders it worst-first, so the office
sees exactly which sheets would print a dash and what to do about each.

## 5. A CBT mark lands in its OWN subject column — a multi-subject paper splits

The browser called `sc_cbt_bulk_push_exam_v2` with the exam's own `subject` as a
filter. For a multi-subject paper that string is
`MULTI-SUBJECT (Mathematics + English)` — a **label**, not a subject — so the
filter matched nothing, or every result was written once into a single column.
The pre-flight check in `cbt.html` used `cbt_push_exam_to_reports`, which only
accepts `subject='*'` and therefore refused ordinary subject papers as well.

**Now one pipeline, `sc_cbt_push_columns_v3`:**

- one destination column **per subject**, resolved by normalised class/term/
  session and column name;
- a `subject_scores` breakdown is walked subject by subject
  (`{"Mathematics":{"score":30,"total":50}}` → its own row, scaled to that
  subject's column maximum);
- a multi-subject paper with **no** breakdown falls back to the sections the
  paper itself declares — still one mark per subject, never one blended figure;
- repeated attempts de-duplicate per learner + subject with `best` / `latest`;
- the merge is term- and session-scoped, so Term 2 can never overwrite Term 1
  (`report_scores_one_row_per_mark` widened, `sc_trg_report_score_upsert`
  rewritten);
- `sc_cbt_bulk_push_exam_v2` and `sc_push_cbt_to_results` now **delegate**, so
  every older entry point obeys the same rules;
- a rehearsal (prep) exam or a purpose marked "off the report card" still
  **raises**, and the results ledger keeps its own guard: the delegated write now
  carries `coalesce(assessment_type,'exam')` as its source, so the purpose is no
  longer lost on the way to the ledger.

The CBT page's pre-flight panel now names the destinations the push will actually
use — "one mark per subject (Mathematics, English)" — instead of promising a
single column.

## 6. Everything, in every repo

- `report-cards.html` (+ template), `cbt.html` (+ template), `profile.html`
  (+ template) — root and `assets/templates/pages/` byte-identical
- `assets/js/report-engine.js` — photo pipeline, metrics reader, multi-unit
  display, CBT push through v3
- `database/complete-schema.sql` — **999,988 bytes**, inside the 1,000,000-byte
  SQL Editor cap; commentary stripped from the shipped file only (object-identical
  to the raw cumulative schema, proved by PGlite)
- `tools/patch-v1291-schema.py`, `tools/build-complete-schema.py` (commentary
  stripping is now dollar-quote aware — a function body is never touched)
- `tools/verification/t86-metrics-and-cbt-columns.mjs` — **new**, 47 checks
- `sw.js` → `sc-builder-v12.91-20261108-1`; clients `sc-client-v12.91-…`
- both client repos re-synchronised (133 pages each), README, ZIPs

## 7. Proof

| suite | result |
|---|---|
| `t86-metrics-and-cbt-columns` (new) | **47 passed** — a tutor saves 52 in / 77 lb and reads back 132.08 cm / 34.93 kg with the typed unit kept; an admin updates the same row (one row per learner per period); a second term keeps its own row; three typing slips are refused with reasons and nothing is half-written; the field audit names the learner with no photo and the learner with no measurement; a CBT lands in "CBT"/Biology; a multi-subject paper splits into two subject columns both with a breakdown and without one; Term 2 does not overwrite Term 1; both legacy entry points add no duplicate; an unverified result is skipped and says so |
| `t76-report-reads-back` | 20 passed |
| `tmp-purpose-guard` | 9 passed (the prep/custom-purpose refusal survives the delegation) |
| `tmp-selfcontained` | 32 passed |
| schema verifier | **object-identical** (137 tables, 1714 columns, 303 functions, 322 policies, 398 indexes) |
| **full gate (`work/run-all-tests.sh`)** | **ALL SUITES PASS — 117/117** (`work/gate-v12.91.log`) |
| repo parity | 36 files across 2 deployments, ALL PASS |
| platform audit (`audit-v5`) | **513 passed, 0 failed** |

### Note on the 1 MB cap

The build refuses to write a file over 1,000,000 bytes rather than shipping one
Supabase would truncate. This release is 12 bytes under the cap, and the shipped
file is commentary-free by construction. **The next release must reclaim room**:
the finishing move is to fold the ~100 `sc_install_state` release markers into a
single compact insert (15 KB, read only by `platform-health.html`), which is where
the next several rounds of headroom come from.

---

## For the school office

1. **Photos** — the sheet now prints exactly what the ID card prints. If a learner
   shows an initial instead of a face, the photo link is private: set the Drive
   file to "Anyone with the link → Viewer".
2. **Metrics** — type the figure in the unit you actually measured in; the sheet
   converts, screens and prints both. Nothing is invented: a blank field prints
   `—`.
3. **Audit before printing** — one click lists every field that would print a
   dash, worst-first, with the page that fills it.
4. **CBT** — a multi-subject paper now lands once per subject. Check the pre-flight
   panel: it names every destination before anything is written.
