# School Connect — Final v8 Enterprise (Audited & Cumulative Edition)

**Built by Adewale Samson Adeagbo** · *Founder of HMG Concepts, AI-Augmented Solutions Developer, Data Scientist & STEM Educator*

> **This is the definitive, cumulative enterprise build.** Following a highly rigorous expert architectural audit, every prior prompt, workflow, database schema, and runtime module has been verified, enhanced, and perfected. It is a strict superset of all previous editions — **nothing removed, everything additive**.

## 🌟 The Ultimate Proprietary HMG Concepts Ecosystem School Management PWA Generator

**School Connect** is an advanced, free, no-code static site generator engineered to build complete, fully interconnected school management Progressive Web App (PWA) platforms. With **96 total modules**, it provides institutional oversight for Super Admins/Proprietors, academic workflows for Staff/Teachers, transparent monitoring for Parents, and interactive learning for Students.

```
┌─────────────────────────────────────────────────────────┐
│              School Connect 7 (Generator)               │
│  ├── builder.html (100% In-Browser Interactive Config)  │
│  ├── assets/js/generator.js (ZIP & app.js Synthesis)    │
│  └── assets/js/templates.js (HTML App-Shell Assembly)   │
└────────────────────────────┬────────────────────────────┘
                             │ Generates Client ZIP
                             ▼
┌─────────────────────────────────────────────────────────┐
│               GOSA Demo / Deployed Client               │
│  ├── assets/js/config.js (School Metadata & API Keys)   │
│  ├── assets/js/app.js (Runtime RLS & Role Navigation)   │
│  └── 96 Interconnected PWA HTML Module Pages            │
└────────────────────────────┬────────────────────────────┘
                             │ Connects via Auth & RPC
                             ▼
┌─────────────────────────────────────────────────────────┐
│                    Supabase Backend                     │
│  ├── database/complete-schema.sql (single self-contained RLS/schema install)   │
│  └── single complete-schema.sql (CBT, voting, enterprise and RLS included)   │
└─────────────────────────────────────────────────────────┘
```

---

## 🏛️ Comprehensive Architectural Enhancements (Final v8 Audit)

Below is the definitive ledger of the 24 foundational enhancements and defect remediations implemented in this release:

### 1. Executive Portal Oversight & Role Switching
* **Admin Portal Switching:** The Super Admin dashboard includes an elegant interactive tab bar allowing administrators to instantly switch between the **Main Admin Command Centre**, **Staff/Teacher Portal**, **Parent Portal**, and **Student Portal** without creating separate user accounts.
* **Granular Privilege Mapping:** Non-admin roles (students, parents, teachers) see clean, read-only tables for institutional announcements, school timetables, and calendars. Action columns and "+ Add new" buttons are dynamically scoped to avoid layout shifts.

### 2. Bulletproof Row-Level Security (RLS) & Isolation
* **Academic Periods & Lookups:** Updated helper functions (`is_admin` and `is_staff`) and RLS policies to recognize `status in ('approved', 'active')`, permanently eliminating `"new row violates row-level security policy for table 'academic_periods'"`.
* **Subject Teacher Isolation:** Enforced strict record isolation across `results`, `attendance`, `scheme_of_work`, `lesson_plans`, and `assignments`. Subject teachers can only edit or delete records they personally authored; other teachers' records are locked, while administrators maintain universal override capabilities.

### 3. Advanced Academic, CBT, & Assessment Engines
* **Downloadable AI Prompt Templates (`cbt-prompts.html`):** Fully aligned with HMG Academy CBT Pro standards. Features ready-to-copy structured prompts (Simple, Intermediate, Advanced) instructing external AI models to generate downloadable CSV question banks covering all 17 question types.
* **Complete CBT Examination Repair (`cbt-exam.html`):** Resolved the `?code=` query loading defect by syncing the student runtime to inspect both `data.questions` and `data._questions`. Students can take shared exam codes instantly without user accounts.
* **Unified Scoresheet, Broadsheet, & Report Cards (`report-cards.html`):** Consolidated academic reporting into three distinct outputs: **Subject Scoresheets** (editable solely by the subject teacher), **Class Broadsheets** (collating all subject marks for an entire class), and **Student Report Cards**. All parameter inputs use dynamic `<select>` dropdowns.

### 4. Enterprise Administrative & Communication Suite
* **Dedicated Parent Registry (`parents.html`):** Introduced a standalone `parents` database table and full CRUD management interface (recording name, email, phone, occupation, address, status) alongside a robust parent-child linking engine.
* **Two-Way In-App Messaging (`messages.html` & `inbox.html`):** Established seamless two-way communication between students/parents and teachers/staff/admins. All in-app messages route to `module_records` (`module: 'inbox'`).
* **E-Receipt Printing (`fees.html` & `student-profile.html`):** Embedded "Print E-Receipt" functionality across parent fee tables and student 360° dashboards, featuring dynamic school logos and official bursar/principal signatures.
* **Google Drive Media & Signature Rendering (`gallery.html` & `settings.html`):** Refactored Google Drive URL parsing to utilize direct viewing exports (`/uc?export=view&id=`), ensuring high-fidelity rendering of official signatures, student ID photos, and gallery thumbnails without 403 authorization blocks.
* **Executive Analytics (`analytics.html`):** Expanded platform analytics to feature 6 advanced Chart.js visualizations: CBT Score Distribution, Enrollment Trends, Monthly Attendance Trends, Fee Collection Status, Subject Performance Comparison, and Community Demographics.

---

## 🚀 Instant Deployment & HMG Ecosystem Integration

The generated school platforms operate as high-performance, offline-first Progressive Web Apps. They execute 100% within the browser and connect securely to a free Supabase database instance.

### Quick Start Guide
1. **Interactive Config:** Open `builder.html` in any web browser. Choose your modules, primary colors, typography presets, and layout designs.
2. **Generate Archive:** Click **Download School Platform (ZIP)**. The browser bundles your complete production-ready application instantly using the asynchronous JSZip API.
3. **Deploy Backend:** Unpack the ZIP and execute `database/complete-schema.sql` once in your free Supabase SQL Editor.
4. **Link Keys:** Paste your Supabase URL and Anon Key into `assets/js/config.js`. Your commercial-grade school platform is fully operational!

---
*© 2026 Adewale Samson Adeagbo · Built for Nigerian Schools & Global Enterprises · Powered by HMG Concepts*


## School Connect v1 Final Deployment Note
Run `database/complete-schema.sql` once in Supabase SQL Editor for a fresh deployment. It is cumulative, self-contained and **stays under Supabase's 1 MB SQL Editor limit** (786 KB), so it pastes and runs from the dashboard in one go. It installs **127 tables, 1,541 columns, 195 functions, 4 views, 292 RLS policies, 242 indexes and 354 constraints** — base schema, CBT, voting, midterm/terminal reports with the fair-ranking engine, the class diary, enterprise tables, class fee structures, product store, status audit log, parent-child access policies, staff check-in deadline settings, and schema-cache reload notifications. The smaller update SQL files are retained only for upgrading older deployed clients.

Two tools keep that promise honest:

```bash
python3 tools/build-complete-schema.py        # rebuild the file (deduplicates, never drops an object)
node   tools/verify-complete-schema.mjs       # prove the rebuild is object-identical to the raw schema
python3 tools/audit-schema-coverage.py        # prove every table/RPC the frontend uses exists
```

`complete-schema.sql` is **generated** — edit a versioned `v*.sql` pack and rebuild, do not hand-edit it.

## School Connect V5.1 definitive CBT repair

The historical V5.1 repair documentation is in `docs/v5/`. In the current V5.6.1 release, existing and fresh databases both run the full `database/complete-schema.sql`; it already includes the zero-score repair. Frontend-only deployment is insufficient. No paid AI API is used.

## School Connect V5.3 update

V5.3 adds teacher-owned profile signatures on assigned class reports, controlled full CBT editing, adaptive CBT-only report cards, a four-step timetable wizard and the demo numeric-amount correction. Back up and run the latest `database/complete-schema.sql`, then deploy all files and hard-refresh. See `docs/v5/V5.3-TEACHER-CBT-TIMETABLE-DEMO.md`.

## School Connect V5.4 update

V5.4 adds re-importable paginated portable archives, local archive analysis, export-before-purge, an orderly session/term CBT library with archive/restore, adaptive CBT-only reports and beginning-of-term student physical metrics. Back up and run the latest `database/complete-schema.sql`, deploy all files and hard-refresh. See `docs/v5/V5.4-PORTABILITY-CBT-ORGANIZATION-METRICS.md`.

## School Connect V5.5 update

V5.5 adds fully dynamic admin-defined report headings/maxima, admission-only registered CBT identity, password recovery, consistent navigation icons, comprehensive per-page assistant guidance, clearer Rubrics/Transcripts and term/session academic-performance insights. Back up and run the latest `database/complete-schema.sql`, deploy all files, configure the Supabase recovery redirect and hard-refresh. See `docs/v5/V5.5-FLEXIBLE-REPORTS-REGISTERED-CBT-RECOVERY-INSIGHTS.md`.

## School Connect V5.6.1 — one complete schema and SQL repairs

V5.6.1 makes `database/complete-schema.sql` the only production SQL path. It
contains all V5.1–V5.6.1 objects, has one authoritative definition per function,
ends with a self-sufficiency check and is verified by executing it twice. Do not
run focused/versioned SQL after it; only a separate demo project additionally runs
`demo-users.sql` and `demo-seed.sql`.

The release fixes open/multi-subject CBT failing with `record "s" is not assigned
yet` and demo seeding failing with PostgreSQL `42702 exam_id is ambiguous`.
Registered identity enforcement remains intact. Deploying frontend files without
rerunning the complete schema is insufficient.

See `docs/v5/V5.6.1-COMPLETE-SCHEMA-CBT-DEMO-SQL-FIX.md`.

## School Connect V5.7 final professional audit

V5.7 adds institutional principal/proprietor/examination-officer Drive signatures
with background removal, editable/deletable public examination campaigns, enhanced
custom documents, performance-based bulk report comments, separated leadership
navigation and registered-value dropdowns. Back up and run only the full updated
`database/complete-schema.sql`, deploy every file and hard-refresh. See
`docs/v5/V5.7-FINAL-PROFESSIONAL-AUDIT-AND-ENHANCEMENTS.md`.

## School Connect V5.8
V5.8 fixes deleted-record resurrection, makes PostgreSQL authoritative for saved
admission/staff ID formats, and adds external-link-only database/storage efficiency
controls. Run only the full updated complete schema, deploy all files and hard-refresh.

## School Connect V12.92 — the push proves itself

V12.92 fixes the push pipeline root-and-branch, at the schema, the pages and both
client deployments. Every symptom was reproduced against the shipped schema first
(`tools/verification/t87-push-reaches-the-card.mjs`, 15 checks, all passing).

1. **"Bulk push not committed — this is a prep (rehearsal) assessment."** The
   guard read the *destination column's* label, which a rehearsal stamped once and
   kept for the whole term; every later mark written into that column was refused,
   including a real exam's. The guard now reads the *source of the mark*, and a
   leftover rehearsal label is healed in place.
2. **"Success" is now a read-back.** Every writer selects its own rows back inside
   the same transaction and returns `verified` beside `saved`; when they disagree
   it says so instead of claiming success.
3. **The report card's published sheet is built by the push.** `sc_report_publish`
   generates one sheet row per learner from the ledger, repairs it and re-ranks it —
   called by the server *inside* the write. The old path called
   `sc_reports_recompute`, which only repairs sheets that already exist (so nothing
   was ever created) and whose failures the browser swallowed.
4. **An assignment push can now replace a mark.** `sc_save_report_score` matched
   the period literally (`First Term` ≠ `first term`), missed the row, hit the
   unique index and left the old mark in place. It matches normalised now, replaces
   push-with-push, protects marks typed by hand, and returns every replaced cell
   with its old and new value.
5. **A rehearsal in a batch no longer loses the real papers** — it is set aside and
   named; only an all-rehearsal selection is refused.
6. **Days with no register** are listed by the new *🗓️ Days with no register*
   button on Attendance (`sc_attendance_missing_days`) and can be marked one by one
   or all at once (`sc_attendance_mark_days`).
7. **🧭 Where the marks are** on Report Cards shows, per subject, which column is
   used, how many marks it holds, when it was last pushed, and whether the
   published sheet is behind the ledger (`sc_push_status`), with a one-press
   rebuild.

The Supabase cap (1,000,000 B) was at 999,988; the 132 release markers are now one
statement (same rows), which returned 7.4 KB, and changed functions are replaced
in place rather than appended. Four unreferenced pages were also removed from both
client repositories. Back up, run only the full `database/complete-schema.sql`,
deploy every file, hard-refresh. See `RELEASE-v12.92.md`.

## School Connect V12.91 — the report card shows what the school recorded

V12.91 closes six long-standing report-card faults in one pass, at the schema, the
pages and both client deployments:

1. **The student photo on the report card is the ID-card photo.** Both documents
   now resolve the image through the same `Super.idcard.driveDirect()` →
   `driveAlt()` → initial-avatar chain, so a Google Drive share link prints a face
   instead of a broken-image glyph.
2. **Every administrator can give a signature.** The profile card was gated on the
   roles `staff`/`teacher`; it is now shown to anyone who teaches *and* to every
   administrative role `App.isAdminRole()` recognises. `sc_signature_save` was
   never role-gated — only the UI was.
3. **Height / weight / health metrics persist and print.** New
   `sc_metrics_save(jsonb)` / `sc_metrics_list` / `sc_metrics_history` and
   `sc_period_norm()`: one row per learner per period whatever the term is called,
   a staff-wide write policy instead of a teacher-only one, and **no single-unit
   limit** — cm/m/mm/in/ft/ft+in and kg/g/lb/st are all accepted, stored with the
   typed figure, converted for BMI, and printed both ways. The screen reads the
   row back after saving and shows what is stored.
4. **The whole report card is audited.** `sc_report_field_audit(class, term,
   session)` plus `Report Cards → 🔎 Report card field audit` list every field that
   would print a dash, worst learner first, each with the page that fills it.
5. **CBT marks land in their own subject column.** `sc_cbt_push_columns_v3` writes
   one mark per subject, splits `subject_scores`, falls back to the paper's own
   declared sections for a multi-subject paper with no breakdown, de-duplicates
   per learner + subject, and merges term-correctly. Every older entry point
   delegates to it; a rehearsal or an off-report purpose still refuses.
6. **Every file, every repo.** Root pages and `assets/templates/pages/` are
   byte-identical, both client repos are re-synchronised, the service worker cache
   is `sc-builder-v12.91-20261108-1`, and `database/complete-schema.sql` is
   999,989 bytes — inside the 1,000,000-byte SQL Editor cap, with the shipped copy
   commentary-free and object-identical to the raw cumulative schema.

Run the full `database/complete-schema.sql`, deploy every file and hard-refresh.
The detail, the root-cause of each fault and the proof are in
`RELEASE-v12.91.md`.
