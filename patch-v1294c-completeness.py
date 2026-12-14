#!/usr/bin/env python3
"""V12.94 — close the gaps the completeness audit found.

1. `students.class_name` — the fee page asks PostgREST for
   `students(full_name,class_name,admission_no)`. The table only had `class`, so
   that embedded read fails and the fee sheet renders without class names. It is
   added as a GENERATED column, so it can never drift from `class`.

2. The `branding` and `signatures` storage buckets. Settings and My Profile
   upload the school crest and the principal's signature to those buckets, and
   only `archives` was ever created — every upload answered "Bucket not found".
"""
import sys
RAW = '/home/user/work/schema/complete-schema.raw.sql'

SQL = r"""

-- =====================================================================
-- V12.94 — completeness: the reads and uploads the app actually performs
-- =====================================================================
alter table if exists public.students
  add column if not exists class_name text generated always as (class) stored;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('branding',   'branding',   true, 10485760, array['image/png','image/jpeg','image/webp','image/svg+xml']),
  ('signatures', 'signatures', true,  5242880, array['image/png','image/jpeg','image/webp'])
on conflict (id) do nothing;

do $$
begin
  if to_regclass('storage.objects') is null then return; end if;
  execute 'drop policy if exists "sc branding public read" on storage.objects';
  execute 'create policy "sc branding public read" on storage.objects for select to public using (bucket_id in (''branding'',''signatures''))';
  execute 'drop policy if exists "sc branding staff write" on storage.objects';
  execute 'create policy "sc branding staff write" on storage.objects for insert to authenticated with check (bucket_id in (''branding'',''signatures''))';
  execute 'drop policy if exists "sc branding staff update" on storage.objects';
  execute 'create policy "sc branding staff update" on storage.objects for update to authenticated using (bucket_id in (''branding'',''signatures''))';
end $$;
"""

def main():
    src = open(RAW, encoding='utf-8').read()
    if 'sc branding staff write' in src:
        print('already applied'); return 0
    open(RAW, 'w', encoding='utf-8').write(src + SQL)
    print('appended completeness block (%d B)' % len(SQL))
    return 0

if __name__ == '__main__':
    sys.exit(main())
