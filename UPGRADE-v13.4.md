# UPGRADE — V13.4 (round 80)

**The round that makes every class print-ready, and makes a blank mark impossible to
mistake for a lost one — and makes a card impossible to print under the wrong name.**

If your school is already on V13.0 … V13.3, you do **not** need a whole new deployment.
`UPGRADE-v13.4-patch.zip` holds exactly the files that changed. Unzip it over your site
folder, replacing the files it contains, then hard-refresh once (**Ctrl+Shift+R** /
**⌘+Shift+R**).

```
UPGRADE-v13.4-patch.zip      ← the changed files only (about 0.7 MB)
schoolconnect-v13.0.zip      ← a whole fresh install (generator build)
gosaportal-v13.0.zip         ← the GOSA-branded client
schoolconnectdemo-v13.0.zip  ← the demo-school client
```

No database change is needed for this round. `database/complete-schema.sql` is unchanged
(md5 `f31459bd59f357343cb3dcd068298f44`).

## What changed, and why

| File | Why it changed |
|---|---|
| `report-cards.html` | **a card can no longer be printed for the wrong learner** — the name lookup refuses a shared name and names the candidates instead of taking the first row; an identity check stops a resolved row from renaming the request; every output that cannot reach the full-screen preview is rendered into an **inline panel** with its own Print / Save / Close and one sentence of why, so a built card is never invisible; the card is rebuilt from the class where that learner's marks for that term really live before the page may say "no marks"; the grid draws an **amber band** listing every saved mark that sits in a column the screen is not showing, with **Show these columns**; new **🏁 Print readiness — every class** (one line per class, measured from the database *and* from the rendered sheets, with the fields each sheet is missing), new **🖨 Preview every class** (all broadsheets in one landscape job), new **🧩 Content audit** (assignment, C/A, CBT, attendance, exam, teacher comment, head comment, class-teacher comment, cognitive and psychomotor ratings — each counted, each gap named with the page it is entered on), **🛠 Fix all safe issues** rebuilt to repair only what cannot destroy anything and to *count* (never delete) ghost rows, and to offer "count readiness again" |
| `attendance.html` | **"🚀 Push attendance for EVERY class" now offers every admin heading** — the whole-school list is no longer narrowed to school-wide columns; options are de-duplicated by name, attendance headings first, each labelled with its maximum mark, its role and its scope ("every class", or up to four class names) |
| `assets/js/report-engine.js` | new `sheetFields(kind, html)` — the required fields of a class broadsheet, a subject broadsheet and a learner card, reported as `{present, missing, rows, complete}` so the readiness gate can say what a sheet is missing |
| `assets/js/crud.js` | the transcript and the document printer now use a learner row only when the name really is that learner's — the same identity rule as the report card |
| `assets/templates/pages/report-cards.html`, `assets/templates/pages/attendance.html` | the byte-identical editor copies of the two pages |
| `tools/verification/t128-print-readiness.mjs` | new: 56 assertions in a real browser — a card for every learner in every class with **that** learner's marks and name; the inline fallback when the preview cannot be seen; a name shared by two learners refused with both admission numbers named and no card built; the six admin headings all editable with their saved marks; a mark outside the screen counted, listed and brought on screen by one click; every class measured READY from the rendered sheets; the content audit naming every role; the whole-school attendance popup offering all six headings |
| `tools/audit-v5.py` | the platform audit follows the same rules |
| `AUDIT-v13.4-round80.md` | every cause, the reproduction, the fix and the proof |

## Prove it on your own data (two minutes)

1. **Report Cards → 🏁 Print readiness — every class.** One line per class: learners,
   subjects with marks, columns with marks, whether the broadsheet / a card / the teacher
   sheet were actually **rendered**, which fields each sheet is missing, and **READY** or the
   exact blocker.
2. **🖨 Preview every class** — the whole school's broadsheets in one landscape preview, one
   class per page, before you spend paper.
3. Pick any class and any learner, press **Load/Build**, then the report-card button. If the
   full-screen preview cannot be shown on your machine, the sheet appears inline at the top
   of the page with the reason in one sentence. If the name is shared by two learners, the
   page names both admission numbers and builds nothing — it never guesses.
4. If the grid shows an **amber band**, those are saved marks sitting in a column this
   screen was not showing. Press **Show these columns** — the figures appear in cells and
   stay editable.
5. **🧩 Content audit (what is written)** names any role that has not been recorded (a
   comment, a domain, the attendance figure) and the page it is entered on.

## If a mark still looks missing

Nothing was deleted and nothing was invented this round. The three sentences to read, in
order, are in `AUDIT-v13.4-round80.md` §9 — each one ends in a control, not in advice.

## One thing to know about branded sites

`gosaportal-v13.0.zip` and `schoolconnectdemo-v13.0.zip` ship this round's
`report-cards.html` and `attendance.html` **with their own branding** (`og:site_name`,
the install prompt text, the school name placeholders). If you replace those pages by hand
on a branded site, take the page from that site's own ZIP, or re-apply the same changes —
the JavaScript is byte-identical in all three builds; only the branding differs.
