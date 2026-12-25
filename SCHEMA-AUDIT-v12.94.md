# Schema audit — V12.94

**File:** `database/complete-schema.sql` · **999,656 B** · 314 functions, 138 tables, 402 indexes, 392 constraints, 343 policies, 42 triggers
**Supabase SQL-editor cap:** 1,000,000 B · **headroom: 344 B**

## What was checked

| Category | Result |
|---|---|
| `create table if not exists` | 138 distinct, **0 duplicated** |
| `create index if not exists` | 86 distinct, **0 duplicated** |
| `create trigger` | 42 distinct, **0 duplicated** |
| `create policy` | 343 distinct, **2 duplicated** (`v7_attendance_read_family`, `examtt_write`) |
| `alter table … add column if not exists` | 269 distinct, **48 repeated** (no-ops after the first) |
| `create or replace function` | **25 signatures duplicated** with *different* bodies |
| Grants / revokes | balanced — no object granted twice to the same role |
| Enums, RLS flags, extensions | unique, no repetition |

The cumulative source (`work/schema/complete-schema.raw.sql`) carries **1,682 function bodies for 314
functions**: 1,368 historical versions, 163 KB of superseded code, pruned at build time.

## What was removed — and what was not

**Nothing was shipped as a rewrite, and the reason is a proof, not a hunch.**

Three candidate reductions were built, measured and tested against a new equivalence gate
(`tools/verify-schema-equivalence.mjs`) that applies both files to separate PostgreSQL instances and
compares nine catalogue sections: functions (with `md5(prosrc)`), columns, constraints, indexes,
policies, triggers, grants, enums, RLS flags.

| Candidate | Raw saved | Published | Verdict |
|---|---|---|---|
| Remove byte-identical duplicate bodies (2 signatures) | 853 B | 999,656 → **no change** | builder already removes them |
| Remove 48 repeated `add column if not exists` | 17,028 B | 999,656 → **no change** | builder already removes them; the raw edit also broke `verify-complete-schema` (12 differences) — **reverted** |
| Remove every non-live function body (39 copies) | 100,695 B | 999,656 → **971,488 B (−28,168)** | **rejected: the install fails** |

The last one is the only real win, and it is unsafe as implemented. Two failure modes were observed:

1. **`function public.is_staff(uuid) does not exist`** — a policy, check or view declared *before* the
   function's live definition needs it to exist at that moment. Deleting the early copy breaks the
   install even though the earlier copy is "dead" to a final-state reading.
2. **`sc_cbt_subject_allowed(uuid, text, text) does not exist`** — keeping the first and the live copy
   is still not enough when the *builder* then prunes the copy we kept, because its dedupe keys on
   signature text, not on types.

Conclusion: `tools/build-complete-schema.py` is already doing its job on everything except
multi-body functions, and the remaining 28 KB cannot be cut without teaching the build about
reference order.

## Tools added (kept, tested, in the repo)

- `tools/prune-schema-duplicates.py` — dollar-quote-aware statement splitter; finds duplicate
  signatures by **type list** (what `create or replace` actually matches), reports what it would cut,
  `--apply` writes a backup first. Dry-run by default.
- `tools/schema-effective-functions.mjs` — applies a schema file and dumps the body PostgreSQL
  *actually* ends up with per function. This is how "which copy is live" is answered instead of
  guessed from order.
- `tools/verify-schema-equivalence.mjs` — the gate: `node tools/verify-schema-equivalence.mjs before.sql after.sql`
  prints `SCHEMA EQUIVALENT` or the exact objects that differ, per section.

## The cap will bite on the next schema change

344 bytes is not headroom, it is luck. Three routes, in order of what I would do:

**A. Teach the build about reference order** (~1 day). When pruning a duplicated signature, keep the
first copy if any *eager* object (policy, check, view, `language sql` body) references the name before
the live copy. Reclaim ≈ 28 KB. Accept when the equivalence gate passes on the exact pair.

**B. Split the file: base + migrations** (~2 days, recommended). `database/base-schema.sql` (the
objects as they stand) plus `database/migrations/NNNN_*.sql` applied in order,
`tools/apply-migrations.mjs` for installs. The cap stops mattering, upgrades become reviewable, and a
single bad release can be rolled back by dropping its migration. Acceptance: base + all migrations
must pass the same equivalence gate against today's file, object for object.

**C. Do nothing.** Every future schema change has to pay for itself with a deletion. That is how the
`sc_attendance_register` RPC died last round.

## Reproduce

```bash
python3 tools/prune-schema-duplicates.py                     # dry run: what is duplicated
python3 tools/prune-schema-duplicates.py --effective dump.json --apply
node tools/schema-effective-functions.mjs database/complete-schema.sql > dump.json
node tools/verify-schema-equivalence.mjs before.sql after.sql
```

Current state, re-verified after this audit: published file byte-identical to the shipped V12.94
schema, `verify-complete-schema` **ALL PASS**, `audit-v5` **513/0**, `t92` **28/0**.
