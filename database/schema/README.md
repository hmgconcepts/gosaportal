# Installing the School Connect schema in Supabase

`complete-schema.sql` is **1,000,857 bytes** and Supabase's SQL Editor refuses anything
over 1,000,000 bytes. It is still the file every tool, gate and comparison in this repo
uses — but it is **not** the file you paste.

Paste these three, **in this order**, one after another, in the SQL Editor:

| # | File | Bytes | Contents |
|---|---|---|---|
| 1 | `01-structure.sql` | ~345,000 | extensions, types, sequences, tables, columns, indexes, constraints, seed data |
| 2 | `02-functions.sql` | ~324,600 | all 310 RPCs |
| 3 | `03-security.sql` | ~345,300 | policies, triggers, grants, RLS switches |

Applying 1 → 2 → 3 is **byte-identical** to applying `complete-schema.sql`: the three
files are contiguous slices of that one file, cut at statement boundaries, and
`tools/split-schema.py` refuses to write them if they do not concatenate back exactly.

## Rules that keep this working

- **Never** paste a part out of order. `02` and `03` assume the tables from `01`.
- After changing the schema, run the build and the splitter:
  ```bash
  python3 tools/build-complete-schema.py     # rebuild complete-schema.sql
  python3 tools/split-schema.py --apply      # re-cut the three parts
  ```
- Verify before shipping:
  ```bash
  node tools/verify-complete-schema.mjs                      # rebuilt == raw cumulative
  node tools/schema-catalog.mjs /tmp/schema-catalog.json      # catalogue from a live DB
  python3 tools/audit-schema-completeness.py                  # every client call/table/column/bucket
  node tools/verify-schema-equivalence.mjs before.sql after.sql   # nine-section catalogue diff
  ```
- An existing installation upgrades with the focused files in `database/` (for example
  `v5.3-platform-enhancements.sql`) or by re-running parts `02`/`03`, which are
  idempotent (`create or replace`, `drop … if exists`, `if not exists`).
