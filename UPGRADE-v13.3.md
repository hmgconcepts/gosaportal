# UPGRADE — V13.3 (round 78)

**The round that makes your records impossible to lose from the screen.**

If your school is already on V13.0 / V13.1 / V13.2, you do **not** need a whole new
deployment. `UPGRADE-v13.3-patch.zip` holds exactly the files that changed. Unzip it over
your site folder, replacing the files it contains, then hard-refresh once
(**Ctrl+Shift+R** / **⌘+Shift+R**).

```
UPGRADE-v13.3-patch.zip      ← the changed files only (about 700 KB)
schoolconnect-v13.0.zip      ← a whole fresh install (generator build)
gosaportal-v13.0.zip         ← the GOSA-branded client
schoolconnectdemo-v13.0.zip  ← the demo-school client
```

## What changed, and why

| File | Why it changed |
|---|---|
| `assets/js/report-engine.js` | a blank period is now a wildcard, not a mismatch; a subject spelling is matched loosely and can no longer empty a sheet; a mark with no subject is attributed to its column or carried with its figure; a mapping that excludes everything no longer empties the sheet; the class roster accepts `JSS 1A` for `JSS 1`; columns borrowed from another period say so; marks that truly belong to another period are listed in their own labelled band |
| `report-cards.html` | the grid keeps a mark with a blank period, draws a mark filed under another spelling (with a † and that spelling), builds the subject list from saved marks when the Subjects page is silent, shows the period's columns when the subject name does not match, prints legacy `results` read-only instead of "add a column", and adds **🔒 Prove nothing is missing** |
| `assets/templates/pages/report-cards.html` | the byte-identical editor copy of the same page |
| `tools/verification/t126-nothing-disappears.mjs` | new: 85 assertions — 14 storage shapes, engine |
| `tools/verification/t127-reports-page-matrix.mjs` | new: 70 assertions — the same 14 shapes through the real page in a real browser |
| `tools/audit-v5.py` | the platform audit now checks the stronger grid rule (a per-cell list with subject precedence) |
| `AUDIT-v13.3.md` | every cause, the reproduction, the fix and the proof |

## Prove it on your own data (one minute)

1. Open **Report Cards**, choose the class and subject you were worried about, press
   **Load/Build**.
2. Press **🔒 Prove nothing is missing** (next to "Why is this blank?").
   It counts the marks saved for that class and period, counts the marks on the screen, and
   names every one that is not in a cell — with the reason in words and the figure.
   It changes nothing.
3. If the count says *"Every mark saved for this class and period is on this screen"*, you
   are whole. If it lists marks, the **Why** column tells you which subject they were filed
   under, so you can select that subject and see them.

The same statement is on every printed sheet: if anything could not be printed, the foot of
the page says how many, why, and where the one-click repair is.

## What this round never does

- It never deletes or rewrites a mark to make a sheet look tidy.
- It never invents a subject (no "Subject" column, no placeholder).
- It never prints a mark for another period as if it were this term's — those marks are
  listed in their own band, with the period they carry.
- It never prints one learner's figure under another learner's name.
