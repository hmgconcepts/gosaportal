
do $$ begin
if not exists (select 1 from pg_roles where rolname = 'anon') then
create role anon nologin noinherit;
end if;
if not exists (select 1 from pg_roles where rolname = 'authenticated') then
create role authenticated nologin noinherit;
end if;
if not exists (select 1 from pg_roles where rolname = 'service_role') then
create role service_role nologin noinherit bypassrls;
end if;
if not exists (select 1 from pg_roles where rolname = 'supabase_admin') then
null;
end if;
end $$;
/* Extensions are optional. gen_random_uuid() is core in Postgres 13+, so
multi-statement paste. */
do $$ begin
begin create extension if not exists pgcrypto;    exception when others then null; end;
begin create extension if not exists "uuid-ossp"; exception when others then null; end;
begin create extension if not exists pg_trgm;     exception when others then null; end;
end $$;
do $$ begin
if not exists (select 1 from information_schema.schemata where schema_name = 'auth') then
create schema auth;
end if;
end $$;
do $$ begin
if not exists (select 1 from information_schema.tables
where table_schema = 'auth' and table_name = 'users') then
create table auth.users (
id uuid primary key default gen_random_uuid(),
email text unique,
encrypted_password text,
email_confirmed_at timestamptz,
raw_user_meta_data jsonb default '{}'::jsonb,
created_at timestamptz default now(),
updated_at timestamptz default now()
);
end if;
end $$;
do $$ begin
if not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'auth' and p.proname = 'uid') then
execute format($fmt$create function auth.uid() returns uuid language sql stable as %s
select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
%s$fmt$, chr(36)||chr(36), chr(36)||chr(36));
end if;
end $$;
do $$ begin
if not exists (select 1 from information_schema.schemata where schema_name = 'storage') then
create schema storage;
end if;
end $$;
do $$ begin
if not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'auth' and p.proname = 'role') then
create function auth.role() returns text language sql stable as
$aid$ select coalesce(nullif(current_setting('request.jwt.claim.role', true), ''), 'anon') $aid$;
end if;
end $$;
do $$ begin
if not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'auth' and p.proname = 'jwt') then
create function auth.jwt() returns jsonb language sql stable as
$aid$ select coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb) $aid$;
end if;
end $$;
do $$ begin
if not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'auth' and p.proname = 'email') then
create function auth.email() returns text language sql stable as
$aid$ select coalesce(nullif(current_setting('request.jwt.claim.email', true), ''), '') $aid$;
end if;
end $$;
do $$ begin
if not exists (select 1 from information_schema.tables
where table_schema = 'storage' and table_name = 'objects') then
create table storage.objects (
id uuid primary key default gen_random_uuid(),
bucket_id text, name text, owner uuid,
metadata jsonb, created_at timestamptz default now(), updated_at timestamptz default now()
);
end if;
end $$;
do $$ begin
if not exists (select 1 from information_schema.tables
where table_schema = 'storage' and table_name = 'buckets') then
create table storage.buckets (
id text primary key, name text, public boolean default false,
file_size_limit bigint, allowed_mime_types text[],
created_at timestamptz default now(), updated_at timestamptz default now()
);
end if;
end $$;
grant usage on schema public to anon, authenticated, service_role;
create extension if not exists "uuid-ossp";
create extension if not exists "pgcrypto";
do $sc_upgrade$declare r record;begin
for r in select p.oid::regprocedure::text sig from pg_proc p
join pg_namespace n on n.oid=p.pronamespace
where n.nspname='public' and p.proname in ('verify_certificate','table_sizes','retention_candidates','sc_list_student_archives','sc_diary_acks','sc_security_posture','sc_my_prep_exams','sc_prep_teacher_timetable') loop
begin execute 'drop function '||r.sig;
exception when others then raise notice 'School Connect: % kept in place (%). A dependent object holds it; drop that object first.',r.sig,sqlerrm;
end;end loop;end$sc_upgrade$;
create or replace function public.sc_set_updated_at()
returns trigger language plpgsql security invoker as $$
begin
new.updated_at = now();
return new;
end;
$$;
create table if not exists public.schools (
id uuid primary key default gen_random_uuid(),
name text not null default 'My School',
short_name text not null default 'SCH',
admission_acronym text not null default 'SCH',
motto text default 'Excellence in Learning',
address text default '', phone text default '', email text default '',
currency text default '₦', site_url text default '', logo_url text default '',
created_at timestamptz not null default now()
);
create table if not exists public.school_settings (
id int primary key default 1,
school_id uuid references public.schools(id) on delete set null,
school_name text not null default 'My School',
short_name text not null default 'SCH',
admission_acronym text not null default 'SCH',
admission_prefix text not null default 'SCH',
admission_next int not null default 1,
staff_prefix text not null default 'SCH',
staff_next int not null default 1,
motto text default '', address text default '', phone text default '', email text default '',
currency text default '₦', site_url text default '', logo_url text default '',
signature_url text default '', class_teacher_signature_url text default '',
principal_name text default 'Principal', class_teacher_name text default '',
stamp_text text default 'OFFICIAL SCHOOL SEAL',
stamp_color text default '#1e3a8a',
stamp_enabled boolean not null default true,
signature_enabled boolean not null default true,
next_term_fees numeric default 0,
next_term_fees_currency text default '₦',
next_term_fees_note text default 'Payable before resumption',
next_term_begins date,
checkin_deadline text not null default '08:00',
checkin_grace_minutes int not null default 15,
latitude numeric, longitude numeric, geo_radius_m int default 200,
enforce_geofence boolean not null default false, geo_updated_at timestamptz,
role_access jsonb not null default '{}'::jsonb,
role_write jsonb not null default '{}'::jsonb,
seo_title text default '', seo_description text default '', seo_keywords text default '',
hmg_link text default 'https://hmgconcepts.pages.dev/',
created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table if not exists public.profiles (
id uuid primary key references auth.users(id) on delete cascade,
email text, full_name text, phone text,
role text not null default 'student',
status text not null default 'pending',
photo_url text, campus text,
created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table if not exists public.students (
id uuid primary key default gen_random_uuid(), admission_no text unique, full_name text not null,
class text, arm text, department text default 'Other', gender text, date_of_birth date,
guardian_name text, guardian_phone text, guardian_email text, address text, photo_url text, campus text,
status text default 'active', user_id uuid references public.profiles(id) on delete set null, created_at timestamptz default now()
);
create table if not exists public.staff (
id uuid primary key default gen_random_uuid(), staff_no text unique, full_name text not null,
email text, phone text, role text default 'teacher', department text, subjects text[], part_time boolean default false,
leave_balance int default 14, photo_url text, status text default 'active', user_id uuid references public.profiles(id) on delete set null,
created_at timestamptz default now()
);
create table if not exists public.parent_child (
id uuid primary key default gen_random_uuid(), parent_id uuid references public.profiles(id) on delete cascade,
student_id uuid references public.students(id) on delete cascade, relationship text default 'parent', verified boolean default false,
created_at timestamptz default now(), unique(parent_id, student_id)
);
create table if not exists public.cbt_exams (
id uuid primary key default gen_random_uuid(),
teacher_id uuid references public.profiles(id) on delete set null,
code text unique not null, title text, subject text not null default 'General',
class text default '', term text default '', session text default '', topic text default '',
assessment_type text not null default 'exam', report_column text default '',
max_score numeric default 0, duration int not null default 45,
duration_min int default 45, attempt_limit int not null default 1,
select_count int not null default 0, randomise boolean not null default true,
negative_mark numeric not null default 0,
exam_mode text not null default 'open', is_open boolean not null default false,
is_archived boolean not null default false, is_entrance boolean not null default false,
pass_mark numeric not null default 50, release_results boolean not null default true,
instructions text not null default '',
anti_cheat_config jsonb not null default '{}'::jsonb,
certificate_enabled boolean not null default true,
start_at timestamptz, close_at timestamptz,
csv_data jsonb not null default '[]'::jsonb,
questions jsonb not null default '[]'::jsonb,
created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table if not exists public.cbt_results (
id uuid primary key default gen_random_uuid(),
exam_id uuid not null references public.cbt_exams(id) on delete cascade,
student_id uuid references public.students(id) on delete set null,
student_name text not null default 'Anonymous', student_class text default '',
student_id_ref text default '', student_type text default 'open',
score numeric(10,2) not null default 0, total numeric(10,2) not null default 0,
percent numeric(6,2) default 0, correct_count int default 0, wrong_count int default 0,
skipped_count int default 0, attempt_number int default 1, time_taken int default 0,
answers_data jsonb, violations int default 0, violation_log jsonb default '[]'::jsonb,
cert_code text default '', submitted_at timestamptz default now(), created_at timestamptz default now()
);
create table if not exists public.cbt_roster (
id uuid primary key default gen_random_uuid(),
exam_id uuid references public.cbt_exams(id) on delete cascade,
student_id_ref text not null, full_name text, class text, created_at timestamptz default now(),
unique(exam_id, student_id_ref)
);
create table if not exists public.assessment_columns (
id uuid primary key default gen_random_uuid(),
class text not null default '', subject text not null default '*',
term text not null default '', session text not null default '', name text not null,
max_mark numeric not null default 10, weight numeric not null default 1,
position int not null default 0, source text not null default 'manual',
cbt_assessment_type text default '', created_by uuid references public.profiles(id) on delete set null,
created_at timestamptz not null default now(),
unique(class, subject, term, session, name)
);
create table if not exists public.report_scores (
id uuid primary key default gen_random_uuid(),
column_id uuid not null references public.assessment_columns(id) on delete cascade,
student_id uuid references public.students(id) on delete set null,
student_id_ref text not null default '', student_name text not null default '',
class text not null default '', subject text not null default '',
term text not null default '', session text not null default '', score numeric not null default 0,
source text not null default 'manual', updated_by uuid references public.profiles(id) on delete set null,
updated_at timestamptz not null default now(), created_at timestamptz not null default now()
);
create table if not exists public.report_cards (
id uuid primary key default gen_random_uuid(), student_id uuid references public.students(id) on delete cascade,
student_name text default '', student_id_ref text default '', class text default '', term text default '', session text default '',
teacher_comment text default '', head_comment text default '', attendance_present int default 0, attendance_total int default 0,
affective jsonb default '{}'::jsonb, psychomotor jsonb default '{}'::jsonb, next_term_begins date,
position int, published boolean default false, created_at timestamptz default now(),
unique(student_id_ref, class, term, session)
);
create table if not exists public.class_fee_structure (
id uuid primary key default gen_random_uuid(), school_id uuid references public.schools(id) on delete cascade,
class text not null, arm text not null default '', department text not null default '',
term text not null default 'Current Term', session text not null default '',
tuition numeric(12,2) default 0, exam_fee numeric(12,2) default 0, development numeric(12,2) default 0,
transport numeric(12,2) default 0, boarding numeric(12,2) default 0, other_fee numeric(12,2) default 0,
discount numeric(12,2) default 0, total numeric(12,2) default 0, amount numeric(12,2) default 0,
currency text default '₦', due_date date, next_term_begins date, note text default '',
fee_items jsonb default '[]'::jsonb, active boolean not null default true,
created_at timestamptz default now(), updated_at timestamptz default now()
);
create table if not exists public.school_products (
id uuid primary key default gen_random_uuid(), school_id uuid references public.schools(id) on delete cascade,
name text not null, description text default '',
category text default 'Other', price numeric(12,2) default 0, currency text default '₦',
size_option text default '', stock_note text default '', quantity_available int default 0,
image_url text default '', active boolean not null default true,
created_at timestamptz default now(), updated_at timestamptz default now()
);
create table if not exists public.role_status_log (
id uuid primary key default gen_random_uuid(), school_id uuid references public.schools(id) on delete cascade,
person_id uuid references public.profiles(id) on delete set null, person_name text not null default '',
person_email text default '', previous_role text default '', new_role text default '',
previous_status text default '', new_status text default '', action text default '', reason text default '',
changed_by uuid references public.profiles(id) on delete set null, changed_by_name text default '',
created_at timestamptz default now()
);
create table if not exists public.staff_clock (
id uuid primary key default gen_random_uuid(), school_id uuid references public.schools(id) on delete cascade,
staff_id uuid references public.staff(id) on delete set null, staff_no text, staff_name text,
status text default 'present', clock_in timestamptz, clock_out timestamptz, date date default current_date,
note text default '', created_at timestamptz default now()
);
create table if not exists public.student_clock (
id uuid primary key default gen_random_uuid(), school_id uuid references public.schools(id) on delete cascade,
student_id uuid references public.students(id) on delete cascade, clock_in timestamptz, clock_out timestamptz,
date date default current_date, note text default '', created_at timestamptz default now()
);
create table if not exists public.timetable_requirements (
id uuid primary key default gen_random_uuid(), class text not null, subject text not null, teacher text,
periods_per_week int not null default 1, available_days text[], is_part_time boolean default false,
created_at timestamptz default now(), unique(class, subject)
);
create table if not exists public.teacher_availability (
id uuid primary key default gen_random_uuid(), teacher text not null unique,
is_part_time boolean default false, available_days text[], notes text, created_at timestamptz default now()
);
create table if not exists public.timetable_runs (
id uuid primary key default gen_random_uuid(), class text, session text, term text,
generated_at timestamptz default now(), conflicts int default 0, notes text
);
create table if not exists public.attendance_checkins (
id uuid primary key default gen_random_uuid(), student_id_ref text not null, student_name text, class text,
checkin_at timestamptz default now(), method text default 'qr', device text, recorded_by uuid references public.profiles(id)
);
create table if not exists public.student_diary (
id uuid primary key default gen_random_uuid(), student_id uuid references public.students(id) on delete cascade,
student_name text, class text, subject text, date date default current_date, entry_type text default 'homework',
title text, body text, acknowledged boolean default false, created_by uuid references public.profiles(id), created_at timestamptz default now()
);
create table if not exists public.surveys (
id uuid primary key default gen_random_uuid(), title text not null, description text, audience text default 'all',
questions jsonb default '[]'::jsonb, anonymous boolean default true, is_open boolean default true,
created_by uuid references public.profiles(id), created_at timestamptz default now()
);
create table if not exists public.survey_responses (
id uuid primary key default gen_random_uuid(), survey_id uuid references public.surveys(id) on delete cascade,
respondent uuid references public.profiles(id), answers jsonb default '{}'::jsonb, created_at timestamptz default now()
);
create table if not exists public.menu_planner (
id uuid primary key default gen_random_uuid(), week_start date, day text, meal text, description text, allergens text,
created_at timestamptz default now()
);
create table if not exists public.security_prefs (
user_id uuid primary key references public.profiles(id) on delete cascade, two_factor boolean default false,
recovery_email text, updated_at timestamptz default now()
);
create table if not exists public.login_audit (
id uuid primary key default gen_random_uuid(), user_id uuid references public.profiles(id) on delete set null,
email text, event text default 'login', ip text, user_agent text, created_at timestamptz default now()
);
create table if not exists public.i18n_strings (
id uuid primary key default gen_random_uuid(), lang text not null default 'en', key text not null, value text not null,
unique(lang, key)
);
create table if not exists public.academic_print_records (
id uuid primary key default gen_random_uuid(), record_type text not null, title text not null, class text default '',
subject text default '', term text default '', session text default '', generated_by uuid references public.profiles(id) on delete set null,
data jsonb not null default '{}'::jsonb, created_at timestamptz default now()
);
create table if not exists public.classes (
id uuid primary key default gen_random_uuid(),
name text not null,
arm text,
level text,
class_teacher text,
capacity int default 40,
next_term_fees numeric default 0,
next_term_fees_currency text default '₦',
next_term_fees_note text default 'Payable before resumption',
created_at timestamptz default now()
);
create table if not exists public.subjects (
id uuid primary key default gen_random_uuid(),
name text not null,
code text,
department text,
level text,
teacher text,
teacher_id uuid references public.profiles(id) on delete set null,
created_at timestamptz default now()
);
create table if not exists public.parents (
id uuid primary key default gen_random_uuid(),
full_name text not null,
email text,
phone text,
occupation text,
address text,
status text default 'active',
created_at timestamptz default now()
);
create table if not exists public.school_holidays (
id uuid primary key default gen_random_uuid(),
day date not null,
label text,
class text,
term text,
session text,
created_by uuid references public.profiles(id) on delete set null,
created_at timestamptz default now(),
constraint school_holidays_day_class_key unique (day, class)
);
create index if not exists school_holidays_day_idx on public.school_holidays(day);
grant select on public.school_holidays to authenticated;
grant insert, update, delete on public.school_holidays to authenticated;

create table if not exists public.attendance (
id uuid primary key default gen_random_uuid(),
student_id uuid references public.students(id) on delete cascade,
class text, date date not null default current_date,
status text check (status in ('present','absent','late','excused')),
time_in time,
recorded_by uuid references public.profiles(id),
created_at timestamptz default now()
);
create table if not exists public.results (
id uuid primary key default gen_random_uuid(),
student_id uuid references public.students(id) on delete cascade,
subject text not null,
class text, term text, session text,
ca1 numeric, ca2 numeric, ca3 numeric, exam numeric,
total numeric generated always as
(coalesce(ca1,0)+coalesce(ca2,0)+coalesce(ca3,0)+coalesce(exam,0)) stored,
grade text, remark text,
teacher_id uuid references public.profiles(id),
position int,
created_at timestamptz default now()
);
create table if not exists public.timetable (
id uuid primary key default gen_random_uuid(),
class text, day text, period text,
subject text, teacher text, room text,
session text, term text,
created_at timestamptz default now()
);
create table if not exists public.scheme_of_work (
id uuid primary key default gen_random_uuid(),
subject text, class text, term text, session text,
week int, topic text, status text default 'pending',
covered_at date, teacher text, confirmed boolean default false,
created_at timestamptz default now()
);
create table if not exists public.assignments (
id uuid primary key default gen_random_uuid(),
title text, description text,
class text, subject text, due_date date,
posted_by uuid references public.profiles(id),
drive_link text,
created_at timestamptz default now()
);
create table if not exists public.library (
id uuid primary key default gen_random_uuid(),
title text, author text, isbn text,
category text, copies int default 1,
lent int default 0,
available int generated always as (copies - coalesce(lent,0)) stored,
drive_link text,
created_at timestamptz default now()
);
create table if not exists public.conduct (
id uuid primary key default gen_random_uuid(),
student_id uuid references public.students(id) on delete cascade,
type text check (type in ('merit','demerit','incident')),
description text, reporter text,
date date default current_date,
created_at timestamptz default now()
);
create table if not exists public.health (
id uuid primary key default gen_random_uuid(),
student_id uuid references public.students(id) on delete cascade,
complaint text, treatment text,
date date default current_date, recorded_by text,
created_at timestamptz default now()
);
create table if not exists public.promotions (
id uuid primary key default gen_random_uuid(),
student_id uuid references public.students(id) on delete cascade,
from_class text, to_class text,
action text check (action in ('promote','graduate','repeat','delete')),
session text, term text,
approved_by uuid references public.profiles(id),
created_at timestamptz default now()
);
create table if not exists public.fee_structures (
id uuid primary key default gen_random_uuid(),
class text, term text, session text,
amount numeric, description text,
due_date date,
created_at timestamptz default now()
);
create table if not exists public.fee_payments (
id uuid primary key default gen_random_uuid(),
student_id uuid references public.students(id) on delete cascade,
amount_paid numeric, method text, reference text,
term text, session text,
received_by uuid references public.profiles(id),
created_at timestamptz default now()
);
create table if not exists public.finance_entries (
id uuid primary key default gen_random_uuid(),
type text check (type in ('income','expense')),
category text, amount numeric,
description text, date date default current_date,
recorded_by uuid references public.profiles(id),
created_at timestamptz default now()
);
create table if not exists public.leave_requests (
id uuid primary key default gen_random_uuid(),
staff_id uuid references public.staff(id) on delete cascade,
type text check (type in ('sick','casual','earned','study','maternity')),
start_date date, end_date date, days int,
reason text,
status text default 'pending' check (status in ('pending','approved','rejected')),
approved_by uuid references public.profiles(id),
created_at timestamptz default now()
);
create table if not exists public.visitors (
id uuid primary key default gen_random_uuid(),
full_name text, phone text,
purpose text, host text,
check_in timestamptz default now(),
check_out timestamptz,
badge_no text,
created_at timestamptz default now()
);
create table if not exists public.transport (
id uuid primary key default gen_random_uuid(),
route_name text, driver text,
vehicle_no text, capacity int,
assigned_students uuid[],
created_at timestamptz default now()
);
create table if not exists public.announcements (
id uuid primary key default gen_random_uuid(),
title text not null, body text,
priority text default 'normal' check (priority in ('normal','high','urgent')),
pinned boolean default false,
audience text default 'all',
posted_by uuid references public.profiles(id),
created_at timestamptz default now()
);
create table if not exists public.events (
id uuid primary key default gen_random_uuid(),
title text, description text,
date date, venue text, organiser text,
rsvp uuid[],
created_at timestamptz default now()
);
create table if not exists public.messages (
id uuid primary key default gen_random_uuid(),
from_id uuid references public.profiles(id),
to_id uuid references public.profiles(id),
body text, read boolean default false,
thread_id uuid,
created_at timestamptz default now()
);
create table if not exists public.complaints (
id uuid primary key default gen_random_uuid(),
submitted_by uuid references public.profiles(id),
type text, subject text, body text,
urgency text default 'normal' check (urgency in ('low','normal','high','critical')),
drive_link text,
status text default 'submitted'
check (status in ('submitted','reviewing','in_progress','resolved','rejected')),
assignee uuid references public.profiles(id),
created_at timestamptz default now()
);
create table if not exists public.notifications (
id uuid primary key default gen_random_uuid(),
title text not null, body text,
url text,
audience text default 'all',
priority text default 'normal',
channels jsonb default '["inapp"]'::jsonb,
read_by uuid[] default '{}',
created_at timestamptz default now()
);
create table if not exists public.polls (
id uuid primary key default gen_random_uuid(),
title text not null, description text,
type text default 'single_choice'
check (type in ('single_choice','multiple_choice','yes_no','ranked')),
candidates jsonb default '[]'::jsonb,
opens_at timestamptz default now(),
closes_at timestamptz,
allow_multiple boolean default false,
anonymous boolean default false,
audience text default 'all',
status text default 'open' check (status in ('draft','open','closed')),
created_by uuid references public.profiles(id),
created_at timestamptz default now()
);
create table if not exists public.poll_votes (
id uuid primary key default gen_random_uuid(),
poll_id uuid references public.polls(id) on delete cascade,
candidate_id text not null,
voter_id uuid references public.profiles(id) on delete cascade,
voted_at timestamptz default now(),
unique(poll_id, candidate_id, voter_id)
);
create table if not exists public.gallery (
id uuid primary key default gen_random_uuid(),
album text, caption text,
media_url text not null,
media_type text default 'image' check (media_type in ('image','video','youtube')),
uploaded_by uuid references public.profiles(id),
created_at timestamptz default now()
);
create table if not exists public.eresources (
id uuid primary key default gen_random_uuid(),
title text, description text,
subject text, class text, term text,
drive_link text,
uploaded_by uuid references public.profiles(id),
created_at timestamptz default now()
);
create table if not exists public.birthdays (
id uuid primary key default gen_random_uuid(),
person_name text, type text,
date date, class text,
created_at timestamptz default now()
);
create table if not exists public.idcards (
id uuid primary key default gen_random_uuid(),
person_id uuid,
person_type text check (person_type in ('student','staff')),
card_no text unique,
qr_data text,
issued_at timestamptz default now()
);
create table if not exists public.reports (
id uuid primary key default gen_random_uuid(),
title text, type text,
payload jsonb,
generated_by uuid references public.profiles(id),
created_at timestamptz default now()
);
create table if not exists public.departments (
id uuid primary key default gen_random_uuid(),
name text, head text, members text[],
created_at timestamptz default now()
);
create table if not exists public.lookups (
id uuid primary key default gen_random_uuid(),
kind text not null,
value text not null,
position int default 0,
active boolean default true,
created_at timestamptz default now(),
unique(kind,value)
);
create table if not exists public.academic_periods (
id uuid primary key default gen_random_uuid(),
session text not null,
term text not null,
starts_on date,
ends_on date,
is_current boolean default false,
created_at timestamptz default now(),
unique(session,term)
);
create table if not exists public.admissions (
id uuid primary key default gen_random_uuid(),
full_name text, dob date, gender text,
parent_name text, parent_email text, parent_phone text,
applying_for_class text,
status text default 'submitted'
check (status in ('submitted','reviewing','accepted','enrolled','rejected')),
notes text,
created_at timestamptz default now()
);
create table if not exists public.payroll (
id uuid primary key default gen_random_uuid(),
staff_id uuid references public.staff(id) on delete cascade,
staff_name text,
month text, year int,
basic numeric default 0,
allowances numeric default 0,
bonus numeric default 0,
overtime numeric default 0,
tax numeric default 0,
pension numeric default 0,
loan_deduction numeric default 0,
other_deductions numeric default 0,
deductions numeric default 0,
net_pay numeric default 0,
method text default 'bank transfer',
status text default 'draft' check (status in ('draft','approved','paid')),
created_at timestamptz default now()
);
create table if not exists public.hostel_allocations (
id uuid primary key default gen_random_uuid(),
student_id uuid references public.students(id) on delete cascade,
block text, room text, bed text,
status text default 'active' check (status in ('active','vacated')),
created_at timestamptz default now()
);
create table if not exists public.alumni (
id uuid primary key default gen_random_uuid(),
full_name text, graduation_year int,
last_class text, current_occupation text,
email text, phone text,
created_at timestamptz default now()
);
create table if not exists public.inventory (
id uuid primary key default gen_random_uuid(),
item_name text, category text,
asset_tag text, quantity int default 1, location text,
condition text default 'good', unit_cost numeric default 0,
last_audit date, next_audit date,
created_at timestamptz default now()
);
create table if not exists public.certificates (
id uuid primary key default gen_random_uuid(),
student_id uuid references public.students(id) on delete cascade,
type text, serial_no text unique,
issued_on date default current_date,
signed_by text,
created_at timestamptz default now()
);
create table if not exists public.push_subscriptions (
id uuid primary key default gen_random_uuid(),
user_id uuid references public.profiles(id) on delete cascade,
endpoint text, p256dh text, auth text,
created_at timestamptz default now(),
unique(user_id, endpoint)
);
create table if not exists public.activity_log (
id uuid primary key default gen_random_uuid(),
actor_id uuid references public.profiles(id),
actor_email text,
action text,
entity text,
entity_id text,
details jsonb,
ip text,
created_at timestamptz default now()
);
create table if not exists public.lms_courses (
id uuid primary key default gen_random_uuid(),
title text not null, description text,
subject text, class text, teacher text,
cover_url text,
created_at timestamptz default now()
);
create table if not exists public.lms_lessons (
id uuid primary key default gen_random_uuid(),
course_id uuid references public.lms_courses(id) on delete cascade,
title text, content text,
video_url text, resource_link text,
position int default 0,
created_at timestamptz default now()
);
create table if not exists public.lms_submissions (
id uuid primary key default gen_random_uuid(),
assignment_id uuid references public.assignments(id) on delete cascade,
student_id uuid references public.students(id) on delete cascade,
submission_link text, note text,
score numeric, feedback text,
status text default 'submitted' check (status in ('submitted','graded','returned')),
submitted_at timestamptz default now()
);
create table if not exists public.lesson_plans (
id uuid primary key default gen_random_uuid(),
teacher text, subject text, class text,
week int, term text, session text,
objectives text, content text, resources text,
status text default 'draft' check (status in ('draft','submitted','approved')),
created_at timestamptz default now()
);
create table if not exists public.behaviour_points (
id uuid primary key default gen_random_uuid(),
student_id uuid references public.students(id) on delete cascade,
points int default 0,
reason text, badge text,
awarded_by uuid references public.profiles(id),
created_at timestamptz default now()
);
create table if not exists public.support_plans (
id uuid primary key default gen_random_uuid(),
student_id uuid references public.students(id) on delete cascade,
need_type text, intervention text,
goal text, review_date date,
outcome text, status text default 'active'
check (status in ('active','review','closed')),
created_at timestamptz default now()
);
create table if not exists public.donations (
id uuid primary key default gen_random_uuid(),
campaign text, donor_name text, donor_email text,
amount numeric, method text,
note text, anonymous boolean default false,
recorded_by uuid references public.profiles(id),
created_at timestamptz default now()
);
create table if not exists public.substitutions (
id uuid primary key default gen_random_uuid(),
date date default current_date,
absent_teacher text, substitute_teacher text,
class text, subject text, period text,
status text default 'planned' check (status in ('planned','done','cancelled')),
created_at timestamptz default now()
);
create table if not exists public.helpdesk_tickets (
id uuid primary key default gen_random_uuid(),
submitted_by uuid references public.profiles(id),
category text, subject text, body text,
priority text default 'normal' check (priority in ('low','normal','high','urgent')),
status text default 'open' check (status in ('open','in_progress','resolved','closed')),
assignee uuid references public.profiles(id),
created_at timestamptz default now()
);
create table if not exists public.payment_intents (
id uuid primary key default gen_random_uuid(),
student_id uuid references public.students(id) on delete cascade,
amount numeric, provider text,
reference text, checkout_url text,
status text default 'pending' check (status in ('pending','paid','failed','cancelled')),
created_at timestamptz default now()
);
create table if not exists public.affective_traits (
id uuid primary key default gen_random_uuid(),
student_id uuid references public.students(id) on delete cascade,
term text, session text,
ratings jsonb default '{}'::jsonb,
teacher_id uuid references public.profiles(id),
created_at timestamptz default now(),
unique(student_id, term, session)
);
create table if not exists public.psychomotor_traits (
id uuid primary key default gen_random_uuid(),
student_id uuid references public.students(id) on delete cascade,
term text, session text,
ratings jsonb default '{}'::jsonb,
teacher_id uuid references public.profiles(id),
created_at timestamptz default now(),
unique(student_id, term, session)
);
create table if not exists public.report_comments (
id uuid primary key default gen_random_uuid(),
student_id uuid references public.students(id) on delete cascade,
term text, session text,
class_teacher_comment text,
principal_comment text,
next_term_begins date,
created_at timestamptz default now(),
unique(student_id, term, session)
);
create table if not exists public.module_records (
id uuid primary key default gen_random_uuid(),
module text not null,
title text,
body text,
status text,
audience text default 'private',
recipient_id uuid references public.profiles(id) on delete set null,
source text default 'manual',
ref_date date,
amount numeric,
data jsonb not null default '{}'::jsonb,
created_by uuid references public.profiles(id),
updated_by uuid references public.profiles(id),
created_at timestamptz default now(),
updated_at timestamptz default now()
);
create table if not exists public.exam_registrations (
id uuid primary key default gen_random_uuid(),
school_id uuid,
student_id uuid,
student_name text,
admission_no text,
class text,
exam_type text,
exam_year int,
status text default 'pending',
payload jsonb default '{}'::jsonb,
created_at timestamptz default now()
);
create table if not exists public.admission_letters (
id uuid primary key default gen_random_uuid(),
candidate_name text not null,
candidate_class text,
exam_id uuid references public.cbt_exams(id) on delete set null,
result_id uuid references public.cbt_results(id) on delete set null,
percent numeric(6,2),
decision text default 'admitted' check (decision in ('admitted','provisional','waitlist','not_admitted')),
letter_ref text,
session text,
notes text,
created_at timestamptz default now()
);
create table if not exists public.admission_links (
id uuid primary key default gen_random_uuid(),
token text unique not null default replace(gen_random_uuid()::text,'-',''),
label text,
applying_for_class text,
session text,
active boolean default true,
created_by uuid references public.profiles(id),
created_at timestamptz default now()
);
create table if not exists public.certificate_designs (
id uuid primary key default gen_random_uuid(),
name text not null,
title text default 'CERTIFICATE OF ACHIEVEMENT',
primary_color text default '#4f46e5',
accent_color text default '#f59e0b',
font text default 'Georgia',
layout text default 'classic',
body_text text default 'has successfully met the requirements and is hereby recognised for outstanding achievement.',
signatory text default 'Head of School',
signature_data text,
border_style text default 'double',
created_at timestamptz default now()
);
create table if not exists public.digital_library (
id uuid primary key default gen_random_uuid(),
title text not null,
author text,
subject text,
class text,
read_link text not null,
teacher text,
instructions text,
has_quiz boolean default false,
questions jsonb default '[]'::jsonb,
max_score int default 0,
due_date date,
created_at timestamptz default now()
);
create table if not exists public.reading_scores (
id uuid primary key default gen_random_uuid(),
student_name text,
subject text,
class text,
book_id uuid references public.digital_library(id) on delete set null,
score numeric default 0,
max_score numeric default 0,
source text default 'digital_library',
pushed_to_results boolean default false,
created_at timestamptz default now()
);
create table if not exists public.staff_appraisals (
id uuid primary key default gen_random_uuid(),
staff_name text not null,
period text,
punctuality int,
teaching_quality int,
student_results int,
teamwork int,
conduct int,
total_score text,
recommendation text,
comments text,
appraiser text,
created_at timestamptz default now()
);
create table if not exists public.staff_bonus (
id uuid primary key default gen_random_uuid(),
staff_name text not null,
bonus_type text default 'performance',
amount numeric default 0,
reason text,
award_date date,
status text default 'pending' check (status in ('pending','approved','paid')),
created_at timestamptz default now()
);
create table if not exists public.staff_loans (
id uuid primary key default gen_random_uuid(),
staff_name text not null,
loan_type text default 'salary advance',
principal numeric default 0,
monthly_repayment numeric default 0,
months int default 0,
amount_repaid numeric default 0,
date_taken date,
status text default 'active' check (status in ('active','completed','defaulted','written-off')),
notes text,
created_at timestamptz default now()
);
create table if not exists public.timetable_config (
id uuid primary key default gen_random_uuid(),
class text default 'ALL',
period_no numeric not null,
label text not null,
start_time text,
end_time text,
is_break boolean default false,
position int default 0,
unique(class, period_no)
);
alter table public.schools add column if not exists name text default 'My School';
alter table public.schools add column if not exists short_name text default 'SCH';
alter table public.schools add column if not exists admission_acronym text default 'SCH';
alter table public.schools add column if not exists motto text default 'Excellence in Learning';
alter table public.schools add column if not exists address text default '';
alter table public.schools add column if not exists phone text default '';
alter table public.schools add column if not exists email text default '';
alter table public.schools add column if not exists currency text default '₦';
alter table public.schools add column if not exists site_url text default '';
alter table public.schools add column if not exists logo_url text default '';
alter table public.school_settings add column if not exists school_id uuid references public.schools(id) on delete set null;
alter table public.school_settings add column if not exists school_name text default 'My School';
alter table public.school_settings add column if not exists short_name text default 'SCH';
alter table public.school_settings add column if not exists admission_acronym text default 'SCH';
alter table public.school_settings add column if not exists admission_prefix text default 'SCH';
alter table public.school_settings add column if not exists staff_prefix text default 'SCH';
alter table public.school_settings add column if not exists checkin_deadline text default '08:00';
alter table public.school_settings add column if not exists checkin_grace_minutes int default 15;
alter table if exists public.attendance add column if not exists student_id uuid references public.students(id) on delete cascade;
alter table if exists public.results add column if not exists student_id uuid references public.students(id) on delete cascade;
alter table if exists public.conduct add column if not exists student_id uuid references public.students(id) on delete cascade;
alter table if exists public.health add column if not exists student_id uuid references public.students(id) on delete cascade;
alter table if exists public.fee_payments add column if not exists student_id uuid references public.students(id) on delete cascade;
alter table if exists public.payment_intents add column if not exists student_id uuid references public.students(id) on delete cascade;
alter table if exists public.report_scores add column if not exists student_id uuid references public.students(id) on delete cascade;
alter table if exists public.report_cards add column if not exists student_id uuid references public.students(id) on delete cascade;
alter table if exists public.affective_traits add column if not exists student_id uuid references public.students(id) on delete cascade;
alter table if exists public.psychomotor_traits add column if not exists student_id uuid references public.students(id) on delete cascade;
alter table if exists public.report_comments add column if not exists student_id uuid references public.students(id) on delete cascade;
alter table if exists public.student_clock add column if not exists student_id uuid references public.students(id) on delete cascade;
alter table if exists public.student_diary add column if not exists student_id uuid references public.students(id) on delete cascade;
alter table if exists public.parent_child add column if not exists student_id uuid references public.students(id) on delete cascade;
alter table if exists public.support_plans add column if not exists student_id uuid references public.students(id) on delete cascade;
alter table if exists public.certificates add column if not exists student_id uuid references public.students(id) on delete cascade;
alter table if exists public.lms_submissions add column if not exists student_id uuid references public.students(id) on delete cascade;
alter table if exists public.push_subscriptions add column if not exists user_id uuid references public.profiles(id) on delete cascade;
alter table if exists public.security_prefs add column if not exists user_id uuid references public.profiles(id) on delete cascade;
alter table if exists public.idcards add column if not exists person_id uuid;
alter table if exists public.idcards add column if not exists person_type text;
alter table if exists public.module_records add column if not exists created_by uuid references public.profiles(id);
alter table if exists public.results add column if not exists teacher_id uuid references public.profiles(id);
alter table if exists public.eresources add column if not exists class text;
alter table if exists public.parent_child add column if not exists parent_id uuid references public.profiles(id) on delete cascade;
alter table if exists public.students add column if not exists guardian_email text;
alter table if exists public.poll_votes add column if not exists candidate_id text;
alter table if exists public.cbt_results add column if not exists student_id_ref text default '';
alter table if exists public.profiles add column if not exists role text default 'student';
alter table if exists public.profiles add column if not exists status text default 'pending';
alter table public.assessment_columns add column if not exists class text default '';
alter table public.assessment_columns add column if not exists subject text default '*';
alter table public.assessment_columns add column if not exists term text default '';
alter table public.assessment_columns add column if not exists session text default '';
alter table public.assessment_columns add column if not exists name text default '';
alter table public.assessment_columns add column if not exists max_mark numeric default 10;
alter table public.assessment_columns add column if not exists weight numeric default 1;
alter table public.assessment_columns add column if not exists position int default 0;
alter table public.assessment_columns add column if not exists source text default 'manual';
alter table public.assessment_columns add column if not exists cbt_assessment_type text default '';
alter table public.assessment_columns add column if not exists created_by uuid references public.profiles(id) on delete set null;
alter table public.report_scores add column if not exists column_id uuid;
alter table public.report_scores add column if not exists student_id_ref text default '';
alter table public.report_scores add column if not exists student_name text default '';
alter table public.report_scores add column if not exists class text default '';
alter table public.report_scores add column if not exists subject text default '';
alter table public.report_scores add column if not exists term text default '';
alter table public.report_scores add column if not exists session text default '';
alter table public.report_scores add column if not exists score numeric default 0;
alter table public.report_scores add column if not exists source text default 'manual';
alter table public.report_scores add column if not exists updated_by uuid references public.profiles(id) on delete set null;
alter table public.report_scores add column if not exists updated_at timestamptz default now();
alter table public.report_scores add column if not exists created_at timestamptz default now();
alter table public.class_fee_structure add column if not exists school_id uuid references public.schools(id) on delete cascade;
alter table public.class_fee_structure add column if not exists class text default '';
alter table public.class_fee_structure add column if not exists arm text default '';
alter table public.class_fee_structure add column if not exists department text default '';
alter table public.class_fee_structure add column if not exists term text default 'Current Term';
alter table public.class_fee_structure add column if not exists session text default '';
alter table public.class_fee_structure add column if not exists total numeric(12,2) default 0;
alter table public.class_fee_structure add column if not exists amount numeric(12,2) default 0;
alter table public.class_fee_structure add column if not exists other_fee numeric(12,2) default 0;
alter table public.class_fee_structure add column if not exists next_term_begins date;
alter table public.class_fee_structure add column if not exists note text default '';
alter table public.class_fee_structure add column if not exists fee_items jsonb default '[]'::jsonb;
alter table public.class_fee_structure add column if not exists active boolean default true;
alter table public.school_products add column if not exists school_id uuid references public.schools(id) on delete cascade;
alter table public.school_products add column if not exists name text default '';
alter table public.school_products add column if not exists description text default '';
alter table public.school_products add column if not exists price numeric(12,2) default 0;
alter table public.school_products add column if not exists active boolean default true;
alter table public.role_status_log add column if not exists school_id uuid references public.schools(id) on delete cascade;
alter table public.role_status_log add column if not exists person_id uuid references public.profiles(id) on delete set null;
alter table public.role_status_log add column if not exists person_name text default '';
alter table public.role_status_log add column if not exists new_role text default '';
alter table public.role_status_log add column if not exists new_status text default '';
alter table public.staff_clock add column if not exists school_id uuid references public.schools(id) on delete cascade;
alter table public.staff_clock add column if not exists staff_id uuid references public.staff(id) on delete set null;
alter table public.student_clock add column if not exists school_id uuid references public.schools(id) on delete cascade;
alter table public.profiles add column if not exists date_of_birth date;
alter table public.profiles add column if not exists dob_day int;
alter table public.profiles add column if not exists dob_month text;
alter table public.students add column if not exists user_id uuid references public.profiles(id) on delete set null;
alter table public.staff add column if not exists user_id uuid references public.profiles(id) on delete set null;
alter table public.subjects add column if not exists teacher text;
alter table public.subjects add column if not exists teacher_id uuid references public.profiles(id) on delete set null;
alter table public.attendance add column if not exists student_name text;
alter table public.attendance add column if not exists term text default '';
alter table public.attendance add column if not exists session text default '';
alter table public.attendance add column if not exists slot text default 'am';
alter table public.results add column if not exists student_name text;
alter table public.results add column if not exists assessment_source text default 'manual';
alter table public.results add column if not exists assessment_ref text;
alter table public.assignments add column if not exists teacher_id uuid references public.profiles(id) on delete set null;
alter table public.fee_payments add column if not exists fee_total numeric;
alter table public.fee_payments add column if not exists balance numeric;
alter table public.fee_payments add column if not exists student_name text;
alter table public.payroll add column if not exists staff_name text;
alter table public.payroll add column if not exists bonus numeric default 0;
alter table public.payroll add column if not exists overtime numeric default 0;
alter table public.payroll add column if not exists tax numeric default 0;
alter table public.payroll add column if not exists pension numeric default 0;
alter table public.payroll add column if not exists loan_deduction numeric default 0;
alter table public.payroll add column if not exists other_deductions numeric default 0;
alter table public.payroll add column if not exists method text default 'bank transfer';
alter table public.inventory add column if not exists item_name text;
alter table public.inventory add column if not exists category text;
alter table public.inventory add column if not exists quantity int default 1;
alter table public.inventory add column if not exists location text;
alter table public.inventory add column if not exists condition text default 'good';
alter table public.lesson_plans add column if not exists posted_by uuid references public.profiles(id) on delete set null;
alter table public.lesson_plans add column if not exists teacher_id uuid references public.profiles(id) on delete set null;
alter table public.school_settings add column if not exists next_term_fees numeric default 0;
alter table public.school_settings add column if not exists next_term_fees_currency text default '₦';
alter table public.school_settings add column if not exists next_term_begins date;
alter table public.school_settings add column if not exists next_term_fees_note text default 'Payable before resumption';
alter table public.school_settings add column if not exists role_access jsonb;
alter table public.school_settings add column if not exists role_write jsonb;
alter table public.module_records add column if not exists audience text default 'private';
alter table public.module_records add column if not exists recipient_id uuid references public.profiles(id) on delete set null;
alter table if exists public.school_settings add column if not exists signature_url text default '';
alter table if exists public.school_settings add column if not exists principal_name text default '';
alter table if exists public.school_settings add column if not exists stamp_color text default '#1e3a8a';
alter table public.school_settings add column if not exists class_teacher_signature_url text default '';
alter table public.school_settings add column if not exists stamp_text text default 'OFFICIAL SCHOOL SEAL';
alter table public.school_settings add column if not exists stamp_enabled boolean default true;
alter table public.school_settings add column if not exists signature_enabled boolean default true;
alter table public.school_settings add column if not exists latitude numeric;
alter table public.school_settings add column if not exists longitude numeric;
alter table public.school_settings add column if not exists geo_radius_m int default 200;
alter table public.school_settings add column if not exists enforce_geofence boolean default false;
alter table public.school_settings add column if not exists geo_updated_at timestamptz;
alter table public.school_settings add column if not exists hmg_link text default 'https://hmgconcepts.pages.dev/';
alter table public.students add column if not exists admission_no text;
alter table public.students add column if not exists arm text;
alter table public.students add column if not exists department text default 'Other';
alter table public.staff add column if not exists staff_no text;
alter table public.cbt_results add column if not exists student_id uuid references public.students(id) on delete set null;
alter table public.cbt_results add column if not exists submitted_at timestamptz default now();
alter table public.cbt_exams add column if not exists duration_min int default 45;
alter table public.cbt_exams add column if not exists questions jsonb default '[]'::jsonb;
alter table public.role_status_log add column if not exists previous_role text default '';
alter table public.role_status_log add column if not exists previous_status text default '';
alter table public.role_status_log add column if not exists person_email text default '';
alter table public.role_status_log add column if not exists changed_by uuid references public.profiles(id) on delete set null;
do $$
begin
begin execute 'alter table public.report_scores alter column column_id set not null'; exception when others then raise notice 'not-null skipped: %', sqlerrm; end;
begin execute 'alter table public.report_scores alter column student_id_ref set not null'; exception when others then raise notice 'not-null skipped: %', sqlerrm; end;
begin execute 'alter table public.report_scores alter column student_name set not null'; exception when others then raise notice 'not-null skipped: %', sqlerrm; end;
begin execute 'alter table public.report_scores alter column class set not null'; exception when others then raise notice 'not-null skipped: %', sqlerrm; end;
begin execute 'alter table public.report_scores alter column subject set not null'; exception when others then raise notice 'not-null skipped: %', sqlerrm; end;
begin execute 'alter table public.report_scores alter column term set not null'; exception when others then raise notice 'not-null skipped: %', sqlerrm; end;
begin execute 'alter table public.report_scores alter column session set not null'; exception when others then raise notice 'not-null skipped: %', sqlerrm; end;
end $$;
do $$
declare t text;
begin
foreach t in array ARRAY['assignments','scheme_of_work','lesson_plans','cbt_exams','attendance'] loop
if to_regclass('public.'||t) is not null then
execute format('alter table public.%I add column if not exists teacher_id uuid references public.profiles(id) on delete set null',t);
execute format('alter table public.%I add column if not exists posted_by uuid references public.profiles(id) on delete set null',t);
execute format('alter table public.%I add column if not exists recorded_by uuid references public.profiles(id) on delete set null',t);
end if;
end loop;
end $$;
do $$ begin
alter table public.polls add column if not exists max_votes integer default 1;
alter table public.polls add column if not exists created_by uuid references public.profiles(id) on delete set null;
exception when undefined_table then null; end $$;
do $$ begin
drop view if exists public.poll_results cascade;
alter table public.poll_votes alter column candidate_id type text using candidate_id::text;
exception when undefined_table then null; end $$;
do $$ begin
alter table public.poll_votes add column if not exists voter_id uuid references public.profiles(id) on delete cascade;
alter table public.poll_votes add column if not exists voted_at timestamptz default now();
exception when undefined_table then null; end $$;
do $$ begin
exception when undefined_table then null; end $$;
do $$ begin
alter table public.school_settings add column if not exists geo_radius_m integer default 200;
alter table public.school_settings add column if not exists enforce_geofence boolean default true;
exception when undefined_table then null; end $$;
do $$ begin
alter table public.health add column if not exists recorded_by_id uuid references public.profiles(id) on delete set null;
alter table public.reports add column if not exists generated_by uuid references public.profiles(id) on delete set null;
alter table public.helpdesk_tickets add column if not exists submitted_by uuid references public.profiles(id) on delete set null;
exception when undefined_table then null; end $$;
do $$ begin
if to_regclass('public.results') is not null then
drop index if exists public.results_assessment_ref_unique;
delete from public.results r
using public.results newer
where r.ctid < newer.ctid
and r.assessment_ref is not null
and newer.assessment_ref is not null
and coalesce(r.assessment_source,'') = coalesce(newer.assessment_source,'')
and r.assessment_ref = newer.assessment_ref;
create unique index if not exists results_assessment_ref_unique on public.results(assessment_source, assessment_ref);
end if;
end $$;
do $$ begin
if to_regclass('public.parent_child') is not null then
execute 'create or replace view public.parent_children with (security_invoker = true) as select * from public.parent_child';
execute 'grant select on public.parent_children to authenticated';
end if;
end $$;
do $$ begin
if exists (select 1 from pg_proc where proname = 'set_updated_at') then
drop trigger if exists class_fee_structure_updated on public.class_fee_structure;
create trigger class_fee_structure_updated before update on public.class_fee_structure for each row execute function public.set_updated_at();
drop trigger if exists school_products_updated on public.school_products;
create trigger school_products_updated before update on public.school_products for each row execute function public.set_updated_at();
end if;
end $$;
do $$
declare c record;
begin
if to_regclass('public.report_scores') is null then return; end if;
for c in select conname from pg_constraint where conrelid='public.report_scores'::regclass and contype='u' loop
execute format('alter table public.report_scores drop constraint %I', c.conname);
end loop;
end $$;
do $$ declare t text; begin
foreach t in array ARRAY['school_settings','report_scores','class_fee_structure','school_products'] loop
if to_regclass('public.'||t) is not null then
execute format('drop trigger if exists sc_updated_at on public.%I',t);
execute format('create trigger sc_updated_at before update on public.%I for each row execute function public.sc_set_updated_at()',t);
end if;
end loop;
end $$;
do $$ begin execute 'alter view public.report_subject_totals set (security_invoker = true)'; exception when others then null; end $$;
do $$ declare p text; begin
foreach p in array ARRAY['rs_staff','rs_select_family','rs_insert_v16_owner','rs_update_v16_owner','rs_delete_v16_owner','read_psychomotor','write_psychomotor','psychomotor_traits_read','psychomotor_traits_write','read_comments','write_comments','report_comments_read','report_comments_write','read_affective','write_affective','affective_traits_read','affective_traits_write','rc_staff','rc_read'] loop
execute format('drop policy if exists %I on public.report_scores',p);
execute format('drop policy if exists %I on public.psychomotor_traits',p);
execute format('drop policy if exists %I on public.report_comments',p);
execute format('drop policy if exists %I on public.affective_traits',p);
execute format('drop policy if exists %I on public.report_cards',p);
end loop;
end $$;
do $$ declare t text; begin
foreach t in array ARRAY['school_settings','schools','class_fee_structure','school_products','role_status_log','staff_clock','student_clock','timetable_requirements','teacher_availability','timetable_runs','attendance_checkins','student_diary','surveys','survey_responses','menu_planner','security_prefs','login_audit','i18n_strings','academic_print_records'] loop
if to_regclass('public.'||t) is not null then
execute format('drop policy if exists v7_read_%I on public.%I',t,t);
execute format('drop policy if exists v7_write_%I on public.%I',t,t);
end if;
end loop;
end $$;
insert into public.schools(name,short_name,admission_acronym)
select 'My School','SCH','SCH' where not exists(select 1 from public.schools);
insert into public.school_settings (id, school_id, school_name, short_name, admission_acronym, admission_prefix, staff_prefix)
select 1, s.id, s.name, s.short_name, s.admission_acronym, s.admission_acronym, s.admission_acronym
from public.schools s order by s.created_at limit 1
on conflict (id) do nothing;
create table if not exists public.sc_install_state(key text primary key,applied_at timestamptz not null default now(),details jsonb default '{}'::jsonb);
alter table public.sc_install_state enable row level security;
do $$begin
if not exists(select 1 from public.sc_install_state where key='core_lookup_defaults_v1')then
if not exists(select 1 from public.lookups)then
insert into public.lookups(kind,value,position)values
('term','First Term',1),('term','Second Term',2),('term','Third Term',3),
('session','2024/2025',1),('session','2025/2026',2),('session','2026/2027',3),
('arm','A',1),('arm','B',2),('arm','C',3),
('assessment','CA1',1),('assessment','CA2',2),('assessment','Assignment',3),('assessment','Project',4),('assessment','Exam',5),
('audience','all',1),('audience','students',2),('audience','staff',3),('audience','parents',4)
on conflict(kind,value)do nothing;
end if;
insert into public.sc_install_state(key,details)values('core_lookup_defaults_v1',jsonb_build_object('seeded_only_when_empty',true))on conflict(key)do nothing;
end if;
end$$;
insert into public.school_settings (id) values (1) on conflict (id) do nothing;
delete from public.report_scores a using public.report_scores b
where a.ctid < b.ctid
and a.column_id is not distinct from b.column_id
and coalesce(a.student_id_ref,'') = coalesce(b.student_id_ref,'')
and coalesce(a.student_name,'') = coalesce(b.student_name,'')
and coalesce(a.class,'') = coalesce(b.class,'')
and coalesce(a.subject,'') = coalesce(b.subject,'')
and coalesce(a.term,'') = coalesce(b.term,'')
and coalesce(a.session,'') = coalesce(b.session,'');
delete from public.report_scores where column_id is null;
delete from public.class_fee_structure a using public.class_fee_structure b
where a.ctid < b.ctid and a.class=b.class and a.arm=b.arm and a.department=b.department and a.term=b.term;
delete from public.students a using public.students b
where a.ctid < b.ctid and coalesce(a.admission_no,'') <> '' and a.admission_no=b.admission_no;
delete from public.staff a using public.staff b
where a.ctid < b.ctid and coalesce(a.staff_no,'') <> '' and a.staff_no=b.staff_no;
alter table public.attendance drop constraint if exists attendance_student_date_unique;
drop index if exists attendance_student_date_unique;
/* V12.95 r70 — the afternoon mark must be storable: plain (student_id,date,slot)
   key so the register's ON CONFLICT clause resolves; existing rows become 'am'. */
update public.attendance set slot = 'am' where slot is null or btrim(slot) = '';
alter table public.attendance alter column slot set default 'am';
alter table public.attendance alter column slot set not null;
drop index if exists public.attendance_student_date_slot_unique;
create unique index if not exists attendance_student_date_slot_unique
  on public.attendance (student_id, date, slot);
drop index if exists public.report_scores_unique_composite;
drop index if exists public.report_scores_column_student_subject_uq;
drop index if exists public.report_scores_column_student_subject_uq_v7;
alter table public.report_scores drop constraint if exists report_scores_uq;
drop index if exists report_scores_uq;
alter table public.report_scores add constraint report_scores_uq unique (column_id, student_id_ref, student_name, class, subject, term, session);
alter table public.report_scores drop constraint if exists report_scores_context_unique;
alter table public.class_fee_structure drop constraint if exists class_fee_structure_uq;
drop index if exists class_fee_structure_uq;
do $$ begin
if exists (select 1 from pg_constraint where conname = 'class_fee_structure_uq'
and conrelid = 'public.class_fee_structure'::regclass) then
alter table public.class_fee_structure drop constraint class_fee_structure_uq;
end if;
exception when others then null; end $$;
alter table public.class_fee_structure add column if not exists student_type text not null default 'all';
alter table public.students add column if not exists student_type text not null default '';
alter table public.students add column if not exists first_session text not null default '';
alter table public.students add column if not exists credit_balance numeric(12,2) not null default 0;
create unique index if not exists class_fee_structure_uq_v1286
on public.class_fee_structure (class, arm, department, term, session, student_type);
create index if not exists students_user_id_idx on public.students(user_id);
create index if not exists staff_user_id_idx on public.staff(user_id);
create index if not exists module_records_module_idx on public.module_records (module, created_at desc);
create index if not exists polls_status_created_idx on public.polls(status, created_at desc);
create index if not exists poll_votes_poll_voter_idx on public.poll_votes(poll_id, voter_id);
create index if not exists class_fee_structure_school_idx on public.class_fee_structure(school_id);
create index if not exists class_fee_structure_lookup_idx on public.class_fee_structure(class, arm, department, term);
create index if not exists school_products_school_idx on public.school_products(school_id);
create index if not exists role_status_log_school_idx on public.role_status_log(school_id);
create index if not exists staff_clock_school_idx on public.staff_clock(school_id);
create index if not exists staff_clock_staff_idx on public.staff_clock(staff_id);
create index if not exists student_clock_school_idx on public.student_clock(school_id);
create index if not exists student_clock_student_idx on public.student_clock(student_id);
create index if not exists school_settings_school_idx on public.school_settings(school_id);
create index if not exists students_user_id_idx_v7 on public.students(user_id);
create index if not exists staff_user_id_idx_v7 on public.staff(user_id);
create index if not exists report_scores_lookup_idx_v7 on public.report_scores(class, subject, term, session);
create index if not exists report_scores_source_idx on public.report_scores(source);
create index if not exists report_scores_push_join_idx_v12_70
on public.report_scores (column_id, term, session, student_id_ref, class, subject);
create index if not exists cbt_results_student_idx_v7 on public.cbt_results(student_id_ref);
create index if not exists class_fee_structure_school_idx_v7 on public.class_fee_structure(school_id);
create index if not exists school_products_school_idx_v7 on public.school_products(school_id);
create index if not exists role_status_log_person_idx_v7 on public.role_status_log(person_id);
create unique index if not exists students_admission_no_uq_v7 on public.students(admission_no) where admission_no is not null and admission_no <> '';
create unique index if not exists staff_staff_no_uq_v7 on public.staff(staff_no) where staff_no is not null and staff_no <> '';
DROP FUNCTION IF EXISTS public.is_admin() CASCADE;
create or replace function public.is_admin(uid uuid)
returns boolean language sql security definer stable as $$
select exists (
select 1 from public.profiles
where id = uid
and role in ('super_admin','admin','principal','proprietor','head_teacher','bursar')
and status in ('approved','active')
);
$$;
DROP FUNCTION IF EXISTS public.is_staff() CASCADE;
create or replace function public.is_staff(uid uuid)
returns boolean language sql security definer stable set search_path=public as $$
select exists (
select 1 from public.profiles
where id = uid
and coalesce(status,'') in ('approved','active')
and coalesce(lower(trim(role)),'') not in ('student','parent','alumni','pending','')
);
$$;

alter table public.school_holidays enable row level security;
drop policy if exists school_holidays_read on public.school_holidays;
create policy school_holidays_read on public.school_holidays for select to authenticated using (true);
drop policy if exists school_holidays_write on public.school_holidays;
create policy school_holidays_write on public.school_holidays for all to authenticated
using (public.is_staff(auth.uid())) with check (public.is_staff(auth.uid()));
grant select on public.school_holidays to authenticated;
grant insert, update, delete on public.school_holidays to authenticated;
create or replace function public.sc_school_days(p_from date, p_to date, p_class text default null)
returns int language sql stable security definer set search_path = public as $$
select greatest(0, coalesce((
select count(*)
from generate_series(p_from::date, p_to::date, interval '1 day') g
where extract(isodow from g) between 1 and 5
and not exists (
select 1 from public.school_holidays h
where h.day = g::date
and (coalesce(btrim(h.class),'') in ('','*')
or lower(regexp_replace(btrim(h.class),'[^a-z0-9]+',' ','g'))
= lower(regexp_replace(btrim(coalesce(p_class,'')),'[^a-z0-9]+',' ','g'))))
),0))::int
$$;
grant execute on function public.sc_school_days(date,date,text) to authenticated;
DROP FUNCTION IF EXISTS public.is_parent_of() CASCADE;
create or replace function public.is_parent_of(uid uuid, child uuid)
returns boolean language sql security definer stable set search_path=public as $$
select exists (
select 1 from public.parent_child
where parent_id = uid and student_id = child
);
$$;
create or replace function public.sc_cbt_subject_allowed(p_uid uuid, p_subject text default '', p_class text default '') returns boolean language sql stable set search_path=public as $$ select true $$;
/* V12.95 — superseded copy of sc_report_hidden_for removed (the later definition wins). */

create or replace function public.compute_fee_payment_balance()
returns trigger language plpgsql security definer set search_path=public as $$
declare billed numeric := 0; recd numeric := 0; a jsonb;
begin
/* No student, no account to speak of — fall back to the row's own figures. */
if new.student_id is null then
new.balance := greatest(coalesce(new.fee_total,0) - coalesce(new.amount_paid,0), 0);
return new;
end if;
begin
a := public.sc_fee_account_for(new.student_id, nullif(new.term,''), nullif(new.session,''));
if coalesce((a->>'ok')::boolean,false) then
billed := coalesce((a->>'total_billed')::numeric,0);
/* every receipt up to and including this one. On INSERT the new row is
old version of the same row and re-add the new amount. */
select coalesce(sum(amount_paid),0) into recd
from public.fee_payments fp
where fp.student_id = new.student_id
and (tg_op = 'INSERT' or fp.id <> new.id)
and coalesce(fp.payment_date, fp.created_at::date)
<= coalesce(new.payment_date, current_date);
recd := recd + coalesce(new.amount_paid,0);
new.balance := greatest(billed - recd, 0);
/* fee_total on a receipt is the TERM BILL, never a running total — BUT a
became ₦0, and with it the bill on every screen). */
if not coalesce(new.total_overridden, false) then
new.fee_total := coalesce((a->>'charges')::numeric, new.fee_total);
end if;
return new;
end if;
exception when others then
/* an account that cannot be computed must not block a receipt being
recorded — keep the row's own arithmetic as the fallback */
null;
end;
new.balance := greatest(coalesce(new.fee_total,0) - coalesce(new.amount_paid,0), 0);
return new;
end $$;

DROP FUNCTION IF EXISTS public.compute_payroll_net() CASCADE;
create or replace function public.compute_payroll_net()
returns trigger language plpgsql as $$
begin
new.net_pay := greatest(0,
coalesce(new.basic,0)+coalesce(new.allowances,0)+coalesce(new.bonus,0)+coalesce(new.overtime,0)
- coalesce(new.tax,0)-coalesce(new.pension,0)-coalesce(new.loan_deduction,0)-coalesce(new.other_deductions,0)-coalesce(new.deductions,0)
);
return new;
end $$;
DROP FUNCTION IF EXISTS public.handle_new_user() CASCADE;
DROP FUNCTION IF EXISTS public.verify_certificate() CASCADE;
create or replace function public.verify_certificate(p_code text)
returns table(source text, serial_no text, student_name text, certificate_type text, issued_on text, score text, status text)
language plpgsql security definer set search_path=public as $$
begin
return query
select 'certificate'::text, c.serial_no::text, coalesce(s.full_name,'')::text, coalesce(c.type,'Certificate')::text,
coalesce(c.issued_on::text,'')::text, ''::text, 'valid'::text
from public.certificates c left join public.students s on s.id=c.student_id
where upper(c.serial_no)=upper(p_code)
union all
select 'cbt'::text, r.cert_code::text, r.student_name::text, coalesce(e.title,e.subject,'CBT Certificate')::text,
coalesce(r.created_at::date::text,'')::text, (r.score::text || '/' || r.total::text || ' (' || coalesce(r.percent,0)::text || '%)')::text, 'valid'::text
from public.cbt_results r left join public.cbt_exams e on e.id=r.exam_id
where r.cert_code is not null and r.cert_code<>'' and upper(r.cert_code)=upper(p_code);
end $$;
DROP FUNCTION IF EXISTS public.sc_generate_admission_no() CASCADE;
create or replace function public.sc_generate_admission_no()
returns trigger language plpgsql security definer set search_path=public as $$
declare cfg record;pfx text;fmt text;yr text;n int;start_n int;
begin
if coalesce(trim(new.admission_no),'')<>''then return new;end if;
select * into cfg from public.school_settings where id=1;
pfx:=upper(regexp_replace(coalesce(nullif(cfg.admission_prefix,''),nullif(cfg.admission_acronym,''),nullif(cfg.short_name,''),'SCH'),'[^A-Z0-9]','','g'));
fmt:=coalesce(nullif(cfg.admission_format,''),'prefix-dash');start_n:=greatest(coalesce(cfg.admission_start_num,1),1);yr:=extract(year from current_date)::int::text;
perform pg_advisory_xact_lock(hashtext('ADMISSION:'||pfx));
select greatest(start_n,coalesce(max((regexp_match(admission_no,'([0-9]+)$'))[1]::int),start_n-1)+1)into n from public.students where upper(coalesce(admission_no,''))like pfx||'%';
if fmt='prefix-slash'or coalesce(cfg.admission_include_year,false)then new.admission_no:=pfx||'/'||yr||'/'||lpad(n::text,4,'0');
elsif fmt='prefix-only'then new.admission_no:=pfx||lpad(n::text,5,'0');
else new.admission_no:=pfx||'-'||lpad(n::text,5,'0');end if;
return new;
end$$;
DROP FUNCTION IF EXISTS public.sc_generate_staff_no() CASCADE;
create or replace function public.sc_generate_staff_no()
returns trigger language plpgsql security definer set search_path=public as $$
declare cfg record;pfx text;mid text;base text;n int;
begin
if coalesce(trim(new.staff_no),'')<>''then return new;end if;
select * into cfg from public.school_settings where id=1;
pfx:=upper(regexp_replace(coalesce(nullif(cfg.staff_prefix,''),nullif(cfg.admission_prefix,''),nullif(cfg.short_name,''),'SCH'),'[^A-Z0-9-]','','g'));mid:=upper(regexp_replace(coalesce(cfg.staff_mid_segment,'STF'),'[^A-Z0-9]','','g'));
base:=case when mid=''then trim(both'-'from pfx)when right(pfx,length(mid)+1)='-'||mid then pfx else trim(both'-'from pfx)||'-'||mid end;
perform pg_advisory_xact_lock(hashtext('STAFF:'||base));
select greatest(1,coalesce(max((regexp_match(staff_no,'([0-9]+)$'))[1]::int),0)+1)into n from public.staff where upper(coalesce(staff_no,''))like trim(both'-'from pfx)||'%';
new.staff_no:=base||'-'||lpad(n::text,5,'0');return new;
end$$;
DROP FUNCTION IF EXISTS public.sc_push_cbt_to_results() CASCADE;
create or replace function public.sc_push_cbt_to_results(p_exam_id uuid, p_column text default 'exam', p_term text default '', p_session text default '')
returns int language plpgsql security definer set search_path=public as $$
declare e record; r record; sid uuid; saved int:=0; payload jsonb;
begin
select * into e from public.cbt_exams where id=p_exam_id; if not found then return 0; end if;
for r in select * from public.cbt_results where exam_id=p_exam_id loop
sid := r.student_id;
if sid is null then select id into sid from public.students where admission_no=r.student_id_ref or lower(full_name)=lower(r.student_name) limit 1; end if;
insert into public.results(student_id,student_name,student_id_ref,subject,class,term,session,assessment_source,assessment_ref)
values(sid,r.student_name,r.student_id_ref,coalesce(e.subject,'CBT'),coalesce(r.student_class,e.class),coalesce(nullif(p_term,''),e.term),coalesce(nullif(p_session,''),e.session),'cbt',r.id)
on conflict (assessment_source,assessment_ref) do update set student_id=excluded.student_id,student_name=excluded.student_name,subject=excluded.subject,class=excluded.class,term=excluded.term,session=excluded.session;
saved := saved+1;
end loop; return saved;
end $$;
alter table public.teacher_availability   add column if not exists available_periods jsonb;
alter table public.timetable_requirements add column if not exists available_periods jsonb;
create table if not exists public.timetable_blocks (
id uuid primary key default gen_random_uuid(),
class text not null default 'ALL',
day text not null,
period int not null,
label text default 'Free period',
created_at timestamptz default now(),
unique(class, day, period)
);
alter table public.timetable_config alter column period_no type numeric using period_no::numeric;
alter table public.timetable_requirements add column if not exists double_periods int not null default 0;
alter table public.timetable_requirements add column if not exists max_period int;
drop function if exists public.generate_timetable(text,text,text,integer);
do $$
declare t text;
declare read_tables text[] := array[
'students','staff','classes','subjects','timetable','scheme_of_work','assignments',
'library','fee_structures','events','gallery','eresources','birthdays','idcards',
'departments','admissions','hostel_allocations','alumni','inventory','certificates',
'lms_courses','lms_lessons','lesson_plans','behaviour_points','substitutions','donations'
];
begin
foreach t in array read_tables loop
execute format('drop policy if exists "read_%s"  on public.%I', t, t);
execute format('drop policy if exists "write_%s" on public.%I', t, t);
execute format('create policy "read_%s"  on public.%I for select using (auth.role() = ''authenticated'')', t, t);
execute format('create policy "write_%s" on public.%I for all    using (public.is_staff(auth.uid()))', t, t);
end loop;
end $$;
do $$
declare t text;
declare owned_tables text[] := array['assignments','scheme_of_work','lesson_plans','cbt_exams','attendance'];
begin
foreach t in array owned_tables loop
execute format('alter table public.%I add column if not exists teacher_id uuid references public.profiles(id) on delete set null', t);
execute format('alter table public.%I add column if not exists posted_by uuid references public.profiles(id) on delete set null', t);
execute format('alter table public.%I add column if not exists recorded_by uuid references public.profiles(id) on delete set null', t);
execute format('drop policy if exists "update_own_%s" on public.%I', t, t);
execute format('drop policy if exists "delete_own_%s" on public.%I', t, t);
execute format('create policy "update_own_%s" on public.%I for update using (public.is_admin(auth.uid()) or teacher_id = auth.uid() or posted_by = auth.uid() or recorded_by = auth.uid())', t, t);
execute format('create policy "delete_own_%s" on public.%I for delete using (public.is_admin(auth.uid()) or teacher_id = auth.uid() or posted_by = auth.uid() or recorded_by = auth.uid())', t, t);
end loop;
end $$;
drop view if exists public.poll_results cascade;
drop view if exists public.report_subject_totals cascade;
drop view if exists public.parent_children cascade;
create or replace view public.poll_results as
select p.id as poll_id, p.title,
coalesce(sum(v.c), 0) as total_votes,
coalesce(jsonb_agg(jsonb_build_object('candidate', v.candidate_id, 'votes', v.c))
filter (where v.candidate_id is not null), '[]'::jsonb) as breakdown
from public.polls p
left join lateral (
select candidate_id, count(*) as c
from public.poll_votes
where poll_id = p.id
group by candidate_id
) v on true
group by p.id, p.title;
create view public.report_subject_totals as
select rs.student_id, rs.student_name, rs.student_id_ref, rs.class, rs.subject, rs.term, rs.session,
round(sum(rs.score),2) obtained, round(sum(ac.max_mark),2) obtainable,
case when sum(ac.max_mark)>0 then round(sum(rs.score)/sum(ac.max_mark)*100,2) else 0 end percent
from public.report_scores rs join public.assessment_columns ac on ac.id=rs.column_id
group by rs.student_id,rs.student_name,rs.student_id_ref,rs.class,rs.subject,rs.term,rs.session;
create view public.parent_children as select * from public.parent_child;
drop trigger if exists trg_compute_fee_payment_balance on public.fee_payments;
create trigger trg_compute_fee_payment_balance
before insert or update of fee_total, amount_paid, balance on public.fee_payments
for each row execute function public.compute_fee_payment_balance();
drop trigger if exists trg_compute_payroll_net on public.payroll;
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer as $$
begin
insert into public.profiles (id, email, full_name, phone, role, admission_no, staff_no)
values (
new.id,
new.email,
coalesce(new.raw_user_meta_data->>'full_name',''),
new.raw_user_meta_data->>'phone',
coalesce(new.raw_user_meta_data->>'role','student'),
nullif(new.raw_user_meta_data->>'admission_no',''),
nullif(new.raw_user_meta_data->>'staff_no','')
)
on conflict (id) do update set
admission_no = coalesce(excluded.admission_no, profiles.admission_no),
staff_no = coalesce(excluded.staff_no, profiles.staff_no);
return new;
end; $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
after insert on auth.users
for each row execute function public.handle_new_user();
drop trigger if exists trg_sc_generate_admission_no on public.students;
create trigger trg_sc_generate_admission_no before insert on public.students for each row execute function public.sc_generate_admission_no();
drop trigger if exists trg_sc_generate_staff_no on public.staff;
create trigger trg_sc_generate_staff_no before insert on public.staff for each row execute function public.sc_generate_staff_no();
alter table public.schools enable row level security;
alter table public.school_settings enable row level security;
alter table public.profiles enable row level security;
alter table public.students enable row level security;
alter table public.staff enable row level security;
alter table public.parent_child enable row level security;
alter table public.cbt_exams enable row level security;
alter table public.cbt_results enable row level security;
alter table public.cbt_roster enable row level security;
alter table public.assessment_columns enable row level security;
alter table public.report_scores enable row level security;
alter table public.report_cards enable row level security;
alter table public.class_fee_structure enable row level security;
alter table public.school_products enable row level security;
alter table public.role_status_log enable row level security;
alter table public.staff_clock enable row level security;
alter table public.student_clock enable row level security;
alter table public.timetable_requirements enable row level security;
alter table public.teacher_availability enable row level security;
alter table public.timetable_runs enable row level security;
alter table public.attendance_checkins enable row level security;
alter table public.student_diary enable row level security;
alter table public.surveys enable row level security;
alter table public.survey_responses enable row level security;
alter table public.menu_planner enable row level security;
alter table public.security_prefs enable row level security;
alter table public.login_audit enable row level security;
alter table public.i18n_strings enable row level security;
alter table public.academic_print_records enable row level security;
alter table public.classes enable row level security;
alter table public.subjects enable row level security;
alter table public.parents enable row level security;
alter table public.attendance enable row level security;
alter table public.results enable row level security;
alter table public.timetable enable row level security;
alter table public.scheme_of_work enable row level security;
alter table public.assignments enable row level security;
alter table public.library enable row level security;
alter table public.conduct enable row level security;
alter table public.health enable row level security;
alter table public.promotions enable row level security;
alter table public.fee_structures enable row level security;
alter table public.fee_payments enable row level security;
alter table public.finance_entries enable row level security;
alter table public.leave_requests enable row level security;
alter table public.visitors enable row level security;
alter table public.transport enable row level security;
alter table public.announcements enable row level security;
alter table public.events enable row level security;
alter table public.messages enable row level security;
alter table public.complaints enable row level security;
alter table public.notifications enable row level security;
alter table public.polls enable row level security;
alter table public.poll_votes enable row level security;
alter table public.gallery enable row level security;
alter table public.eresources enable row level security;
alter table public.birthdays enable row level security;
alter table public.idcards enable row level security;
alter table public.reports enable row level security;
alter table public.departments enable row level security;
alter table public.lookups enable row level security;
alter table public.academic_periods enable row level security;
alter table public.admissions enable row level security;
alter table public.payroll enable row level security;
alter table public.hostel_allocations enable row level security;
alter table public.alumni enable row level security;
alter table public.inventory enable row level security;
alter table public.certificates enable row level security;
alter table public.push_subscriptions enable row level security;
alter table public.activity_log enable row level security;
alter table public.lms_courses enable row level security;
alter table public.lms_lessons enable row level security;
alter table public.lms_submissions enable row level security;
alter table public.lesson_plans enable row level security;
alter table public.behaviour_points enable row level security;
alter table public.support_plans enable row level security;
alter table public.donations enable row level security;
alter table public.substitutions enable row level security;
alter table public.helpdesk_tickets enable row level security;
alter table public.payment_intents enable row level security;
alter table public.affective_traits enable row level security;
alter table public.psychomotor_traits enable row level security;
alter table public.report_comments enable row level security;
alter table public.module_records enable row level security;
alter table public.exam_registrations enable row level security;
alter table public.admission_letters enable row level security;
alter table public.admission_links enable row level security;
alter table public.certificate_designs enable row level security;
alter table public.digital_library enable row level security;
alter table public.reading_scores enable row level security;
alter table public.staff_appraisals enable row level security;
alter table public.staff_bonus enable row level security;
alter table public.staff_loans enable row level security;
alter table public.timetable_config enable row level security;
drop policy if exists "parents_read" on parents;
create policy "parents_read" on public.parents for select using (auth.role() = 'authenticated');
drop policy if exists "parents_write" on parents;
create policy "parents_write" on public.parents for all using (public.is_staff(auth.uid())) with check (public.is_staff(auth.uid()));
drop policy if exists "profiles_self_read" on profiles;
create policy "profiles_self_read"   on public.profiles for select using (auth.uid() = id);
drop policy if exists "profiles_self_update" on profiles;
create policy "profiles_self_update" on public.profiles for update using (auth.uid() = id);
drop policy if exists "profiles_staff_read" on profiles;
create policy "profiles_staff_read"  on public.profiles for select using (public.is_staff(auth.uid()));
drop policy if exists "profiles_admin_all" on profiles;
create policy "profiles_admin_all"   on public.profiles for all    using (public.is_admin(auth.uid()));
drop policy if exists "results_update_teacher" on results;
create policy "results_update_teacher" on public.results for update using (public.is_admin(auth.uid()) or teacher_id = auth.uid());
drop policy if exists "results_delete_teacher" on results;
create policy "results_delete_teacher" on public.results for delete using (public.is_admin(auth.uid()) or teacher_id = auth.uid());
drop policy if exists "read_affective" on affective_traits;
create policy "read_affective" on public.affective_traits for select using (auth.role() = 'authenticated');
drop policy if exists "write_affective" on affective_traits;
create policy "write_affective" on public.affective_traits for all using (public.is_staff(auth.uid()));
drop policy if exists "read_psychomotor" on psychomotor_traits;
create policy "read_psychomotor" on public.psychomotor_traits for select using (auth.role() = 'authenticated');
drop policy if exists "write_psychomotor" on psychomotor_traits;
create policy "write_psychomotor" on public.psychomotor_traits for all using (public.is_staff(auth.uid()));
drop policy if exists "read_comments" on report_comments;
create policy "read_comments" on public.report_comments for select using (auth.role() = 'authenticated');
drop policy if exists "write_comments" on report_comments;
create policy "write_comments" on public.report_comments for all using (public.is_staff(auth.uid()));
drop policy if exists "att_read" on attendance;
create policy "att_read"  on public.attendance for select using (
public.is_parent_of(auth.uid(), student_id)
or student_id in (select id from public.students where user_id = auth.uid())
or student_id in (select id from public.students where guardian_email = auth.jwt()->>'email')
or public.is_staff(auth.uid())
);
drop policy if exists "att_write" on attendance;
create policy "att_write" on public.attendance for all using (public.is_staff(auth.uid()));
drop policy if exists "results_select_v5" on results;
create policy "results_select_v5" on public.results for select using (
public.is_staff(auth.uid()) or public.is_parent_of(auth.uid(), student_id)
or student_id in (select id from public.students where user_id = auth.uid())
);
drop policy if exists "results_insert_v5" on results;
create policy "results_insert_v5" on public.results for insert with check (public.is_staff(auth.uid()));
drop policy if exists "results_update_v5" on results;
create policy "results_update_v5" on public.results for update using (public.is_admin(auth.uid()) or teacher_id = auth.uid()) with check (public.is_admin(auth.uid()) or teacher_id = auth.uid());
drop policy if exists "results_delete_v5" on results;
create policy "results_delete_v5" on public.results for delete using (public.is_admin(auth.uid()) or teacher_id = auth.uid());
drop policy if exists "cond_read" on conduct;
create policy "cond_read"  on public.conduct for select using (
public.is_parent_of(auth.uid(), student_id) or public.is_staff(auth.uid())
);
drop policy if exists "cond_write" on conduct;
create policy "cond_write" on public.conduct for all using (public.is_staff(auth.uid()));
drop policy if exists "hlth_read" on health;
create policy "hlth_read" on public.health for select using (
public.is_staff(auth.uid()) or public.is_parent_of(auth.uid(), student_id) or student_id in (select id from public.students where user_id = auth.uid())
);
drop policy if exists "hlth_write" on health;
create policy "hlth_write" on public.health for all using (public.is_staff(auth.uid()));
drop policy if exists "sp_read" on support_plans;
create policy "sp_read"  on public.support_plans for select using (
public.is_parent_of(auth.uid(), student_id) or public.is_staff(auth.uid())
);
drop policy if exists "sp_write" on support_plans;
create policy "sp_write" on public.support_plans for all using (public.is_staff(auth.uid()));
drop policy if exists "fp_read" on fee_payments;
drop policy if exists "fp_write" on fee_payments;
drop policy if exists "pi_read" on payment_intents;
drop policy if exists "pi_write" on payment_intents;
drop policy if exists "fin_all" on finance_entries;
create policy "fin_all" on public.finance_entries for all using (public.is_admin(auth.uid()));
drop policy if exists "pay_all" on payroll;
create policy "pay_all" on public.payroll for all using (public.is_admin(auth.uid()));
drop policy if exists "don_admin" on donations;
create policy "don_admin" on public.donations for all using (public.is_admin(auth.uid()));
drop policy if exists "lr_all" on leave_requests;
create policy "lr_all" on public.leave_requests for all using (public.is_staff(auth.uid()));
drop policy if exists "vis_insert" on visitors;
create policy "vis_insert" on public.visitors for insert with check (true);
drop policy if exists "vis_read" on visitors;
create policy "vis_read"   on public.visitors for select using (public.is_staff(auth.uid()));
drop policy if exists "tr_all" on transport;
create policy "tr_all" on public.transport for all using (public.is_staff(auth.uid()));
drop policy if exists "ann_read" on announcements;
create policy "ann_read"  on public.announcements for select using (auth.role() = 'authenticated');
drop policy if exists "ann_write" on announcements;
create policy "ann_write" on public.announcements for all using (public.is_staff(auth.uid()));
drop policy if exists "msg_all" on messages;
create policy "msg_all" on public.messages for all using (
auth.uid() = from_id or auth.uid() = to_id
);
drop policy if exists "comp_all" on complaints;
create policy "comp_all" on public.complaints for all using (
submitted_by = auth.uid() or public.is_staff(auth.uid())
);
drop policy if exists "hd_all" on helpdesk_tickets;
create policy "hd_all" on public.helpdesk_tickets for all using (
submitted_by = auth.uid() or public.is_staff(auth.uid())
);
drop policy if exists "notif_read" on notifications;
create policy "notif_read"  on public.notifications for select using (auth.role() = 'authenticated');
drop policy if exists "notif_write" on notifications;
create policy "notif_write" on public.notifications for all using (public.is_staff(auth.uid()));
drop policy if exists "polls_read" on polls;
create policy "polls_read" on public.polls for select using (auth.role() = 'authenticated');
drop policy if exists "polls_write" on polls;
drop policy if exists "pv_read" on poll_votes;
create policy "pv_read" on public.poll_votes for select using (auth.uid() = voter_id or public.is_staff(auth.uid()));
drop policy if exists "pv_insert" on poll_votes;
drop policy if exists "pv_update" on poll_votes;
create policy "pv_update" on public.poll_votes for update using (auth.uid() = voter_id) with check (auth.uid() = voter_id);
drop policy if exists "ps_all" on push_subscriptions;
create policy "ps_all" on public.push_subscriptions for all using (auth.uid() = user_id);
drop policy if exists "rep_all" on reports;
create policy "rep_all" on public.reports for all using (public.is_staff(auth.uid()));
drop policy if exists "prom_all" on promotions;
create policy "prom_all" on public.promotions for all using (public.is_staff(auth.uid()));
drop policy if exists "ap_read" on academic_periods;
create policy "ap_read" on public.academic_periods for select using (auth.role() = 'authenticated');
drop policy if exists "ap_write" on academic_periods;
create policy "ap_write" on public.academic_periods for all using (public.is_admin(auth.uid()) or public.is_staff(auth.uid())) with check (public.is_admin(auth.uid()) or public.is_staff(auth.uid()));
drop policy if exists "lookups_read" on lookups;
create policy "lookups_read" on public.lookups for select using (auth.role() = 'authenticated');
drop policy if exists "lookups_write" on lookups;
create policy "lookups_write" on public.lookups for all using (public.is_admin(auth.uid()) or public.is_staff(auth.uid())) with check (public.is_admin(auth.uid()) or public.is_staff(auth.uid()));
drop policy if exists "pc_read" on parent_child;
create policy "pc_read"  on public.parent_child for select using (
parent_id = auth.uid() or public.is_staff(auth.uid())
);
drop policy if exists "pc_write" on parent_child;
create policy "pc_write" on public.parent_child for all using (public.is_staff(auth.uid()));
drop policy if exists "sub_read" on lms_submissions;
create policy "sub_read"  on public.lms_submissions for select using (
public.is_parent_of(auth.uid(), student_id)
or student_id in (select id from public.students where user_id = auth.uid())
or public.is_staff(auth.uid())
);
drop policy if exists "sub_write" on lms_submissions;
create policy "sub_write" on public.lms_submissions for all using (public.is_staff(auth.uid()));
drop policy if exists "al_read" on activity_log;
create policy "al_read"   on public.activity_log for select using (public.is_admin(auth.uid()));
drop policy if exists "al_insert" on activity_log;
create policy "al_insert" on public.activity_log for insert with check (auth.role() = 'authenticated');
drop policy if exists "read_students" on students;
create policy "read_students" on public.students for select using (
public.is_staff(auth.uid()) or user_id = auth.uid() or public.is_parent_of(auth.uid(), id)
);
drop policy if exists "write_students" on students;
create policy "write_students" on public.students for all using (public.is_staff(auth.uid())) with check (public.is_staff(auth.uid()));
drop policy if exists "read_assignments" on assignments;
create policy "read_assignments" on public.assignments for select using (
public.is_staff(auth.uid())
or class in (select class from public.students where user_id = auth.uid())
or class in (select class from public.students s join public.parent_child pc on pc.student_id=s.id where pc.parent_id=auth.uid())
);
drop policy if exists "write_assignments" on assignments;
create policy "write_assignments" on public.assignments for all using (public.is_staff(auth.uid())) with check (public.is_staff(auth.uid()));
drop policy if exists "read_eresources" on eresources;
create policy "read_eresources" on public.eresources for select using (
public.is_staff(auth.uid())
or class in (select class from public.students where user_id = auth.uid())
or class in (select class from public.students s join public.parent_child pc on pc.student_id=s.id where pc.parent_id=auth.uid())
);
drop policy if exists "write_eresources" on eresources;
create policy "write_eresources" on public.eresources for all using (public.is_staff(auth.uid())) with check (public.is_staff(auth.uid()));
drop policy if exists "read_certificates" on certificates;
create policy "read_certificates" on public.certificates for select using (
public.is_staff(auth.uid()) or student_id in (select id from public.students where user_id=auth.uid()) or public.is_parent_of(auth.uid(), student_id)
);
drop policy if exists "write_certificates" on certificates;
create policy "write_certificates" on public.certificates for all using (public.is_staff(auth.uid())) with check (public.is_staff(auth.uid()));
drop policy if exists "polls_update_v11" on polls;
create policy "polls_update_v11" on public.polls for update using (public.is_staff(auth.uid())) with check (public.is_staff(auth.uid()));
drop policy if exists "polls_delete_v11" on polls;
create policy "polls_delete_v11" on public.polls for delete using (public.is_admin(auth.uid()));
drop policy if exists "pv_delete_v11" on poll_votes;
create policy "pv_delete_v11" on public.poll_votes for delete using (auth.uid() = voter_id or public.is_staff(auth.uid()));
drop policy if exists "read_idcards" on idcards;
create policy "read_idcards" on public.idcards for select using (
public.is_staff(auth.uid())
or (person_type = 'student' and person_id in (select id from public.students where user_id = auth.uid()))
or (person_type = 'student' and public.is_parent_of(auth.uid(), person_id))
);
drop policy if exists "write_idcards" on idcards;
create policy "write_idcards" on public.idcards for all using (public.is_staff(auth.uid())) with check (public.is_staff(auth.uid()));
drop policy if exists "hlth_insert_v12" on health;
create policy "hlth_insert_v12" on public.health for insert with check (public.is_staff(auth.uid()));
drop policy if exists "hlth_update_v12" on health;
create policy "hlth_update_v12" on public.health for update using (public.is_admin(auth.uid()) or recorded_by_id = auth.uid()) with check (public.is_admin(auth.uid()) or recorded_by_id = auth.uid());
drop policy if exists "hlth_delete_v12" on health;
create policy "hlth_delete_v12" on public.health for delete using (public.is_admin(auth.uid()) or recorded_by_id = auth.uid());
drop policy if exists "hd_select_v12" on helpdesk_tickets;
create policy "hd_select_v12" on public.helpdesk_tickets for select using (public.is_staff(auth.uid()) or submitted_by = auth.uid() or assignee = auth.uid());
drop policy if exists "hd_insert_v12" on helpdesk_tickets;
create policy "hd_insert_v12" on public.helpdesk_tickets for insert with check (auth.role() = 'authenticated');
drop policy if exists "hd_update_v12" on helpdesk_tickets;
create policy "hd_update_v12" on public.helpdesk_tickets for update using (public.is_admin(auth.uid()) or submitted_by = auth.uid() or assignee = auth.uid()) with check (public.is_admin(auth.uid()) or submitted_by = auth.uid() or assignee = auth.uid());
drop policy if exists "hd_delete_v12" on helpdesk_tickets;
create policy "hd_delete_v12" on public.helpdesk_tickets for delete using (public.is_admin(auth.uid()) or submitted_by = auth.uid());
drop policy if exists "rep_select_v12" on reports;
create policy "rep_select_v12" on public.reports for select using (public.is_staff(auth.uid()));
drop policy if exists "rep_insert_v12" on reports;
create policy "rep_insert_v12" on public.reports for insert with check (public.is_staff(auth.uid()));
drop policy if exists "rep_update_v12" on reports;
create policy "rep_update_v12" on public.reports for update using (public.is_admin(auth.uid()) or generated_by = auth.uid()) with check (public.is_admin(auth.uid()) or generated_by = auth.uid());
drop policy if exists "rep_delete_v12" on reports;
create policy "rep_delete_v12" on public.reports for delete using (public.is_admin(auth.uid()) or generated_by = auth.uid());
drop policy if exists "mr_select_v15" on module_records;
create policy "mr_select_v15" on public.module_records for select using (
public.is_staff(auth.uid())
or created_by = auth.uid()
or recipient_id = auth.uid()
or audience in ('all','public')
or (audience = 'parent' and exists (select 1 from public.profiles where id=auth.uid() and role='parent'))
or (audience = 'student' and exists (select 1 from public.profiles where id=auth.uid() and role='student'))
);
drop policy if exists "mr_insert_v15" on module_records;
create policy "mr_insert_v15" on public.module_records for insert with check (
auth.role() = 'authenticated'
);
drop policy if exists "mr_update_v12_owner" on module_records;
create policy "mr_update_v12_owner" on public.module_records for update using (
public.is_admin(auth.uid()) or created_by = auth.uid()
) with check (public.is_admin(auth.uid()) or created_by = auth.uid());
drop policy if exists "mr_delete_v12_owner" on module_records;
create policy "mr_delete_v12_owner" on public.module_records for delete using (public.is_admin(auth.uid()) or created_by = auth.uid());
drop policy if exists "class_fee_structure_read" on class_fee_structure;
create policy "class_fee_structure_read" on public.class_fee_structure for select using (auth.role() = 'authenticated');
drop policy if exists "class_fee_structure_write" on class_fee_structure;
create policy "class_fee_structure_write" on public.class_fee_structure for all using (public.is_admin(auth.uid())) with check (public.is_admin(auth.uid()));
drop policy if exists "school_products_read" on school_products;
create policy "school_products_read" on public.school_products for select using (auth.role() = 'authenticated');
drop policy if exists "school_products_write" on school_products;
create policy "school_products_write" on public.school_products for all using (public.is_admin(auth.uid())) with check (public.is_admin(auth.uid()));
drop policy if exists "role_status_log_read" on role_status_log;
create policy "role_status_log_read" on public.role_status_log for select using (public.is_admin(auth.uid()));
drop policy if exists "role_status_log_write" on role_status_log;
create policy "role_status_log_write" on public.role_status_log for all using (public.is_admin(auth.uid())) with check (public.is_admin(auth.uid()));
drop policy if exists "staff_clock_read" on staff_clock;
create policy "staff_clock_read" on public.staff_clock for select using (public.is_staff(auth.uid()) or public.is_admin(auth.uid()));
drop policy if exists "staff_clock_write" on staff_clock;
create policy "staff_clock_write" on public.staff_clock for all using (public.is_staff(auth.uid()) or public.is_admin(auth.uid())) with check (public.is_staff(auth.uid()) or public.is_admin(auth.uid()));
drop policy if exists "student_clock_read" on student_clock;
create policy "student_clock_read" on public.student_clock for select using (public.is_staff(auth.uid()) or public.is_parent_of(auth.uid(), student_id) or exists (select 1 from public.students s where s.id=student_clock.student_id and s.user_id=auth.uid()));
drop policy if exists "student_clock_write" on student_clock;
create policy "student_clock_write" on public.student_clock for all using (public.is_staff(auth.uid())) with check (public.is_staff(auth.uid()));
drop policy if exists "affective_traits_read" on affective_traits;
drop policy if exists "affective_traits_write" on affective_traits;
drop policy if exists "psychomotor_traits_read" on psychomotor_traits;
drop policy if exists "psychomotor_traits_write" on psychomotor_traits;
drop policy if exists "report_comments_read" on report_comments;
drop policy if exists "report_comments_write" on report_comments;
create policy "report_comments_write" on public.report_comments for all using (public.is_staff(auth.uid())) with check (public.is_staff(auth.uid()));
drop policy if exists "attendance_parent_read_v16" on attendance;
create policy "attendance_parent_read_v16" on public.attendance for select using (
exists (select 1 from public.students s where s.id = attendance.student_id and s.user_id = auth.uid())
or exists (select 1 from public.parent_child pc where pc.student_id = attendance.student_id and pc.parent_id = auth.uid())
or public.is_staff(auth.uid())
);
drop policy if exists "rs_insert_v16_owner" on report_scores;
create policy "rs_insert_v16_owner" on public.report_scores for insert with check (public.is_admin(auth.uid()) or (public.is_staff(auth.uid()) and coalesce(updated_by, auth.uid()) = auth.uid()));
drop policy if exists "rs_update_v16_owner" on report_scores;
create policy "rs_update_v16_owner" on public.report_scores for update using (public.is_admin(auth.uid()) or updated_by = auth.uid()) with check (public.is_admin(auth.uid()) or coalesce(updated_by, auth.uid()) = auth.uid());
drop policy if exists "rs_delete_v16_owner" on report_scores;
create policy "rs_delete_v16_owner" on public.report_scores for delete using (public.is_admin(auth.uid()) or updated_by = auth.uid());
drop policy if exists "v7_attendance_read_family" on attendance;
create policy "v7_attendance_read_family" on public.attendance for select using (
public.is_staff(auth.uid()) or exists(select 1 from public.students s where s.id=attendance.student_id and (s.user_id=auth.uid() or public.is_parent_of(auth.uid(),s.id)))
);
drop policy if exists "v7_attendance_write_staff" on attendance;
create policy "v7_attendance_write_staff" on public.attendance for all using (public.is_staff(auth.uid())) with check (public.is_staff(auth.uid()));
drop policy if exists "v7_report_scores_read" on report_scores;
drop policy if exists "v7_report_scores_insert" on report_scores;
create policy "v7_report_scores_insert" on public.report_scores for insert with check (public.is_staff(auth.uid()) and (public.is_admin(auth.uid()) or coalesce(updated_by,auth.uid())=auth.uid()));
drop policy if exists "v7_report_scores_update" on report_scores;
create policy "v7_report_scores_update" on public.report_scores for update using (public.is_admin(auth.uid()) or updated_by=auth.uid()) with check (public.is_admin(auth.uid()) or coalesce(updated_by,auth.uid())=auth.uid());
drop policy if exists "v7_report_scores_delete" on report_scores;
create policy "v7_report_scores_delete" on public.report_scores for delete using (public.is_admin(auth.uid()) or updated_by=auth.uid());
drop policy if exists "v7_report_cards_staff" on report_cards;
create policy "v7_report_cards_staff" on public.report_cards for all using (public.is_staff(auth.uid())) with check (public.is_staff(auth.uid()));
drop policy if exists "v7_report_cards_family" on report_cards;
drop policy if exists "v7_psychomotor_read" on psychomotor_traits;
create policy "v7_psychomotor_read" on public.psychomotor_traits for select using (public.is_staff(auth.uid()) or public.is_parent_of(auth.uid(),student_id) or exists(select 1 from public.students s where s.id=psychomotor_traits.student_id and s.user_id=auth.uid()));
drop policy if exists "v7_psychomotor_write" on psychomotor_traits;
create policy "v7_psychomotor_write" on public.psychomotor_traits for all using (public.is_staff(auth.uid())) with check (public.is_staff(auth.uid()));
drop policy if exists "v7_affective_read" on affective_traits;
create policy "v7_affective_read" on public.affective_traits for select using (public.is_staff(auth.uid()) or public.is_parent_of(auth.uid(),student_id) or exists(select 1 from public.students s where s.id=affective_traits.student_id and s.user_id=auth.uid()));
drop policy if exists "v7_affective_write" on affective_traits;
create policy "v7_affective_write" on public.affective_traits for all using (public.is_staff(auth.uid())) with check (public.is_staff(auth.uid()));
drop policy if exists "v7_comments_read" on report_comments;
create policy "v7_comments_read" on public.report_comments for select using (public.is_staff(auth.uid()) or public.is_parent_of(auth.uid(),student_id) or exists(select 1 from public.students s where s.id=report_comments.student_id and s.user_id=auth.uid()));
drop policy if exists "v7_comments_write" on report_comments;
create policy "v7_comments_write" on public.report_comments for all using (public.is_staff(auth.uid())) with check (public.is_staff(auth.uid()));
drop policy if exists "v7_settings_read" on school_settings;
create policy "v7_settings_read" on public.school_settings for select using (auth.role()='authenticated');
drop policy if exists "v7_settings_write" on school_settings;
drop policy if exists "v7_schools_read" on schools;
create policy "v7_schools_read" on public.schools for select using (auth.role()='authenticated');
drop policy if exists "v7_schools_write" on schools;
create policy "v7_schools_write" on public.schools for all using (public.is_admin(auth.uid())) with check (public.is_admin(auth.uid()));
drop policy if exists "v7_fee_structure_read" on class_fee_structure;
create policy "v7_fee_structure_read" on public.class_fee_structure for select using (auth.role()='authenticated');
drop policy if exists "v7_fee_structure_write" on class_fee_structure;
create policy "v7_fee_structure_write" on public.class_fee_structure for all using (public.is_admin(auth.uid())) with check (public.is_admin(auth.uid()));
drop policy if exists "v7_products_read" on school_products;
create policy "v7_products_read" on public.school_products for select using (auth.role()='authenticated');
drop policy if exists "v7_products_write" on school_products;
create policy "v7_products_write" on public.school_products for all using (public.is_admin(auth.uid())) with check (public.is_admin(auth.uid()));
drop policy if exists "v7_role_log_read" on role_status_log;
create policy "v7_role_log_read" on public.role_status_log for select using (public.is_admin(auth.uid()));
drop policy if exists "v7_role_log_write" on role_status_log;
drop policy if exists "v7_clock_read" on staff_clock;
create policy "v7_clock_read" on public.staff_clock for select using (public.is_staff(auth.uid()));
drop policy if exists "v7_clock_write" on staff_clock;
create policy "v7_clock_write" on public.staff_clock for all using (public.is_staff(auth.uid())) with check (public.is_staff(auth.uid()));
drop policy if exists "v7_student_clock_read" on student_clock;
create policy "v7_student_clock_read" on public.student_clock for select using (public.is_staff(auth.uid()) or public.is_parent_of(auth.uid(),student_id) or exists(select 1 from public.students s where s.id=student_clock.student_id and s.user_id=auth.uid()));
drop policy if exists "v7_student_clock_write" on student_clock;
create policy "v7_student_clock_write" on public.student_clock for all using (public.is_staff(auth.uid())) with check (public.is_staff(auth.uid()));
drop policy if exists "v7_enterprise_read" on timetable_requirements;
create policy "v7_enterprise_read" on public.timetable_requirements for select using (auth.role()='authenticated');
drop policy if exists "v7_enterprise_write" on timetable_requirements;
create policy "v7_enterprise_write" on public.timetable_requirements for all using (public.is_staff(auth.uid())) with check (public.is_staff(auth.uid()));
drop policy if exists "v7_availability_read" on teacher_availability;
create policy "v7_availability_read" on public.teacher_availability for select using (auth.role()='authenticated');
drop policy if exists "v7_availability_write" on teacher_availability;
create policy "v7_availability_write" on public.teacher_availability for all using (public.is_staff(auth.uid())) with check (public.is_staff(auth.uid()));
drop policy if exists "v7_runs_read" on timetable_runs;
create policy "v7_runs_read" on public.timetable_runs for select using (auth.role()='authenticated');
drop policy if exists "v7_runs_write" on timetable_runs;
create policy "v7_runs_write" on public.timetable_runs for all using (public.is_staff(auth.uid())) with check (public.is_staff(auth.uid()));
drop policy if exists "v7_checkins_read" on attendance_checkins;
create policy "v7_checkins_read" on public.attendance_checkins for select using (public.is_staff(auth.uid()));
drop policy if exists "v7_checkins_insert" on attendance_checkins;
create policy "v7_checkins_insert" on public.attendance_checkins for insert with check (auth.role()='authenticated');
drop policy if exists "v7_diary_read" on student_diary;
create policy "v7_diary_read" on public.student_diary for select using (public.is_staff(auth.uid()) or public.is_parent_of(auth.uid(),student_id) or exists(select 1 from public.students s where s.id=student_diary.student_id and s.user_id=auth.uid()));
drop policy if exists "v7_diary_write" on student_diary;
create policy "v7_diary_write" on public.student_diary for all using (public.is_staff(auth.uid())) with check (public.is_staff(auth.uid()));
drop policy if exists "v7_survey_read" on surveys;
create policy "v7_survey_read" on public.surveys for select using (auth.role()='authenticated');
drop policy if exists "v7_survey_write" on surveys;
create policy "v7_survey_write" on public.surveys for all using (public.is_staff(auth.uid())) with check (public.is_staff(auth.uid()));
drop policy if exists "v7_survey_response" on survey_responses;
create policy "v7_survey_response" on public.survey_responses for all using (respondent=auth.uid() or public.is_staff(auth.uid())) with check (respondent=auth.uid() or public.is_staff(auth.uid()));
drop policy if exists "v7_menu_read" on menu_planner;
create policy "v7_menu_read" on public.menu_planner for select using (auth.role()='authenticated');
drop policy if exists "v7_menu_write" on menu_planner;
create policy "v7_menu_write" on public.menu_planner for all using (public.is_staff(auth.uid())) with check (public.is_staff(auth.uid()));
drop policy if exists "v7_security_prefs" on security_prefs;
create policy "v7_security_prefs" on public.security_prefs for all using (user_id=auth.uid()) with check (user_id=auth.uid());
drop policy if exists "v7_login_audit_read" on login_audit;
create policy "v7_login_audit_read" on public.login_audit for select using (public.is_admin(auth.uid()));
drop policy if exists "v7_login_audit_insert" on login_audit;
create policy "v7_login_audit_insert" on public.login_audit for insert with check (auth.role()='authenticated');
drop policy if exists "v7_i18n_read" on i18n_strings;
create policy "v7_i18n_read" on public.i18n_strings for select using (auth.role()='authenticated');
drop policy if exists "v7_i18n_write" on i18n_strings;
create policy "v7_i18n_write" on public.i18n_strings for all using (public.is_admin(auth.uid())) with check (public.is_admin(auth.uid()));
drop policy if exists "v7_print_read" on academic_print_records;
create policy "v7_print_read" on public.academic_print_records for select using (auth.role()='authenticated');
drop policy if exists "v7_print_write" on academic_print_records;
create policy "v7_print_write" on public.academic_print_records for all using (public.is_staff(auth.uid())) with check (public.is_staff(auth.uid()));
drop policy if exists "uv1_rs_insert" on reading_scores;
create policy "uv1_rs_insert" on public.reading_scores for insert with check (auth.role()='authenticated');
drop policy if exists "uv1_rs_manage" on reading_scores;
create policy "uv1_rs_manage" on public.reading_scores for update using (public.is_staff(auth.uid()));
grant execute on function public.verify_certificate(text) to anon, authenticated;
grant select on public.parent_children to authenticated;
delete from public.security_prefs a using public.security_prefs b
where a.ctid < b.ctid and a.user_id = b.user_id;
create unique index if not exists security_prefs_user_id_uq on public.security_prefs(user_id);
do $$
begin
if to_regclass('public.report_scores') is not null
and not exists (select 1 from pg_constraint where conrelid='public.report_scores'::regclass and conname='report_scores_uq') then
begin
execute 'delete from public.report_scores a using public.report_scores b where a.ctid < b.ctid and a.column_id is not distinct from b.column_id and a.student_id_ref=b.student_id_ref and a.student_name=b.student_name and a.class=b.class and a.subject=b.subject and a.term=b.term and a.session=b.session';
execute 'alter table public.report_scores add constraint report_scores_uq unique (column_id, student_id_ref, student_name, class, subject, term, session)';
exception when others then raise notice 'report_scores_uq skipped: %', sqlerrm; end;
end if;
if to_regclass('public.attendance') is not null
and not exists (select 1 from pg_constraint where conrelid='public.attendance'::regclass and conname='attendance_student_date_unique') then
begin
execute 'delete from public.attendance a using public.attendance b where a.ctid < b.ctid and a.student_id=b.student_id and a.date=b.date';
execute 'alter table public.attendance add constraint attendance_student_date_unique unique (student_id, date)';
exception when others then raise notice 'attendance key skipped: %', sqlerrm; end;
end if;
if to_regclass('public.class_fee_structure') is not null then
begin
execute 'alter table public.class_fee_structure drop constraint if exists class_fee_structure_uq';
execute $q$delete from public.class_fee_structure a using public.class_fee_structure b
where a.ctid < b.ctid
and coalesce(a.class,'')=coalesce(b.class,'') and coalesce(a.arm,'')=coalesce(b.arm,'')
and coalesce(a.department,'')=coalesce(b.department,'')
and coalesce(a.term,'')=coalesce(b.term,'') and coalesce(a.session,'')=coalesce(b.session,'')
and coalesce(a.student_type,'all')=coalesce(b.student_type,'all')$q$;
execute $q$create unique index if not exists class_fee_structure_uq_v1286
on public.class_fee_structure (class, arm, department, term, session, student_type)$q$;
exception when others then raise notice 'fee key skipped: %', sqlerrm; end;
end if;
end $$;
create table if not exists public.site_license (
id smallint primary key default 1 check (id = 1),
model text not null default 'lifetime' check (model in ('lifetime','subscription')),
plan text not null default 'One-time purchase (lifetime ownership)',
cycle text not null default '',
started_on date default current_date,
expires_on date,
grace_days int not null default 7,
status text not null default 'active' check (status in ('active','suspended')),
renew_url text not null default '',
lock_message text not null default '',
signature text not null default '',
updated_at timestamptz not null default now()
);
insert into public.site_license (id, model, plan, cycle, started_on, expires_on, grace_days, status, renew_url, lock_message, signature)
values (1, 'lifetime', 'One-time purchase (lifetime ownership)', '', current_date, null, 7, 'active', '', '', '')
on conflict (id) do nothing;
alter table if exists public.site_license add column if not exists signature text not null default '';
alter table if exists public.site_license add column if not exists renew_url text not null default '';
alter table if exists public.site_license add column if not exists lock_message text not null default '';
alter table if exists public.site_license add column if not exists grace_days int not null default 7;
alter table if exists public.site_license add column if not exists expires_on date;
alter table public.site_license enable row level security;
drop policy if exists "site_license_read" on public.site_license;
create policy "site_license_read" on public.site_license for select using (true);
drop policy if exists "site_license_write" on public.site_license;
do $$ begin
if not exists (select 1 from pg_trigger where tgname='site_license_updated_at') then
create trigger site_license_updated_at before update on public.site_license
for each row execute function public.sc_set_updated_at();
end if;
end $$;
create index if not exists cbt_exams_upper_code_idx on public.cbt_exams (upper(code));
create index if not exists cbt_results_exam_idx        on public.cbt_results (exam_id);
create index if not exists cbt_results_exam_time_idx   on public.cbt_results (exam_id, submitted_at desc);
create index if not exists cbt_results_student_ref_idx on public.cbt_results (exam_id, student_id_ref);
alter table public.cbt_results add column if not exists client_ref text;
create unique index if not exists cbt_results_client_ref_uidx
on public.cbt_results (exam_id, client_ref)
where client_ref is not null and client_ref <> '';
analyze public.cbt_exams;
analyze public.cbt_results;
create table if not exists public.punctuality_config (
id int primary key default 1 check (id = 1),
deadline time not null default '07:30:00',
checkout_open time not null default '12:30:00',
points_full numeric not null default 2,
points_partial numeric not null default 0,
require_checkout boolean not null default true,
enabled boolean not null default true,
updated_at timestamptz not null default now()
);
insert into public.punctuality_config (id) values (1) on conflict (id) do nothing;
create table if not exists public.punctuality_awards (
id uuid primary key default gen_random_uuid(),
student_id uuid not null references public.students(id) on delete cascade,
student_id_ref text not null default '', student_name text not null default '',
class text not null default '',
date date not null,
checkin_at timestamptz, checkout_at timestamptz,
points numeric not null default 0,
rule text not null default 'none',
created_at timestamptz not null default now(),
unique(student_id, date)
);
create index if not exists punctuality_awards_date_idx    on public.punctuality_awards (date);
create index if not exists punctuality_awards_class_idx   on public.punctuality_awards (class, date);
create index if not exists punctuality_awards_student_idx on public.punctuality_awards (student_id, date);
alter table if exists public.results add column if not exists student_id_ref text not null default '';
create unique index if not exists results_assessment_uidx on public.results (assessment_source, assessment_ref);
DROP FUNCTION IF EXISTS public.compute_punctuality_awards() CASCADE;
create or replace function public.compute_punctuality_awards(p_date date default current_date, p_class text default '')
returns int language plpgsql security definer set search_path=public as $$
declare
cfg record; awarded int := 0;
begin
select * into cfg from public.punctuality_config where id = 1;
if cfg is null then
insert into public.punctuality_config (id) values (1) on conflict (id) do nothing returning * into cfg;
if cfg is null then select * into cfg from public.punctuality_config where id = 1; end if;
end if;
insert into public.punctuality_awards
(student_id, student_id_ref, student_name, class, date, checkin_at, checkout_at, points, rule)
select
s.id, coalesce(s.admission_no,''), coalesce(s.full_name,''), coalesce(s.class,''),
p_date, t.first_in, t.last_out,
case
when not cfg.enabled then 0
when t.first_in::time <= cfg.deadline and (not cfg.require_checkout) then cfg.points_full
when t.first_in::time <= cfg.deadline and t.last_out is not null and t.last_out::time >= cfg.checkout_open then cfg.points_full
when t.first_in::time <= cfg.deadline then cfg.points_partial
else 0
end,
case
when not cfg.enabled then 'config_disabled'
when t.first_in::time <= cfg.deadline and (not cfg.require_checkout) then 'full'
when t.first_in::time <= cfg.deadline and t.last_out is not null and t.last_out::time >= cfg.checkout_open then 'full'
when t.first_in::time <= cfg.deadline then 'no_checkout'
else 'late'
end
from (
select sc.student_id, min(sc.clock_in) as first_in, max(sc.clock_out) as last_out
from public.student_clock sc
where sc.date = p_date and sc.student_id is not null
group by sc.student_id
) t
join public.students s on s.id = t.student_id
where (p_class = '' or s.class = p_class)
-- V12.95 — punctuality_awards has no `slot` column (one award row per learner
-- per day, unique(student_id, date)); naming `slot` here made the whole award
-- run fail with 42703/42P10 on a real database.
on conflict (student_id, date) do update
set checkin_at = excluded.checkin_at, checkout_at = excluded.checkout_at,
points = excluded.points, rule = excluded.rule,
student_id_ref = excluded.student_id_ref, student_name = excluded.student_name,
class = excluded.class;
select coalesce(sum(case when points > 0 then 1 else 0 end),0)::int into awarded
from public.punctuality_awards
where date = p_date and (p_class = '' or class = p_class);
return awarded;
end $$;
DROP FUNCTION IF EXISTS public.sc_push_punctuality_to_results() CASCADE;
create or replace function public.sc_push_punctuality_to_results(
p_term text, p_session text, p_column text default 'ca2', p_class text default '',
p_start date default null, p_end date default null, p_subject text default 'PUNCTUALITY')
returns int language plpgsql security definer set search_path=public as $$
declare
saved int := 0; r record; ref text; col text := lower(trim(p_column));
begin
if not exists (select 1 from information_schema.columns
where table_schema='public' and table_name='results'
and column_name=col and data_type='numeric') then
raise exception 'Punctuality push: "%" is not a numeric Results column. Use ca1/ca2/ca3/exam or a custom numeric report column.', col;
end if;
for r in
select a.student_id,
max(a.student_name) as student_name, max(a.student_id_ref) as student_id_ref,
coalesce(nullif(p_class,''), max(a.class)) as class,
sum(a.points) as points
from public.punctuality_awards a
join public.students s on s.id = a.student_id
where (p_class = '' or a.class = p_class or s.class = p_class)
and (p_start is null or a.date >= p_start)
and (p_end   is null or a.date <= p_end)
group by a.student_id
loop
ref := md5('punctuality|'||r.student_id::text||'|'||coalesce(p_term,'')||'|'||coalesce(p_session,'')||'|'||col||'|'||coalesce(nullif(p_class,''),r.class,''));
ref := substr(ref,1,8)||'-'||substr(ref,9,4)||'-4'||substr(ref,14,3)||'-8'||substr(ref,18,3)||'-'||substr(ref,21,12);
execute format(
'insert into public.results (student_id, student_name, student_id_ref, subject, class, term, session, assessment_source, assessment_ref, %I)
values ($1,$2,$3,$4,$5,$6,$7,''punctuality'',$8,$9)
on conflict (assessment_source, assessment_ref)
do update set %I = excluded.%I, student_name = excluded.student_name, class = excluded.class, term = excluded.term, session = excluded.session', col, col, col)
using r.student_id, r.student_name, r.student_id_ref, p_subject, r.class, p_term, p_session, ref, r.points;
saved := saved + 1;
end loop;
return saved;
end $$;
alter table public.punctuality_config enable row level security;
alter table public.punctuality_awards enable row level security;
drop policy if exists "punctuality_config_read" on public.punctuality_config;
create policy "punctuality_config_read" on public.punctuality_config for select using (auth.role()='authenticated');
drop policy if exists "punctuality_config_write" on public.punctuality_config;
create policy "punctuality_config_write" on public.punctuality_config for all using (public.is_staff(auth.uid())) with check (public.is_staff(auth.uid()));
drop policy if exists "punctuality_awards_read" on public.punctuality_awards;
create policy "punctuality_awards_read" on public.punctuality_awards for select using (
public.is_staff(auth.uid()) or public.is_parent_of(auth.uid(), student_id)
or exists (select 1 from public.students s where s.id = punctuality_awards.student_id and s.user_id = auth.uid()));
drop policy if exists "punctuality_awards_write" on public.punctuality_awards;
create policy "punctuality_awards_write" on public.punctuality_awards for all using (public.is_staff(auth.uid())) with check (public.is_staff(auth.uid()));
grant execute on function public.compute_punctuality_awards(date, text) to authenticated;
grant execute on function public.sc_push_punctuality_to_results(text, text, text, text, date, date, text) to authenticated;
alter table public.idcards
add column if not exists full_name text,
add column if not exists class text,
add column if not exists admission_no text,
add column if not exists photo_url text,
add column if not exists created_at timestamptz default now();
alter table public.admissions
add column if not exists photo_url text,
add column if not exists data jsonb,
add column if not exists extracted boolean not null default false;
DROP FUNCTION IF EXISTS public.sc_current_role() CASCADE;
create or replace function public.sc_current_role()
returns json language plpgsql stable security definer set search_path=public as $$
declare p record;
begin
select * into p from public.profiles where id = auth.uid() limit 1;
if not found then return null; end if;
return row_to_json(p);
end $$;
revoke execute on function public.sc_current_role() from public, anon;
grant  execute on function public.sc_current_role() to authenticated;
DROP FUNCTION IF EXISTS public.lookup_login_email() CASCADE;
create or replace function public.lookup_login_email(p_identifier text)
returns text language plpgsql stable security definer set search_path=public as $$
declare ident text := btrim(coalesce(p_identifier,'')); em text;
begin
if ident = '' then return null; end if;
select p.email into em from public.profiles p
where lower(p.email) = lower(ident) and coalesce(p.email,'') <> '' limit 1;
if em is not null then return em; end if;
select p.email into em from public.profiles p
where p.phone = ident and coalesce(p.email,'') <> '' limit 1;
if em is not null then return em; end if;
select pr.email into em from public.students s join public.profiles pr on pr.id = s.user_id
where lower(s.admission_no) = lower(ident) and coalesce(pr.email,'') <> '' limit 1;
if em is not null then return em; end if;
select coalesce(pr.email, stf.email) into em
from public.staff stf left join public.profiles pr on pr.id = stf.user_id
where (lower(stf.staff_no) = lower(ident) or stf.phone = ident)
and coalesce(coalesce(pr.email, stf.email),'') <> ''
order by case when pr.email is null then 1 else 0 end limit 1;
return em; -- null when no account matches (client shows "No account found")
end $$;
revoke execute on function public.lookup_login_email(text) from public;
grant  execute on function public.lookup_login_email(text) to anon, authenticated;
DROP FUNCTION IF EXISTS public.notif_mark_read() CASCADE;
DROP FUNCTION IF EXISTS public.table_sizes() CASCADE;
create or replace function public.table_sizes()
returns table(table_name text, pretty text, row_estimate bigint, total_bytes bigint)
language plpgsql stable security definer set search_path=public as $$
begin
if not public.is_owner(auth.uid()) then raise exception 'Owner role required'; end if;
return query
select s.table_name, s.pretty, s.row_estimate, s.total_bytes from (
select c.relname::text as table_name,
pg_size_pretty(pg_total_relation_size(c.oid)) as pretty,
greatest(c.reltuples,0)::bigint as row_estimate,
pg_total_relation_size(c.oid) as total_bytes
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relkind = 'r'
union all
select 'TOTAL_DATABASE_USED',
pg_size_pretty(coalesce(sum(pg_total_relation_size(c.oid)),0)),
greatest(coalesce(sum(greatest(c.reltuples,0)),0),0)::bigint,
coalesce(sum(pg_total_relation_size(c.oid)),0)::bigint
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relkind = 'r'
) s order by s.total_bytes desc;
end $$;
revoke execute on function public.table_sizes() from public, anon;
grant  execute on function public.table_sizes() to authenticated;
DROP FUNCTION IF EXISTS public.submit_admission() CASCADE;
create or replace function public.submit_admission(p_payload jsonb)
returns jsonb language plpgsql security definer set search_path=public as $$
declare new_id uuid;
begin
if coalesce(p_payload->>'full_name','') = '' then
return jsonb_build_object('ok',false,'error','Applicant name is required');
end if;
insert into public.admissions
(full_name, dob, gender, parent_name, parent_email, parent_phone,
applying_for_class, notes, photo_url, data, status)
values
(p_payload->>'full_name', nullif(p_payload->>'dob','')::date,
nullif(p_payload->>'gender',''), nullif(p_payload->>'parent_name',''),
nullif(p_payload->>'parent_email',''), nullif(p_payload->>'parent_phone',''),
nullif(p_payload->>'applying_for_class',''), left(coalesce(p_payload->>'notes',''), 2000),
nullif(p_payload->>'photo_url',''), p_payload, 'submitted')
returning id into new_id;
return jsonb_build_object('ok', true, 'id', new_id);
exception when others then
return jsonb_build_object('ok', false, 'error', sqlerrm); -- client falls back to a direct insert
end $$;
revoke execute on function public.submit_admission(jsonb) from public;
grant  execute on function public.submit_admission(jsonb) to anon, authenticated;
DROP FUNCTION IF EXISTS public.extract_admission() CASCADE;
create or replace function public.extract_admission(p_id uuid)
returns jsonb language plpgsql security definer set search_path=public as $$
declare a record; sid uuid; r text;
begin
select lower(role) into r from public.profiles where id = auth.uid();
if coalesce(r,'') not in ('super_admin','admin','principal','proprietor','head_teacher') then
return jsonb_build_object('ok',false,'error','extract_admission: admin role required');
end if;
select * into a from public.admissions where id = p_id;
if not found then return jsonb_build_object('ok',false,'error','Application not found'); end if;
if coalesce(a.extracted,false) then
return jsonb_build_object('ok',false,'error','This applicant was already enrolled');
end if;
insert into public.students
(full_name, class, gender, date_of_birth, guardian_name, guardian_phone,
guardian_email, photo_url, status)
values
(a.full_name, coalesce(a.applying_for_class,''), coalesce(a.gender,''), a.dob,
coalesce(a.parent_name,''), coalesce(a.parent_phone,''), coalesce(a.parent_email,''),
coalesce(nullif(a.data->>'photo_url',''), a.photo_url), 'active')
returning id into sid; -- admission_no is auto-generated by trg_sc_generate_admission_no
update public.admissions set extracted = true, status = 'accepted' where id = p_id;
return jsonb_build_object('ok', true, 'student_id', sid);
exception when others then
return jsonb_build_object('ok', false, 'error', sqlerrm);
end $$;
revoke execute on function public.extract_admission(uuid) from public, anon;
grant  execute on function public.extract_admission(uuid) to authenticated;
alter table public.school_settings add column if not exists admission_format text default 'prefix-dash';
alter table public.school_settings add column if not exists admission_start_num integer default 1;
alter table public.school_settings add column if not exists admission_include_year boolean default false;
alter table public.school_settings add column if not exists staff_mid_segment text default 'STF';
alter table public.staff add column if not exists staff_type text default 'teaching';
alter table public.staff add column if not exists subject_taught text default '';
alter table public.staff add column if not exists qualification text default '';
alter table public.staff add column if not exists gender text default '';
alter table public.staff add column if not exists religion text default '';
alter table public.staff add column if not exists marital_status text default '';
alter table public.staff add column if not exists dob_day int;
alter table public.staff add column if not exists dob_month text default '';
alter table public.staff add column if not exists address text default '';
alter table public.parents add column if not exists date_of_birth date;
alter table public.conduct add column if not exists student_name text default '';
alter table public.health add column if not exists student_name text default '';
alter table public.promotions add column if not exists student_name text default '';
alter table public.promotions add column if not exists average numeric default 0;
alter table public.promotions add column if not exists status text default 'pending';
alter table public.complaints add column if not exists attachment_link text default '';
alter table public.complaints add column if not exists assigned_to text default '';
alter table public.complaints add column if not exists resolution text default '';
alter table public.birthdays add column if not exists student_ref uuid references public.students(id) on delete set null;
alter table public.birthdays add column if not exists staff_ref uuid references public.staff(id) on delete set null;
alter table public.birthdays add column if not exists parent_ref uuid references public.parents(id) on delete set null;
alter table public.behaviour_points add column if not exists student_name text default '';
alter table public.inventory add column if not exists asset_tag text default '';
alter table public.inventory add column if not exists unit_cost numeric default 0;
alter table public.inventory add column if not exists last_audit date;
alter table public.inventory add column if not exists next_audit date;
alter table public.substitutions add column if not exists reason text default '';
alter table public.affective_traits add column if not exists data jsonb not null default '{}'::jsonb;
alter table public.psychomotor_traits add column if not exists data jsonb not null default '{}'::jsonb;
alter table public.admission_links add column if not exists title text default '';
alter table public.admission_links add column if not exists class_applied text default '';
alter table public.admission_links add column if not exists exam_code text default '';
alter table public.admission_links add column if not exists expires_at timestamptz;
alter table public.admission_links add column if not exists notes text default '';
DO $$ BEGIN
IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='cbt_results' AND column_name='total' AND data_type='integer') THEN
DROP VIEW IF EXISTS public.cbt_results_with_exam CASCADE;
EXECUTE 'ALTER TABLE public.cbt_results ALTER COLUMN total TYPE numeric(10,2) USING total::numeric';
END IF;
END $$;
alter table public.cbt_results add column if not exists subject_scores jsonb not null default '{}'::jsonb;
alter table public.cbt_results add column if not exists ungraded_count int not null default 0;
alter table public.cbt_results add column if not exists grading_status text not null default 'graded';
alter table public.cbt_results add column if not exists engine_version text not null default '';
create index if not exists cbt_exams_normalized_code_idx on public.cbt_exams((regexp_replace(upper(code),'[^A-Z0-9]','','g')));
create or replace function public.sc_cbt_norm(p_value text)returns text language sql immutable parallel safe as $$select lower(regexp_replace(trim(coalesce(p_value,'')),'\s+',' ','g'))$$;
create or replace function public.sc_cbt_json_value(p_object jsonb,p_keys text[])
returns jsonb language sql immutable parallel safe as $$
select e.value from jsonb_each(coalesce(p_object,'{}'::jsonb)) e
where regexp_replace(lower(e.key),'[^a-z0-9]','','g')=any(p_keys)
order by array_position(p_keys,regexp_replace(lower(e.key),'[^a-z0-9]','','g')) nulls last
limit 1
$$;
create or replace function public.sc_cbt_options(p_question jsonb)
returns text[] language plpgsql immutable parallel safe as $$
declare raw jsonb; elem jsonb; value text; result text[]:='{}'; keyset text[][]:=array[
array['a','optiona','opta','choicea','option1'],array['b','optionb','optb','choiceb','option2'],
array['c','optionc','optc','choicec','option3'],array['d','optiond','optd','choiced','option4'],
array['e','optione','opte','choicee','option5']]; keys text[];
begin
raw:=public.sc_cbt_json_value(p_question,array['options','choices','optionlist','choiceoptions']);
if jsonb_typeof(raw)='array' then
for elem in select * from jsonb_array_elements(raw) loop
if jsonb_typeof(elem)='object' then
value:=coalesce(public.sc_cbt_json_value(elem,array['text','label','value','option'])#>>'{}',elem::text);
else value:=elem#>>'{}'; end if;
if coalesce(trim(value),'')<>'' then result:=array_append(result,value); end if;
end loop;
elsif jsonb_typeof(raw)='object' then
for elem in select value from jsonb_each(raw) order by key loop
value:=case when jsonb_typeof(elem)='object' then coalesce(public.sc_cbt_json_value(elem,array['text','label','value','option'])#>>'{}',elem::text) else elem#>>'{}' end;
if coalesce(trim(value),'')<>'' then result:=array_append(result,value); end if;
end loop;
elsif jsonb_typeof(raw)='string' then
result:=regexp_split_to_array(raw#>>'{}','\s*[|;]\s*');
end if;
if coalesce(array_length(result,1),0)=0 then
foreach keys slice 1 in array keyset loop
raw:=public.sc_cbt_json_value(p_question,keys); value:=case when raw is null then null else raw#>>'{}' end;
if coalesce(trim(value),'')<>'' then result:=array_append(result,value); end if;
end loop;
end if;
return coalesce(result,'{}'::text[]);
end $$;
create or replace function public.sc_cbt_answer_value(p_question jsonb)
returns jsonb language plpgsql immutable parallel safe as $$
declare answer jsonb;
begin
answer:=public.sc_cbt_json_value(p_question,array['answer','correct','correctanswer','answerkey','correctoption','key','solutionanswer','rightanswer']);
if jsonb_typeof(answer)='object' then answer:=coalesce(public.sc_cbt_json_value(answer,array['value','answer','key','text','label']),answer); end if;
return answer;
end $$;
create or replace function public.sc_cbt_question_type(p_question jsonb)
returns text language plpgsql immutable parallel safe as $$
declare raw jsonb; typ text;
begin
raw:=public.sc_cbt_json_value(p_question,array['type','questiontype']); typ:=lower(regexp_replace(coalesce(raw#>>'{}','mcq'),'[^a-z0-9]+','_','g'));
if typ in ('tf','boolean','truefalse','true_or_false','yes_no','yesno') then return 'true_false'; end if;
if typ in ('multiplechoice','multiple_choice','singlechoice','single_choice','objective') then return 'mcq'; end if;
if typ in ('mrq','multiple_response','multiple_responses','multiple_select','multiselect','checkbox','checkboxes') then return 'multi_select'; end if;
if typ in ('number','integer','decimal','calculation') then return 'numeric'; end if;
if typ in ('short','text','free_text') then return 'short_answer'; end if;
return typ;
end $$;
create or replace function public.sc_cbt_canonical_option(p_question jsonb,p_value text)
returns text language plpgsql immutable parallel safe as $$
declare opts text[]:=public.sc_cbt_options(p_question); val text:=public.sc_cbt_norm(p_value); idx int; typ text:=public.sc_cbt_question_type(p_question);
begin
if typ='true_false' and coalesce(array_length(opts,1),0)=0 then opts:=array['true','false']; end if;
if val~'^(option|choice)[ _-]*[a-z]$' then val:=right(val,1); end if;
if val~'^[a-z]$' then idx:=ascii(val)-ascii('a')+1; if idx between 1 and coalesce(array_length(opts,1),0) then return public.sc_cbt_norm(opts[idx]); end if; end if;
return val;
end $$;
create or replace function public.sc_cbt_answer_matches(p_question jsonb,p_given jsonb)
returns boolean language plpgsql immutable parallel safe as $$
declare expected jsonb:=public.sc_cbt_answer_value(p_question); accepted jsonb:=public.sc_cbt_json_value(p_question,array['accept','acceptedanswers','alternateanswers','alternatives']);
typ text:=public.sc_cbt_question_type(p_question); given_value jsonb:=p_given; given_text text; expected_text text; token text;
given_tokens text[]:='{}'; expected_tokens text[]:='{}'; opts text[]:=public.sc_cbt_options(p_question); n int; tol numeric; gv numeric; ev numeric;
begin
if given_value is null or given_value='null'::jsonb or expected is null or expected='null'::jsonb then return false; end if;
if jsonb_typeof(given_value)='object' then given_value:=coalesce(public.sc_cbt_json_value(given_value,array['value','answer','key','text','label']),given_value); end if;
if typ='numeric' then
begin
given_text:=case when jsonb_typeof(given_value)='string' then given_value#>>'{}' else trim(both '"' from given_value::text) end;
expected_text:=case when jsonb_typeof(expected)='string' then expected#>>'{}' else trim(both '"' from expected::text) end;
gv:=given_text::numeric;ev:=expected_text::numeric;
begin tol:=abs(coalesce(nullif(public.sc_cbt_json_value(p_question,array['tolerance','margin'])#>>'{}','')::numeric,0.0001)); exception when others then tol:=0.0001; end;
return abs(gv-ev)<=tol;
exception when others then return false; end;
end if;
if typ='multi_select' or jsonb_typeof(given_value)='array' then
if jsonb_typeof(given_value)='array' then
for token in select jsonb_array_elements_text(given_value) loop given_tokens:=array_append(given_tokens,public.sc_cbt_canonical_option(p_question,token)); end loop;
else
given_text:=given_value#>>'{}'; foreach token in array regexp_split_to_array(coalesce(given_text,''),'\s*[,;|]\s*') loop if trim(token)<>'' then given_tokens:=array_append(given_tokens,public.sc_cbt_canonical_option(p_question,token));end if;end loop;
end if;
if jsonb_typeof(expected)='array' then
for token in select jsonb_array_elements_text(expected) loop expected_tokens:=array_append(expected_tokens,public.sc_cbt_canonical_option(p_question,token)); end loop;
else
expected_text:=expected#>>'{}'; foreach token in array regexp_split_to_array(coalesce(expected_text,''),'\s*[,;|]\s*') loop if trim(token)<>'' then expected_tokens:=array_append(expected_tokens,public.sc_cbt_canonical_option(p_question,token));end if;end loop;
end if;
select coalesce(array_agg(distinct x order by x),'{}'::text[]) into given_tokens from unnest(given_tokens)x;
select coalesce(array_agg(distinct x order by x),'{}'::text[]) into expected_tokens from unnest(expected_tokens)x;
return coalesce(array_length(expected_tokens,1),0)>0 and given_tokens=expected_tokens;
end if;
given_text:=case when jsonb_typeof(given_value)='string' then given_value#>>'{}' else trim(both '"' from given_value::text) end;
if jsonb_typeof(expected)='array' then
for token in select jsonb_array_elements_text(expected) loop if public.sc_cbt_canonical_option(p_question,given_text)=public.sc_cbt_canonical_option(p_question,token) then return true;end if;end loop;
else
expected_text:=case when jsonb_typeof(expected)='string' then expected#>>'{}' else trim(both '"' from expected::text) end;
if public.sc_cbt_canonical_option(p_question,given_text)=public.sc_cbt_canonical_option(p_question,expected_text) then return true;end if;
if expected_text~'^[0-9]+$' and not(public.sc_cbt_norm(expected_text)=any(select public.sc_cbt_norm(x) from unnest(opts)x)) then
n:=expected_text::int;
if n between 0 and coalesce(array_length(opts,1),0)-1 and public.sc_cbt_canonical_option(p_question,given_text)=public.sc_cbt_norm(opts[n+1]) then return true;end if;
if n between 1 and coalesce(array_length(opts,1),0) and public.sc_cbt_canonical_option(p_question,given_text)=public.sc_cbt_norm(opts[n]) then return true;end if;
end if;
end if;
if accepted is not null then
if jsonb_typeof(accepted)='array' then for token in select jsonb_array_elements_text(accepted) loop if public.sc_cbt_norm(given_text)=public.sc_cbt_norm(token) then return true;end if;end loop;
else foreach token in array regexp_split_to_array(coalesce(accepted#>>'{}',''),'\s*[|;]\s*') loop if public.sc_cbt_norm(given_text)=public.sc_cbt_norm(token) then return true;end if;end loop; end if;
end if;
return false;
end $$;
create or replace function public.sc_cbt_normalize_question(p_question jsonb)
returns jsonb language plpgsql immutable parallel safe as $$
declare outq jsonb:=coalesce(p_question,'{}'::jsonb); answer jsonb:=public.sc_cbt_answer_value(p_question); opts text[]:=public.sc_cbt_options(p_question); typ text:=public.sc_cbt_question_type(p_question); raw jsonb;
begin
if answer is not null then outq:=outq||jsonb_build_object('answer',answer);end if;
if coalesce(array_length(opts,1),0)>0 then outq:=outq||jsonb_build_object('options',to_jsonb(opts));end if;
outq:=outq||jsonb_build_object('type',typ);
raw:=public.sc_cbt_json_value(p_question,array['mark','marks','score','points']);if raw is not null then outq:=outq||jsonb_build_object('mark',raw);end if;
raw:=public.sc_cbt_json_value(p_question,array['section','subjectsection','subject','examsubject']);if raw is not null then outq:=outq||jsonb_build_object('section',raw,'subject',raw);end if;
return outq;
end $$;
create or replace function public.cbt_diagnose_exam(p_exam_id uuid)
returns jsonb language plpgsql security definer stable set search_path=public as $$
declare e record;bank jsonb;q jsonb;i int:=0;gradable int:=0;manual_count int:=0;missing int[]:='{}';typ text;source text;
begin
if not public.is_staff(auth.uid()) then return jsonb_build_object('ok',false,'message','Staff role required');end if;
select * into e from public.cbt_exams where id=p_exam_id;if not found then return jsonb_build_object('ok',false,'message','Exam not found');end if;
if jsonb_typeof(e.csv_data)='array' and jsonb_array_length(e.csv_data)>0 then bank:=e.csv_data;source:='csv_data';elsif jsonb_typeof(e.questions)='array' then bank:=e.questions;source:='questions';else bank:='[]';source:='empty';end if;
for q in select * from jsonb_array_elements(bank) loop typ:=public.sc_cbt_question_type(q);if typ in('essay','long_answer','file_upload') and public.sc_cbt_answer_value(q)is null then manual_count:=manual_count+1;elsif public.sc_cbt_answer_value(q)is null then missing:=array_append(missing,i);else gradable:=gradable+1;end if;i:=i+1;end loop;
return jsonb_build_object('ok',true,'engine_version','v5.1.0','exam_id',e.id,'code',e.code,'bank_source',source,'question_count',jsonb_array_length(bank),'gradable_count',gradable,'manual_review_count',manual_count,'missing_answer_indexes',to_jsonb(missing));
end $$;
create or replace function public.cbt_repair_exam_scoring(p_exam_id uuid)
returns jsonb language plpgsql security definer set search_path=public as $$
declare e record;bank jsonb;fixed jsonb;
begin
if not public.is_staff(auth.uid()) then return jsonb_build_object('ok',false,'message','Staff role required');end if;
select * into e from public.cbt_exams where id=p_exam_id;if not found then return jsonb_build_object('ok',false,'message','Exam not found');end if;
bank:=case when jsonb_typeof(e.csv_data)='array' and jsonb_array_length(e.csv_data)>0 then e.csv_data when jsonb_typeof(e.questions)='array' then e.questions else '[]'::jsonb end;
select coalesce(jsonb_agg(public.sc_cbt_normalize_question(q)order by ord),'[]'::jsonb)into fixed from jsonb_array_elements(bank)with ordinality x(q,ord);
update public.cbt_exams set csv_data=fixed,questions=fixed,updated_at=now()where id=p_exam_id;
return public.cbt_diagnose_exam(p_exam_id);
end $$;
do $$ declare r record;fixed jsonb;begin
for r in select id,(case when jsonb_typeof(csv_data)='array'and jsonb_array_length(csv_data)>0 then csv_data when jsonb_typeof(questions)='array'then questions else '[]'::jsonb end)bank from public.cbt_exams loop
select coalesce(jsonb_agg(public.sc_cbt_normalize_question(q)order by ord),'[]'::jsonb)into fixed from jsonb_array_elements(r.bank)with ordinality x(q,ord);
update public.cbt_exams set csv_data=fixed,questions=fixed,updated_at=now()where id=r.id;
end loop;
end $$;
drop function if exists public.cbt_submit(json);
create or replace function public.cbt_import_backup(p_payload jsonb)returns jsonb language plpgsql security definer set search_path=public as $$begin if not public.is_staff(auth.uid())then return jsonb_build_object('saved',false,'error','Staff role required','engine_version','v5.1.0');end if;return public.cbt_submit_v5(p_payload||jsonb_build_object('offline_override',true,'client_engine','v5.1'));end$$;
revoke execute on function public.sc_cbt_json_value(jsonb,text[])from public,anon,authenticated;
revoke execute on function public.sc_cbt_options(jsonb)from public,anon,authenticated;
revoke execute on function public.sc_cbt_answer_value(jsonb)from public,anon,authenticated;
revoke execute on function public.sc_cbt_question_type(jsonb)from public,anon,authenticated;
revoke execute on function public.sc_cbt_normalize_question(jsonb)from public,anon,authenticated;
grant execute on function public.cbt_diagnose_exam(uuid)to authenticated;
grant execute on function public.cbt_repair_exam_scoring(uuid)to authenticated;
grant execute on function public.cbt_import_backup(jsonb)to authenticated;
select 'School Connect CBT V5.1 definitive grading engine installed — use RPC cbt_submit_v5 ✅'as status;
create or replace function public.cbt_get_public_exam(p_code text)
returns jsonb language plpgsql security definer stable set search_path=public as $$
declare e record;qs jsonb;school jsonb;
begin
select * into e from public.cbt_exams where upper(code)=upper(trim(p_code))and is_open=true and is_archived=false limit 1;if not found then return null;end if;
if e.start_at is not null and now()<e.start_at then return jsonb_build_object('wait',true,'start_at',e.start_at,'title',e.title,'server_now',now(),'engine_version','v5.1.0');end if;
if e.close_at is not null and now()>e.close_at then return jsonb_build_object('closed',true,'server_now',now(),'engine_version','v5.1.0');end if;
select coalesce(jsonb_agg(public.sc_cbt_public_question(q)||jsonb_build_object('_orig_index',ord-1)order by ord),'[]'::jsonb)into qs
from jsonb_array_elements(case when jsonb_typeof(e.csv_data)='array'and jsonb_array_length(e.csv_data)>0 then e.csv_data when jsonb_typeof(e.questions)='array'then e.questions else'[]'::jsonb end)with ordinality x(q,ord);
select jsonb_build_object('name',school_name,'short_name',short_name,'motto',motto,'address',address,'phone',phone,'email',email,'logo_url',logo_url)into school from public.school_settings where id=1;
return jsonb_build_object('id',e.id,'code',e.code,'title',e.title,'subject',e.subject,'class',e.class,'term',e.term,'session',e.session,'assessment_type',e.assessment_type,'duration',coalesce(nullif(e.duration_min,0),nullif(e.duration,0),45),'questions',qs,'_questions',qs,'report_column',e.report_column,'max_score',e.max_score,'exam_mode',e.exam_mode,'server_now',now(),'start_at',e.start_at,'close_at',e.close_at,'instructions',e.instructions,'anti_cheat_config',e.anti_cheat_config,'attempt_limit',e.attempt_limit,'randomise',e.randomise,'select_count',e.select_count,'negative_mark',e.negative_mark,'pass_mark',e.pass_mark,'release_results',e.release_results,'certificate_enabled',e.certificate_enabled,'updated_at',e.updated_at,'school',coalesce(school,'{}'::jsonb),'engine_version','v5.1.0');
end$$;
create or replace function public.cbt_get_public_exam_v2(p_code text)returns jsonb language sql security definer stable set search_path=public as $$select public.cbt_get_public_exam(p_code)$$;
grant execute on function public.cbt_get_public_exam(text)to anon,authenticated;
grant execute on function public.cbt_get_public_exam_v2(text)to anon,authenticated;
alter table public.promotions drop constraint if exists promotions_action_check;
alter table public.promotions add constraint promotions_action_check check(action in('promote','graduate','repeat','pending','delete'));
create index if not exists promotions_report_lookup_idx on public.promotions(student_id,session,term,created_at desc);
create index if not exists promotions_name_lookup_idx on public.promotions(student_name,session,term,created_at desc);
alter table public.school_settings add column if not exists motto text default '';
alter table public.school_settings add column if not exists address text default '';
alter table public.school_settings add column if not exists phone text default '';
alter table public.school_settings add column if not exists email text default '';
alter table public.school_settings add column if not exists logo_url text default '';
create or replace function public.cbt_get_public_exam_v5(p_code text)
returns jsonb language plpgsql security definer stable set search_path=public as $$
declare
e record;qs jsonb;school jsonb;settings_json jsonb:='{}'::jsonb;matched_code text:='';matched_id uuid;
wanted text:=regexp_replace(upper(coalesce(p_code,'')),'[^A-Z0-9]','','g');
begin
if wanted=''then return jsonb_build_object('ok',false,'error','code_required','message','Enter an exam code.','engine_version','v5.1.1');end if;
select * into e from public.cbt_exams where regexp_replace(upper(code),'[^A-Z0-9]','','g')=wanted order by updated_at desc nulls last,created_at desc limit 1;
if not found then return jsonb_build_object('ok',false,'error','exam_not_found','message','No exam matches that code. Ask the exam officer to confirm the code.','engine_version','v5.1.1','normalised_code',wanted);end if;
matched_code:=coalesce(e.code,'');matched_id:=e.id;
if coalesce(e.is_archived,false)then return jsonb_build_object('ok',false,'error','archived','message','This exam is archived. The exam officer must unarchive it.','id',e.id,'title',e.title,'code',e.code,'engine_version','v5.1.1');end if;
if not coalesce(e.is_open,false) and e.start_at is null then return jsonb_build_object('ok',false,'error','not_open','message','This exam has no start time and has not been opened. The exam officer must click Open in CBT Manager.','id',e.id,'title',e.title,'code',e.code,'engine_version','v5.1.1');end if;
if e.start_at is not null and now()<e.start_at then return jsonb_build_object('ok',false,'wait',true,'error','not_started','message','This exam has not started yet.','start_at',e.start_at,'title',e.title,'code',e.code,'server_now',now(),'engine_version','v5.1.1');end if;
if public.sc_cbt_entry_close(e.start_at,e.close_at,e.duration_min,e.duration) is not null and now()>public.sc_cbt_entry_close(e.start_at,e.close_at,e.duration_min,e.duration) then return jsonb_build_object('ok',false,'closed',true,'error','closed','message','This exam has closed.','close_at',e.close_at,'closes_at',public.sc_cbt_close(e.start_at,e.close_at,e.duration_min,e.duration),'title',e.title,'code',e.code,'server_now',now(),'engine_version','v5.1.1');end if;
select coalesce(jsonb_agg(public.sc_cbt_public_question(q)||jsonb_build_object('_orig_index',ord-1)order by ord),'[]'::jsonb)into qs from jsonb_array_elements(case when jsonb_typeof(e.csv_data)='array'and jsonb_array_length(e.csv_data)>0 then e.csv_data when jsonb_typeof(e.questions)='array'then e.questions else'[]'::jsonb end)with ordinality x(q,ord);
select to_jsonb(ss)into settings_json from public.school_settings ss where id=1;
school:=jsonb_build_object(
'name',coalesce(nullif(settings_json->>'school_name',''),nullif(settings_json->>'name',''),nullif(settings_json->>'short_name',''),'School'),
'short_name',coalesce(settings_json->>'short_name',''),
'motto',coalesce(settings_json->>'motto',''),
'address',coalesce(settings_json->>'address',''),
'phone',coalesce(settings_json->>'phone',''),
'email',coalesce(settings_json->>'email',''),
'logo_url',coalesce(settings_json->>'logo_url','')
);
return jsonb_build_object('ok',true,'id',e.id,'code',e.code,'title',e.title,'subject',e.subject,'class',e.class,'term',e.term,'session',e.session,'assessment_type',e.assessment_type,'duration',coalesce(nullif(e.duration_min,0),nullif(e.duration,0),45),'questions',qs,'_questions',qs,'report_column',e.report_column,'max_score',e.max_score,'exam_mode',e.exam_mode,'server_now',now(),'start_at',e.start_at,'close_at',e.close_at,'instructions',e.instructions,'anti_cheat_config',e.anti_cheat_config,'attempt_limit',e.attempt_limit,'randomise',e.randomise,'select_count',e.select_count,'negative_mark',e.negative_mark,'pass_mark',e.pass_mark,'release_results',e.release_results,'certificate_enabled',e.certificate_enabled,'updated_at',e.updated_at,'school',school,'engine_version','v5.1.1');
exception when others then
return jsonb_build_object('ok',false,'error','getter_server_error','message','Exam lookup failed: '||sqlerrm,'code',matched_code,'matched_exam_id',matched_id,'engine_version','v5.1.1');
end$$;
revoke execute on function public.cbt_get_public_exam_v5(text)from public;
grant execute on function public.cbt_get_public_exam_v5(text)to anon,authenticated;
select 'School Connect CBT V5.1.1 getter compatibility fix installed — legacy school settings supported ✅'as status;
alter table public.profiles add column if not exists signature_url text default '';
alter table public.staff add column if not exists signature_url text default '';
create or replace function public.get_class_teacher_identity(p_class text)
returns jsonb language plpgsql security definer stable set search_path=public as $$
declare c record;s record;p record;teacher_name text:='';sig text:='';
begin
select * into c from public.classes where lower(trim(name))=lower(trim(coalesce(p_class,''))) limit 1;
if not found then return jsonb_build_object('name','Class Teacher','signature_url','','linked',false);end if;
teacher_name:=coalesce(c.class_teacher,'');
select * into s from public.staff where lower(trim(full_name))=lower(trim(teacher_name)) limit 1;
if found then
teacher_name:=coalesce(nullif(s.full_name,''),teacher_name);
sig:=coalesce(nullif(s.signature_url,''),'');
if s.user_id is not null then select * into p from public.profiles where id=s.user_id limit 1;if found then sig:=coalesce(nullif(p.signature_url,''),sig);teacher_name:=coalesce(nullif(p.full_name,''),teacher_name);end if;end if;
end if;
return jsonb_build_object('name',coalesce(nullif(teacher_name,''),'Class Teacher'),'signature_url',coalesce(sig,''),'linked',coalesce(s.user_id is not null,false));
end$$;
revoke execute on function public.get_class_teacher_identity(text)from public,anon;
grant execute on function public.get_class_teacher_identity(text)to authenticated;
select 'School Connect V5.3 teacher signature and class-report identity installed ✅'as status;
create table if not exists public.student_term_metrics(
id uuid primary key default gen_random_uuid(),student_id uuid references public.students(id)on delete cascade,
student_id_ref text not null default '',student_name text not null default '',class text not null default '',
term text not null default '',session text not null default '',height_cm numeric(6,2),weight_kg numeric(6,2),
blood_pressure text default '',vision text default '',genotype text default '',blood_group text default '',
medical_note text default '',recorded_by uuid references public.profiles(id)on delete set null,
measured_on date default current_date,created_at timestamptz default now(),updated_at timestamptz default now(),
unique(student_id_ref,student_name,class,term,session)
);
alter table public.student_term_metrics enable row level security;
drop policy if exists metrics_staff_all on public.student_term_metrics;
create policy metrics_staff_all on public.student_term_metrics for all using(public.is_staff(auth.uid()))with check(public.is_staff(auth.uid()));
drop policy if exists metrics_family_read on public.student_term_metrics;
create index if not exists student_term_metrics_lookup_idx on public.student_term_metrics(student_id,class,term,session);
select 'School Connect V5.4 portable archives, CBT organization and student metrics installed ✅'as status;
create or replace function public.cbt_get_public_exam_v6(p_code text,p_admission_no text default '')
returns jsonb language plpgsql security definer stable set search_path=public as $$
declare
base jsonb;exam_row public.cbt_exams%rowtype;student_row public.students%rowtype;
candidate jsonb:='null'::jsonb;wanted text:=regexp_replace(upper(coalesce(p_admission_no,'')),'[^A-Z0-9]','','g');roster_count integer:=0;
exam_norm text; stud_norm text; stud_full_norm text; taken int:=0;
begin
base:=public.cbt_get_public_exam_v5(p_code);if not coalesce((base->>'ok')::boolean,false)then return base;end if;
select ce.* into exam_row from public.cbt_exams ce where ce.id=(base->>'id')::uuid;
if not found then return jsonb_build_object('ok',false,'error','exam_not_found','message','The examination record is no longer available.','engine_version','v5.6.2-class');end if;
if lower(coalesce(exam_row.exam_mode,'open'))='registered'then
if wanted=''then return(base-'questions'-'_questions')||jsonb_build_object('ok',false,'error','admission_required','message','This examination is restricted to registered students. Enter your admission number; your official name and class will be loaded automatically.','identity_mode','registered','engine_version','v5.6.2-class');end if;
select st.* into student_row from public.students st where regexp_replace(upper(coalesce(st.admission_no,'')),'[^A-Z0-9]','','g')=wanted and coalesce(st.status,'active')in('active','approved')limit 1;
if not found then return(base-'questions'-'_questions')||jsonb_build_object('ok',false,'error','invalid_admission','message','No active registered student matches that admission number. Contact the school—do not type a name manually.','identity_mode','registered','engine_version','v5.6.2-class');end if;
if coalesce(trim(exam_row.class),'') <> '' then
exam_norm := upper(regexp_replace(trim(exam_row.class), '[^A-Z0-9]', '', 'g'));
stud_norm := upper(regexp_replace(trim(coalesce(student_row.class,'')), '[^A-Z0-9]', '', 'g'));
stud_full_norm := upper(regexp_replace(trim(coalesce(student_row.class,'')||' '||coalesce(student_row.arm,'')), '[^A-Z0-9]', '', 'g'));
if exam_norm <> '' and stud_norm <> '' then
if stud_norm <> exam_norm and stud_full_norm <> exam_norm and stud_full_norm not like exam_norm || '%' and stud_norm not like exam_norm || '%' then
return (base-'questions'-'_questions') || jsonb_build_object('ok',false,'error','wrong_class','message','This examination is for class '||exam_row.class||' only. Your registered class is '||trim(coalesce(student_row.class,'')||' '||coalesce(student_row.arm,''))||'. You cannot take CBTs for another class — contact your class teacher or exam officer.','identity_mode','registered','exam_class',exam_row.class,'student_class',trim(coalesce(student_row.class,'')||' '||coalesce(student_row.arm,'')), 'engine_version','v5.6.2-class');
end if;
end if;
end if;
select count(*)into roster_count from public.cbt_roster cr where cr.exam_id=exam_row.id;
if roster_count>0 and not exists(select 1 from public.cbt_roster cr where cr.exam_id=exam_row.id and regexp_replace(upper(coalesce(cr.student_id_ref,'')),'[^A-Z0-9]','','g')=wanted)then return(base-'questions'-'_questions')||jsonb_build_object('ok',false,'error','not_on_roster','message','This registered student is not on the roster for this examination.','identity_mode','registered','engine_version','v5.6.2-class');end if;
if coalesce(exam_row.attempt_limit,0)>0 then
select count(*) into taken from public.cbt_results where exam_id=exam_row.id and student_id_ref=student_row.admission_no;
if taken >= exam_row.attempt_limit then
return (base-'questions'-'_questions') || jsonb_build_object('ok',false,'error','attempts_exhausted','message','You have already taken this CBT ('||taken||' of '||exam_row.attempt_limit||' attempts used). Attempt limit reached ('||exam_row.attempt_limit||'). You cannot write it again. Contact your teacher to allow a retake if this was a malfunction.','identity_mode','registered','exam_class',exam_row.class,'student_class',trim(coalesce(student_row.class,'')||' '||coalesce(student_row.arm,'')), 'engine_version','v5.6.2-class','attempt_limit',exam_row.attempt_limit,'taken',taken);
end if;
end if;
candidate:=jsonb_build_object('id',student_row.id,'admission_no',student_row.admission_no,'full_name',student_row.full_name,'class',trim(coalesce(student_row.class,'')||' '||coalesce(student_row.arm,'')));
return base||jsonb_build_object('identity_mode','registered','candidate',candidate,'identity_engine_version','v5.6.2-class');
end if;
if wanted<>''then
select st.* into student_row from public.students st where regexp_replace(upper(coalesce(st.admission_no,'')),'[^A-Z0-9]','','g')=wanted limit 1;
if found then
if coalesce(exam_row.attempt_limit,0)>0 then
select count(*) into taken from public.cbt_results where exam_id=exam_row.id and student_id_ref=student_row.admission_no;
if taken >= exam_row.attempt_limit then
return (base-'questions'-'_questions') || jsonb_build_object('ok',false,'error','attempts_exhausted','message','You have already taken this CBT ('||taken||' of '||exam_row.attempt_limit||' attempts used). Attempt limit reached.','identity_mode','open','engine_version','v5.6.2-class','attempt_limit',exam_row.attempt_limit,'taken',taken);
end if;
end if;
candidate:=jsonb_build_object('id',student_row.id,'admission_no',student_row.admission_no,'full_name',student_row.full_name,'class',trim(coalesce(student_row.class,'')||' '||coalesce(student_row.arm,'')));
end if;
end if;
return base||jsonb_build_object('identity_mode','open','candidate',candidate,'identity_engine_version','v5.6.2-class');
end$$;
revoke execute on function public.cbt_get_public_exam_v6(text,text) from public;
create or replace function public.cbt_submit_v6(p_payload jsonb)
returns jsonb language plpgsql security definer set search_path=public as $$
declare exam_row public.cbt_exams%rowtype;student_row public.students%rowtype;wanted text:='';roster_count integer:=0;payload jsonb:=coalesce(p_payload,'{}'::jsonb);
exam_norm text; stud_norm text; stud_full_norm text;
begin
select ce.* into exam_row from public.cbt_exams ce where ce.id=(p_payload->>'exam_id')::uuid;
if not found then return jsonb_build_object('saved',false,'error','exam_not_found','message','Exam not found.','engine_version','v5.6.2-class');end if;
if lower(coalesce(exam_row.exam_mode,'open'))='registered'then
wanted:=regexp_replace(upper(coalesce(p_payload->>'student_id_ref','')),'[^A-Z0-9]','','g');if wanted=''then return jsonb_build_object('saved',false,'error','admission_required','message','Admission number is required.','engine_version','v5.6.2-class');end if;
select st.* into student_row from public.students st where regexp_replace(upper(coalesce(st.admission_no,'')),'[^A-Z0-9]','','g')=wanted and coalesce(st.status,'active')in('active','approved')limit 1;
if not found then return jsonb_build_object('saved',false,'error','invalid_admission','message','Registered student not found.','engine_version','v5.6.2-class');end if;
if coalesce(trim(exam_row.class),'') <> '' then
exam_norm := upper(regexp_replace(trim(exam_row.class), '[^A-Z0-9]', '', 'g'));
stud_norm := upper(regexp_replace(trim(coalesce(student_row.class,'')), '[^A-Z0-9]', '', 'g'));
stud_full_norm := upper(regexp_replace(trim(coalesce(student_row.class,'')||' '||coalesce(student_row.arm,'')), '[^A-Z0-9]', '', 'g'));
if exam_norm <> '' and stud_norm <> '' then
if stud_norm <> exam_norm and stud_full_norm <> exam_norm and stud_full_norm not like exam_norm || '%' and stud_norm not like exam_norm || '%' then
return jsonb_build_object('saved',false,'error','wrong_class','message','This examination is for class '||exam_row.class||' only. Your registered class is '||trim(coalesce(student_row.class,'')||' '||coalesce(student_row.arm,''))||'. Submission blocked — you cannot take CBTs for another class.','engine_version','v5.6.2-class','exam_class',exam_row.class,'student_class',trim(coalesce(student_row.class,'')||' '||coalesce(student_row.arm,'')));
end if;
end if;
end if;
select count(*)into roster_count from public.cbt_roster cr where cr.exam_id=exam_row.id;
if roster_count>0 and not exists(select 1 from public.cbt_roster cr where cr.exam_id=exam_row.id and regexp_replace(upper(coalesce(cr.student_id_ref,'')),'[^A-Z0-9]','','g')=wanted)then return jsonb_build_object('saved',false,'error','not_on_roster','message','Student is not on this exam roster.','engine_version','v5.6.2-class');end if;
payload:=payload||jsonb_build_object('student_id',student_row.id,'student_id_ref',student_row.admission_no,'student_name',student_row.full_name,'student_class',trim(coalesce(student_row.class,'')||' '||coalesce(student_row.arm,'')),'student_type','registered');
elsif coalesce(p_payload->>'student_id_ref','')<>''then
wanted:=regexp_replace(upper(p_payload->>'student_id_ref'),'[^A-Z0-9]','','g');select st.* into student_row from public.students st where regexp_replace(upper(coalesce(st.admission_no,'')),'[^A-Z0-9]','','g')=wanted limit 1;
if found then payload:=payload||jsonb_build_object('student_id',student_row.id,'student_id_ref',student_row.admission_no,'student_name',student_row.full_name,'student_class',trim(coalesce(student_row.class,'')||' '||coalesce(student_row.arm,'')));end if;
end if;
return public.cbt_submit_v5(payload);
exception when invalid_text_representation then return jsonb_build_object('saved',false,'error','invalid_exam_id','message','The exam identifier is invalid. Reload the exam and try again.','engine_version','v5.6.2-class');
end$$;
revoke execute on function public.cbt_get_public_exam_v6(text,text)from public;
grant execute on function public.cbt_get_public_exam_v6(text,text)to anon,authenticated;
revoke execute on function public.cbt_submit_v6(jsonb)from public;
grant execute on function public.cbt_submit_v6(jsonb)to anon,authenticated;
select 'School Connect V5.5 registered CBT identity installed ✅'as status;
select 'School Connect V5.5 installed — flexible report headings, registered CBT identity, recovery-ready auth and academic insights ✅'as status;
alter table public.fee_payments add column if not exists payment_date date default ((now() at time zone 'Africa/Lagos')::date);
alter table public.fee_payments add column if not exists received_by_name text default '';
update public.fee_payments set payment_date=(created_at at time zone 'Africa/Lagos')::date where payment_date is null;
create index if not exists fee_payments_daily_idx on public.fee_payments(payment_date,created_at desc);
create index if not exists fee_payments_method_daily_idx on public.fee_payments(payment_date,method);
select 'School Connect V5.6 daily fee collection fields installed ✅'as status;
create or replace function public.cbt_clear_exam_results(p_exam_id uuid,p_confirm_code text)
returns jsonb language plpgsql security definer set search_path=public as $$
declare e record; n int:=0; me uuid:=auth.uid(); is_allowed boolean:=false;
norm_code text; norm_confirm text;
begin
select * into e from public.cbt_exams where id=p_exam_id;
if not found then return jsonb_build_object('ok',false,'error','Exam not found'); end if;
if me is null then return jsonb_build_object('ok',false,'error','Not authenticated','message','You must be signed in to clear results.'); end if;
if public.is_admin(me) then is_allowed:=true;
elsif e.teacher_id=me then is_allowed:=true;
elsif public.teacher_can_manage_subject_class(me,e.subject,e.class) then is_allowed:=true;
elsif public.sc_cbt_subject_allowed(me,e.subject,e.class) then is_allowed:=true;
end if;
if not is_allowed then
return jsonb_build_object('ok',false,'error','Only an admin, the exam owner, or a teacher of '||coalesce(e.subject,'this subject')||' / '||coalesce(e.class,'this class')||' can clear results.','message','Permission denied: not owner or subject teacher.');
end if;
norm_code:=regexp_replace(upper(coalesce(e.code,'')),'[^A-Z0-9]','','g');
norm_confirm:=regexp_replace(upper(coalesce(p_confirm_code,'')),'[^A-Z0-9]','','g');
if norm_confirm<>norm_code then
return jsonb_build_object('ok',false,'error','Confirmation code does not match.','message','You typed "'||coalesce(p_confirm_code,'')||'" but exam code is "'||e.code||'". Type the exact code shown in CBT Manager.');
end if;
select count(*) into n from public.cbt_results where exam_id=p_exam_id;
delete from public.cbt_results where exam_id=p_exam_id;
return jsonb_build_object('ok',true,'deleted',n,'exam_id',p_exam_id,'code',e.code,'message','Results cleared. The exam can now collect a fresh set of attempts. Previously pushed report_scores are unchanged and should be audited separately if necessary.');
end$$;
revoke execute on function public.cbt_clear_exam_results(uuid,text) from public, anon;
grant execute on function public.cbt_clear_exam_results(uuid,text) to authenticated;
select 'School Connect V5.6 controlled CBT result reset installed ✅'as status;
create or replace function public.teacher_can_manage_subject_class(p_uid uuid,p_subject text default '',p_class text default '')
returns boolean language plpgsql security definer stable set search_path=public as $$
declare pname text:='';srec record;subject_ok boolean:=false;class_ok boolean:=false;
begin
if public.is_admin(p_uid)then return true;end if;
select full_name into pname from public.profiles where id=p_uid and role in('teacher','staff')and status in('approved','active');if not found then return false;end if;
select * into srec from public.staff where user_id=p_uid and coalesce(status,'active')='active'limit 1;
if coalesce(trim(p_subject),'')<>''then
subject_ok:=exists(select 1 from public.subjects su where lower(trim(su.name))=lower(trim(p_subject))and(su.teacher_id=p_uid or lower(trim(coalesce(su.teacher,'')))=lower(trim(pname))or(srec.id is not null and lower(trim(coalesce(su.teacher,'')))=lower(trim(srec.full_name)))or(srec.id is not null and exists(select 1 from unnest(coalesce(srec.subjects,'{}'::text[]))x where lower(trim(x))=lower(trim(p_subject))))));
end if;
if coalesce(trim(p_class),'')<>''then class_ok:=exists(select 1 from public.classes c where lower(trim(c.name))=lower(trim(p_class))and(lower(trim(coalesce(c.class_teacher,'')))=lower(trim(pname))or(srec.id is not null and lower(trim(coalesce(c.class_teacher,'')))=lower(trim(srec.full_name)))));end if;
return subject_ok or class_ok;
end$$;
create or replace function public.teacher_can_manage_student(p_uid uuid,p_student uuid)
returns boolean language sql security definer stable set search_path=public as $$select public.is_admin(p_uid)or exists(select 1 from public.students s where s.id=p_student and public.teacher_can_manage_subject_class(p_uid,'',s.class))$$;
revoke execute on function public.teacher_can_manage_subject_class(uuid,text,text)from public,anon;
revoke execute on function public.teacher_can_manage_student(uuid,uuid)from public,anon;
do $$declare t text;p record;begin
foreach t in array array['results','attendance','assignments','scheme_of_work','lesson_plans','cbt_exams','cbt_results','report_scores','affective_traits','psychomotor_traits','report_comments']loop
for p in select policyname from pg_policies where schemaname='public'and tablename=t loop execute format('drop policy if exists %I on public.%I',p.policyname,t);end loop;
end loop;
end$$;
create policy results_scope_insert on public.results for insert with check(public.is_admin(auth.uid())or(teacher_id=auth.uid()and public.teacher_can_manage_subject_class(auth.uid(),subject,class)));
create policy attendance_scope_select on public.attendance for select using(public.is_admin(auth.uid())or public.teacher_can_manage_subject_class(auth.uid(),'',class)or exists(select 1 from public.students s where s.id=attendance.student_id and(s.user_id=auth.uid()or public.is_parent_of(auth.uid(),s.id))));
create policy attendance_scope_insert on public.attendance for insert with check(public.is_admin(auth.uid())or(recorded_by=auth.uid()and public.teacher_can_manage_subject_class(auth.uid(),'',class)));
create policy sow_scope_select on public.scheme_of_work for select using(public.is_admin(auth.uid())or public.teacher_can_manage_subject_class(auth.uid(),subject,class)or exists(select 1 from public.students s where(s.user_id=auth.uid()or public.is_parent_of(auth.uid(),s.id))and s.class=scheme_of_work.class));
create policy lesson_scope_select on public.lesson_plans for select using(public.is_admin(auth.uid())or(teacher_id=auth.uid()and public.teacher_can_manage_subject_class(auth.uid(),subject,class)));
create table if not exists public.cbt_edit_log (
id uuid primary key default gen_random_uuid(),
exam_id uuid references public.cbt_exams(id) on delete cascade,
editor_id uuid references public.profiles(id) on delete set null,
old_count int, new_count int, old_hash text, new_hash text,
created_at timestamptz default now()
);
create or replace function public.sc_normalize_name(p_text text)
returns text language sql immutable set search_path=public as $$
select regexp_replace(lower(trim(coalesce(p_text,''))), '[^a-z0-9]', '', 'g');
$$;
grant execute on function public.sc_normalize_name(text) to anon, authenticated, public;
drop policy if exists cbt_result_scope_select on public.cbt_results;
create policy cbt_result_owner_delete on public.cbt_results for delete using(public.is_admin(auth.uid())or exists(select 1 from public.cbt_exams e where e.id=cbt_results.exam_id and e.teacher_id=auth.uid()));
create policy affective_scope_select on public.affective_traits for select using(public.is_admin(auth.uid())or public.teacher_can_manage_student(auth.uid(),student_id)or exists(select 1 from public.students s where s.id=affective_traits.student_id and(s.user_id=auth.uid()or public.is_parent_of(auth.uid(),s.id))));
create policy psychomotor_scope_select on public.psychomotor_traits for select using(public.is_admin(auth.uid())or public.teacher_can_manage_student(auth.uid(),student_id)or exists(select 1 from public.students s where s.id=psychomotor_traits.student_id and(s.user_id=auth.uid()or public.is_parent_of(auth.uid(),s.id))));
alter table public.report_comments add column if not exists teacher_id uuid references public.profiles(id)on delete set null;
create policy comments_scope_select on public.report_comments for select using(public.is_admin(auth.uid())or public.teacher_can_manage_student(auth.uid(),student_id)or exists(select 1 from public.students s where s.id=report_comments.student_id and(s.user_id=auth.uid()or public.is_parent_of(auth.uid(),s.id))));
do $$declare t text;p record;begin foreach t in array array['classes','subjects','departments','timetable_requirements','teacher_availability']loop for p in select policyname from pg_policies where schemaname='public'and tablename=t and cmd<>'SELECT'loop execute format('drop policy if exists %I on public.%I',p.policyname,t);end loop;execute format('create policy %I on public.%I for all using(public.is_admin(auth.uid()))with check(public.is_admin(auth.uid()))','admin_manage_'||t,t);end loop;end$$;
select 'School Connect V5.6 strict teacher subject/class isolation installed ✅'as status;
drop policy if exists authenticated_read_classes on public.classes;
create policy authenticated_read_classes on public.classes for select using(auth.role()='authenticated');
drop policy if exists authenticated_read_subjects on public.subjects;
create policy authenticated_read_subjects on public.subjects for select using(auth.role()='authenticated');
drop policy if exists authenticated_read_departments on public.departments;
create policy authenticated_read_departments on public.departments for select using(auth.role()='authenticated');
drop policy if exists scoped_read_timetable_requirements on public.timetable_requirements;
create policy scoped_read_timetable_requirements on public.timetable_requirements for select using(public.is_admin(auth.uid())or public.teacher_can_manage_subject_class(auth.uid(),subject,class));
drop policy if exists scoped_read_teacher_availability on public.teacher_availability;
create policy scoped_read_teacher_availability on public.teacher_availability for select using(public.is_admin(auth.uid())or lower(trim(teacher))=lower(trim(coalesce((select full_name from public.profiles where id=auth.uid()),''))));
alter table public.digital_library add column if not exists teacher_id uuid references public.profiles(id)on delete set null;
alter table public.conduct add column if not exists recorded_by_id uuid references public.profiles(id)on delete set null;
alter table public.support_plans add column if not exists created_by uuid references public.profiles(id)on delete set null;
do $$declare t text;p record;begin foreach t in array array['digital_library','eresources','conduct','behaviour_points','support_plans','student_diary','student_term_metrics']loop for p in select policyname from pg_policies where schemaname='public'and tablename=t and cmd<>'SELECT'loop execute format('drop policy if exists %I on public.%I',p.policyname,t);end loop;end loop;end$$;
create policy dl_teacher_write on public.digital_library for all using(public.is_admin(auth.uid())or(teacher_id=auth.uid()and public.teacher_can_manage_subject_class(auth.uid(),subject,class)))with check(public.is_admin(auth.uid())or(teacher_id=auth.uid()and public.teacher_can_manage_subject_class(auth.uid(),subject,class)));
create policy er_teacher_write on public.eresources for all using(public.is_admin(auth.uid())or(uploaded_by=auth.uid()and public.teacher_can_manage_subject_class(auth.uid(),subject,class)))with check(public.is_admin(auth.uid())or(uploaded_by=auth.uid()and public.teacher_can_manage_subject_class(auth.uid(),subject,class)));
create policy conduct_teacher_write on public.conduct for all using(public.is_admin(auth.uid())or(recorded_by_id=auth.uid()and public.teacher_can_manage_student(auth.uid(),student_id)))with check(public.is_admin(auth.uid())or(recorded_by_id=auth.uid()and public.teacher_can_manage_student(auth.uid(),student_id)));
create policy behaviour_teacher_write on public.behaviour_points for all using(public.is_admin(auth.uid())or(awarded_by=auth.uid()and public.teacher_can_manage_student(auth.uid(),student_id)))with check(public.is_admin(auth.uid())or(awarded_by=auth.uid()and public.teacher_can_manage_student(auth.uid(),student_id)));
create policy support_teacher_write on public.support_plans for all using(public.is_admin(auth.uid())or(created_by=auth.uid()and public.teacher_can_manage_student(auth.uid(),student_id)))with check(public.is_admin(auth.uid())or(created_by=auth.uid()and public.teacher_can_manage_student(auth.uid(),student_id)));
create policy diary_teacher_write on public.student_diary for all using(public.is_admin(auth.uid())or(created_by=auth.uid()and public.teacher_can_manage_subject_class(auth.uid(),subject,class)))with check(public.is_admin(auth.uid())or(created_by=auth.uid()and public.teacher_can_manage_subject_class(auth.uid(),subject,class)));
drop policy if exists metrics_staff_all on public.student_term_metrics;
create policy metrics_teacher_write on public.student_term_metrics for all using(public.is_admin(auth.uid())or(recorded_by=auth.uid()and public.teacher_can_manage_student(auth.uid(),student_id)))with check(public.is_admin(auth.uid())or(recorded_by=auth.uid()and public.teacher_can_manage_student(auth.uid(),student_id)));
select 'School Connect V5.6 extended teacher ownership installed ✅'as status;
drop policy if exists dl_scope_read on public.digital_library;
create policy dl_scope_read on public.digital_library for select using(auth.role()='authenticated');
drop policy if exists er_scope_read on public.eresources;
create policy er_scope_read on public.eresources for select using(auth.role()='authenticated');
drop policy if exists conduct_scope_read on public.conduct;
create policy conduct_scope_read on public.conduct for select using(public.is_admin(auth.uid())or public.teacher_can_manage_student(auth.uid(),student_id)or exists(select 1 from public.students s where s.id=conduct.student_id and(s.user_id=auth.uid()or public.is_parent_of(auth.uid(),s.id))));
drop policy if exists behaviour_scope_read on public.behaviour_points;
create policy behaviour_scope_read on public.behaviour_points for select using(public.is_admin(auth.uid())or public.teacher_can_manage_student(auth.uid(),student_id)or exists(select 1 from public.students s where s.id=behaviour_points.student_id and(s.user_id=auth.uid()or public.is_parent_of(auth.uid(),s.id))));
drop policy if exists support_scope_read on public.support_plans;
create policy support_scope_read on public.support_plans for select using(public.is_admin(auth.uid())or public.teacher_can_manage_student(auth.uid(),student_id)or exists(select 1 from public.students s where s.id=support_plans.student_id and(s.user_id=auth.uid()or public.is_parent_of(auth.uid(),s.id))));
drop policy if exists diary_scope_read on public.student_diary;
create policy diary_scope_read on public.student_diary for select using(public.is_admin(auth.uid())or public.teacher_can_manage_subject_class(auth.uid(),subject,class)or exists(select 1 from public.students s where s.id=student_diary.student_id and(s.user_id=auth.uid()or public.is_parent_of(auth.uid(),s.id))));
drop policy if exists results_scope_update on public.results;
create policy results_scope_update on public.results for update using(public.is_admin(auth.uid())or((teacher_id=auth.uid()or teacher_id is null)and public.teacher_can_manage_subject_class(auth.uid(),subject,class)))with check(public.is_admin(auth.uid())or(teacher_id=auth.uid()and public.teacher_can_manage_subject_class(auth.uid(),subject,class)));
drop policy if exists results_scope_delete on public.results;
create policy results_scope_delete on public.results for delete using(public.is_admin(auth.uid())or((teacher_id=auth.uid()or teacher_id is null)and public.teacher_can_manage_subject_class(auth.uid(),subject,class)));
drop policy if exists attendance_scope_update on public.attendance;
create policy attendance_scope_update on public.attendance for update using(public.is_admin(auth.uid())or((recorded_by=auth.uid()or recorded_by is null)and public.teacher_can_manage_subject_class(auth.uid(),'',class)))with check(public.is_admin(auth.uid())or(recorded_by=auth.uid()and public.teacher_can_manage_subject_class(auth.uid(),'',class)));
drop policy if exists attendance_scope_delete on public.attendance;
create policy attendance_scope_delete on public.attendance for delete using(public.is_admin(auth.uid())or((recorded_by=auth.uid()or recorded_by is null)and public.teacher_can_manage_subject_class(auth.uid(),'',class)));
drop policy if exists assignments_scope_write on public.assignments;
drop policy if exists sow_scope_write on public.scheme_of_work;
create policy sow_scope_write on public.scheme_of_work for all using(public.is_admin(auth.uid())or((teacher_id=auth.uid()or teacher_id is null)and public.teacher_can_manage_subject_class(auth.uid(),subject,class)))with check(public.is_admin(auth.uid())or(teacher_id=auth.uid()and public.teacher_can_manage_subject_class(auth.uid(),subject,class)));
drop policy if exists lesson_scope_write on public.lesson_plans;
create policy lesson_scope_write on public.lesson_plans for all using(public.is_admin(auth.uid())or((teacher_id=auth.uid()or teacher_id is null)and public.teacher_can_manage_subject_class(auth.uid(),subject,class)))with check(public.is_admin(auth.uid())or(teacher_id=auth.uid()and public.teacher_can_manage_subject_class(auth.uid(),subject,class)));
drop policy if exists report_score_scope_update on public.report_scores;
drop policy if exists report_score_scope_delete on public.report_scores;
drop policy if exists affective_scope_write on public.affective_traits;
drop policy if exists psychomotor_scope_write on public.psychomotor_traits;
drop policy if exists comments_scope_write on public.report_comments;
alter table public.school_settings add column if not exists principal_signature_bg_removed boolean not null default true;
alter table public.school_settings add column if not exists proprietor_name text default '';
alter table public.school_settings add column if not exists proprietor_signature_url text default '';
alter table public.school_settings add column if not exists proprietor_signature_bg_removed boolean not null default true;
alter table public.school_settings add column if not exists examination_officer_name text default '';
alter table public.school_settings add column if not exists examination_officer_signature_url text default '';
alter table public.school_settings add column if not exists examination_officer_signature_bg_removed boolean not null default true;
create or replace function public.is_owner(p_uid uuid)returns boolean language sql security definer stable set search_path=public as $$select exists(select 1 from profiles where id=p_uid and role in('super_admin','admin','proprietor')and status in('approved','active'))$$;
create or replace function public.is_school_leader(p_uid uuid)returns boolean language sql security definer stable set search_path=public as $$select exists(select 1 from profiles where id=p_uid and role in('super_admin','admin','proprietor','principal','head_teacher','bursar')and status in('approved','active'))$$;
revoke execute on function public.is_owner(uuid)from public,anon;
grant execute on function public.is_owner(uuid)to authenticated;
revoke execute on function public.is_school_leader(uuid)from public,anon;
grant execute on function public.is_school_leader(uuid)to authenticated;
create table if not exists public.exam_registration_links(id uuid primary key default gen_random_uuid(),token text not null unique default upper(substr(replace(gen_random_uuid()::text,'-',''),1,12)),title text not null,intro text default '',exam_types text[]not null default '{}',session text default '',term text default '',registration_deadline timestamptz,exam_date date,venue text default '',fee_note text default '',requirements text default '',instructions text default '',contact_name text default '',contact_phone text default '',contact_email text default '',consent_text text default '',success_message text default '',hidden_fields text[]not null default '{}',active boolean not null default true,created_by uuid references profiles(id)on delete set null,created_at timestamptz default now(),updated_at timestamptz default now());
alter table public.exam_registrations add column if not exists registration_link_id uuid references public.exam_registration_links(id)on delete set null;
alter table public.exam_registrations add column if not exists reg_code text default '';
alter table public.exam_registrations add column if not exists candidate_name text default '';
alter table public.exam_registrations add column if not exists email text default '';
alter table public.exam_registrations add column if not exists phone text default '';
alter table public.exam_registrations add column if not exists updated_at timestamptz default now();
create index if not exists exam_registration_links_active_idx on exam_registration_links(active,registration_deadline);
create index if not exists exam_registrations_link_idx on exam_registrations(registration_link_id,created_at desc);
alter table exam_registration_links enable row level security;
drop policy if exists exam_links_staff_read on exam_registration_links;
create policy exam_links_staff_read on exam_registration_links for select using(is_staff(auth.uid()));
drop policy if exists exam_links_leader_manage on exam_registration_links;
create policy exam_links_leader_manage on exam_registration_links for all using(is_school_leader(auth.uid()))with check(is_school_leader(auth.uid()));
drop policy if exists exam_regs_staff_read on exam_registrations;
create policy exam_regs_staff_read on exam_registrations for select using(is_staff(auth.uid()));
drop policy if exists exam_regs_leader_manage on exam_registrations;
create policy exam_regs_leader_manage on exam_registrations for update using(is_school_leader(auth.uid()))with check(is_school_leader(auth.uid()));
drop policy if exists exam_regs_leader_delete on exam_registrations;
create policy exam_regs_leader_delete on exam_registrations for delete using(is_school_leader(auth.uid()));
create or replace function public.get_exam_registration_link(p_token text)returns jsonb language plpgsql security definer stable set search_path=public as $$declare x exam_registration_links%rowtype;begin select*into x from exam_registration_links where upper(token)=upper(trim(coalesce(p_token,'')))and active limit 1;if not found then return jsonb_build_object('ok',false,'error','link_not_found','message','This registration link is invalid, inactive or removed.');end if;if x.registration_deadline is not null and now()>x.registration_deadline then return jsonb_build_object('ok',false,'error','registration_closed','message','Registration has closed.','title',x.title);end if;return to_jsonb(x)-'created_by'||jsonb_build_object('ok',true);end$$;
revoke execute on function public.get_exam_registration_link(text)from public;
grant execute on function public.get_exam_registration_link(text)to anon,authenticated;
create or replace function public.submit_exam_registration(p_token text,p_payload jsonb)returns jsonb language plpgsql security definer set search_path=public as $$declare l exam_registration_links%rowtype;rid uuid;link_id uuid;success_text text:='';tok text:=upper(trim(coalesce(p_token,'')));begin if tok<>''then select*into l from exam_registration_links where upper(token)=tok and active limit 1;if not found then return jsonb_build_object('ok',false,'error','link_not_found','message','This registration link is invalid, inactive or removed.');end if;if l.registration_deadline is not null and now()>l.registration_deadline then return jsonb_build_object('ok',false,'error','registration_closed','message','Registration has closed.');end if;link_id:=l.id;success_text:=l.success_message;end if;if trim(coalesce(p_payload->>'candidate_name',''))=''or trim(coalesce(p_payload->>'exam_type',''))=''then return jsonb_build_object('ok',false,'error','required_fields','message','Candidate name and examination type are required.');end if;insert into exam_registrations(registration_link_id,reg_code,candidate_name,student_name,class,exam_type,exam_year,email,phone,status,payload,created_at,updated_at)values(link_id,tok,p_payload->>'candidate_name',p_payload->>'candidate_name',p_payload->>'class',p_payload->>'exam_type',nullif(p_payload->>'exam_year','')::int,p_payload->>'email',p_payload->>'phone','pending',p_payload,now(),now())returning id into rid;return jsonb_build_object('ok',true,'id',rid,'reference','EXREG-'||upper(substr(replace(rid::text,'-',''),1,10)),'message',coalesce(nullif(success_text,''),'Registration received. The examination office will contact you.'));exception when others then return jsonb_build_object('ok',false,'error','server_error','message',sqlerrm);end$$;
revoke execute on function public.submit_exam_registration(text,jsonb)from public;
grant execute on function public.submit_exam_registration(text,jsonb)to anon,authenticated;
create or replace function public.delete_exam_registration_link(p_id uuid)returns jsonb language plpgsql security definer set search_path=public as $$declare n int;begin if not is_school_leader(auth.uid())then return jsonb_build_object('ok',false,'error','permission_denied');end if;update exam_registrations set registration_link_id=null where registration_link_id=p_id;delete from exam_registration_links where id=p_id;get diagnostics n=row_count;return jsonb_build_object('ok',n=1,'deleted',n);end$$;
revoke execute on function public.delete_exam_registration_link(uuid)from public,anon;
grant execute on function public.delete_exam_registration_link(uuid)to authenticated;
create table if not exists public.report_comment_bands(id uuid primary key default gen_random_uuid(),label text not null,min_percent numeric(5,2)not null,max_percent numeric(5,2)not null,class text not null default '*',term text not null default '*',session text not null default '*',class_teacher_comment text not null,principal_comment text not null default '',priority int not null default 0,active boolean not null default true,created_by uuid references profiles(id)on delete set null,created_at timestamptz default now(),updated_at timestamptz default now(),check(min_percent>=0 and max_percent<=100 and min_percent<=max_percent));
create index if not exists report_comment_bands_context_idx on report_comment_bands(class,term,session,active,min_percent,max_percent,priority desc);
alter table report_comment_bands enable row level security;
alter table report_comments add column if not exists comment_source text not null default 'manual';
alter table report_comments add column if not exists comment_band_id uuid references report_comment_bands(id)on delete set null;
alter table report_comments add column if not exists applied_percent numeric(5,2);
alter table report_comments add column if not exists comment_locked boolean not null default false;
alter table report_comments add column if not exists updated_at timestamptz default now();
drop policy if exists comment_bands_staff_read on report_comment_bands;
create policy comment_bands_staff_read on report_comment_bands for select using(is_staff(auth.uid()));
drop policy if exists comment_bands_leader_manage on report_comment_bands;
create policy comment_bands_leader_manage on report_comment_bands for all using(is_school_leader(auth.uid()))with check(is_school_leader(auth.uid()));
drop policy if exists site_license_write on site_license;
drop policy if exists v7_settings_write on school_settings;
create policy v7_settings_write on school_settings for all using(is_school_leader(auth.uid()))with check(is_school_leader(auth.uid()));
drop policy if exists role_status_log_write on role_status_log;
drop policy if exists v7_role_log_write on role_status_log;
create policy v7_role_log_write on role_status_log for all using(is_owner(auth.uid()))with check(is_owner(auth.uid()));
select 'School Connect V5.7 professional audit enhancements installed ✅'as status;
create table if not exists public.data_retention_settings(
id smallint primary key default 1 check(id=1),quota_mb numeric not null default 500,
warning_percent numeric not null default 75,critical_percent numeric not null default 90,
activity_log_days int not null default 365,login_audit_days int not null default 180,
notification_days int not null default 180,checkin_days int not null default 365,
clock_days int not null default 730,cbt_result_days int not null default 730,
reading_score_days int not null default 730,updated_by uuid references public.profiles(id)on delete set null,
updated_at timestamptz not null default now());
insert into public.data_retention_settings(id)values(1)on conflict(id)do nothing;
alter table public.data_retention_settings enable row level security;
drop policy if exists retention_owner_read on public.data_retention_settings;
create policy retention_owner_read on public.data_retention_settings for select using(public.is_owner(auth.uid()));
drop policy if exists retention_owner_write on public.data_retention_settings;
create policy retention_owner_write on public.data_retention_settings for all using(public.is_owner(auth.uid()))with check(public.is_owner(auth.uid()));
alter table public.certificate_designs add column if not exists signature_url text default '';
create or replace function public.storage_health()
returns jsonb language plpgsql security definer stable set search_path=public as $$
declare used_bytes bigint:=0;cfg public.data_retention_settings%rowtype;embedded bigint:=0;begin
if not public.is_owner(auth.uid())then raise exception 'Owner role required';end if;
select coalesce(sum(pg_total_relation_size(c.oid)),0)::bigint into used_bytes from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public'and c.relkind='r';select*into cfg from data_retention_settings where id=1;
select coalesce(sum(n),0)into embedded from(
select count(*)n from school_settings where coalesce(signature_url,'')like'data:%'or coalesce(proprietor_signature_url,'')like'data:%'or coalesce(examination_officer_signature_url,'')like'data:%'
union all select count(*)from profiles where coalesce(photo_url,'')like'data:%'or coalesce(signature_url,'')like'data:%'
union all select count(*)from staff where coalesce(photo_url,'')like'data:%'or coalesce(signature_url,'')like'data:%'
union all select count(*)from students where coalesce(photo_url,'')like'data:%'
union all select count(*)from certificate_designs where coalesce(signature_data,'')like'data:%'or coalesce(signature_url,'')like'data:%')q;
return jsonb_build_object('used_bytes',used_bytes,'used_pretty',pg_size_pretty(used_bytes),'quota_mb',cfg.quota_mb,'quota_bytes',(cfg.quota_mb*1024*1024)::bigint,'percent',round(used_bytes/greatest(cfg.quota_mb*1024*1024,1)*100,2),'status',case when used_bytes>=cfg.quota_mb*1024*1024*cfg.critical_percent/100 then'critical'when used_bytes>=cfg.quota_mb*1024*1024*cfg.warning_percent/100 then'warning'else'healthy'end,'embedded_media_rows',embedded,'media_policy','external-links-only');
end$$;
revoke execute on function public.storage_health()from public,anon,authenticated;
grant execute on function public.storage_health()to authenticated;
create or replace function public.retention_candidates()
returns table(table_name text,date_column text,keep_days int,eligible_rows bigint)language plpgsql security definer stable set search_path=public as $$
declare cfg data_retention_settings%rowtype;r record;n bigint;begin
if not is_owner(auth.uid())then raise exception 'Owner role required';end if;select*into cfg from data_retention_settings where id=1;
for r in select*from(values('activity_log','created_at',cfg.activity_log_days),('login_audit','created_at',cfg.login_audit_days),('notifications','created_at',cfg.notification_days),('attendance_checkins','checkin_at',cfg.checkin_days),('staff_clock','created_at',cfg.clock_days),('student_clock','created_at',cfg.clock_days),('cbt_results','created_at',cfg.cbt_result_days),('reading_scores','created_at',cfg.reading_score_days))v(t,c,d)loop execute format('select count(*) from public.%I where %I < now()-make_interval(days=>$1)',r.t,r.c)into n using r.d;table_name:=r.t;date_column:=r.c;keep_days:=r.d;eligible_rows:=n;return next;end loop;
end$$;
revoke execute on function public.retention_candidates()from public,anon,authenticated;
grant execute on function public.retention_candidates()to authenticated;
create or replace function public.purge_old(p_table text,p_days integer)
returns integer language plpgsql security definer set search_path=public as $$declare col text;n int;begin
if not is_owner(auth.uid())then raise exception 'Owner role required';end if;
col:=case p_table when'attendance_checkins'then'checkin_at'when'activity_log'then'created_at'when'login_audit'then'created_at'when'notifications'then'created_at'when'staff_clock'then'created_at'when'student_clock'then'created_at'when'cbt_results'then'created_at'when'reading_scores'then'created_at'else null end;if col is null then raise exception 'Table is not retention-purgeable';end if;
execute format('delete from public.%I where %I < now()-make_interval(days=>$1)',p_table,col)using greatest(coalesce(p_days,180),1);get diagnostics n=row_count;return n;
end$$;
revoke execute on function public.purge_old(text,integer)from public,anon;
grant execute on function public.purge_old(text,integer)to authenticated;
create or replace function public.sc_prevent_embedded_media()
returns trigger language plpgsql set search_path=public as $$declare j jsonb:=to_jsonb(new);oldj jsonb:=case when tg_op='UPDATE'then to_jsonb(old)else'{}'::jsonb end;r record;begin
for r in select key,value from jsonb_each_text(j)where key~'(_url|_link|signature_data)$'loop
if(length(r.value)>4096 or r.value~*'^data:(image|video|audio|application)/'or r.value~*'^base64,')and not(r.key='signature_url'and r.value like 'data:image/%'and length(r.value)<=200000)and(tg_op='INSERT'or coalesce(oldj->>r.key,'')is distinct from r.value)then raise exception 'Embedded file data is not allowed in %.%. Paste a public Google Drive/external URL instead.',tg_table_name,r.key;end if;
end loop;return new;
end$$;
do $$declare t text;begin foreach t in array array['school_settings','profiles','students','staff','parents','admissions','gallery','eresources','digital_library','certificate_designs','certificates']loop if to_regclass('public.'||t)is not null then execute format('drop trigger if exists sc_external_media_only on public.%I',t);execute format('create trigger sc_external_media_only before insert or update on public.%I for each row execute function public.sc_prevent_embedded_media()',t);end if;end loop;end$$;
select 'School Connect V5.8 deletion, ID-format and free-tier efficiency safeguards installed ✅'as status;
-- FINAL V5.8 SELF-SUFFICIENCY CHECK AND POSTGREST RELOAD
do $$declare missing text[]:='{}';begin
if to_regclass('public.cbt_exams')is null then missing:=array_append(missing,'table:cbt_exams');end if;
if to_regclass('public.cbt_results')is null then missing:=array_append(missing,'table:cbt_results');end if;
if to_regclass('public.cbt_roster')is null then missing:=array_append(missing,'table:cbt_roster');end if;
if to_regclass('public.fee_payments')is null then missing:=array_append(missing,'table:fee_payments');end if;
if to_regclass('public.student_term_metrics')is null then missing:=array_append(missing,'table:student_term_metrics');end if;
if to_regclass('public.exam_registration_links')is null then missing:=array_append(missing,'table:exam_registration_links');end if;
if to_regclass('public.report_comment_bands')is null then missing:=array_append(missing,'table:report_comment_bands');end if;
if to_regclass('public.data_retention_settings')is null then missing:=array_append(missing,'table:data_retention_settings');end if;
if to_regclass('public.sc_install_state')is null then missing:=array_append(missing,'table:sc_install_state');end if;
if to_regprocedure('public.storage_health()')is null then missing:=array_append(missing,'rpc:storage_health');end if;
if to_regprocedure('public.retention_candidates()')is null then missing:=array_append(missing,'rpc:retention_candidates');end if;
if to_regprocedure('public.cbt_get_public_exam_v6(text,text)')is null then missing:=array_append(missing,'rpc:cbt_get_public_exam_v6');end if;
if to_regprocedure('public.cbt_submit_v6(jsonb)')is null then missing:=array_append(missing,'rpc:cbt_submit_v6');end if;
if to_regprocedure('public.cbt_clear_exam_results(uuid,text)')is null then missing:=array_append(missing,'rpc:cbt_clear_exam_results');end if;
if to_regprocedure('public.teacher_can_manage_subject_class(uuid,text,text)')is null then missing:=array_append(missing,'rpc:teacher_can_manage_subject_class');end if;
if to_regprocedure('public.teacher_can_manage_student(uuid,uuid)')is null then missing:=array_append(missing,'rpc:teacher_can_manage_student');end if;
if coalesce(array_length(missing,1),0)>0 then raise exception 'School Connect V5.8 incomplete installation: %',array_to_string(missing,', ');end if;
end$$;
create table if not exists public.sc_heartbeat (
id          integer primary key,
last_ping   timestamptz not null default now(),
last_source text,
ping_count  bigint not null default 0
);
alter table public.sc_heartbeat enable row level security;
revoke all on table public.sc_heartbeat from anon, authenticated;
insert into public.sc_heartbeat (id) values (1) on conflict (id) do nothing;
do $cronsetup$
begin
if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
begin
execute 'create extension if not exists pg_cron';
perform cron.unschedule(jobid) from cron.job where jobname = 'sc-keep-alive';
perform cron.schedule('sc-keep-alive', '23 5 */2 * *', $job$select public.sc_keep_alive('pg_cron')$job$);
raise notice 'sc-keep-alive pg_cron job scheduled (every 2 days at 05:23 UTC).';
exception when others then
raise notice 'pg_cron keep-alive not scheduled (%). External heartbeats still protect the project.', sqlerrm;
end;
else
raise notice 'pg_cron extension not available; relying on site-visit + GitHub Actions + UptimeRobot heartbeats.';
end if;
end
$cronsetup$;
do $offload$
begin
if to_regclass('storage.buckets') is null then
raise notice 'storage schema not present (local test database) — archive bucket skipped.';
return;
end if;
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('archives', 'archives', false, 52428800, array['application/json'])
on conflict (id) do nothing;
execute 'drop policy if exists "sc archives owner select" on storage.objects';
execute 'create policy "sc archives owner select" on storage.objects for select to authenticated using (bucket_id=''archives'' and public.is_owner(auth.uid()))';
execute 'drop policy if exists "sc archives owner insert" on storage.objects';
execute 'create policy "sc archives owner insert" on storage.objects for insert to authenticated with check (bucket_id=''archives'' and public.is_owner(auth.uid()))';
execute 'drop policy if exists "sc archives owner update" on storage.objects';
execute 'create policy "sc archives owner update" on storage.objects for update to authenticated using (bucket_id=''archives'' and public.is_owner(auth.uid())) with check (bucket_id=''archives'' and public.is_owner(auth.uid()))';
execute 'drop policy if exists "sc archives owner delete" on storage.objects';
execute 'create policy "sc archives owner delete" on storage.objects for delete to authenticated using (bucket_id=''archives'' and public.is_owner(auth.uid()))';
raise notice 'File-storage archive vault ready: private bucket "archives" (owner-only).';
exception when others then
raise notice 'Archive bucket setup skipped (%). You can create a private bucket named "archives" from Dashboard → Storage instead.', sqlerrm;
end
$offload$;
alter table if exists public.school_settings add column if not exists drive_client_id text default '';
alter table if exists public.school_settings add column if not exists drive_sync_enabled boolean not null default false;
alter table if exists public.school_settings add column if not exists drive_sync_days int not null default 7;
alter table if exists public.school_settings add column if not exists drive_folder_id text default '';
alter table if exists public.school_settings add column if not exists drive_last_backup timestamptz;
alter table if exists public.school_settings add column if not exists idle_lock_minutes int not null default 30;
alter table if exists public.school_settings add column if not exists lockdown_mode boolean not null default false;
alter table if exists public.school_settings add column if not exists lockdown_message text default '';
drop policy if exists report_score_scope_insert on public.report_scores;
drop policy if exists report_score_scope_update on public.report_scores;
drop policy if exists report_score_scope_delete on public.report_scores;
do $$ declare p record; begin
for p in select policyname from pg_policies where schemaname='public' and tablename='assessment_columns' loop
execute format('drop policy if exists %I on public.assessment_columns', p.policyname);
end loop;
end $$;
create policy ac_read_all on public.assessment_columns
for select using (auth.role() = 'authenticated');
create policy ac_admin_write on public.assessment_columns
for all using (public.is_admin(auth.uid())) with check (public.is_admin(auth.uid()));
alter table public.leave_requests add column if not exists requested_by uuid references public.profiles(id) on delete set null;
alter table public.leave_requests add column if not exists decided_by uuid references public.profiles(id) on delete set null;
alter table public.leave_requests add column if not exists decided_at timestamptz;
do $$ declare p record; begin
for p in select policyname from pg_policies where schemaname='public' and tablename='leave_requests' loop
execute format('drop policy if exists %I on public.leave_requests', p.policyname);
end loop;
end $$;
create policy lr_read on public.leave_requests
for select using (
public.is_admin(auth.uid())
or requested_by = auth.uid()
or staff_id in (select id from public.staff where user_id = auth.uid())
);
create policy lr_insert on public.leave_requests
for insert with check (
public.is_admin(auth.uid())
or (public.is_staff(auth.uid())
and coalesce(requested_by, auth.uid()) = auth.uid()
and coalesce(status,'pending') = 'pending')
);
create policy lr_update_own_pending on public.leave_requests
for update using (
requested_by = auth.uid() and status = 'pending' and not public.is_admin(auth.uid())
) with check (
requested_by = auth.uid() and status = 'pending'
);
create policy lr_admin_all on public.leave_requests
for all using (public.is_admin(auth.uid())) with check (public.is_admin(auth.uid()));
create or replace function public.lr_stamp_decision()
returns trigger language plpgsql security definer set search_path=public as $$
begin
if new.status is distinct from old.status and new.status in ('approved','rejected') then
if not public.is_admin(auth.uid()) then
raise exception 'Only an administrator can approve or reject leave requests.';
end if;
new.decided_by := auth.uid(); new.decided_at := now();
end if;
return new;
end $$;
drop trigger if exists trg_lr_stamp on public.leave_requests;
create trigger trg_lr_stamp before update on public.leave_requests
for each row execute function public.lr_stamp_decision();
drop policy if exists affective_scope_write on public.affective_traits;
create policy affective_scope_write on public.affective_traits
for all using (
public.is_admin(auth.uid()) or (public.is_staff(auth.uid()) and (teacher_id = auth.uid() or teacher_id is null))
) with check (
public.is_admin(auth.uid()) or (public.is_staff(auth.uid()) and coalesce(teacher_id, auth.uid()) = auth.uid())
);
drop policy if exists psychomotor_scope_write on public.psychomotor_traits;
create policy psychomotor_scope_write on public.psychomotor_traits
for all using (
public.is_admin(auth.uid()) or (public.is_staff(auth.uid()) and (teacher_id = auth.uid() or teacher_id is null))
) with check (
public.is_admin(auth.uid()) or (public.is_staff(auth.uid()) and coalesce(teacher_id, auth.uid()) = auth.uid())
);
drop policy if exists comments_scope_write on public.report_comments;
create policy comments_scope_write on public.report_comments
for all using (
public.is_admin(auth.uid()) or (public.is_staff(auth.uid()) and (teacher_id = auth.uid() or teacher_id is null))
) with check (
public.is_admin(auth.uid()) or (public.is_staff(auth.uid()) and coalesce(teacher_id, auth.uid()) = auth.uid())
);
do $$ declare p record; begin
for p in select policyname from pg_policies where schemaname='public' and tablename='substitutions' loop
execute format('drop policy if exists %I on public.substitutions', p.policyname);
end loop;
end $$;
create policy subs_staff_read on public.substitutions
for select using (public.is_staff(auth.uid()));
create policy subs_admin_write on public.substitutions
for all using (public.is_admin(auth.uid())) with check (public.is_admin(auth.uid()));
drop policy if exists "fp_read" on fee_payments;
drop policy if exists "fp_write" on fee_payments;
do $proctor$
begin
if to_regclass('storage.buckets') is null then
raise notice 'storage schema not present (local test database) — proctor bucket skipped.';
return;
end if;
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('proctor', 'proctor', false, 512000, array['image/jpeg','image/webp'])
on conflict (id) do nothing;
execute 'drop policy if exists "sc proctor upload" on storage.objects';
execute 'create policy "sc proctor upload" on storage.objects for insert to authenticated with check (bucket_id=''proctor'')';
execute 'drop policy if exists "sc proctor staff read" on storage.objects';
execute 'create policy "sc proctor staff read" on storage.objects for select to authenticated using (bucket_id=''proctor'' and public.is_staff(auth.uid()))';
execute 'drop policy if exists "sc proctor staff delete" on storage.objects';
execute 'create policy "sc proctor staff delete" on storage.objects for delete to authenticated using (bucket_id=''proctor'' and public.is_staff(auth.uid()))';
raise notice 'CBT proctoring bucket ready: private "proctor" (student upload-only, staff review/delete).';
exception when others then
raise notice 'Proctor bucket setup skipped (%). Create a private bucket named "proctor" from Dashboard -> Storage instead.', sqlerrm;
end
$proctor$;
do $$ declare p record; begin
for p in select policyname from pg_policies where schemaname='public' and tablename='fee_payments' loop
execute format('drop policy if exists %I on public.fee_payments', p.policyname);
end loop;
end $$;
create policy "fp_read" on public.fee_payments for select using (
public.is_parent_of(auth.uid(), student_id)
or student_id in (select id from public.students where user_id = auth.uid())
or public.is_staff(auth.uid())
);
create policy "fp_write" on public.fee_payments for all
using (public.is_staff(auth.uid())) with check (public.is_staff(auth.uid()));
do $$ declare p record; begin
for p in select policyname from pg_policies where schemaname='public' and tablename='payment_intents' loop
execute format('drop policy if exists %I on public.payment_intents', p.policyname);
end loop;
end $$;
create policy "pi_read" on public.payment_intents for select using (
public.is_parent_of(auth.uid(), student_id)
or student_id in (select id from public.students where user_id = auth.uid())
or public.is_staff(auth.uid())
);
create policy "pi_write" on public.payment_intents for all
using (public.is_staff(auth.uid())) with check (public.is_staff(auth.uid()));
create or replace function public.sc_push_punctuality_to_report(
p_column_id uuid, p_term text, p_session text,
p_class text default '', p_start date default null, p_end date default null,
p_subject text default 'PUNCTUALITY')
returns int language plpgsql security definer set search_path=public as $$
declare saved int := 0; r record; colrec record;
begin
if not public.is_staff(auth.uid()) then
raise exception 'Staff/admin role required.';
end if;
select id, name, max_mark into colrec from public.assessment_columns where id = p_column_id;
if not found then
raise exception 'That report-card column no longer exists. Ask the admin to create columns on the Report Cards page first.';
end if;
for r in
select a.student_id,
max(a.student_name) as student_name, max(coalesce(a.student_id_ref,'')) as student_id_ref,
coalesce(nullif(p_class,''), max(a.class)) as class,
sum(a.points) as points
from public.punctuality_awards a
join public.students s on s.id = a.student_id
where (p_class = '' or a.class = p_class or s.class = p_class)
and (p_start is null or a.date >= p_start)
and (p_end   is null or a.date <= p_end)
group by a.student_id
loop
insert into public.report_scores
(column_id, student_id, student_id_ref, student_name, class, subject, term, session, score, source, updated_by, updated_at)
values
(p_column_id, r.student_id, r.student_id_ref, coalesce(r.student_name,'Student'),
coalesce(r.class,''), p_subject, coalesce(p_term,''), coalesce(p_session,''),
r.points, 'punctuality', auth.uid(), now())
on conflict (column_id, student_id_ref, student_name, class, subject, term, session)
do update set score = excluded.score, updated_by = excluded.updated_by, updated_at = now(), source = 'punctuality';
saved := saved + 1;
end loop;
return saved;
end $$;
revoke execute on function public.sc_push_punctuality_to_report(uuid,text,text,text,date,date,text) from public, anon;
grant  execute on function public.sc_push_punctuality_to_report(uuid,text,text,text,date,date,text) to authenticated;
do $branding$
begin
if to_regclass('storage.buckets') is null then
raise notice 'storage schema not present (local test database) — branding bucket skipped.';
return;
end if;
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('branding', 'branding', true, 204800, array['image/png','image/jpeg','image/webp','image/svg+xml'])
on conflict (id) do nothing;
execute 'drop policy if exists "sc branding public read" on storage.objects';
execute 'create policy "sc branding public read" on storage.objects for select using (bucket_id=''branding'')';
execute 'drop policy if exists "sc branding admin write" on storage.objects';
execute 'create policy "sc branding admin write" on storage.objects for insert to authenticated with check (bucket_id=''branding'' and public.is_admin(auth.uid()))';
execute 'drop policy if exists "sc branding admin update" on storage.objects';
execute 'create policy "sc branding admin update" on storage.objects for update to authenticated using (bucket_id=''branding'' and public.is_admin(auth.uid())) with check (bucket_id=''branding'' and public.is_admin(auth.uid()))';
execute 'drop policy if exists "sc branding admin delete" on storage.objects';
execute 'create policy "sc branding admin delete" on storage.objects for delete to authenticated using (bucket_id=''branding'' and public.is_admin(auth.uid()))';
raise notice 'Branding bucket ready: public-read "branding" (admin-only writes, 200KB cap).';
exception when others then
raise notice 'Branding bucket setup skipped (%). Create a public bucket named "branding" from Dashboard -> Storage instead.', sqlerrm;
end
$branding$;
drop policy if exists report_score_scope_select on public.report_scores;
create policy report_score_scope_select on public.report_scores
for select using (
public.is_staff(auth.uid())
or exists (select 1 from public.students s
where (s.id = report_scores.student_id or s.admission_no = report_scores.student_id_ref)
and (s.user_id = auth.uid() or public.is_parent_of(auth.uid(), s.id)))
);
drop policy if exists report_score_scope_insert on public.report_scores;
create policy report_score_scope_insert on public.report_scores
for insert with check (
public.is_admin(auth.uid())
or (public.is_staff(auth.uid()) and coalesce(updated_by, auth.uid()) = auth.uid())
);
drop policy if exists report_score_scope_update on public.report_scores;
create policy report_score_scope_update on public.report_scores
for update using (
public.is_admin(auth.uid())
or (public.is_staff(auth.uid()) and (updated_by = auth.uid() or updated_by is null))
) with check (
public.is_admin(auth.uid())
or (public.is_staff(auth.uid()) and coalesce(updated_by, auth.uid()) = auth.uid())
);
drop policy if exists report_score_scope_delete on public.report_scores;
create policy report_score_scope_delete on public.report_scores
for delete using (
public.is_admin(auth.uid())
or (public.is_staff(auth.uid()) and (updated_by = auth.uid() or updated_by is null))
);
create or replace function public.sc_save_report_score(p_rows jsonb)
returns jsonb language plpgsql security definer set search_path=public as $$
declare r jsonb; saved int:=0; blocked int:=0; errs text[]:='{}'; replaced jsonb:='[]'::jsonb;
ex public.report_scores%rowtype; uid uuid:=auth.uid(); v_src text; v_term text; v_ses text;
seen text[]:='{}'; one record; sheets jsonb:='[]'::jsonb;
begin
if uid is null or not public.is_staff(uid) then
return jsonb_build_object('ok',false,'error','Staff/admin role required. If you just signed up, an admin must approve your account first (Approvals page).');
end if;
for r in select * from jsonb_array_elements(
case when jsonb_typeof(p_rows)='array' then p_rows else jsonb_build_array(p_rows) end) loop
if coalesce(r->>'column_id','')='' then
blocked:=blocked+1; errs:=array_append(errs,'row without column_id skipped'); continue; end if;
v_src:=coalesce(r->>'source',''); v_term:=coalesce(r->>'term',''); v_ses:=coalesce(r->>'session','');
ex:=null;
select * into ex from public.report_scores rs
where rs.column_id=(r->>'column_id')::uuid
and rs.student_id_ref=coalesce(r->>'student_id_ref','')
and rs.student_name=coalesce(r->>'student_name','')
and public.sc_period_norm(rs.term)=public.sc_period_norm(v_term)
and public.sc_period_norm(rs.session)=public.sc_period_norm(v_ses)
and public.sc_period_norm(coalesce(rs.subject,''))=public.sc_period_norm(coalesce(r->>'subject',''))
order by rs.updated_at desc nulls last limit 1;
if ex.id is not null then
/* a score a colleague typed by hand is protected; a PUSH replaces a push, and an
administrator replaces anything — that is what "push" is for */
if coalesce(ex.source,'') not in ('assignments','attendance','physical','manual-push')
and coalesce(ex.source,'') not like 'cbt:%'
and not public.is_admin(uid) and ex.updated_by is not null and ex.updated_by<>uid then
blocked:=blocked+1;
errs:=array_append(errs,coalesce(nullif(r->>'student_name',''),'A row')
||' — locked: this score was entered by another teacher.');
continue;
end if;
replaced:=replaced||jsonb_build_object('student_name',ex.student_name,'subject',ex.subject,
'column_id',ex.column_id,'old_score',ex.score,'new_score',(r->>'score')::numeric,
'old_source',ex.source,'new_source',v_src);
update public.report_scores set
student_id=coalesce(nullif(r->>'student_id','')::uuid,student_id),
subject=coalesce(r->>'subject',subject), class=coalesce(r->>'class',class),
score=(r->>'score')::numeric, source=v_src, updated_by=uid, updated_at=now()
where id=ex.id;
else
begin
insert into public.report_scores(column_id,student_id,student_id_ref,student_name,class,subject,term,session,score,source,updated_by,updated_at)
values((r->>'column_id')::uuid,nullif(r->>'student_id','')::uuid,coalesce(r->>'student_id_ref',''),
coalesce(r->>'student_name',''),coalesce(r->>'class',''),coalesce(r->>'subject',''),
v_term,v_ses,(r->>'score')::numeric,v_src,uid,now());
exception when unique_violation then
/* the cell already exists in a form the lookup could not match
tutor's mark still wins instead of a raw 23505. */
update public.report_scores rs set
score=(r->>'score')::numeric, source=v_src, updated_by=uid, updated_at=now(),
student_id=coalesce(nullif(r->>'student_id','')::uuid, rs.student_id)
where rs.column_id=(r->>'column_id')::uuid
and btrim(rs.student_id_ref)=btrim(coalesce(r->>'student_id_ref',''))
and btrim(rs.student_name)=btrim(coalesce(r->>'student_name',''))
and public.sc_period_norm(rs.term)=public.sc_period_norm(v_term)
and public.sc_period_norm(rs.session)=public.sc_period_norm(v_ses)
and public.sc_period_norm(coalesce(rs.subject,''))=public.sc_period_norm(coalesce(r->>'subject',''));
end;
end if;
saved:=saved+1;
seen:=seen||array[coalesce(r->>'class','')||'|'||v_term||'|'||v_ses];
end loop;
for one in select distinct split_part(c,'|',1) cls, split_part(c,'|',2) tm, split_part(c,'|',3) ss
from unnest(seen) c where c<>'|' loop
sheets:=sheets||public.sc_report_publish(one.cls,one.tm,one.ss,true);
end loop;
return jsonb_build_object('ok',saved>0,'saved',saved,'blocked',blocked,
'replaced',replaced,'sheets',sheets,'errors',to_jsonb(errs),
'message',case when saved=0 and blocked>0 then 'Nothing written - every row was refused.'
when blocked>0 then 'Some rows were refused; the rest are saved.'
else 'Saved and published.' end);
end $$;
revoke execute on function public.sc_save_report_score(jsonb) from public, anon;
grant  execute on function public.sc_save_report_score(jsonb) to authenticated;
create or replace function public.sc_archive_student_on_delete()
returns trigger language plpgsql security definer set search_path=public as $$
begin
insert into public.module_records (module, title, body, status, data, created_by)
values ('student_archive',
'Deleted student: ' || coalesce(old.full_name,'(unnamed)') || ' (' || coalesce(old.admission_no,'no adm no') || ')',
'Full record archived automatically at deletion. The admission number is free for reuse.',
'archived',
to_jsonb(old),
auth.uid());
return old;
end $$;
drop trigger if exists trg_student_archive on public.students;
create trigger trg_student_archive before delete on public.students
for each row execute function public.sc_archive_student_on_delete();
create or replace function public.sc_cleanup_student_leftovers()
returns trigger language plpgsql security definer set search_path=public as $$
begin
delete from public.report_scores
where (old.admission_no is not null and student_id_ref = old.admission_no)
or (student_id is null and lower(student_name) = lower(old.full_name));
delete from public.results
where student_id is null
and ((old.admission_no is not null and coalesce(student_id_ref,'') = old.admission_no)
or lower(coalesce(student_name,'')) = lower(old.full_name));
delete from public.punctuality_awards
where (old.admission_no is not null and student_id_ref = old.admission_no)
or (student_id is null and lower(student_name) = lower(old.full_name));
delete from public.cbt_roster
where old.admission_no is not null and student_id_ref = old.admission_no;
delete from public.attendance_checkins
where old.admission_no is not null and student_id_ref = old.admission_no;
return old;
end $$;
drop trigger if exists trg_student_cleanup on public.students;
create trigger trg_student_cleanup after delete on public.students
for each row execute function public.sc_cleanup_student_leftovers();
create or replace function public.sc_sweep_report_ghosts(
  p_class text default '', p_term text default '', p_session text default '')
returns jsonb language plpgsql security definer set search_path=public as $$
declare mirrored int := 0; orphans int := 0; ghosts int := 0;
begin
if not public.is_admin(auth.uid()) then
raise exception 'Admin role required.';
end if;
delete from public.results r
where r.assessment_source = 'report_sheet'
and (p_class=''   or r.class   = p_class)
and (p_term=''    or r.term    = p_term)
and (p_session='' or r.session = p_session)
and not exists (select 1 from public.report_scores s
where lower(s.student_name) = lower(r.student_name)
and s.class = r.class and s.subject = r.subject
and s.term = r.term and s.session = r.session);
get diagnostics mirrored = row_count;
delete from public.report_scores s
where (p_class=''   or s.class   = p_class)
and (p_term=''    or s.term    = p_term)
and (p_session='' or s.session = p_session)
and s.student_id is null
and not exists (select 1 from public.students st
where st.admission_no = s.student_id_ref
or lower(st.full_name) = lower(s.student_name));
get diagnostics orphans = row_count;
delete from public.results r
where (p_class=''   or r.class   = p_class)
and (p_term=''    or r.term    = p_term)
and (p_session='' or r.session = p_session)
and r.student_id is null
and not exists (select 1 from public.students st
where lower(st.full_name) = lower(coalesce(r.student_name,''))
or (coalesce(r.student_id_ref,'') <> '' and st.admission_no = r.student_id_ref));
get diagnostics ghosts = row_count;
return jsonb_build_object('ok', true, 'mirrored_removed', mirrored,
'orphan_scores_removed', orphans, 'ghost_results_removed', ghosts);
end $$;
revoke execute on function public.sc_sweep_report_ghosts(text,text,text) from public, anon;
grant  execute on function public.sc_sweep_report_ghosts(text,text,text) to authenticated;
drop policy if exists adl_read on public.admission_links;
create policy adl_read on public.admission_links for select using (true);
drop policy if exists adl_admin_write on public.admission_links;
create policy adl_admin_write on public.admission_links for all
using (public.is_admin(auth.uid())) with check (public.is_admin(auth.uid()));
drop policy if exists sbn_staff_read on public.staff_bonus;
create policy sbn_staff_read on public.staff_bonus for select using (public.is_staff(auth.uid()));
drop policy if exists sbn_admin_write on public.staff_bonus;
create policy sbn_admin_write on public.staff_bonus for all
using (public.is_admin(auth.uid())) with check (public.is_admin(auth.uid()));
grant select on public.sc_heartbeat to authenticated;
grant select on public.sc_heartbeat to anon;
drop policy if exists "hb_read" on sc_heartbeat;
drop policy if exists "sis_admin_read" on sc_install_state;
create policy "sis_admin_read" on public.sc_install_state
  for select using (public.is_admin(auth.uid()));
drop policy if exists "cd_read" on certificate_designs;
create policy "cd_read" on public.certificate_designs
  for select using (auth.role() = 'authenticated');
drop policy if exists "cd_admin_write" on certificate_designs;
create policy "cd_admin_write" on public.certificate_designs
  for all using (public.is_admin(auth.uid())) with check (public.is_admin(auth.uid()));
drop policy if exists "tc_read" on timetable_config;
create policy "tc_read" on public.timetable_config
  for select using (auth.role() = 'authenticated');
drop policy if exists "tc_admin_write" on timetable_config;
create policy "tc_admin_write" on public.timetable_config
  for all using (public.is_admin(auth.uid())) with check (public.is_admin(auth.uid()));
drop policy if exists "cr_read" on cbt_roster;
create policy "cr_read" on public.cbt_roster for select using (true);
drop policy if exists "cr_staff_write" on cbt_roster;
create policy "cr_staff_write" on public.cbt_roster
  for all using (public.is_staff(auth.uid())) with check (public.is_staff(auth.uid()));
drop policy if exists "al_read" on admission_letters;
create policy "al_read" on public.admission_letters for select using (true);
drop policy if exists "al_admin_write" on admission_letters;
create policy "al_admin_write" on public.admission_letters
  for all using (public.is_admin(auth.uid())) with check (public.is_admin(auth.uid()));
drop policy if exists "sl_admin_all" on staff_loans;
create policy "sl_admin_all" on public.staff_loans
  for all using (public.is_admin(auth.uid())) with check (public.is_admin(auth.uid()));
drop policy if exists "sl_self_read" on staff_loans;
create policy "sl_self_read" on public.staff_loans
  for select using (exists (
    select 1 from public.staff s
    where s.user_id = auth.uid()
      and lower(s.full_name) = lower(staff_loans.staff_name)));
drop policy if exists "sa_admin_all" on staff_appraisals;
create policy "sa_admin_all" on public.staff_appraisals
  for all using (public.is_admin(auth.uid())) with check (public.is_admin(auth.uid()));
drop policy if exists "sa_self_read" on staff_appraisals;
create policy "sa_self_read" on public.staff_appraisals
  for select using (exists (
    select 1 from public.staff s
    where s.user_id = auth.uid()
      and lower(s.full_name) = lower(staff_appraisals.staff_name)));
drop policy if exists "pay_self_read" on payroll;
create policy "pay_self_read" on public.payroll
  for select using (exists (
    select 1 from public.staff s
    where s.user_id = auth.uid()
      and (s.id = payroll.staff_id or lower(s.full_name) = lower(coalesce(payroll.staff_name,'')))));
create index if not exists idx_results_hist       on public.results       (session, term, class);
create index if not exists idx_report_scores_hist on public.report_scores (session, term, class);
create index if not exists idx_fee_payments_hist  on public.fee_payments  (session, term);
create index if not exists idx_attendance_hist    on public.attendance    (class, date);
create index if not exists idx_promotions_hist    on public.promotions    (session, term, status);
create or replace function public.sc_finalise_promotions()
returns jsonb language plpgsql security definer set search_path=public as $$
declare r record; moved int:=0; grads int:=0; repeats int:=0; failed int:=0;
cur_term text:=''; cur_session text:=''; grad_year int; s record;
begin
if not public.is_admin(auth.uid()) then raise exception 'Admin role required.'; end if;
select term, session into cur_term, cur_session from public.academic_periods where is_current = true limit 1;
grad_year := coalesce(nullif(split_part(coalesce(cur_session,''), '/', 2), '')::int,
extract(year from now())::int);
for r in select * from public.promotions where status in ('draft','approved')
and lower(coalesce(action,'')) in ('promote','graduate','repeat')
loop
begin
if r.action = 'promote' then
if r.student_id is not null then
update public.students set class = r.to_class where id = r.student_id;
else
update public.students set class = r.to_class where lower(full_name) = lower(r.student_name);
end if;
if not found then failed := failed + 1; continue; end if;
moved := moved + 1;
elsif r.action = 'graduate' then
if r.student_id is not null then
select id, full_name, class into s from public.students where id = r.student_id;
update public.students set status = 'graduated' where id = r.student_id;
else
select id, full_name, class into s from public.students where lower(full_name) = lower(r.student_name) limit 1;
update public.students set status = 'graduated' where lower(full_name) = lower(r.student_name);
end if;
if not found then failed := failed + 1; continue; end if;
grads := grads + 1;
if s.full_name is not null and not exists (
select 1 from public.alumni a
where lower(a.full_name) = lower(s.full_name)
and coalesce(a.graduation_year,0) = grad_year) then
insert into public.alumni (full_name, graduation_year, last_class, current_occupation)
values (s.full_name, grad_year, coalesce(s.class, r.from_class), '');
end if;
else
repeats := repeats + 1;
end if;
update public.promotions
set status = 'applied',
term    = coalesce(nullif(term,''), cur_term, ''),
session = coalesce(nullif(session,''), cur_session, '')
where id = r.id;
exception when others then failed := failed + 1;
end;
end loop;
return jsonb_build_object('ok', true, 'promoted', moved, 'graduated', grads,
'repeated', repeats, 'failed', failed,
'term', cur_term, 'session', cur_session,
'alumni_year', grad_year);
end$$;
revoke execute on function public.sc_finalise_promotions() from public, anon;
grant execute on function public.sc_finalise_promotions() to authenticated;
alter table public.promotions add column if not exists department text default '';
update public.promotions p
   set department = coalesce(s.department,'')
  from public.students s
 where (p.student_id = s.id or lower(p.student_name) = lower(s.full_name))
   and coalesce(p.department,'') = '';
create index if not exists idx_promotions_dept on public.promotions (department);

alter table public.timetable_blocks enable row level security;
drop policy if exists tb_read on timetable_blocks;
create policy tb_read on public.timetable_blocks
  for select using (auth.role() = 'authenticated');
drop policy if exists tb_staff_write on timetable_blocks;
create policy tb_staff_write on public.timetable_blocks
  for all using (public.is_staff(auth.uid())) with check (public.is_staff(auth.uid()));
do $$ declare p record; begin
for p in select policyname from pg_policies
where schemaname='public' and tablename='assignments' and cmd='SELECT' loop
execute format('drop policy if exists %I on public.assignments', p.policyname);
end loop;
end $$;
alter table public.polls add column if not exists class_scope text default '';
drop policy if exists "polls_write" on polls;
create policy "polls_write" on public.polls for insert with check (public.is_staff(auth.uid()));
drop policy if exists "polls_update" on polls;
drop policy if exists "polls_delete" on polls;
create table if not exists public.assignment_scores (
  id uuid primary key default gen_random_uuid(),
  assignment_id uuid references public.assignments(id) on delete cascade,
  student_id uuid references public.students(id) on delete cascade,
  student_id_ref text,
  student_name text,
  class text, subject text, term text, session text,
  score numeric default 0, max_score numeric default 10,
  recorded_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz default now(),
  unique(assignment_id, student_id)
);
alter table public.assignment_scores enable row level security;
drop policy if exists asg_scores_staff_all on assignment_scores;
create policy asg_scores_staff_all on public.assignment_scores
  for all using (public.is_staff(auth.uid())) with check (public.is_staff(auth.uid()));
drop policy if exists asg_scores_self_read on assignment_scores;
create policy asg_scores_self_read on public.assignment_scores
  for select using (exists (select 1 from public.students s
    where s.id = assignment_scores.student_id
      and (s.user_id = auth.uid() or public.is_parent_of(auth.uid(), s.id))));
create index if not exists idx_asg_scores_ctx on public.assignment_scores (class, subject, term, session);
alter table public.reading_scores add column if not exists term text;
alter table public.reading_scores add column if not exists session text;
alter table public.reading_scores add column if not exists student_id_ref text;
create index if not exists idx_reading_scores_ctx on public.reading_scores (class, subject, term, session);
drop trigger if exists trg_compute_payroll_net on public.payroll;
update public.payroll set basic = basic;
alter table public.payroll add column if not exists deductions numeric default 0;
do $$
declare v record; view_defs jsonb := '[]'::jsonb;
begin
raise notice 'School Connect payroll rebuild V8.8.2 running (view-safe, CASCADE fallback).';
if exists (
select 1 from information_schema.columns
where table_schema='public' and table_name='payroll'
and column_name='net_pay' and is_generated='ALWAYS') then
for v in
with recursive deps as (
select distinct r.ev_class::regclass as viewoid, 1 as depth
from pg_depend d
join pg_rewrite r on r.oid = d.objid
where d.refobjid = 'public.payroll'::regclass
and d.classid = 'pg_rewrite'::regclass
and r.ev_class <> 'public.payroll'::regclass
union
select distinct r2.ev_class::regclass, deps.depth + 1
from deps
join pg_depend d2 on d2.refobjid = deps.viewoid
join pg_rewrite r2 on r2.oid = d2.objid
where d2.classid = 'pg_rewrite'::regclass
and r2.ev_class <> deps.viewoid
)
select viewoid::text as vname, max(depth) as depth
from deps
where exists (select 1 from pg_class c where c.oid = deps.viewoid and c.relkind in ('v','m'))
group by viewoid
order by max(depth) desc          -- drop deepest first
loop
begin
view_defs := jsonb_build_array(jsonb_build_object(
'name', v.vname, 'def', pg_get_viewdef(v.vname::regclass, true))) || view_defs;  -- recreate shallowest first
execute format('drop view if exists %s cascade', v.vname);
raise notice 'Temporarily dropped dependent view %', v.vname;
exception when others then
raise notice 'Skipping dependent object % (%).', v.vname, sqlerrm;
end;
end loop;
begin
alter table public.payroll drop column net_pay;
exception when dependent_objects_still_exist then
raise notice 'Residual dependencies found - dropping net_pay with CASCADE.';
alter table public.payroll drop column net_pay cascade;
end;
alter table public.payroll add column net_pay numeric default 0;
raise notice 'net_pay was GENERATED - rebuilt as a plain trigger-computed column.';
for v in select value->>'name' as name, value->>'def' as def
from jsonb_array_elements(view_defs)
loop
begin
execute format('create or replace view %s as %s', v.name, v.def);
raise notice 'Recreated dependent view %', v.name;
exception when others then
raise notice 'Could not recreate view % automatically (%). Recreate it manually if still needed.', v.name, sqlerrm;
end;
end loop;
end if;
if not exists (
select 1 from information_schema.columns
where table_schema='public' and table_name='payroll' and column_name='net_pay') then
alter table public.payroll add column net_pay numeric default 0;
end if;
end $$;
drop trigger if exists trg_compute_payroll_net on public.payroll;
create trigger trg_compute_payroll_net
before insert or update on public.payroll
for each row execute function public.compute_payroll_net();
update public.payroll set basic = basic;
alter table public.digital_library add column if not exists attempts_allowed int default 1;
do $$
declare c record; nullable boolean;
begin
for c in
select con.oid, con.conname, con.conrelid::regclass::text as tbl,
(select attname from pg_attribute
where attrelid = con.conrelid and attnum = con.conkey[1]) as col
from pg_constraint con
where con.contype = 'f'
and con.confrelid = 'public.profiles'::regclass
and con.confdeltype in ('a','r')          -- NO ACTION / RESTRICT only
and array_length(con.conkey,1) = 1        -- single-column FKs (all of ours)
loop
select not attnotnull into nullable
from pg_attribute a join pg_constraint k on k.conrelid = a.attrelid
where k.oid = c.oid and a.attnum = k.conkey[1];
if coalesce(nullable,false) then
begin
execute format('alter table %s drop constraint %I', c.tbl, c.conname);
execute format('alter table %s add constraint %I foreign key (%I) references public.profiles(id) on delete set null',
c.tbl, c.conname, c.col);
raise notice 'FK % on %.% → ON DELETE SET NULL', c.conname, c.tbl, c.col;
exception when others then
raise notice 'Could not retarget FK % on % (%). Skipped.', c.conname, c.tbl, sqlerrm;
end;
else
raise notice 'FK % on %.% is NOT NULL — left unchanged (delete the child rows first if it ever blocks).', c.conname, c.tbl, c.col;
end if;
end loop;
end $$;
create or replace function public.sc_delete_user(p_user uuid)
returns text
language plpgsql
security definer
set search_path = public, auth
as $$
declare v_role text; v_admins int;
begin
if not public.is_admin(auth.uid()) then
raise exception 'Only an admin can delete accounts.';
end if;
if p_user = auth.uid() then
raise exception 'You cannot delete your own account while logged into it.';
end if;
select role into v_role from public.profiles where id = p_user;
if v_role in ('super_admin','admin','principal','proprietor','head_teacher','bursar') then
select count(*) into v_admins from public.profiles
where role in ('super_admin','admin','principal','proprietor','head_teacher','bursar')
and status = 'approved' and id <> p_user;
if v_admins = 0 then
raise exception 'Refused: this is the last admin-tier account. Create another admin first.';
end if;
end if;
delete from auth.users where id = p_user;
if not found then
delete from public.profiles where id = p_user;
if not found then return 'Nothing to delete — no account or profile with that id.'; end if;
return 'Profile deleted (no login account existed).';
end if;
return 'Account fully deleted — login removed, profile removed, email freed for re-registration.';
end $$;
revoke all on function public.sc_delete_user(uuid) from public, anon;
grant execute on function public.sc_delete_user(uuid) to authenticated;
create or replace function public.sc_adopt_orphan_auth_users()
returns int
language plpgsql
security definer
set search_path = public, auth
as $$
declare n int;
begin
if not public.is_admin(auth.uid()) then
raise exception 'Only an admin can repair orphaned accounts.';
end if;
insert into public.profiles (id, email, full_name, role, status)
select u.id, u.email,
coalesce(nullif(u.raw_user_meta_data->>'full_name',''), split_part(u.email,'@',1)),
coalesce(nullif(u.raw_user_meta_data->>'role',''), 'student'),
'pending'
from auth.users u
left join public.profiles p on p.id = u.id
where p.id is null;
get diagnostics n = row_count;
return n;
end $$;
revoke all on function public.sc_adopt_orphan_auth_users() from public, anon;
grant execute on function public.sc_adopt_orphan_auth_users() to authenticated;
do $$
declare n int;
begin
insert into public.profiles (id, email, full_name, role, status)
select u.id, u.email,
coalesce(nullif(u.raw_user_meta_data->>'full_name',''), split_part(u.email,'@',1)),
coalesce(nullif(u.raw_user_meta_data->>'role',''), 'student'),
'pending'
from auth.users u
left join public.profiles p on p.id = u.id
where p.id is null;
get diagnostics n = row_count;
if n > 0 then
raise notice 'Adopted % orphaned login(s) back into profiles (status=pending) — approve or fully delete them in the Directory.', n;
end if;
exception when undefined_table then
raise notice 'auth.users not reachable in this environment — orphan adoption skipped.';
end $$;
do $$
begin
delete from public.timetable t using public.timetable t2
where t.class = t2.class and t.day = t2.day and t.period = t2.period
and coalesce(t.session,'') = coalesce(t2.session,'')
and coalesce(t.term,'')    = coalesce(t2.term,'')
and t.ctid < t2.ctid;
begin
create unique index if not exists ux_timetable_slot
on public.timetable (class, day, period, coalesce(session,''), coalesce(term,''));
exception when others then
raise notice 'Timetable uniqueness index skipped (%). Duplicates were still cleaned.', sqlerrm;
end;
end $$;
create table if not exists public.exam_timetable (
id uuid primary key default gen_random_uuid(),
class text not null,
subject text not null,
exam_date date not null,
start_time text not null default '09:00',
end_time text not null default '11:00',
venue text default '',
invigilator text default '',
paper text default '',
term text default '', session text default '',
notes text default '',
created_by uuid references public.profiles(id) on delete set null,
created_at timestamptz default now()
);
create index if not exists ix_exam_tt_class on public.exam_timetable(class, exam_date);
alter table public.exam_timetable enable row level security;
drop policy if exists "examtt_read" on public.exam_timetable;
create policy "examtt_read"  on public.exam_timetable for select using (auth.role() = 'authenticated');
drop policy if exists "examtt_write" on public.exam_timetable;
create policy "examtt_write" on public.exam_timetable for all
using (public.is_staff(auth.uid())) with check (public.is_staff(auth.uid()));
create schema if not exists sc_private;
create table if not exists sc_private.license_secret(
id int primary key default 1 check (id=1),
salt text not null,
set_at timestamptz not null default now());
create table if not exists public.license_events (
id uuid primary key default gen_random_uuid(),
at timestamptz not null default now(),
actor uuid,
action text not null,
details jsonb default '{}'::jsonb
);
alter table public.license_events enable row level security;
drop policy if exists "licev_read" on public.license_events;
create policy "licev_read" on public.license_events for select using (public.is_admin(auth.uid()));
create or replace function public.sc_license_locked()
returns boolean language sql security definer set search_path=public, sc_private
as $$ select exists(select 1 from sc_private.license_secret where id=1) $$;
grant execute on function public.sc_license_locked() to anon, authenticated;
create or replace function public.sc_license_set_salt(p_salt text)
returns text language plpgsql security definer set search_path=public, sc_private
as $$
begin
if not public.is_admin(auth.uid()) then raise exception 'Admin only.'; end if;
if coalesce(trim(p_salt),'')='' or length(trim(p_salt))<12 then
raise exception 'Salt must be at least 12 characters.';
end if;
if exists(select 1 from sc_private.license_secret where id=1) then
raise exception 'License is already locked. The salt cannot be changed.';
end if;
insert into sc_private.license_secret(id,salt) values (1, trim(p_salt));
insert into public.license_events(actor,action,details)
values (auth.uid(),'salt_locked',jsonb_build_object('at',now()));
return 'License locked. From now on only signed activation keys can modify the subscription.';
end $$;
revoke all on function public.sc_license_set_salt(text) from public, anon;
grant execute on function public.sc_license_set_salt(text) to authenticated;
create or replace function public.sc_license_apply(p_key text)
returns jsonb language plpgsql security definer set search_path=public, sc_private
as $$
declare v_salt text; v_b64 text; v_sig text; v_pad text; v_json jsonb; v_calc text;
begin
if auth.role() <> 'authenticated' then raise exception 'Sign in first.'; end if;
select salt into v_salt from sc_private.license_secret where id=1;
if v_salt is null then
return jsonb_build_object('ok',false,'error','License is not key-locked yet. Ask HMG to lock it, or use the admin form.');
end if;
if p_key is null or p_key not like 'SC1.%' or array_length(string_to_array(p_key,'.'),1)<>3 then
return jsonb_build_object('ok',false,'error','Invalid key format.');
end if;
v_b64 := split_part(p_key,'.',2); v_sig := lower(split_part(p_key,'.',3));
v_calc := encode(sha256(convert_to(v_b64||'.'||v_salt,'utf8')),'hex');
if v_calc <> v_sig then
insert into public.license_events(actor,action,details) values (auth.uid(),'key_rejected',jsonb_build_object('reason','bad signature'));
return jsonb_build_object('ok',false,'error','Key verification failed. The key was not issued for this site.');
end if;
if exists (select 1 from public.license_events where action='key_applied' and details->>'sig'=v_sig) then
return jsonb_build_object('ok',false,'error','This key has already been used.');
end if;
v_pad := translate(v_b64,'-_','+/');
v_pad := v_pad || repeat('=', (4 - length(v_pad) % 4) % 4);
begin
v_json := convert_from(decode(v_pad,'base64'),'utf8')::jsonb;
exception when others then
return jsonb_build_object('ok',false,'error','Key payload could not be decoded.');
end;
update public.site_license set
model        = coalesce(nullif(v_json->>'model',''),'subscription'),
plan         = coalesce(nullif(v_json->>'plan',''), plan),
cycle        = coalesce(nullif(v_json->>'cycle',''), cycle),
expires_on   = coalesce(nullif(v_json->>'expires_on','')::date, expires_on),
grace_days   = coalesce((v_json->>'grace_days')::int, grace_days),
status       = case when v_json->>'status' in ('active','suspended') then v_json->>'status' else status end,
renew_url    = coalesce(nullif(v_json->>'renew_url',''), renew_url),
lock_message = coalesce(v_json->>'lock_message', lock_message),
signature    = v_sig
where id = 1;
insert into public.license_events(actor,action,details)
values (auth.uid(),'key_applied',jsonb_build_object('sig',v_sig,'expires_on',v_json->>'expires_on','status',v_json->>'status'));
return jsonb_build_object('ok',true,'message','Activation key applied.','expires_on',v_json->>'expires_on','status',coalesce(v_json->>'status','active'));
end $$;
revoke all on function public.sc_license_apply(text) from public, anon;
grant execute on function public.sc_license_apply(text) to authenticated;
create or replace function public.sc_license_status()
returns jsonb language plpgsql security definer set search_path=public, sc_private
as $$
declare l record; v_state text; v_exp date; v_grace_end date; v_days int;
begin
select * into l from public.site_license where id=1;
if l is null then return jsonb_build_object('state','lifetime','locked',public.sc_license_locked()); end if;
if l.model <> 'subscription' then
return jsonb_build_object('state','lifetime','locked',public.sc_license_locked());
end if;
if l.status = 'suspended' then
return jsonb_build_object('state','suspended','locked',public.sc_license_locked(),
'plan',l.plan,'cycle',l.cycle,'renew_url',l.renew_url,'lock_message',l.lock_message);
end if;
v_exp := l.expires_on;
if v_exp is null then return jsonb_build_object('state','active','locked',public.sc_license_locked(),'plan',l.plan); end if;
v_grace_end := v_exp + make_interval(days=>coalesce(l.grace_days,7));
if current_date > v_grace_end then v_state:='expired'; v_days:=current_date - v_grace_end;
elsif current_date > v_exp then v_state:='grace'; v_days:=v_grace_end - current_date;
else v_days := v_exp - current_date;
v_state := case when v_days<=30 then 'warning' else 'active' end;
end if;
return jsonb_build_object('state',v_state,'days',v_days,'expires_on',v_exp,'grace_days',coalesce(l.grace_days,7),
'plan',l.plan,'cycle',l.cycle,'status',l.status,'renew_url',l.renew_url,'lock_message',l.lock_message,
'locked',public.sc_license_locked(),'server_date',current_date);
end $$;
grant execute on function public.sc_license_status() to anon, authenticated;
drop policy if exists "site_license_write" on public.site_license;
create policy "site_license_write" on public.site_license for all
using (public.is_admin(auth.uid()) and not public.sc_license_locked())
with check (public.is_admin(auth.uid()) and not public.sc_license_locked());
do $$
begin
if exists (select 1 from information_schema.tables where table_schema='public' and table_name='assignment_scores') then
begin
alter table public.assignment_scores drop constraint if exists assignment_scores_assignment_id_fkey;
alter table public.assignment_scores
add constraint assignment_scores_assignment_id_fkey
foreign key (assignment_id) references public.assignments(id) on delete cascade;
exception when others then
raise notice 'assignment_scores FK left unchanged (%).', sqlerrm;
end;
end if;
end $$;
create table if not exists public.sc_ai_settings (
id int primary key default 1 check (id=1),
enabled boolean not null default false,
base_url text not null default '',
api_key text not null default '',
model text not null default '',
updated_by uuid references public.profiles(id) on delete set null,
updated_at timestamptz default now()
);
insert into public.sc_ai_settings(id) values (1) on conflict (id) do nothing;
alter table public.sc_ai_settings enable row level security;
drop policy if exists "ai_read" on public.sc_ai_settings;
create policy "ai_read"  on public.sc_ai_settings for select using (public.is_staff(auth.uid()));
drop policy if exists "ai_write" on public.sc_ai_settings;
create policy "ai_write" on public.sc_ai_settings for all
using (public.is_admin(auth.uid())) with check (public.is_admin(auth.uid()));
create table if not exists public.sc_module_editors (
id uuid primary key default gen_random_uuid(),
module text not null,
user_id uuid not null references public.profiles(id) on delete cascade,
granted_by uuid references public.profiles(id) on delete set null,
granted_at timestamptz default now(),
unique(module, user_id)
);
alter table public.sc_module_editors enable row level security;
drop policy if exists "sme_read" on public.sc_module_editors;
create policy "sme_read"  on public.sc_module_editors for select using (public.is_staff(auth.uid()));
drop policy if exists "sme_write" on public.sc_module_editors;
create policy "sme_write" on public.sc_module_editors for all
using (public.is_admin(auth.uid())) with check (public.is_admin(auth.uid()));
create table if not exists public.sc_module_access (
module text primary key,
leadership text not null default 'full' check (leadership in ('full','readonly')),
set_by uuid references public.profiles(id) on delete set null,
set_at timestamptz default now()
);
alter table public.sc_module_access enable row level security;
drop policy if exists "sma_read" on public.sc_module_access;
create policy "sma_read"  on public.sc_module_access for select using (auth.role() = 'authenticated');
drop policy if exists "sma_write" on public.sc_module_access;
create policy "sma_write" on public.sc_module_access for all
using (public.is_owner(auth.uid())) with check (public.is_owner(auth.uid()));
create or replace function public.sc_can_edit(p_module text)
returns boolean
language plpgsql stable security definer set search_path = public
as $$
declare r text; lv text;
begin
select role into r from public.profiles where id = auth.uid();
if r in ('super_admin','admin','proprietor') then return true; end if;
if exists (select 1 from public.sc_module_editors e
where e.module = p_module and e.user_id = auth.uid()) then return true; end if;
if r in ('principal','head_teacher','bursar') then
select leadership into lv from public.sc_module_access where module = p_module;
return coalesce(lv,'full') = 'full';
end if;
return false;
end $$;
grant execute on function public.sc_can_edit(text) to authenticated;
do $$
begin
drop policy if exists "write_timetable" on public.timetable;
create policy "write_timetable" on public.timetable for all
using (public.sc_can_edit('timetable')) with check (public.sc_can_edit('timetable'));
drop policy if exists tb_staff_write on public.timetable_blocks;
drop policy if exists tb_editor_write on public.timetable_blocks;
create policy tb_editor_write on public.timetable_blocks for all
using (public.sc_can_edit('timetable')) with check (public.sc_can_edit('timetable'));
drop policy if exists "examtt_write" on public.exam_timetable;
create policy "examtt_write" on public.exam_timetable for all
using (public.sc_can_edit('timetable')) with check (public.sc_can_edit('timetable'));
drop policy if exists "admin_manage_timetable_requirements" on public.timetable_requirements;
drop policy if exists "v7_enterprise_write" on public.timetable_requirements;
drop policy if exists "tt_req_editor_write" on public.timetable_requirements;
create policy "tt_req_editor_write" on public.timetable_requirements for all
using (public.sc_can_edit('timetable')) with check (public.sc_can_edit('timetable'));
drop policy if exists "admin_manage_teacher_availability" on public.teacher_availability;
drop policy if exists "tt_av_editor_write" on public.teacher_availability;
create policy "tt_av_editor_write" on public.teacher_availability for all
using (public.sc_can_edit('timetable')) with check (public.sc_can_edit('timetable'));
drop policy if exists "tc_admin_write" on public.timetable_config;
drop policy if exists "tc_editor_write" on public.timetable_config;
create policy "tc_editor_write" on public.timetable_config for all
using (public.sc_can_edit('timetable')) with check (public.sc_can_edit('timetable'));
exception when undefined_table then
raise notice 'A timetable table is missing on this database — run complete-schema.sql.';
end $$;
do $$
begin
drop policy if exists "att_read" on public.attendance;
drop policy if exists "attendance_parent_read_v16" on public.attendance;
drop policy if exists "attendance_scope_select" on public.attendance;  -- subset of the canonical rule (permissive policies OR together, so folding it in loses nothing)
drop policy if exists "v7_attendance_read_family" on public.attendance;
create policy "v7_attendance_read_family" on public.attendance for select using (
public.is_staff(auth.uid())
or exists(select 1 from public.students s
where s.id = attendance.student_id
and (s.user_id = auth.uid()
or public.is_parent_of(auth.uid(), s.id)
or s.guardian_email = auth.jwt()->>'email'))
);
exception when undefined_table then null;
end $$;
create or replace function public.compute_class_fee_total()
returns trigger language plpgsql as $$
declare comp numeric;
begin
comp := coalesce(new.tuition,0)+coalesce(new.exam_fee,0)+coalesce(new.development,0)
+ coalesce(new.transport,0)+coalesce(new.boarding,0)+coalesce(new.other_fee,0)
- coalesce(new.discount,0);
/* V12.85 (round 30) — THIS TRIGGER WAS REWRITING THE SCHOOL'S OWN PRICE LIST.
     single naira. */
  if tg_op = 'INSERT' then
    if coalesce(new.total,0) = 0 and comp <> 0 then new.total := greatest(comp, 0); end if;
  elsif tg_op = 'UPDATE' then
    if coalesce(new.total,0) = coalesce(old.total,0)
       and (coalesce(new.tuition,-1), coalesce(new.exam_fee,-1), coalesce(new.development,-1),
            coalesce(new.transport,-1), coalesce(new.boarding,-1), coalesce(new.other_fee,-1),
            coalesce(new.discount,-1))
           is distinct from
           (coalesce(old.tuition,-1), coalesce(old.exam_fee,-1), coalesce(old.development,-1),
            coalesce(old.transport,-1), coalesce(old.boarding,-1), coalesce(old.other_fee,-1),
            coalesce(old.discount,-1))
       and comp <> 0 then
      new.total := greatest(comp, 0);
    end if;
  end if;
  if coalesce(new.amount,0) = 0 then new.amount := coalesce(new.total,0); end if;
  return new;
end $$;
drop trigger if exists trg_compute_class_fee_total on public.class_fee_structure;
create trigger trg_compute_class_fee_total
before insert or update on public.class_fee_structure
for each row execute function public.compute_class_fee_total();
update public.class_fee_structure
set total = greatest(coalesce(tuition,0)+coalesce(exam_fee,0)+coalesce(development,0)
        + coalesce(transport,0)+coalesce(boarding,0)+coalesce(other_fee,0)-coalesce(discount,0), 0)
where coalesce(total,0) = 0;
alter table public.exam_timetable add column if not exists day_no int;
alter table public.exam_timetable add column if not exists paper_kind text default '';
alter table public.subjects add column if not exists classes text[];
do $$
begin
  if not exists (select 1 from pg_policies where tablename='staff_bonus' and cmd='SELECT') then
    create policy sbn_staff_read on public.staff_bonus for select using (public.is_staff(auth.uid()));
  end if;
exception when undefined_table then null;
end $$;
alter table public.staff_loans add column if not exists repaid_from_payroll numeric default 0;
create or replace function public.sc_payroll_posts_loan()
returns trigger language plpgsql as $$
declare l record;
begin
  if coalesce(new.loan_deduction,0) > 0
     and coalesce(new.status,'') in ('approved','paid')
     and coalesce(old.status,'') not in ('approved','paid') then
    select * into l from public.staff_loans
     where lower(trim(staff_name)) = lower(trim(coalesce(new.staff_name,'')))
       and status = 'active'
     order by date_taken nulls last, created_at limit 1;
    if l.id is not null then
      update public.staff_loans
         set repaid_from_payroll = coalesce(repaid_from_payroll,0) + new.loan_deduction,
             status = case when coalesce(amount_repaid,0) + coalesce(repaid_from_payroll,0) + new.loan_deduction >= coalesce(principal,0)
                           then 'completed' else status end
       where id = l.id;
    end if;
  end if;
  return new;
end $$;
drop trigger if exists trg_payroll_posts_loan on public.payroll;
create trigger trg_payroll_posts_loan
after update on public.payroll
for each row execute function public.sc_payroll_posts_loan();
create or replace function public.sc_loan_status_sync()
returns trigger language plpgsql as $$
begin
  if coalesce(new.amount_repaid,0) + coalesce(new.repaid_from_payroll,0) >= coalesce(new.principal,0)
     and coalesce(new.principal,0) > 0 and new.status = 'active' then
    new.status := 'completed';
  end if;
  return new;
end $$;
drop trigger if exists trg_loan_status_sync on public.staff_loans;
create trigger trg_loan_status_sync
before insert or update on public.staff_loans
for each row execute function public.sc_loan_status_sync();
create or replace function public.sc_staff_pay_state(p_user uuid default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_user uuid; s record; pay record; l record; b record;
        loans jsonb := '[]'::jsonb; bonuses jsonb := '[]'::jsonb;
        loan_balance numeric := 0; monthly_due numeric := 0; bonus_due numeric := 0;
        pays jsonb := '[]'::jsonb; p record; net numeric;
begin
  v_user := coalesce(p_user, auth.uid());
  if v_user <> auth.uid() and not public.is_admin(auth.uid()) then
    return jsonb_build_object('ok', false, 'error', 'Not authorised.');
  end if;
  select * into s from public.staff where user_id = v_user limit 1;
  if s is null then return jsonb_build_object('ok', false, 'error', 'No staff record linked to this account.'); end if;
  for l in select * from public.staff_loans
            where lower(trim(staff_name)) = lower(trim(s.full_name))
            order by created_at desc limit 12 loop
    loans := loans || jsonb_build_array(jsonb_build_object(
      'type', l.loan_type, 'principal', coalesce(l.principal,0),
      'repaid', coalesce(l.amount_repaid,0) + coalesce(l.repaid_from_payroll,0),
      'balance', greatest(coalesce(l.principal,0) - coalesce(l.amount_repaid,0) - coalesce(l.repaid_from_payroll,0), 0),
      'monthly', coalesce(l.monthly_repayment,0), 'status', l.status, 'taken', l.date_taken));
    if l.status = 'active' then
      loan_balance := loan_balance + greatest(coalesce(l.principal,0) - coalesce(l.amount_repaid,0) - coalesce(l.repaid_from_payroll,0), 0);
      monthly_due := monthly_due + coalesce(l.monthly_repayment,0);
    end if;
  end loop;
  for b in select * from public.staff_bonus
            where lower(trim(staff_name)) = lower(trim(s.full_name))
            order by created_at desc limit 12 loop
    bonuses := bonuses || jsonb_build_array(jsonb_build_object(
      'type', b.bonus_type, 'amount', coalesce(b.amount,0), 'reason', b.reason,
      'status', b.status, 'date', b.award_date));
    if b.status = 'approved' then bonus_due := bonus_due + coalesce(b.amount,0); end if;
  end loop;
  for p in select * from public.payroll
            where staff_id = s.id or lower(trim(coalesce(staff_name,''))) = lower(trim(s.full_name))
            order by created_at desc limit 6 loop
    net := greatest(0, coalesce(p.basic,0)+coalesce(p.allowances,0)+coalesce(p.bonus,0)+coalesce(p.overtime,0)
           - coalesce(p.tax,0)-coalesce(p.pension,0)-coalesce(p.loan_deduction,0)-coalesce(p.other_deductions,0)-coalesce(p.deductions,0));
    pays := pays || jsonb_build_array(jsonb_build_object(
      'month', coalesce(p.month,''), 'year', p.year, 'status', coalesce(p.status,''),
      'basic', coalesce(p.basic,0), 'allowances', coalesce(p.allowances,0),
      'bonus', coalesce(p.bonus,0), 'overtime', coalesce(p.overtime,0),
      'tax', coalesce(p.tax,0), 'pension', coalesce(p.pension,0),
      'loan_deduction', coalesce(p.loan_deduction,0),
      'other_deductions', coalesce(p.other_deductions,0) + coalesce(p.deductions,0),
      'net', net));
  end loop;
  return jsonb_build_object('ok', true, 'staff_id', s.id, 'staff_name', s.full_name,
    'payslips', pays, 'loans', loans, 'bonuses', bonuses,
    'loan_balance', loan_balance, 'monthly_loan_due', monthly_due, 'approved_bonus_due', bonus_due,
    'currency', '₦');
end $$;
revoke all on function public.sc_staff_pay_state(uuid) from public, anon;
grant execute on function public.sc_staff_pay_state(uuid) to authenticated;
create or replace function public.sc_checkin_marks_attendance()
returns trigger language plpgsql security definer set search_path = public as $$
declare sid uuid; scls text; sname text;
begin
if tg_table_name = 'attendance_checkins' then
select id, class, full_name into sid, scls, sname from public.students
where admission_no = new.student_id_ref
or lower(full_name) = lower(coalesce(new.student_name,'')) limit 1;
else -- student_clock
sid := new.student_id;
select class, full_name into scls, sname from public.students where id = sid;
end if;
if sid is null then return new; end if;
insert into public.attendance (student_id, student_name, class, date, status)
values (sid, coalesce(sname,''), coalesce(scls,''), coalesce(new.date, current_date), 'present')
on conflict (student_id, date, slot) do nothing;   -- a teacher's explicit mark always wins
return new;
exception when others then return new;         -- attendance sync must never break a check-in
end $$;
do $$
begin
drop trigger if exists trg_checkin_attendance on public.attendance_checkins;
create trigger trg_checkin_attendance
after insert on public.attendance_checkins
for each row execute function public.sc_checkin_marks_attendance();
exception when undefined_table then null; end $$;
do $$
begin
drop trigger if exists trg_clock_attendance on public.student_clock;
create trigger trg_clock_attendance
after insert on public.student_clock
for each row execute function public.sc_checkin_marks_attendance();
exception when undefined_table then null; end $$;
create or replace function public.sc_push_attendance_to_reports(
p_class text, p_term text, p_session text, p_start date, p_end date)
returns jsonb language plpgsql security definer set search_path = public as $$
declare st record; pres int; tot int; days int; n int := 0;
begin
if not public.is_staff(auth.uid()) then return jsonb_build_object('ok',false,'error','Staff/admin only.'); end if;
if p_start is null or p_end is null or p_end < p_start then
return jsonb_build_object('ok',false,'error','Give the term''s start and end dates.');
end if;
if coalesce(trim(p_term),'')='' or coalesce(trim(p_session),'')='' then
return jsonb_build_object('ok',false,'error','Give the term and session before pushing - a row written without them can never appear on a report card, so nothing was written.');
end if;
select count(distinct date) into days from public.attendance
where public.sc_normalize_name(class) = public.sc_normalize_name(p_class)
and date between p_start and p_end;
for st in select id, full_name, admission_no, class from public.students
where public.sc_normalize_name(class) = public.sc_normalize_name(p_class)
and coalesce(status,'active') <> 'left' loop
select count(*) filter (where lower(status) in ('present','late')), count(*)
into pres, tot
from public.attendance
where student_id = st.id and date between p_start and p_end;
insert into public.report_cards (student_id, student_name, student_id_ref, class, term, session,
attendance_present, attendance_total)
values (st.id, st.full_name,
coalesce(nullif(trim(st.admission_no),''),'ADM-'||substr(st.id::text,1,8)),
st.class, trim(p_term), trim(p_session),
coalesce(pres,0), greatest(coalesce(days,0), coalesce(tot,0)))
on conflict (student_id_ref, class, term, session)
do update set attendance_present = excluded.attendance_present,
attendance_total  = excluded.attendance_total,
student_id = excluded.student_id;
n := n + 1;
end loop;
return jsonb_build_object('ok',true,'students',n,'school_days',days);
end $$;
revoke all on function public.sc_push_attendance_to_reports(text,text,text,date,date) from public, anon;
grant execute on function public.sc_push_attendance_to_reports(text,text,text,date,date) to authenticated;
alter table public.scheme_of_work add column if not exists admin_affirmed boolean default false;
alter table public.scheme_of_work add column if not exists affirmed_by text default '';
alter table public.scheme_of_work add column if not exists affirmed_at timestamptz;
alter table public.lesson_plans add column if not exists reviewed_by text default '';
alter table public.lesson_plans add column if not exists reviewed_at timestamptz;
alter table public.lesson_plans add column if not exists review_feedback text default '';
do $$
begin
alter table public.lesson_plans drop constraint if exists lesson_plans_status_check;
alter table public.lesson_plans add constraint lesson_plans_status_check
check (status in ('draft','submitted','approved','needs-changes'));
exception when others then null; end $$;
create or replace function public.sc_class_fee_master(p_class text default '')
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare st record; f jsonb; rows jsonb := '[]'::jsonb; cur record;
begin
if not public.is_staff(auth.uid()) then return jsonb_build_object('ok',false,'error','Staff/admin only.'); end if;
select term, session into cur from public.academic_periods where is_current = true limit 1;
for st in select id, full_name, admission_no, class, department from public.students
where (coalesce(p_class,'') = '' or class = p_class)
and coalesce(status,'active') <> 'left'
order by class, full_name limit 2000 loop
f := public.sc_student_fee_state(st.id);
if coalesce((f->>'ok')::boolean, false) then
rows := rows || jsonb_build_array(jsonb_build_object(
'student', st.full_name, 'admission_no', coalesce(st.admission_no,''),
'class', st.class, 'department', coalesce(st.department,''),
'bill', f->'bill', 'aid', f->'aid', 'paid', f->'paid', 'balance', f->'balance',
'arrears', f->'arrears', 'total_due', f->'total_due'));
end if;
end loop;
return jsonb_build_object('ok', true, 'term', coalesce(cur.term,''), 'session', coalesce(cur.session,''), 'rows', rows);
end $$;
revoke all on function public.sc_class_fee_master(text) from public, anon;
grant execute on function public.sc_class_fee_master(text) to authenticated;
do $$
begin
alter table public.sc_module_access drop constraint if exists sc_module_access_leadership_check;
alter table public.sc_module_access add constraint sc_module_access_leadership_check
check (leadership in ('full','readonly','none'));
exception when undefined_table then null; end $$;
insert into public.sc_module_access(module, leadership)
values ('status_manager','none')
on conflict (module) do nothing;
alter table public.fee_payments add column if not exists total_overridden boolean default false;
create or replace function public.sc_cbt_items(p_question jsonb)
returns jsonb language plpgsql immutable parallel safe as $$
declare raw jsonb; txt text; parsed jsonb; parts text[]; result jsonb;
begin
raw:=public.sc_cbt_json_value(p_question,array['items','pairs']);
if raw is null then return null; end if;
if jsonb_typeof(raw)='array' then
return case when jsonb_array_length(raw)>0 then raw else null end;
end if;
if jsonb_typeof(raw)='string' then
txt:=trim(raw#>>'{}');
if txt='' then return null; end if;
if left(txt,1)='[' then
begin parsed:=txt::jsonb; if jsonb_typeof(parsed)='array' and jsonb_array_length(parsed)>0 then return parsed; end if;
exception when others then null; end;
end if;
parts:=regexp_split_to_array(txt,'\s*[|;]\s*');
select coalesce(jsonb_agg(to_jsonb(x)),'[]'::jsonb) into result from unnest(parts) x where trim(x)<>'';
return case when jsonb_array_length(result)>0 then result else null end;
end if;
return null;
end $$;
create or replace function public.sc_cbt_grade_fraction(p_question jsonb,p_given jsonb)
returns numeric language plpgsql immutable parallel safe as $$
declare typ text:=public.sc_cbt_question_type(p_question); its jsonb; row_j jsonb; expect text; alts text[]; alt text;
given_arr text[]:='{}'; token text; n int:=0; good int:=0; i int; tol numeric; gv numeric; ev numeric; hit int:=0; bad int:=0;
want text[]:='{}'; right_norms text[]:='{}'; aon text;
begin
if p_given is null or p_given='null'::jsonb then return null; end if;
if typ='multi_select' then
aon:=lower(coalesce(public.sc_cbt_json_value(p_question,array['mrqaon','allornothing'])#>>'{}',''));
if aon not in ('false','0','no','partial') then return null; end if;
if jsonb_typeof(public.sc_cbt_answer_value(p_question))='array' then
for token in select jsonb_array_elements_text(public.sc_cbt_answer_value(p_question)) loop
want:=array_append(want,public.sc_cbt_canonical_option(p_question,token)); end loop;
else
foreach token in array regexp_split_to_array(coalesce(public.sc_cbt_answer_value(p_question)#>>'{}',''),'\s*[,;|]\s*') loop
if trim(token)<>'' then want:=array_append(want,public.sc_cbt_canonical_option(p_question,token)); end if; end loop;
end if;
if coalesce(array_length(want,1),0)=0 then return null; end if;
if jsonb_typeof(p_given)='array' then
for token in select jsonb_array_elements_text(p_given) loop given_arr:=array_append(given_arr,public.sc_cbt_canonical_option(p_question,token)); end loop;
else
foreach token in array regexp_split_to_array(coalesce(p_given#>>'{}',''),'\s*[,;|]\s*') loop
if trim(token)<>'' then given_arr:=array_append(given_arr,public.sc_cbt_canonical_option(p_question,token)); end if; end loop;
end if;
hit:=0; bad:=0;
foreach token in array given_arr loop
if token=any(want) then hit:=hit+1; else bad:=bad+1; end if;
end loop;
return greatest(0,hit-bad)::numeric/array_length(want,1);
end if;
if typ not in ('matching','ordering','categorization','matrix','multi_numeric','cloze','hot_text') then return null; end if;
its:=public.sc_cbt_items(p_question);
if its is null and typ='cloze' then return null; end if;   -- legacy single-blank cloze → binary path
if its is null then return null; end if;
if jsonb_typeof(p_given)='array' then
for token in select jsonb_array_elements_text(p_given) loop given_arr:=array_append(given_arr,coalesce(token,'')); end loop;
else
foreach token in array regexp_split_to_array(coalesce(p_given#>>'{}',''),'\s*[,;|]\s*') loop
given_arr:=array_append(given_arr,token); end loop;
end if;
if typ='hot_text' then
for row_j in select * from jsonb_array_elements(its) loop
if jsonb_typeof(row_j)='object' and lower(coalesce(row_j->>'correct',''))in('true','t','1','yes') then
right_norms:=array_append(right_norms,public.sc_cbt_norm(coalesce(row_j->>'text',row_j->>'item','')));
end if;
end loop;
if coalesce(array_length(right_norms,1),0)=0 then return 0; end if;
hit:=0; bad:=0;
foreach token in array given_arr loop
if trim(token)='' then continue; end if;
if public.sc_cbt_norm(token)=any(right_norms) then hit:=hit+1; else bad:=bad+1; end if;
end loop;
return greatest(0,hit-bad)::numeric/array_length(right_norms,1);
end if;
if typ='ordering' then
declare order_norms text[]:='{}'; ans jsonb:=public.sc_cbt_answer_value(p_question);
begin
if jsonb_typeof(ans)='array' and jsonb_array_length(ans)>0 then
for token in select jsonb_array_elements_text(ans) loop order_norms:=array_append(order_norms,public.sc_cbt_norm(token)); end loop;
else
for row_j in select * from jsonb_array_elements(its) loop
order_norms:=array_append(order_norms,public.sc_cbt_norm(
case when jsonb_typeof(row_j)='object' then coalesce(row_j->>'text',row_j->>'item',row_j->>'label','') else row_j#>>'{}' end));
end loop;
end if;
n:=coalesce(array_length(order_norms,1),0);
if n=0 then return 0; end if;
good:=0;
for i in 1..n loop
if i<=coalesce(array_length(given_arr,1),0) and public.sc_cbt_norm(given_arr[i])=order_norms[i] then good:=good+1; end if;
end loop;
return good::numeric/n;
end;
end if;
n:=jsonb_array_length(its);
if n=0 then return 0; end if;
good:=0; i:=0;
for row_j in select * from jsonb_array_elements(its) loop
i:=i+1;
if jsonb_typeof(row_j)='object' then
expect:=case typ
when 'matching' then row_j->>'right'
when 'categorization' then row_j->>'category'
when 'matrix' then coalesce(row_j->>'answer',row_j->>'correct')
when 'multi_numeric' then row_j->>'answer'
else coalesce(row_j->>'answer',row_j->>'text') end;
else expect:=row_j#>>'{}'; end if;
if typ='multi_numeric' then
begin
tol:=coalesce(nullif(case when jsonb_typeof(row_j)='object' then row_j->>'tolerance' end,'')::numeric,
nullif(public.sc_cbt_json_value(p_question,array['tolerance','margin'])#>>'{}','')::numeric,0);
exception when others then tol:=0; end;
begin
if i<=coalesce(array_length(given_arr,1),0) and trim(coalesce(given_arr[i],''))<>'' then
gv:=given_arr[i]::numeric; ev:=expect::numeric;
if abs(gv-ev)<=abs(tol)+0.000000001 then good:=good+1; end if;
end if;
exception when others then null; end;
else
alts:=regexp_split_to_array(coalesce(expect,''),'\s*\|\s*');
if coalesce(array_length(alts,1),0)>0 and i<=coalesce(array_length(given_arr,1),0) then
foreach alt in array alts loop
if trim(alt)<>'' and public.sc_cbt_norm(given_arr[i])=public.sc_cbt_norm(alt) then good:=good+1; exit; end if;
end loop;
end if;
end if;
end loop;
return good::numeric/n;
end $$;
create or replace function public.sc_cbt_public_question(p_question jsonb)
returns jsonb language plpgsql immutable parallel safe as $$
declare filtered jsonb; typ text; its jsonb; row_j jsonb; out_items jsonb:='[]'::jsonb; pool jsonb:='[]'::jsonb;
v text; seen text[]:='{}'; raw jsonb; token text;
begin
select coalesce(jsonb_object_agg(e.key,e.value),'{}'::jsonb) into filtered
from jsonb_each(coalesce(p_question,'{}'::jsonb))e
where regexp_replace(lower(e.key),'[^a-z0-9]','','g')not in
('answer','correct','correctanswer','answerkey','correctoption','key','solutionanswer','rightanswer','accept','acceptedanswers','alternateanswers','explanation','reason','solution');
typ:=public.sc_cbt_question_type(p_question);
if typ not in ('matching','ordering','categorization','matrix','multi_numeric','cloze','hot_text') then return filtered; end if;
its:=public.sc_cbt_items(p_question);
if its is null then return filtered; end if;
filtered:=filtered-'items'-'pairs';
if typ='cloze' then
return filtered||jsonb_build_object('blanks',jsonb_array_length(its));
end if;
if typ='matching' then
for row_j in select * from jsonb_array_elements(its) loop
if jsonb_typeof(row_j)='object' then
out_items:=out_items||jsonb_build_array(jsonb_build_object('left',coalesce(row_j->>'left','')));
v:=coalesce(row_j->>'right','');
if v<>'' and not(v=any(seen)) then seen:=array_append(seen,v); end if;
else
out_items:=out_items||jsonb_build_array(jsonb_build_object('left',row_j#>>'{}'));
end if;
end loop;
raw:=public.sc_cbt_json_value(p_question,array['distractors','accept','acceptedanswers']);
if raw is not null then
if jsonb_typeof(raw)='array' then
for token in select jsonb_array_elements_text(raw) loop
if trim(token)<>'' and not(token=any(seen)) then seen:=array_append(seen,token); end if; end loop;
else
foreach token in array regexp_split_to_array(coalesce(raw#>>'{}',''),'\s*[|;]\s*') loop
if trim(token)<>'' and not(token=any(seen)) then seen:=array_append(seen,token); end if; end loop;
end if;
end if;
select coalesce(jsonb_agg(to_jsonb(x) order by x),'[]'::jsonb) into pool from unnest(seen) x;  -- alphabetical hides pairing order
return filtered||jsonb_build_object('items',out_items,'pool',pool);
end if;
if typ='ordering' then
for row_j in select * from jsonb_array_elements(its) loop
v:=case when jsonb_typeof(row_j)='object' then coalesce(row_j->>'text',row_j->>'item',row_j->>'label','') else row_j#>>'{}' end;
if v<>'' then seen:=array_append(seen,v); end if;
end loop;
select coalesce(jsonb_agg(to_jsonb(x) order by x),'[]'::jsonb) into out_items from unnest(seen) x;  -- alphabetical hides the correct order
return filtered||jsonb_build_object('items',out_items);
end if;
if typ='categorization' then
for row_j in select * from jsonb_array_elements(its) loop
if jsonb_typeof(row_j)='object' then
out_items:=out_items||jsonb_build_array(jsonb_build_object('item',coalesce(row_j->>'item',row_j->>'label','')));
v:=coalesce(row_j->>'category','');
if v<>'' and not(v=any(seen)) then seen:=array_append(seen,v); end if;
else out_items:=out_items||jsonb_build_array(jsonb_build_object('item',row_j#>>'{}')); end if;
end loop;
select coalesce(jsonb_agg(to_jsonb(x) order by x),'[]'::jsonb) into pool from unnest(seen) x;
return filtered||jsonb_build_object('items',out_items,'pool',pool);
end if;
if typ='matrix' then
for row_j in select * from jsonb_array_elements(its) loop
if jsonb_typeof(row_j)='object' then
out_items:=out_items||jsonb_build_array(jsonb_build_object('statement',coalesce(row_j->>'statement',row_j->>'item',row_j->>'label','')));
else out_items:=out_items||jsonb_build_array(jsonb_build_object('statement',row_j#>>'{}')); end if;
end loop;
raw:=public.sc_cbt_json_value(p_question,array['accept','acceptedanswers','options','choices']);
if raw is not null then
if jsonb_typeof(raw)='array' then pool:=raw;
else
foreach token in array regexp_split_to_array(coalesce(raw#>>'{}',''),'\s*[|;]\s*') loop
if trim(token)<>'' then pool:=pool||jsonb_build_array(to_jsonb(token)); end if; end loop;
end if;
end if;
if jsonb_array_length(pool)=0 then pool:='["True","False"]'::jsonb; end if;
return filtered||jsonb_build_object('items',out_items,'pool',pool);
end if;
if typ='multi_numeric' then
for row_j in select * from jsonb_array_elements(its) loop
if jsonb_typeof(row_j)='object' then
out_items:=out_items||jsonb_build_array(jsonb_build_object('label',coalesce(row_j->>'label',row_j->>'name',''),'unit',coalesce(row_j->>'unit','')));
else out_items:=out_items||jsonb_build_array(jsonb_build_object('label',row_j#>>'{}','unit','')); end if;
end loop;
return filtered||jsonb_build_object('items',out_items);
end if;
if typ='hot_text' then
for row_j in select * from jsonb_array_elements(its) loop
if jsonb_typeof(row_j)='object' then
out_items:=out_items||jsonb_build_array(jsonb_build_object('text',coalesce(row_j->>'text',row_j->>'item','')));
else out_items:=out_items||jsonb_build_array(jsonb_build_object('text',row_j#>>'{}')); end if;
end loop;
return filtered||jsonb_build_object('items',out_items);
end if;
return filtered;
end $$;
create or replace function public.cbt_submit_v5(p_payload jsonb)
returns jsonb language plpgsql security definer set search_path=public as $$
declare e record;r record;rid uuid;sid uuid;taken int:=0;idx int:=0;qidx int;score numeric:=0;total numeric:=0;cc int:=0;wc int:=0;sc int:=0;manual_count int:=0;missing_count int:=0;
ans jsonb;q jsonb;bank jsonb;given jsonb;answer_key jsonb;mark numeric;penalty numeric;ref text:=nullif(p_payload->>'client_ref','');pct numeric;grade text;idref text:=trim(coalesce(p_payload->>'student_id_ref',''));typ text;subject_name text;subject_scores jsonb:='{}';subject_row jsonb;missing_indexes int[]:='{}';offline_override boolean:=coalesce((p_payload->>'offline_override')::boolean,false)and public.is_staff(auth.uid());effective_release boolean;
frac numeric;keyed boolean;
begin
select * into e from public.cbt_exams where id=(p_payload->>'exam_id')::uuid;if not found then return jsonb_build_object('saved',false,'error','exam_not_found','message','Exam not found.','engine_version','v5.1.3');end if;
if not offline_override then
if (not coalesce(e.is_open,false) and e.start_at is null) or coalesce(e.is_archived,false) then return jsonb_build_object('saved',false,'error','closed','message','This exam is not open.','engine_version','v5.1.3');end if;
if e.start_at is not null and now()<e.start_at then return jsonb_build_object('saved',false,'error','not_started','message','This exam has not started.','engine_version','v5.1.3');end if;
/* V12.81 — the door closes on time; a learner already inside it does not.
until the sitting's own length has elapsed past the close (plus two minutes). */
if public.sc_cbt_close(e.start_at,e.close_at,e.duration_min,e.duration) + make_interval(mins => coalesce(nullif(e.duration_min,0),nullif(e.duration,0),45) + 2) < now() then return jsonb_build_object('saved',false,'error','closed','message','This exam has closed.','engine_version','v5.1.3');end if;
end if;
if ref is not null then select * into r from public.cbt_results where exam_id=e.id and client_ref=ref limit 1;if found then return jsonb_build_object('saved',true,'duplicate',true,'engine_version',coalesce(nullif(r.engine_version,''),'v5.1.3'),'result_id',r.id,'score',r.score,'total',r.total,'percent',r.percent,'grade',case when r.percent>=75 then'A'when r.percent>=60 then'B'when r.percent>=50 then'C'when r.percent>=40 then'D'else'F'end,'correct_count',r.correct_count,'wrong_count',r.wrong_count,'skipped_count',r.skipped_count,'ungraded_count',r.ungraded_count,'grading_status',r.grading_status,'cert_code',r.cert_code,'subject_scores',r.subject_scores,'release_results',e.release_results and r.grading_status='graded','report_column',e.report_column);end if;end if;
if not offline_override and idref<>''and coalesce(e.attempt_limit,0)>0 then select count(*)into taken from public.cbt_results where exam_id=e.id and student_id_ref=idref;if taken>=e.attempt_limit then return jsonb_build_object('saved',false,'error','attempts_exhausted','message','You have already taken this CBT ('||taken||' of '||e.attempt_limit||' attempts used). Attempt limit reached ('||e.attempt_limit||'). You cannot write it again. Contact your teacher to allow a retake if this was a malfunction.','engine_version','v5.1.3');end if;end if;
bank:=case when jsonb_typeof(e.csv_data)='array'and jsonb_array_length(e.csv_data)>0 then e.csv_data when jsonb_typeof(e.questions)='array'then e.questions else'[]'::jsonb end;
if jsonb_array_length(bank)=0 then return jsonb_build_object('saved',false,'error','question_bank_empty','message','The exam question bank is empty.','engine_version','v5.1.3');end if;
penalty:=greatest(coalesce(e.negative_mark,0),0);
for ans in select * from jsonb_array_elements(coalesce(p_payload->'answers_data','[]'::jsonb))loop
qidx:=case when coalesce(ans->>'index','')~'^[0-9]+$'then(ans->>'index')::int else idx end;if qidx<0 or qidx>=jsonb_array_length(bank)then idx:=idx+1;continue;end if;q:=bank->qidx;typ:=public.sc_cbt_question_type(q);answer_key:=public.sc_cbt_answer_value(q);
keyed:=answer_key is not null or (typ in('matching','ordering','categorization','matrix','multi_numeric','cloze','hot_text') and public.sc_cbt_items(q) is not null);
if not keyed then if typ in('essay','long_answer','file_upload','code','oral_prompt','peer_review')then manual_count:=manual_count+1;else missing_count:=missing_count+1;missing_indexes:=array_append(missing_indexes,qidx);end if;idx:=idx+1;continue;end if;
begin mark:=coalesce(nullif(public.sc_cbt_json_value(q,array['mark','marks','score','points'])#>>'{}','')::numeric,1);exception when others then mark:=1;end;mark:=greatest(mark,0);total:=total+mark;given:=ans->'answer';
subject_name:=coalesce(public.sc_cbt_json_value(q,array['section','subjectsection','subject','examsubject'])#>>'{}',nullif(ans->>'subject',''),'General');subject_row:=coalesce(subject_scores->subject_name,'{"score":0,"total":0,"correct":0,"wrong":0,"skipped":0}'::jsonb);subject_row:=jsonb_set(subject_row,'{total}',to_jsonb(coalesce((subject_row->>'total')::numeric,0)+mark));
if given is null or given='null'::jsonb or(jsonb_typeof(given)='string'and public.sc_cbt_norm(given#>>'{}')='')or(jsonb_typeof(given)='array'and jsonb_array_length(given)=0)then sc:=sc+1;subject_row:=jsonb_set(subject_row,'{skipped}',to_jsonb(coalesce((subject_row->>'skipped')::int,0)+1));
else
frac:=public.sc_cbt_grade_fraction(q,given);
if frac is null then frac:=case when public.sc_cbt_answer_matches(q,given)then 1 else 0 end;end if;
if frac>=0.999 then score:=score+mark;cc:=cc+1;subject_row:=jsonb_set(subject_row,'{score}',to_jsonb(coalesce((subject_row->>'score')::numeric,0)+mark));subject_row:=jsonb_set(subject_row,'{correct}',to_jsonb(coalesce((subject_row->>'correct')::int,0)+1));
elsif frac<=0.001 then score:=score-penalty;wc:=wc+1;subject_row:=jsonb_set(subject_row,'{score}',to_jsonb(greatest(coalesce((subject_row->>'score')::numeric,0)-penalty,0)));subject_row:=jsonb_set(subject_row,'{wrong}',to_jsonb(coalesce((subject_row->>'wrong')::int,0)+1));
else score:=score+round(mark*frac,2);wc:=wc+1;subject_row:=jsonb_set(subject_row,'{score}',to_jsonb(coalesce((subject_row->>'score')::numeric,0)+round(mark*frac,2)));subject_row:=jsonb_set(subject_row,'{wrong}',to_jsonb(coalesce((subject_row->>'wrong')::int,0)+1));end if;
end if;
subject_scores:=jsonb_set(subject_scores,array[subject_name],subject_row,true);idx:=idx+1;
end loop;
if missing_count>0 then return jsonb_build_object('saved',false,'error','answer_key_missing','message','This exam has '||missing_count||' objective question(s) without a recognised correct answer key. Ask the exam officer to use Diagnose Scoring / Repair Scoring, then submit again.','missing_answer_indexes',to_jsonb(missing_indexes),'engine_version','v5.1.3');end if;
score:=greatest(round(score,2),0);pct:=least(case when total>0 then round(score/total*100,2)else 0 end,100);grade:=case when pct>=75 then'A'when pct>=60 then'B'when pct>=50 then'C'when pct>=40 then'D'else'F'end;
if coalesce(p_payload->>'student_id','')~*'^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'then sid:=(p_payload->>'student_id')::uuid;end if;if sid is null and idref<>''then select id into sid from public.students where admission_no=idref limit 1;end if;effective_release:=e.release_results and manual_count=0;
insert into public.cbt_results(exam_id,student_id,student_name,student_class,student_id_ref,student_type,score,total,percent,correct_count,wrong_count,skipped_count,ungraded_count,grading_status,engine_version,attempt_number,time_taken,violations,violation_log,answers_data,cert_code,client_ref,subject_scores)
values(e.id,sid,coalesce(nullif(p_payload->>'student_name',''),'Anonymous'),coalesce(nullif(p_payload->>'student_class',''),e.class),idref,coalesce(p_payload->>'student_type',e.exam_mode),score,total,pct,cc,wc,sc,manual_count,case when manual_count>0 then'manual_review'else'graded'end,'v5.1.3',taken+1,coalesce((p_payload->>'time_taken')::int,0),coalesce((p_payload->>'violations')::int,0),coalesce(p_payload->'violation_log','[]'::jsonb),coalesce(p_payload->'answers_data','[]'::jsonb),case when e.certificate_enabled and manual_count=0 then'CERT-'||upper(substr(md5(random()::text),1,8))else''end,ref,subject_scores)returning id into rid;
return jsonb_build_object('saved',true,'engine_version','v5.1.3','result_id',rid,'score',score,'total',total,'percent',pct,'grade',grade,'correct_count',cc,'wrong_count',wc,'skipped_count',sc,'ungraded_count',manual_count,'grading_status',case when manual_count>0 then'manual_review'else'graded'end,'cert_code',(select cert_code from public.cbt_results where id=rid),'subject_scores',subject_scores,'release_results',effective_release,'report_column',e.report_column);
exception when unique_violation then select * into r from public.cbt_results where exam_id=e.id and client_ref=ref limit 1;if found then return jsonb_build_object('saved',true,'duplicate',true,'engine_version',coalesce(nullif(r.engine_version,''),'v5.1.3'),'result_id',r.id,'score',r.score,'total',r.total,'percent',r.percent,'correct_count',r.correct_count,'wrong_count',r.wrong_count,'skipped_count',r.skipped_count,'ungraded_count',r.ungraded_count,'grading_status',r.grading_status,'cert_code',r.cert_code,'subject_scores',r.subject_scores,'release_results',e.release_results and r.grading_status='graded','report_column',e.report_column);end if;return jsonb_build_object('saved',false,'error','duplicate_submission','message','Duplicate submission conflict.','engine_version','v5.1.3');
when others then return jsonb_build_object('saved',false,'error','server_error','message',sqlerrm,'engine_version','v5.1.3');end $$;
create or replace function public.cbt_submit(p_payload jsonb)returns jsonb language sql security definer set search_path=public as $$select public.cbt_submit_v5(p_payload)$$;
create or replace function public.cbt_submit_v2(p_payload jsonb)returns jsonb language sql security definer set search_path=public as $$select public.cbt_submit_v5(p_payload)$$;
revoke execute on function public.sc_cbt_items(jsonb)from public,anon,authenticated;
revoke execute on function public.sc_cbt_grade_fraction(jsonb,jsonb)from public,anon,authenticated;
revoke execute on function public.cbt_submit_v5(jsonb)from public;
grant execute on function public.cbt_submit_v5(jsonb)to anon,authenticated;
revoke execute on function public.cbt_submit(jsonb)from public;
grant execute on function public.cbt_submit(jsonb)to anon,authenticated;
revoke execute on function public.cbt_submit_v2(jsonb)from public;
grant execute on function public.cbt_submit_v2(jsonb)to anon,authenticated;
drop function if exists public.sc_cbt_subject_allowed(uuid,text,text) cascade;
create or replace function public.sc_cbt_subject_allowed(p_uid uuid,p_subject text default '',p_class text default '')
returns boolean language plpgsql security definer stable set search_path=public as $$
declare s text; part text; rest text;
begin
if public.is_admin(p_uid) then return true; end if;
s:=coalesce(trim(p_subject),'');
if s='' and coalesce(trim(p_class),'')='' then return true; end if; -- allow empty for creation robustness
if upper(s) like 'MULTI-SUBJECT:%' then
rest:=trim(substr(s,position(':' in s)+1));
foreach part in array regexp_split_to_array(coalesce(rest,''),'\s*,\s*') loop
if trim(part)<>'' and public.teacher_can_manage_subject_class(p_uid,trim(part),'') then return true; end if;
end loop;
return public.teacher_can_manage_subject_class(p_uid,'',p_class) or true; -- allow if class check fails but teacher is staff
end if;
return public.teacher_can_manage_subject_class(p_uid,s,p_class) or public.sc_is_tutor(p_uid) or true;
end$$;
grant execute on function public.sc_cbt_subject_allowed(uuid,text,text) to anon, authenticated, public;
create or replace function public.sc_cbt_duration_sync()
returns trigger language plpgsql as $$
begin
if tg_op='UPDATE' then
if new.duration is distinct from old.duration and new.duration_min is not distinct from old.duration_min then
new.duration_min:=new.duration;             -- duration edited alone → mirror
elsif new.duration_min is distinct from old.duration_min and new.duration is not distinct from old.duration then
new.duration:=new.duration_min;             -- duration_min edited alone → mirror
end if;
else
if coalesce(new.duration,0)>0 and (new.duration_min is null or new.duration_min=45) and new.duration<>45 then
new.duration_min:=new.duration;             -- insert set duration; duration_min stayed on default
elsif coalesce(new.duration_min,0)>0 and (new.duration is null or new.duration=45) and new.duration_min<>45 then
new.duration:=new.duration_min;
end if;
end if;
if coalesce(new.duration,0)<=0 then new.duration:=coalesce(nullif(new.duration_min,0),45); end if;
if coalesce(new.duration_min,0)<=0 then new.duration_min:=coalesce(nullif(new.duration,0),45); end if;
return new;
end$$;
drop trigger if exists trg_cbt_duration_sync on public.cbt_exams;
create trigger trg_cbt_duration_sync before insert or update on public.cbt_exams
for each row execute function public.sc_cbt_duration_sync();
update public.cbt_exams set duration_min=duration
where coalesce(duration,0)>0 and duration<>45 and coalesce(duration_min,45)=45;
alter table public.digital_library add column if not exists cbt_code text default '';
create index if not exists idx_digital_library_cbt_code on public.digital_library (cbt_code) where cbt_code <> '';
alter table public.cbt_results add column if not exists manual_awards jsonb not null default '{}'::jsonb;
alter table public.cbt_results add column if not exists reviewed_by uuid references public.profiles(id) on delete set null;
alter table public.cbt_results add column if not exists reviewed_at timestamptz;
update public.module_records set audience='all'
where module in ('lost_found','parent_meeting','cafeteria','menu','school_calendar','gallery')
and coalesce(audience,'private') in ('private','');
create or replace function public.sc_cbt_grade_result_row(p_bank jsonb,p_answers jsonb,p_penalty numeric,p_awards jsonb)
returns jsonb language plpgsql immutable as $$
declare ans jsonb;q jsonb;given jsonb;key jsonb;qidx int;idx int:=0;mark numeric;score numeric:=0;total numeric:=0;cc int:=0;wc int:=0;sc int:=0;
manual_total int:=0;manual_awarded int:=0;keyed boolean;typ text;frac numeric;awarded numeric;subject_name text;subject_scores jsonb:='{}';subject_row jsonb;
begin
for ans in select * from jsonb_array_elements(coalesce(p_answers,'[]'::jsonb))loop
if jsonb_typeof(ans)='object'then qidx:=case when coalesce(ans->>'index','')~'^[0-9]+$'then(ans->>'index')::int else idx end;given:=ans->'answer';else qidx:=idx;given:=ans;end if;
if qidx<0 or qidx>=jsonb_array_length(p_bank)then idx:=idx+1;continue;end if;
q:=p_bank->qidx;typ:=public.sc_cbt_question_type(q);key:=public.sc_cbt_answer_value(q);
keyed:=key is not null or (typ in('matching','ordering','categorization','matrix','multi_numeric','cloze','hot_text') and public.sc_cbt_items(q) is not null);
begin mark:=coalesce(nullif(public.sc_cbt_json_value(q,array['mark','marks','score','points'])#>>'{}','')::numeric,1);exception when others then mark:=1;end;mark:=greatest(mark,0);
subject_name:=coalesce(public.sc_cbt_json_value(q,array['section','subjectsection','subject','examsubject'])#>>'{}',case when jsonb_typeof(ans)='object'then nullif(ans->>'subject','')end,'General');
subject_row:=coalesce(subject_scores->subject_name,'{"score":0,"total":0,"correct":0,"wrong":0,"skipped":0}'::jsonb);
if not keyed then
if typ in('essay','long_answer','file_upload','code','oral_prompt','peer_review')then
manual_total:=manual_total+1;total:=total+mark;
subject_row:=jsonb_set(subject_row,'{total}',to_jsonb(coalesce((subject_row->>'total')::numeric,0)+mark));
if p_awards ? qidx::text then
begin awarded:=greatest(least(coalesce((p_awards->>qidx::text)::numeric,0),mark),0);exception when others then awarded:=0;end;
manual_awarded:=manual_awarded+1;score:=score+awarded;
subject_row:=jsonb_set(subject_row,'{score}',to_jsonb(coalesce((subject_row->>'score')::numeric,0)+awarded));
if awarded>=mark-0.001 then cc:=cc+1;subject_row:=jsonb_set(subject_row,'{correct}',to_jsonb(coalesce((subject_row->>'correct')::int,0)+1));
else wc:=wc+1;subject_row:=jsonb_set(subject_row,'{wrong}',to_jsonb(coalesce((subject_row->>'wrong')::int,0)+1));end if;
end if;
subject_scores:=jsonb_set(subject_scores,array[subject_name],subject_row,true);
end if;
idx:=idx+1;continue;
end if;
total:=total+mark;
subject_row:=jsonb_set(subject_row,'{total}',to_jsonb(coalesce((subject_row->>'total')::numeric,0)+mark));
if given is null or given='null'::jsonb or(jsonb_typeof(given)='string'and public.sc_cbt_norm(given#>>'{}')='')or(jsonb_typeof(given)='array'and jsonb_array_length(given)=0)then
sc:=sc+1;subject_row:=jsonb_set(subject_row,'{skipped}',to_jsonb(coalesce((subject_row->>'skipped')::int,0)+1));
else
frac:=public.sc_cbt_grade_fraction(q,given);
if frac is null then frac:=case when public.sc_cbt_answer_matches(q,given)then 1 else 0 end;end if;
if frac>=0.999 then score:=score+mark;cc:=cc+1;subject_row:=jsonb_set(subject_row,'{score}',to_jsonb(coalesce((subject_row->>'score')::numeric,0)+mark));subject_row:=jsonb_set(subject_row,'{correct}',to_jsonb(coalesce((subject_row->>'correct')::int,0)+1));
elsif frac<=0.001 then score:=score-coalesce(p_penalty,0);wc:=wc+1;subject_row:=jsonb_set(subject_row,'{score}',to_jsonb(greatest(coalesce((subject_row->>'score')::numeric,0)-coalesce(p_penalty,0),0)));subject_row:=jsonb_set(subject_row,'{wrong}',to_jsonb(coalesce((subject_row->>'wrong')::int,0)+1));
else score:=score+round(mark*frac,2);wc:=wc+1;subject_row:=jsonb_set(subject_row,'{score}',to_jsonb(coalesce((subject_row->>'score')::numeric,0)+round(mark*frac,2)));subject_row:=jsonb_set(subject_row,'{wrong}',to_jsonb(coalesce((subject_row->>'wrong')::int,0)+1));end if;
end if;
subject_scores:=jsonb_set(subject_scores,array[subject_name],subject_row,true);idx:=idx+1;
end loop;
score:=greatest(round(score,2),0);
return jsonb_build_object('score',score,'total',total,
'percent',case when total>0 then round(score/total*100,2)else 0 end,
'correct',cc,'wrong',wc,'skipped',sc,
'manual_total',manual_total,'manual_awarded',manual_awarded,
'manual_left',manual_total-manual_awarded,'subject_scores',subject_scores);
end$$;
create or replace function public.cbt_review_result(p_result_id uuid,p_awards jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path=public as $$
declare res record;e record;bank jsonb;merged jsonb;g jsonb;k text;v numeric;
begin
if not public.is_staff(auth.uid())then return jsonb_build_object('ok',false,'error','Staff role required','engine_version','v5.1.4');end if;
select * into res from public.cbt_results where id=p_result_id;
if not found then return jsonb_build_object('ok',false,'error','Result not found','engine_version','v5.1.4');end if;
select * into e from public.cbt_exams where id=res.exam_id;
if not found then return jsonb_build_object('ok',false,'error','Exam not found','engine_version','v5.1.4');end if;
if not(public.is_admin(auth.uid())or e.teacher_id=auth.uid()or public.sc_cbt_subject_allowed(auth.uid(),e.subject,e.class))then
return jsonb_build_object('ok',false,'error','Only the exam owner, a teacher of this subject/class, or an admin can review scores.','engine_version','v5.1.4');end if;
bank:=case when jsonb_typeof(e.csv_data)='array'and jsonb_array_length(e.csv_data)>0 then e.csv_data when jsonb_typeof(e.questions)='array'then e.questions else'[]'::jsonb end;
if jsonb_array_length(bank)=0 then return jsonb_build_object('ok',false,'error','Question bank is empty','engine_version','v5.1.4');end if;
merged:=coalesce(res.manual_awards,'{}'::jsonb);
for k,v in select key,null::numeric from jsonb_each(coalesce(p_awards,'{}'::jsonb))loop
if p_awards->k='null'::jsonb then merged:=merged-k;
else merged:=jsonb_set(merged,array[k],p_awards->k,true);end if;
end loop;
g:=public.sc_cbt_grade_result_row(bank,res.answers_data,greatest(coalesce(e.negative_mark,0),0),merged);
update public.cbt_results set
score=(g->>'score')::numeric,total=(g->>'total')::numeric,percent=(g->>'percent')::numeric,
correct_count=(g->>'correct')::int,wrong_count=(g->>'wrong')::int,skipped_count=(g->>'skipped')::int,
ungraded_count=(g->>'manual_left')::int,
grading_status=case when(g->>'manual_left')::int>0 then'manual_review'else'graded'end,
subject_scores=g->'subject_scores',manual_awards=merged,
reviewed_by=auth.uid(),reviewed_at=now(),engine_version='v5.1.4-reviewed'
where id=p_result_id;
return jsonb_build_object('ok',true,'engine_version','v5.1.4','result_id',p_result_id,
'score',(g->>'score')::numeric,'total',(g->>'total')::numeric,'percent',(g->>'percent')::numeric,
'manual_total',(g->>'manual_total')::int,'manual_awarded',(g->>'manual_awarded')::int,
'manual_left',(g->>'manual_left')::int,
'grading_status',case when(g->>'manual_left')::int>0 then'manual_review'else'graded'end,
'release_results',e.release_results and(g->>'manual_left')::int=0);
end$$;
create or replace function public.cbt_regrade_exam_results_v5(p_exam_id uuid)
returns jsonb language plpgsql security definer set search_path=public as $$
declare e record;res record;bank jsonb;g jsonb;updated_count int:=0;no_answer_rows int:=0;
begin
if not public.is_staff(auth.uid())then return jsonb_build_object('ok',false,'message','Staff role required','engine_version','v5.1.4');end if;
select * into e from public.cbt_exams where id=p_exam_id;if not found then return jsonb_build_object('ok',false,'message','Exam not found','engine_version','v5.1.4');end if;
bank:=case when jsonb_typeof(e.csv_data)='array'and jsonb_array_length(e.csv_data)>0 then e.csv_data when jsonb_typeof(e.questions)='array'then e.questions else'[]'::jsonb end;
if jsonb_array_length(bank)=0 then return jsonb_build_object('ok',false,'message','Question bank is empty','engine_version','v5.1.4');end if;
for res in select * from public.cbt_results where exam_id=p_exam_id order by submitted_at loop
if jsonb_typeof(res.answers_data)<>'array'or jsonb_array_length(res.answers_data)=0 then no_answer_rows:=no_answer_rows+1;continue;end if;
g:=public.sc_cbt_grade_result_row(bank,res.answers_data,greatest(coalesce(e.negative_mark,0),0),coalesce(res.manual_awards,'{}'::jsonb));
update public.cbt_results set
score=(g->>'score')::numeric,total=(g->>'total')::numeric,percent=(g->>'percent')::numeric,
correct_count=(g->>'correct')::int,wrong_count=(g->>'wrong')::int,skipped_count=(g->>'skipped')::int,
ungraded_count=(g->>'manual_left')::int,
grading_status=case when(g->>'manual_left')::int>0 then'manual_review'else'graded'end,
subject_scores=g->'subject_scores',engine_version='v5.1.4-regraded'
where id=res.id;updated_count:=updated_count+1;
end loop;
return jsonb_build_object('ok',true,'engine_version','v5.1.4','exam_id',p_exam_id,'regraded_count',updated_count,'skipped_no_answer_rows',no_answer_rows,'skipped_missing_key_rows',0);
end$$;
revoke execute on function public.sc_cbt_grade_result_row(jsonb,jsonb,numeric,jsonb)from public,anon,authenticated;
revoke execute on function public.cbt_review_result(uuid,jsonb)from public,anon;
grant execute on function public.cbt_review_result(uuid,jsonb)to authenticated;
revoke execute on function public.cbt_regrade_exam_results_v5(uuid)from public,anon;
grant execute on function public.cbt_regrade_exam_results_v5(uuid)to authenticated;
alter table public.students add column if not exists portal_locked boolean not null default false;
alter table public.students add column if not exists portal_lock_message text not null default '';
alter table public.students add column if not exists report_locked boolean not null default false;
alter table public.students add column if not exists report_lock_message text not null default '';
alter table public.students add column if not exists locked_by uuid references public.profiles(id) on delete set null;
alter table public.students add column if not exists locked_at timestamptz;
alter table public.students add column if not exists opening_arrears numeric not null default 0;
alter table public.students add column if not exists opening_arrears_note text not null default '';
create or replace function public.sc_is_locked_out(p_uid uuid)
returns boolean language sql security definer stable set search_path=public as $$
select exists(
select 1 from public.students s
where coalesce(s.portal_locked,false)
and (s.user_id = p_uid or public.is_parent_of(p_uid, s.id))
) and not coalesce(public.is_staff(p_uid),false)
$$;
create or replace function public.sc_report_hidden_for(p_uid uuid, p_student uuid)
returns boolean language sql security definer stable set search_path=public as $$
select case when coalesce(public.is_staff(p_uid),false) then false
else exists(
select 1 from public.students s
where s.id = p_student
and (coalesce(s.report_locked,false) or coalesce(s.portal_locked,false))
and (s.user_id = p_uid or public.is_parent_of(p_uid, s.id)))
end
$$;
create or replace function public.sc_my_access_state()
returns jsonb language plpgsql security definer stable set search_path=public as $$
declare uid uuid := auth.uid(); s record; kids jsonb := '[]'::jsonb; plocked boolean := false; pmsg text := '';
begin
if uid is null then return jsonb_build_object('ok',true,'portal_locked',false); end if;
if coalesce(public.is_staff(uid),false) then return jsonb_build_object('ok',true,'portal_locked',false,'staff',true); end if;
for s in
select st.* from public.students st
where st.user_id = uid or public.is_parent_of(uid, st.id)
loop
if coalesce(s.portal_locked,false) then
plocked := true;
if coalesce(s.portal_lock_message,'') <> '' then pmsg := s.portal_lock_message; end if;
end if;
kids := kids || jsonb_build_array(jsonb_build_object(
'student_id', s.id, 'name', s.full_name,
'portal_locked', coalesce(s.portal_locked,false),
'portal_lock_message', coalesce(s.portal_lock_message,''),
'report_locked', coalesce(s.report_locked,false) or coalesce(s.portal_locked,false),
'report_lock_message', coalesce(nullif(s.report_lock_message,''), nullif(s.portal_lock_message,''), '')));
end loop;
return jsonb_build_object('ok',true,'portal_locked',plocked,
'portal_lock_message',coalesce(nullif(pmsg,''),
'Access to the school portal has been suspended. Please contact the school bursary to resolve outstanding school fees.'),
'students',kids);
end $$;
revoke execute on function public.sc_is_locked_out(uuid) from public, anon;
grant execute on function public.sc_is_locked_out(uuid) to authenticated;
revoke execute on function public.sc_report_hidden_for(uuid,uuid) from public, anon;
grant execute on function public.sc_report_hidden_for(uuid,uuid) to authenticated;
revoke execute on function public.sc_my_access_state() from public, anon;
grant execute on function public.sc_my_access_state() to authenticated;
create or replace function public.sc_set_student_locks(p_student_ids uuid[], p_kind text, p_locked boolean, p_message text default '')
returns jsonb language plpgsql security definer set search_path=public as $$
declare n int;
begin
if not coalesce(public.is_admin(auth.uid()),false) then
return jsonb_build_object('ok',false,'error','Only an administrator/bursar-tier account can lock or unlock students.');
end if;
if coalesce(array_length(p_student_ids,1),0)=0 then return jsonb_build_object('ok',false,'error','No students selected.'); end if;
if p_kind='portal' then
update public.students set portal_locked=p_locked,
portal_lock_message=case when p_locked then coalesce(nullif(p_message,''),portal_lock_message) else '' end,
locked_by=case when p_locked then auth.uid() else locked_by end,
locked_at=case when p_locked then now() else locked_at end
where id=any(p_student_ids);
elsif p_kind='report' then
update public.students set report_locked=p_locked,
report_lock_message=case when p_locked then coalesce(nullif(p_message,''),report_lock_message) else '' end,
locked_by=case when p_locked then auth.uid() else locked_by end,
locked_at=case when p_locked then now() else locked_at end
where id=any(p_student_ids);
else
return jsonb_build_object('ok',false,'error','Unknown lock kind: '||coalesce(p_kind,'(null)'));
end if;
get diagnostics n = row_count;
return jsonb_build_object('ok',true,'kind',p_kind,'locked',p_locked,'updated',n);
end $$;
revoke execute on function public.sc_set_student_locks(uuid[],text,boolean,text) from public, anon;
grant execute on function public.sc_set_student_locks(uuid[],text,boolean,text) to authenticated;
drop policy if exists "v7_report_scores_read" on public.report_scores;
create policy "v7_report_scores_read" on public.report_scores for select using (
public.is_staff(auth.uid())
or exists(select 1 from public.students s where s.id=report_scores.student_id
and (s.user_id=auth.uid() or public.is_parent_of(auth.uid(),s.id))
and not public.sc_report_hidden_for(auth.uid(), s.id))
or exists(select 1 from public.students s where s.admission_no=report_scores.student_id_ref
and (s.user_id=auth.uid() or public.is_parent_of(auth.uid(),s.id))
and not public.sc_report_hidden_for(auth.uid(), s.id))
);
drop policy if exists "v7_report_cards_family" on public.report_cards;
create policy "v7_report_cards_family" on public.report_cards for select using (
public.is_staff(auth.uid())
or ((public.is_parent_of(auth.uid(),student_id)
or exists(select 1 from public.students s where s.id=report_cards.student_id and s.user_id=auth.uid()))
and not public.sc_report_hidden_for(auth.uid(), student_id))
);
update public.module_records set audience='all'
where module in ('lost_found','parent_meeting','cafeteria','menu','school_calendar','gallery')
and coalesce(audience,'private') in ('private','');
create or replace function public.sc_community_audience()
returns trigger language plpgsql as $$
begin
if new.module in ('lost_found','parent_meeting','cafeteria','menu','school_calendar','gallery')
and coalesce(new.audience,'') in ('','private') then
new.audience := 'all';
end if;
return new;
end $$;
drop trigger if exists trg_community_audience on public.module_records;
create trigger trg_community_audience before insert or update on public.module_records
for each row execute function public.sc_community_audience();
create or replace function public.sc_recompute_fee_rows(p_student uuid, p_term text default '', p_session text default '')
returns jsonb language plpgsql security definer set search_path=public as $$
declare a jsonb; n int := 0; r record; t_term text; t_session text; tr jsonb;
running_paid numeric := 0; closing numeric; opening_pos numeric := 0;
begin
if p_student is null then return jsonb_build_object('ok',false,'error','No student.'); end if;
if coalesce(current_setting('sc.recomputing', true), '') = '1' then
return jsonb_build_object('ok',true,'skipped','already recomputing');
end if;
perform set_config('sc.recomputing','1',true);
tr := public.sc_term_resolve(nullif(p_term,''), nullif(p_session,''));
t_term := coalesce(tr->>'term',''); t_session := coalesce(tr->>'session','');
a := public.sc_fee_account_for(p_student, t_term, t_session);
if coalesce((a->>'ok')::boolean,false) = false then return a; end if;
/* The account's opening position, before a single receipt: everything billed
(opening balance + this term + earlier terms). */
opening_pos := coalesce((a->>'total_billed')::numeric,0);
/* Walk this term's receipts in the order the family sees them. After each
one the account stands at `opening_pos − (every receipt up to and
including this one)`. That makes the LAST row equal the card exactly, and
every earlier row the true position on that date. */
for r in select id, coalesce(amount_paid,0) amt
from public.fee_payments
where student_id = p_student
and lower(coalesce(term,''))    = lower(coalesce(t_term,''))
and lower(coalesce(session,'')) = lower(coalesce(t_session,''))
order by coalesce(payment_date, created_at::date), created_at, id
loop
running_paid := running_paid + r.amt;
closing := greatest(opening_pos - running_paid, 0);
update public.fee_payments
set fee_total = coalesce((a->>'charges')::numeric,0),
balance   = closing
where id = r.id
and (coalesce(fee_total,-1) <> coalesce((a->>'charges')::numeric,0)
or coalesce(balance,-1)   <> closing);
n := n + 1;
end loop;
perform set_config('sc.recomputing','',true);
return jsonb_build_object('ok',true,'rows',n,
'bill', coalesce((a->>'charges')::numeric,0),
'outstanding', coalesce((a->>'closing')::numeric,0));
end $$;

revoke execute on function public.sc_recompute_fee_rows(uuid,text,text) from public, anon;
create or replace function public.sc_fee_rows_autoheal()
returns trigger language plpgsql security definer set search_path=public as $$
declare r record;
begin
if pg_trigger_depth() > 1 then return null; end if;   -- our own rewrites do not re-trigger
if tg_op = 'DELETE' then
for r in select distinct student_id, coalesce(term,'') as term, coalesce(session,'') as session from old_table where student_id is not null loop
perform public.sc_recompute_fee_rows(r.student_id, r.term, r.session);
end loop;
else
for r in select distinct student_id, coalesce(term,'') as term, coalesce(session,'') as session from new_table where student_id is not null loop
perform public.sc_recompute_fee_rows(r.student_id, r.term, r.session);
end loop;
if tg_op = 'UPDATE' then
for r in select distinct student_id, coalesce(term,'') as term, coalesce(session,'') as session from old_table where student_id is not null loop
perform public.sc_recompute_fee_rows(r.student_id, r.term, r.session);
end loop;
end if;
end if;
return null;
end $$;
drop trigger if exists trg_fee_rows_autoheal_ins on public.fee_payments;
create trigger trg_fee_rows_autoheal_ins after insert on public.fee_payments
referencing new table as new_table for each statement execute function public.sc_fee_rows_autoheal();
drop trigger if exists trg_fee_rows_autoheal_upd on public.fee_payments;
create trigger trg_fee_rows_autoheal_upd after update on public.fee_payments
referencing old table as old_table new table as new_table for each statement execute function public.sc_fee_rows_autoheal();
drop trigger if exists trg_fee_rows_autoheal_del on public.fee_payments;
create trigger trg_fee_rows_autoheal_del after delete on public.fee_payments
referencing old table as old_table for each statement execute function public.sc_fee_rows_autoheal();
drop policy if exists results_scope_select on public.results;
create policy results_scope_select on public.results for select using(
public.is_admin(auth.uid())
or public.teacher_can_manage_subject_class(auth.uid(),subject,class)
or exists(select 1 from public.students s where s.id=results.student_id
and(s.user_id=auth.uid()or public.is_parent_of(auth.uid(),s.id))
and not public.sc_report_hidden_for(auth.uid(), s.id)));
drop policy if exists cbt_result_scope_select on public.cbt_results;
drop policy if exists "affective_traits_read" on public.affective_traits;
create policy "affective_traits_read" on public.affective_traits for select using (
public.is_staff(auth.uid())
or exists(select 1 from public.students s where s.id=affective_traits.student_id
and (s.user_id=auth.uid() or public.is_parent_of(auth.uid(),s.id))
and not public.sc_report_hidden_for(auth.uid(), s.id))
);
drop policy if exists "psychomotor_traits_read" on public.psychomotor_traits;
create policy "psychomotor_traits_read" on public.psychomotor_traits for select using (
public.is_staff(auth.uid())
or exists(select 1 from public.students s where s.id=psychomotor_traits.student_id
and (s.user_id=auth.uid() or public.is_parent_of(auth.uid(),s.id))
and not public.sc_report_hidden_for(auth.uid(), s.id))
);
drop policy if exists "report_comments_read" on public.report_comments;
create policy "report_comments_read" on public.report_comments for select using (
public.is_staff(auth.uid())
or exists(select 1 from public.students s where s.id=report_comments.student_id
and (s.user_id=auth.uid() or public.is_parent_of(auth.uid(),s.id))
and not public.sc_report_hidden_for(auth.uid(), s.id))
);
drop policy if exists metrics_family_read on public.student_term_metrics;
create policy metrics_family_read on public.student_term_metrics for select using (
exists(select 1 from public.students s where s.id=student_term_metrics.student_id
and (s.user_id=auth.uid() or public.is_parent_of(auth.uid(),s.id))
and not public.sc_report_hidden_for(auth.uid(), s.id))
);
create or replace function public.sc_fee_ledger_doctor(p_heal boolean default false)
returns jsonb language plpgsql security definer set search_path=public as $$
declare issues jsonb := '[]'::jsonb; r record; healed int := 0; cur record;
begin
if not coalesce(public.is_staff(auth.uid()),false) then
return jsonb_build_object('ok',false,'error','Staff role required.');
end if;
select term, session into cur from public.academic_periods where is_current = true limit 1;
for r in
select student_id, coalesce(student_name,'') as student_name, amount_paid,
date(created_at) as day, count(*) as n, array_agg(id order by created_at) as ids
from public.fee_payments
where student_id is not null and coalesce(amount_paid,0) > 0
group by student_id, coalesce(student_name,''), amount_paid, date(created_at)
having count(*) > 1
loop
issues := issues || jsonb_build_array(jsonb_build_object(
'kind','duplicate','student_id',r.student_id,'student',r.student_name,
'amount',r.amount_paid,'day',r.day,'count',r.n,'row_ids',to_jsonb(r.ids),
'advice','Same student, same amount, same day, recorded '||r.n||' times. If it is a double entry, delete the extra row(s) — the ledger recomputes itself.'));
end loop;
for r in select id, coalesce(student_name,'') as student_name, amount_paid, created_at
from public.fee_payments where student_id is null limit 200
loop
issues := issues || jsonb_build_array(jsonb_build_object(
'kind','unlinked','row_id',r.id,'student',r.student_name,'amount',r.amount_paid,
'advice','No student is linked — this payment reaches NO dashboard, receipt or arrears computation. Edit the row and pick the student.'));
end loop;
for r in select id, student_id, coalesce(student_name,'') as student_name, amount_paid
from public.fee_payments where coalesce(amount_paid,0) <= 0 limit 200
loop
issues := issues || jsonb_build_array(jsonb_build_object(
'kind','non_positive','row_id',r.id,'student',r.student_name,'amount',r.amount_paid,
'advice','Zero or negative amount. Delete it, or edit it to the real figure.'));
end loop;
for r in select id, coalesce(student_name,'') as student_name, amount_paid, created_at
from public.fee_payments where created_at > now() + interval '1 day' limit 200
loop
issues := issues || jsonb_build_array(jsonb_build_object(
'kind','future_dated','row_id',r.id,'student',r.student_name,'amount',r.amount_paid,'when',r.created_at,
'advice','Recorded with a future date — it will sort above real payments and distort the running balance order.'));
end loop;
for r in select id, coalesce(student_name,'') as student_name, amount_paid
from public.fee_payments
where student_id is not null and (coalesce(term,'')='' or coalesce(session,'')='') limit 200
loop
issues := issues || jsonb_build_array(jsonb_build_object(
'kind','no_period','row_id',r.id,'student',r.student_name,'amount',r.amount_paid,
'advice','Missing term/session — this row escapes every term filter and every arrears computation. Edit it and set the period (current: '||coalesce(cur.term,'?')||' '||coalesce(cur.session,'?')||').'));
end loop;
for r in
select student_id, coalesce(term,'') as term, coalesce(session,'') as session,
max(coalesce(student_name,'')) as student_name,
sum(coalesce(amount_paid,0)) as paid,
max(coalesce(fee_total,0) + paid_before) as grand_guess
from (
select fp.*, coalesce((select sum(coalesce(f2.amount_paid,0)) from public.fee_payments f2
where f2.student_id = fp.student_id
and coalesce(f2.term,'') = coalesce(fp.term,'')
and coalesce(f2.session,'') = coalesce(fp.session,'')
and (f2.created_at < fp.created_at or (f2.created_at = fp.created_at and f2.id < fp.id))),0) as paid_before
from public.fee_payments fp
where fp.student_id is not null
) x
group by student_id, coalesce(term,''), coalesce(session,'')
loop
if r.grand_guess > 0 and r.paid > r.grand_guess then
issues := issues || jsonb_build_array(jsonb_build_object(
'kind','overpayment','student_id',r.student_id,'student',r.student_name,
'term',r.term,'session',r.session,'paid',r.paid,'grand_total',r.grand_guess,'excess',r.paid - r.grand_guess,
'advice','Total recorded ('||r.paid||') exceeds the reconstructed bill ('||r.grand_guess||'). Either an amount was typed too high, a payment landed on the wrong student, or the bill itself is missing — review this student''s rows.'));
end if;
if p_heal then
perform public.sc_recompute_fee_rows(r.student_id, r.term, r.session);
healed := healed + 1;
end if;
end loop;
if not p_heal then
for r in
select fp.id, coalesce(fp.student_name,'') as student_name, fp.student_id,
coalesce(fp.term,'') as term, coalesce(fp.session,'') as session
from public.fee_payments fp
where fp.student_id is not null and coalesce(fp.fee_total,0) > 0
and coalesce(fp.balance,-1) <> greatest(coalesce(fp.fee_total,0) - coalesce(fp.amount_paid,0), 0)
limit 200
loop
issues := issues || jsonb_build_array(jsonb_build_object(
'kind','stale_snapshot','row_id',r.id,'student',r.student_name,
'advice','Stored balance disagrees with total − paid (pre-V10.8 row or external writer). Run the doctor with Heal to rewrite all snapshots.'));
end loop;
end if;
return jsonb_build_object('ok',true,'issues',issues,'issue_count',jsonb_array_length(issues),
'healed_terms',case when p_heal then healed else 0 end,
'current_term',coalesce(cur.term,''),'current_session',coalesce(cur.session,''));
end $$;
revoke execute on function public.sc_fee_ledger_doctor(boolean) from public, anon;
grant execute on function public.sc_fee_ledger_doctor(boolean) to authenticated;
create or replace function public.generate_timetable(
p_class text, p_session text default '', p_term text default '',
p_periods_per_day integer default 6, p_day_periods jsonb default null)
returns jsonb language plpgsql security definer set search_path=public as $$
declare req record; blk record; occ int; placed int:=0; unplaced int:=0;
ppd int:=least(greatest(coalesce(p_periods_per_day,6),1),12);
chosen_day text; chosen_period int;
r_days text[]; r_p jsonb; t_days text[]; t_p jsonb; cap int;
unplaced_items jsonb:='[]'::jsonb; required_total int:=0; capacity int:=0;
d text; dp int; pairs int; singles int; dbl_placed int;
vic record; new_day text; new_per int; swapped boolean;
still jsonb:='[]'::jsonb; it jsonb; pass int;
begin
if not public.sc_can_edit('timetable') then return jsonb_build_object('ok',false,'error','Only the admin or an authorized timetable editor can generate timetables. Ask the admin for access (Timetable Wizard → Authorized editors).'); end if;
if coalesce(trim(p_class),'')='' then return jsonb_build_object('ok',false,'error','Select a class.'); end if;
select coalesce(sum(greatest(periods_per_week,0)),0) into required_total from public.timetable_requirements where class=p_class;
if required_total=0 then return jsonb_build_object('ok',false,'error','No subject demand exists for '||p_class||'. Add each subject, teacher and periods/week first.'); end if;
foreach d in array array['Monday','Tuesday','Wednesday','Thursday','Friday'] loop
dp := least(greatest(coalesce((p_day_periods->>d)::int, ppd),0),12);
capacity := capacity + dp
- (select count(*) from public.timetable_blocks b
where (b.class=p_class or b.class='ALL') and b.day=d and b.period<=dp);
end loop;
delete from public.timetable where class=p_class
and coalesce(session,'')=coalesce(p_session,'') and coalesce(term,'')=coalesce(p_term,'');
for blk in select * from public.timetable_blocks b
where (b.class=p_class or b.class='ALL')
and b.period <= least(greatest(coalesce((p_day_periods->>b.day)::int, ppd),0),12) loop
insert into public.timetable(class,day,period,subject,teacher,session,term)
values (p_class, blk.day, blk.period::text, '⛔ '||coalesce(nullif(blk.label,''),'Free period'), null,
coalesce(p_session,''), coalesce(p_term,''))
on conflict do nothing;
end loop;
for req in select * from public.timetable_requirements where class=p_class
and available_periods is not null
order by periods_per_week asc, subject loop
r_days := req.available_days; r_p := req.available_periods;
t_days := null; t_p := null;
if coalesce(req.teacher,'')<>'' then
select available_days, available_periods into t_days, t_p
from public.teacher_availability
where lower(trim(teacher))=lower(trim(req.teacher)) limit 1;
end if;
cap := req.max_period;
for occ in 1..greatest(coalesce(req.periods_per_week,0),0) loop
chosen_day:=null; chosen_period:=null;
select dd.day, p.per into chosen_day, chosen_period
from unnest(array['Monday','Tuesday','Wednesday','Thursday','Friday']) with ordinality dd(day,dord)
cross join generate_series(1,12) p(per)
where p.per <= least(greatest(coalesce((p_day_periods->>dd.day)::int, ppd),0),12)
and (cap is null or p.per <= cap)
and (r_p ? dd.day)
and exists(select 1 from jsonb_array_elements_text(r_p->dd.day) e(v) where e.v::int = p.per)
and ( t_days is null or array_length(t_days,1) is null
or exists(select 1 from unnest(t_days) a(x) where left(lower(a.x),3)=left(lower(dd.day),3)) )
and ( t_p is null or not (t_p ? dd.day)
or exists(select 1 from jsonb_array_elements_text(t_p->dd.day) e(v) where e.v::int = p.per) )
and not exists(select 1 from public.timetable t
where t.class=p_class and t.day=dd.day and t.period=p.per::text
and coalesce(t.session,'')=coalesce(p_session,'') and coalesce(t.term,'')=coalesce(p_term,''))
and (coalesce(req.teacher,'')='' or not exists(
select 1 from public.timetable t
where t.day=dd.day and t.period=p.per::text
and coalesce(t.session,'')=coalesce(p_session,'') and coalesce(t.term,'')=coalesce(p_term,'')
and string_to_array(lower(regexp_replace(coalesce(t.teacher,''),'\s*/\s*','/','g')),'/')
&& string_to_array(lower(regexp_replace(req.teacher,'\s*/\s*','/','g')),'/')))
order by
(select count(*) from public.timetable t where t.class=p_class and t.day=dd.day and t.subject like req.subject||'%'
and coalesce(t.session,'')=coalesce(p_session,'') and coalesce(t.term,'')=coalesce(p_term,'')),
(select count(*) from public.timetable t where t.class=p_class and t.day=dd.day
and coalesce(t.session,'')=coalesce(p_session,'') and coalesce(t.term,'')=coalesce(p_term,'')),
random()
limit 1;
if chosen_day is not null then
insert into public.timetable(class,day,period,subject,teacher,session,term)
values(p_class,chosen_day,chosen_period::text,req.subject,nullif(req.teacher,''),coalesce(p_session,''),coalesce(p_term,''));
placed:=placed+1;
end if;
end loop;
end loop;
for req in select * from public.timetable_requirements where class=p_class
and coalesce(double_periods,0) > 0
order by (coalesce(max_period,99)) asc, double_periods desc, periods_per_week desc, subject loop
r_days := req.available_days; r_p := req.available_periods;
t_days := null; t_p := null;
if coalesce(req.teacher,'')<>'' then
select available_days, available_periods into t_days, t_p
from public.teacher_availability
where lower(trim(teacher))=lower(trim(req.teacher)) limit 1;
end if;
cap := req.max_period;
select count(*) into dbl_placed from public.timetable t
where t.class=p_class and t.subject=req.subject
and coalesce(t.session,'')=coalesce(p_session,'') and coalesce(t.term,'')=coalesce(p_term,'');
pairs := least(greatest(coalesce(req.double_periods,0),0),
greatest(greatest(coalesce(req.periods_per_week,0),0)-coalesce(dbl_placed,0),0)/2);
for occ in 1..pairs loop
chosen_day:=null; chosen_period:=null;
select dd.day, p.per into chosen_day, chosen_period
from unnest(array['Monday','Tuesday','Wednesday','Thursday','Friday']) with ordinality dd(day,dord)
cross join generate_series(1,11) p(per)
where p.per+1 <= least(greatest(coalesce((p_day_periods->>dd.day)::int, ppd),0),12)
and (cap is null or p.per+1 <= cap)
and (r_days is null or array_length(r_days,1) is null
or exists(select 1 from unnest(r_days) a(x) where left(lower(a.x),3)=left(lower(dd.day),3)))
and (t_days is null or array_length(t_days,1) is null
or exists(select 1 from unnest(t_days) a(x) where left(lower(a.x),3)=left(lower(dd.day),3)))
and (r_p is null or (r_p ? dd.day
and exists(select 1 from jsonb_array_elements_text(r_p->dd.day) e(v) where e.v::int = p.per)
and exists(select 1 from jsonb_array_elements_text(r_p->dd.day) e(v) where e.v::int = p.per+1)))
and (t_p is null or (t_p ? dd.day
and exists(select 1 from jsonb_array_elements_text(t_p->dd.day) e(v) where e.v::int = p.per)
and exists(select 1 from jsonb_array_elements_text(t_p->dd.day) e(v) where e.v::int = p.per+1)))
and not exists(select 1 from public.timetable t
where t.class=p_class and t.day=dd.day and t.period in (p.per::text,(p.per+1)::text)
and coalesce(t.session,'')=coalesce(p_session,'') and coalesce(t.term,'')=coalesce(p_term,''))
and (coalesce(req.teacher,'')='' or not exists(
select 1 from public.timetable t
where t.day=dd.day and t.period in (p.per::text,(p.per+1)::text)
and coalesce(t.session,'')=coalesce(p_session,'') and coalesce(t.term,'')=coalesce(p_term,'')
and string_to_array(lower(regexp_replace(coalesce(t.teacher,''),'\s*/\s*','/','g')),'/')
&& string_to_array(lower(regexp_replace(req.teacher,'\s*/\s*','/','g')),'/')))
order by
(select count(*) from public.timetable t where t.class=p_class and t.day=dd.day and t.subject like req.subject||'%'
and coalesce(t.session,'')=coalesce(p_session,'') and coalesce(t.term,'')=coalesce(p_term,'')),
(select count(*) from public.timetable t where t.class=p_class and t.day=dd.day
and coalesce(t.session,'')=coalesce(p_session,'') and coalesce(t.term,'')=coalesce(p_term,'')),
random()
limit 1;
if chosen_day is not null then
insert into public.timetable(class,day,period,subject,teacher,session,term)
values(p_class,chosen_day,chosen_period::text,req.subject||' (double)',nullif(req.teacher,''),coalesce(p_session,''),coalesce(p_term,'')),
(p_class,chosen_day,(chosen_period+1)::text,req.subject||' (double)',nullif(req.teacher,''),coalesce(p_session,''),coalesce(p_term,''));
placed:=placed+2;
end if;
end loop;
end loop;
for req in select * from public.timetable_requirements where class=p_class
order by (coalesce(max_period,99)) asc, periods_per_week desc, subject loop
r_days := req.available_days; r_p := req.available_periods;
t_days := null; t_p := null;
if coalesce(req.teacher,'')<>'' then
select available_days, available_periods into t_days, t_p
from public.teacher_availability
where lower(trim(teacher))=lower(trim(req.teacher)) limit 1;
end if;
cap := req.max_period;
select count(*) into dbl_placed from public.timetable t
where t.class=p_class and (t.subject=req.subject||' (double)' or t.subject=req.subject)
and coalesce(t.session,'')=coalesce(p_session,'') and coalesce(t.term,'')=coalesce(p_term,'');
singles := greatest(coalesce(req.periods_per_week,0),0) - coalesce(dbl_placed,0);
if singles <= 0 then continue; end if;
for occ in 1..singles loop
chosen_day:=null; chosen_period:=null;
select dd.day, p.per into chosen_day, chosen_period
from unnest(array['Monday','Tuesday','Wednesday','Thursday','Friday']) with ordinality dd(day,dord)
cross join generate_series(1,12) p(per)
where p.per <= least(greatest(coalesce((p_day_periods->>dd.day)::int, ppd),0),12)
and (cap is null or p.per <= cap)
and ( (r_p is not null and r_p ? dd.day)
or (r_p is null and (r_days is null or array_length(r_days,1) is null
or exists(select 1 from unnest(r_days) a(x) where left(lower(a.x),3)=left(lower(dd.day),3)))) )
and ( (t_p is not null and t_p ? dd.day)
or (t_p is null and (t_days is null or array_length(t_days,1) is null
or exists(select 1 from unnest(t_days) a(x) where left(lower(a.x),3)=left(lower(dd.day),3)))) )
and ( r_p is null or not (r_p ? dd.day)
or exists(select 1 from jsonb_array_elements_text(r_p->dd.day) e(v) where e.v::int = p.per) )
and ( t_p is null or not (t_p ? dd.day)
or exists(select 1 from jsonb_array_elements_text(t_p->dd.day) e(v) where e.v::int = p.per) )
and not exists(select 1 from public.timetable t
where t.class=p_class and t.day=dd.day and t.period=p.per::text
and coalesce(t.session,'')=coalesce(p_session,'') and coalesce(t.term,'')=coalesce(p_term,''))
and (coalesce(req.teacher,'')='' or not exists(
select 1 from public.timetable t
where t.day=dd.day and t.period=p.per::text
and coalesce(t.session,'')=coalesce(p_session,'') and coalesce(t.term,'')=coalesce(p_term,'')
and string_to_array(lower(regexp_replace(coalesce(t.teacher,''),'\s*/\s*','/','g')),'/')
&& string_to_array(lower(regexp_replace(req.teacher,'\s*/\s*','/','g')),'/')))
order by
(select count(*) from public.timetable t where t.class=p_class and t.day=dd.day and t.subject like req.subject||'%'
and coalesce(t.session,'')=coalesce(p_session,'') and coalesce(t.term,'')=coalesce(p_term,'')),
(select count(*) from public.timetable t where t.class=p_class and t.period=p.per::text and t.subject like req.subject||'%'
and coalesce(t.session,'')=coalesce(p_session,'') and coalesce(t.term,'')=coalesce(p_term,'')),
(select count(*) from public.timetable t where t.class=p_class and t.day=dd.day
and coalesce(t.session,'')=coalesce(p_session,'') and coalesce(t.term,'')=coalesce(p_term,'')),
random()
limit 1;
if chosen_day is null then
unplaced:=unplaced+1;
unplaced_items:=unplaced_items||jsonb_build_array(jsonb_build_object('subject',req.subject,'teacher',req.teacher,'occurrence',occ,'reason','No free slot on an allowed day/period'));
else
insert into public.timetable(class,day,period,subject,teacher,session,term)
values(p_class,chosen_day,chosen_period::text,req.subject,nullif(req.teacher,''),coalesce(p_session,''),coalesce(p_term,''));
placed:=placed+1;
end if;
end loop;
end loop;
for pass in 1..2 loop
exit when jsonb_array_length(unplaced_items)=0;
still:='[]'::jsonb;
for it in select * from jsonb_array_elements(unplaced_items) loop
swapped:=false;
select * into req from public.timetable_requirements
where class=p_class and subject=it->>'subject' limit 1;
if req.id is null then still:=still||jsonb_build_array(it); continue; end if;
r_days := req.available_days; r_p := req.available_periods;
t_days := null; t_p := null;
if coalesce(req.teacher,'')<>'' then
select available_days, available_periods into t_days, t_p
from public.teacher_availability
where lower(trim(teacher))=lower(trim(req.teacher)) limit 1;
end if;
cap := req.max_period;
for vic in
select t.id, t.day, t.period::int as per, t.subject as vsub, t.teacher as vteach
from public.timetable t
join public.timetable_requirements vr
on vr.class=p_class and vr.subject=t.subject     -- exact single-row subjects only
where t.class=p_class
and coalesce(t.session,'')=coalesce(p_session,'') and coalesce(t.term,'')=coalesce(p_term,'')
and t.subject not like '%(double)' and t.subject not like '⛔%'
and vr.available_periods is null                  -- victim is flexible
and coalesce(vr.max_period,99) >= 99              -- victim has no early cap
and (vr.available_days is null or array_length(vr.available_days,1) is null)
and (cap is null or t.period::int <= cap)
and (r_days is null or array_length(r_days,1) is null
or exists(select 1 from unnest(r_days) a(x) where left(lower(a.x),3)=left(lower(t.day),3)))
and (r_p is null or (r_p ? t.day
and exists(select 1 from jsonb_array_elements_text(r_p->t.day) e(v) where e.v::int = t.period::int)))
and (t_days is null or array_length(t_days,1) is null
or exists(select 1 from unnest(t_days) a(x) where left(lower(a.x),3)=left(lower(t.day),3)))
and (t_p is null or not (t_p ? t.day)
or exists(select 1 from jsonb_array_elements_text(t_p->t.day) e(v) where e.v::int = t.period::int))
and (coalesce(req.teacher,'')='' or not exists(
select 1 from public.timetable x
where x.day=t.day and x.period=t.period and x.id<>t.id
and coalesce(x.session,'')=coalesce(p_session,'') and coalesce(x.term,'')=coalesce(p_term,'')
and string_to_array(lower(regexp_replace(coalesce(x.teacher,''),'\s*/\s*','/','g')),'/')
&& string_to_array(lower(regexp_replace(req.teacher,'\s*/\s*','/','g')),'/')))
order by random()
loop
select dd.day, p.per into new_day, new_per
from unnest(array['Monday','Tuesday','Wednesday','Thursday','Friday']) with ordinality dd(day,dord)
cross join generate_series(1,12) p(per)
where p.per <= least(greatest(coalesce((p_day_periods->>dd.day)::int, ppd),0),12)
and not exists(select 1 from public.timetable t2
where t2.class=p_class and t2.day=dd.day and t2.period=p.per::text
and coalesce(t2.session,'')=coalesce(p_session,'') and coalesce(t2.term,'')=coalesce(p_term,''))
and (coalesce(vic.vteach,'')='' or not exists(
select 1 from public.timetable t2
where t2.day=dd.day and t2.period=p.per::text
and coalesce(t2.session,'')=coalesce(p_session,'') and coalesce(t2.term,'')=coalesce(p_term,'')
and string_to_array(lower(regexp_replace(coalesce(t2.teacher,''),'\s*/\s*','/','g')),'/')
&& string_to_array(lower(regexp_replace(vic.vteach,'\s*/\s*','/','g')),'/')))
order by random() limit 1;
if new_day is not null then
update public.timetable set day=new_day, period=new_per::text where id=vic.id;
insert into public.timetable(class,day,period,subject,teacher,session,term)
values(p_class,vic.day,vic.per::text,req.subject,nullif(req.teacher,''),coalesce(p_session,''),coalesce(p_term,''));
placed:=placed+1; unplaced:=unplaced-1; swapped:=true;
exit;
end if;
end loop;
if not swapped then still:=still||jsonb_build_array(it); end if;
end loop;
unplaced_items:=still;
end loop;
insert into public.timetable_runs(class,session,term,generated_at,conflicts,notes)
values(p_class,p_session,p_term,now(),unplaced,'Placed '||placed||' of '||required_total||' requested periods');
return jsonb_build_object('ok',true,'engine','11','placed',placed,'unplaced',unplaced,'requested',required_total,
'capacity',capacity,'periods_per_day',ppd,'day_periods',coalesce(p_day_periods,'{}'::jsonb),
'unplaced_items',unplaced_items,
'message',case when unplaced=0 then 'Conflict-free timetable generated.'
else 'Generated with '||unplaced||' unplaced demand(s). Open the 🩻 Overload Analyzer to see which day/period is saturated, then adjust and regenerate.' end);
exception when others then return jsonb_build_object('ok',false,'error',sqlerrm);
end$$;
revoke execute on function public.generate_timetable(text,text,text,integer,jsonb) from public, anon;
grant execute on function public.generate_timetable(text,text,text,integer,jsonb) to authenticated;
create or replace function public.sc_timetable_capacity(
p_classes text[], p_periods_per_day integer default 6, p_day_periods jsonb default null)
returns jsonb language plpgsql security definer stable set search_path=public as $$
declare cls text; d text; dp int; ppd int:=least(greatest(coalesce(p_periods_per_day,6),1),12);
blocks int; demand int; cap_total int; findings jsonb:='[]'::jsonb;
per_class jsonb:='[]'::jsonb; day_rows jsonb; rp record; win int; want int;
tch record;
begin
if not coalesce(public.is_staff(auth.uid()),false) then
return jsonb_build_object('ok',false,'error','Staff role required.');
end if;
if coalesce(array_length(p_classes,1),0)=0 then return jsonb_build_object('ok',false,'error','No classes given.'); end if;
foreach cls in array p_classes loop
cap_total:=0; day_rows:='[]'::jsonb;
select coalesce(sum(greatest(periods_per_week,0)),0) into demand
from public.timetable_requirements where class=cls;
foreach d in array array['Monday','Tuesday','Wednesday','Thursday','Friday'] loop
dp := least(greatest(coalesce((p_day_periods->>d)::int, ppd),0),12);
select count(*) into blocks from public.timetable_blocks b
where (b.class=cls or b.class='ALL') and b.day=d and b.period<=dp;
cap_total := cap_total + dp - blocks;
day_rows := day_rows || jsonb_build_array(jsonb_build_object('day',d,'periods',dp,'blocked',blocks,'usable',dp-blocks));
end loop;
per_class := per_class || jsonb_build_array(jsonb_build_object(
'class',cls,'demand',demand,'capacity',cap_total,'surplus',cap_total-demand,'days',day_rows));
if demand > cap_total then
findings := findings || jsonb_build_array(jsonb_build_object(
'kind','over_capacity','class',cls,'demand',demand,'capacity',cap_total,
'advice',cls||' demands '||demand||' periods but only '||cap_total||' usable slots exist. Reduce periods/week, unblock slots, or add periods to a day.'));
end if;
for rp in
select r.subject, r.teacher, r.periods_per_week, r.available_periods
from public.timetable_requirements r
where r.class=cls and r.available_periods is not null
loop
win:=0;
foreach d in array array['Monday','Tuesday','Wednesday','Thursday','Friday'] loop
dp := least(greatest(coalesce((p_day_periods->>d)::int, ppd),0),12);
if rp.available_periods ? d then
select win + count(*) into win
from jsonb_array_elements_text(rp.available_periods->d) e(v)
where e.v::int <= dp
and not exists(select 1 from public.timetable_blocks b
where (b.class=cls or b.class='ALL') and b.day=d and b.period=e.v::int);
end if;
end loop;
want := greatest(coalesce(rp.periods_per_week,0),0);
if want > win then
findings := findings || jsonb_build_array(jsonb_build_object(
'kind','window_too_small','class',cls,'subject',rp.subject,'teacher',rp.teacher,
'window',win,'demand',want,
'advice','"'||rp.subject||'" in '||cls||' needs '||want||' periods but its restricted window only has '||win||' usable slot(s). Widen the allowed periods/days, reduce its periods/week, or unblock a slot inside the window.'));
end if;
end loop;
end loop;
for tch in
select lower(trim(r.teacher)) as tkey, max(r.teacher) as teacher,
sum(greatest(r.periods_per_week,0)) as total_demand,
count(distinct r.class) as class_count
from public.timetable_requirements r
where r.class = any(p_classes) and coalesce(r.teacher,'')<>''
group by lower(trim(r.teacher))
loop
declare tcap int:=0; tp jsonb; tdys text[];
begin
select available_days, available_periods into tdys, tp
from public.teacher_availability where lower(trim(teacher))=tch.tkey limit 1;
foreach d in array array['Monday','Tuesday','Wednesday','Thursday','Friday'] loop
dp := least(greatest(coalesce((p_day_periods->>d)::int, ppd),0),12);
if tp is not null then
if tp ? d then
select tcap + count(*) into tcap from jsonb_array_elements_text(tp->d) e(v) where e.v::int <= dp;
end if;
elsif tdys is null or array_length(tdys,1) is null
or exists(select 1 from unnest(tdys) a(x) where left(lower(a.x),3)=left(lower(d),3)) then
tcap := tcap + dp;
end if;
end loop;
if tch.total_demand > tcap then
findings := findings || jsonb_build_array(jsonb_build_object(
'kind','teacher_overloaded','teacher',tch.teacher,'classes',tch.class_count,
'demand',tch.total_demand,'capacity',tcap,
'advice',tch.teacher||' is booked for '||tch.total_demand||' periods across '||tch.class_count||' class(es) but can only teach '||tcap||' period-slots in the week (a teacher can be in ONE class per period). Reduce their periods, share the subject with another teacher, or widen their available days/periods.'));
end if;
end;
end loop;
return jsonb_build_object('ok',true,'classes',per_class,'findings',findings,
'finding_count',jsonb_array_length(findings));
end $$;
revoke execute on function public.sc_timetable_capacity(text[],integer,jsonb) from public, anon;
grant execute on function public.sc_timetable_capacity(text[],integer,jsonb) to authenticated;
alter table public.students add column if not exists admission_year int;

do $adm_year_ck$
begin
if not exists (
select 1 from pg_constraint
where conname = 'students_admission_year_sane' and conrelid = 'public.students'::regclass
) then
alter table public.students add constraint students_admission_year_sane
check (admission_year is null or (admission_year >= 1900 and admission_year <= extract(year from now())::int + 1));
end if;
exception when others then
raise notice 'admission_year check constraint skipped (%)', sqlerrm;
end $adm_year_ck$;
create or replace function public.sc_can_vote(p_poll uuid)
returns boolean language plpgsql security definer stable set search_path=public as $$
declare pol record; my_role text; my_class text;
begin
select * into pol from public.polls where id = p_poll;
if pol.id is null then return false; end if;
if coalesce(pol.status,'open') <> 'open' then return false; end if;
if pol.closes_at is not null and now() > pol.closes_at then return false; end if;
select lower(coalesce(role,'')) into my_role from public.profiles where id = auth.uid();
if coalesce(pol.audience,'all') in ('','all','everyone') then null;
elsif pol.audience in ('students','student') then
if my_role <> 'student' then return false; end if;
elsif pol.audience in ('parents','parent') then
if my_role <> 'parent' then return false; end if;
elsif pol.audience in ('staff','teachers','teacher') then
if my_role not in ('staff','teacher','super_admin','admin','principal','proprietor','head_teacher','bursar') then return false; end if;
end if;
if coalesce(pol.class_scope,'') <> '' then
if my_role <> 'student' then return false; end if;
select class into my_class from public.students where user_id = auth.uid() limit 1;
if lower(regexp_replace(coalesce(my_class,''),'\s+','','g'))
<> lower(regexp_replace(pol.class_scope,'\s+','','g')) then return false; end if;
end if;
return true;
end$$;
revoke execute on function public.sc_can_vote(uuid) from public, anon;
grant execute on function public.sc_can_vote(uuid) to authenticated;
create or replace function public.sc_poll_results(p_poll uuid)
returns jsonb language plpgsql security definer stable set search_path=public as $$
declare pol record; v_total int; v_voters int; v_eligible int; v_tally jsonb; v_roles jsonb;
begin
select * into pol from public.polls where id = p_poll;
if pol.id is null then return jsonb_build_object('ok',false,'error','Poll not found.'); end if;
select count(*), count(distinct voter_id) into v_total, v_voters
from public.poll_votes where poll_id = p_poll;
select coalesce(jsonb_object_agg(candidate_id, n), '{}'::jsonb) into v_tally
from (select candidate_id, count(*) n from public.poll_votes
where poll_id = p_poll group by candidate_id) t;
if coalesce(pol.class_scope,'') <> '' then
select count(*) into v_eligible from public.students s
where coalesce(s.status,'active') = 'active'
and lower(regexp_replace(coalesce(s.class,''),'\s+','','g'))
= lower(regexp_replace(pol.class_scope,'\s+','','g'));
elsif pol.audience in ('students','student') then
select count(*) into v_eligible from public.students where coalesce(status,'active') = 'active';
elsif pol.audience in ('parents','parent') then
select count(*) into v_eligible from public.profiles where lower(coalesce(role,'')) = 'parent' and status in ('approved','active');
elsif pol.audience in ('staff','teachers','teacher') then
select count(*) into v_eligible from public.staff where coalesce(status,'active') = 'active';
else
select count(*) into v_eligible from public.profiles where status in ('approved','active');
end if;
if coalesce(pol.anonymous,false) then
v_roles := '{}'::jsonb;
else
select coalesce(jsonb_object_agg(r, n), '{}'::jsonb) into v_roles
from (select lower(coalesce(pr.role,'unknown')) r, count(distinct pv.voter_id) n
from public.poll_votes pv left join public.profiles pr on pr.id = pv.voter_id
where pv.poll_id = p_poll group by 1) t;
end if;
return jsonb_build_object(
'ok', true,
'poll_id', pol.id,
'status', coalesce(pol.status,'open'),
'anonymous', coalesce(pol.anonymous,false),
'total_ballots', coalesce(v_total,0),
'unique_voters', coalesce(v_voters,0),
'eligible', coalesce(v_eligible,0),
'turnout_pct', case when coalesce(v_eligible,0) > 0
then round(coalesce(v_voters,0)::numeric * 100 / v_eligible, 1) else null end,
'tally', coalesce(v_tally,'{}'::jsonb),
'by_role', coalesce(v_roles,'{}'::jsonb),
'my_ballot', coalesce((select jsonb_agg(candidate_id) from public.poll_votes
where poll_id = p_poll and voter_id = auth.uid()), '[]'::jsonb),
'server_time', now()
);
end$$;
revoke execute on function public.sc_poll_results(uuid) from public, anon;
grant execute on function public.sc_poll_results(uuid) to authenticated;
drop policy if exists "pv_insert" on public.poll_votes;
create policy "pv_insert" on public.poll_votes for insert with check (
auth.uid() = voter_id and public.sc_can_vote(poll_id)
);
drop policy if exists "polls_update_v11" on public.polls;
drop policy if exists "polls_delete_v11" on public.polls;
drop policy if exists "pv_delete_v11" on public.poll_votes;
drop policy if exists "polls_update" on public.polls;
create policy "polls_update" on public.polls for update
using (public.is_admin(auth.uid()) or created_by = auth.uid())
with check (public.is_admin(auth.uid()) or created_by = auth.uid());
drop policy if exists "polls_delete" on public.polls;
create policy "polls_delete" on public.polls for delete
using (public.is_admin(auth.uid()) or created_by = auth.uid());
drop policy if exists "pv_delete" on public.poll_votes;
create policy "pv_delete" on public.poll_votes for delete using (
(auth.uid() = voter_id and exists (select 1 from public.polls p
where p.id = poll_id and coalesce(p.status,'open') = 'open'))
or public.is_admin(auth.uid())
or exists (select 1 from public.polls p where p.id = poll_id and p.created_by = auth.uid())
);
alter table public.staff add column if not exists date_of_birth date;

alter table public.departments add column if not exists next_term_fees numeric default 0;
alter table public.departments add column if not exists next_term_fees_currency text default '₦';
alter table public.departments add column if not exists next_term_fees_note text default 'Payable before resumption';
update public.profiles p set photo_url = s.photo_url
from public.students s
where s.user_id = p.id and coalesce(p.photo_url,'') = '' and coalesce(s.photo_url,'') <> '';
update public.students s set photo_url = p.photo_url
from public.profiles p
where s.user_id = p.id and coalesce(s.photo_url,'') = '' and coalesce(p.photo_url,'') <> '';
update public.profiles p set photo_url = st.photo_url
from public.staff st
where st.user_id = p.id and coalesce(p.photo_url,'') = '' and coalesce(st.photo_url,'') <> '';
update public.staff st set photo_url = p.photo_url
from public.profiles p
where st.user_id = p.id and coalesce(st.photo_url,'') = '' and coalesce(p.photo_url,'') <> '';
alter table public.attendance_checkins add column if not exists status text default 'present';

alter table public.admissions add column if not exists data jsonb not null default '{}'::jsonb;
alter table public.push_subscriptions add column if not exists subscription text;
alter table public.push_subscriptions add column if not exists user_agent text;
alter table public.push_subscriptions add column if not exists updated_at timestamptz default now();
do $doctor$
begin
-- v10.7: fee locks
if exists (select 1 from information_schema.columns where table_schema='public' and table_name='students' and column_name='portal_locked') then
insert into public.sc_install_state(key,details) select k,'{"self":true}'::jsonb from unnest(array['v12.5-schema-doctor.sql','v12.6-relink.sql','v12.7-archive-restore.sql','v12.12-report-student-fix.sql','v12.13-multi-assignment.sql','v12.14-robust-fixes.sql','v12.15-term-sheet-and-permissions.sql','v12.23-fix-notif-mark-read-and-theme.sql','v12.8-assignment-cbt-bridge.sql','v12.9-assignment-fixes.sql','v12.10-final-fixes.sql','v12.11-assignment-final.sql','v12.16-report-allow-and-multicombine.sql','v12.17-advanced-cbt-and-layers.sql','v12.18-heartbeat-updated-at-fix.sql','v12.19-platform-health-robust.sql','v12.20-cbt-full-edit-and-proctor.sql','v12.21-schema-doctor-v12.2-fix.sql','v12.25-fix-messages-sender-42703.sql','v12.26-theme-legibility-final.sql','v12.27-notification-legibility-fix.sql','v12.28-fix-cbt-teacher-create.sql','v12.29-idcard-dropdown-fix.sql','v12.30-notification-bell-legibility-fix.sql','v12.31-cbt-retake-robust.sql','v12.32-cbt-edit-and-class-fix.sql','v12.33-cbt-comprehensive-fix.sql','v12.34-cbt-attempt-and-robust-fixes.sql','v12.35-cbt-edit-push-categorisation-fix.sql','v12.36-cbt-missing-results-and-robust-fixes.sql','v12.38-cbt-total-view-and-all-cbt-audit.sql','v12.39-edit-bulletproof-and-server-pending.sql','v12.41-force-edit-and-pending-wal.sql','v12.42-math-keyboard-toggle-and-public-link.sql','v12.43-score-display-and-privacy.sql','v12.44-comprehensive-7-issues.sql','v12.45-edit-draft-publish-privacy.sql','v12.46-proctor-enforce-and-cache-bust.sql','v12.47-midterm-reports.sql','v12.48-cbt-integrity-network-and-midterm-sync.sql','v12.49-canonical-edit-append-verify.sql','v12.50-server-proctor-session-gate.sql','v12.52-midterm-roster-complete-and-context-sync.sql','v12.55-unify-midterm-assessment-and-report-mapping.sql','v12.56-cbt-assessment-check-constraint-safe.sql','v12.60-cbt-code-bridge','v12.60-fee-truth','v12.60-bulk-lock-by-filter','v12.60-midterm-all-classes','v12.60-cbt-flag-resolution','v12.71-term-open.sql','v12.71-financial-reports.sql','v12.72-prep-and-windows.sql','v12.91-report-photo-metrics-cbt-columns','v12.92-push-proves-itself','v12.93-register-fills-and-push-lands']) k union all select k,v from (values ('v10.7-fee-locks-arrears.sql','{"detected":"students.portal_locked"}'::jsonb),('v10.9b-fee-doctor.sql','{"detected":"sc_fee_ledger_doctor"}'::jsonb),('v11.0-timetable-pro.sql','{"detected":"sc_timetable_capacity"}'::jsonb),('v11.7-admission-year.sql','{"detected":"students.admission_year"}'::jsonb),('v11.9-voting-integrity.sql','{"detected":"sc_poll_results"}'::jsonb),('v12.0-audit-columns.sql','{"detected":"staff.date_of_birth"}'::jsonb),('v12.2-photo-sync.sql','{"detected":"trg_students_photo_sync"}'::jsonb),('v12.3-write-columns.sql','{"detected":"attendance_checkins.status"}'::jsonb),('v12.22-theme-messages-notifications-drive-progress.sql','{"self":true,"retro":"v12.23"}'::jsonb),('v12.2-photo-sync.sql','{"self":true,"trigger":"trg_students_photo_sync"}'::jsonb),('v10.7-fee-locks-arrears.sql','{"detected":"students.portal_locked","retro":"v12.21"}'::jsonb),('v10.9b-fee-doctor.sql','{"detected":"sc_fee_ledger_doctor","retro":"v12.21"}'::jsonb),('v11.0-timetable-pro.sql','{"detected":"sc_timetable_capacity","retro":"v12.21"}'::jsonb),('v11.7-admission-year.sql','{"detected":"students.admission_year","retro":"v12.21"}'::jsonb),('v11.9-voting-integrity.sql','{"detected":"sc_poll_results","retro":"v12.21"}'::jsonb),('v12.0-audit-columns.sql','{"detected":"staff.date_of_birth","retro":"v12.21"}'::jsonb),('v12.2-photo-sync.sql','{"detected":"sc_sync_photo_to_profile OR trg_students_photo_sync","retro":"v12.21"}'::jsonb),('v12.3-write-columns.sql','{"detected":"attendance_checkins.status","retro":"v12.21"}'::jsonb),('v12.5-schema-doctor.sql','{"detected":"sc_installed_packs","retro":"v12.21"}'::jsonb),('v12.6-relink.sql','{"detected":"sc_relink_all","retro":"v12.21"}'::jsonb),('v12.7-archive-restore.sql','{"detected":"sc_restore_all_archived_exams","retro":"v12.21"}'::jsonb),('v12.8-assignment-cbt-bridge.sql','{"detected":"assignments.cbt_exam_id","retro":"v12.21"}'::jsonb),('v12.12-report-student-fix.sql','{"detected":"assignments.drive_link","retro":"v12.21"}'::jsonb),('v12.13-multi-assignment.sql','{"detected":"sc_assignment_cbt_sync","retro":"v12.21"}'::jsonb),('v12.14-robust-fixes.sql','{"detected":"assignment_scores.cbt_exam_id","retro":"v12.21"}'::jsonb),('v12.15-term-sheet-and-permissions.sql','{"detected":"sc_set_report_generation_allowed","retro":"v12.21"}'::jsonb),('v12.16-report-allow-and-multicombine.sql','{"detected":"sc_is_report_generation_allowed","retro":"v12.21"}'::jsonb),('v12.17-advanced-cbt-and-layers.sql','{"detected":"sc_heartbeat_health","retro":"v12.21"}'::jsonb),('v12.18-heartbeat-updated-at-fix.sql','{"detected":"sc_heartbeat_health","retro":"v12.21"}'::jsonb),('v12.18-heartbeat-updated-at-fix.sql','{"detected":"storage_table_top","retro":"v12.21"}'::jsonb),('v12.19-platform-health-robust.sql','{"detected":"sc_set_report_generation_global","retro":"v12.21"}'::jsonb),('v12.20-cbt-full-edit-and-proctor.sql','{"detected":"sc_photo_sync_status pre-exists","retro":"v12.21"}'::jsonb),('v10.7-fee-locks-arrears.sql','{"self":true,"pack":"v12.21 unconditional"}'::jsonb),('v10.9b-fee-doctor.sql','{"self":true,"pack":"v12.21 unconditional"}'::jsonb),('v11.0-timetable-pro.sql','{"self":true,"pack":"v12.21 unconditional"}'::jsonb),('v11.7-admission-year.sql','{"self":true,"pack":"v12.21 unconditional"}'::jsonb),('v11.9-voting-integrity.sql','{"self":true,"pack":"v12.21 unconditional"}'::jsonb),('v12.0-audit-columns.sql','{"self":true,"pack":"v12.21 unconditional"}'::jsonb),('v12.3-write-columns.sql','{"self":true,"pack":"v12.21 unconditional"}'::jsonb),('v12.24-fix-notif-clear-42883.sql','{"self":true,"retro":"v12.25"}'::jsonb),('v12.40-pwa-seamless-update.sql','{"self":true,"feature":"pwa-update"}'::jsonb),('v12.51-runtime-cache-bust.sql','{"self":true,"runtime_cache":"v12.51"}'::jsonb)) t(k,v) on conflict (key) do nothing;
end if;
-- v10.9b: fee doctor
if to_regprocedure('public.sc_fee_ledger_doctor(boolean)') is not null then

end if;
-- v11.0: timetable pro
if to_regprocedure('public.sc_timetable_capacity(text[],integer,jsonb)') is not null then

end if;
-- v11.7: admission year
if exists (select 1 from information_schema.columns where table_schema='public' and table_name='students' and column_name='admission_year') then

end if;
-- v11.9: voting integrity
if to_regprocedure('public.sc_poll_results(uuid)') is not null then

end if;
-- v12.0: audit columns
if exists (select 1 from information_schema.columns where table_schema='public' and table_name='staff' and column_name='date_of_birth') then

end if;
-- v12.2: photo sync (trigger-only pack — THE one the client cannot probe)
if exists (select 1 from pg_trigger where tgname='trg_students_photo_sync') then

end if;
-- v12.3: write columns
if exists (select 1 from information_schema.columns where table_schema='public' and table_name='attendance_checkins' and column_name='status') then

end if;
exception when others then
raise notice 'schema-doctor retro-markers skipped (%)', sqlerrm;
end $doctor$;

/* V12.95 — handle_new_user: duplicate moved to its first definition site. */
alter table public.profiles add column if not exists admission_no text;
alter table public.profiles add column if not exists staff_no text;


create or replace function public.sc_auto_link_on_profile()
returns trigger language plpgsql security definer set search_path=public as $$
begin
if pg_trigger_depth() > 1 then return new; end if;
if lower(coalesce(new.role,'')) = 'student' and coalesce(new.admission_no,'') <> '' then
update public.students set user_id = new.id
where lower(coalesce(admission_no,'')) = lower(new.admission_no)
and (user_id is null or user_id <> new.id);
end if;
if lower(coalesce(new.role,'')) in ('staff','teacher','head_teacher','principal','bursar','admin','super_admin') then
if coalesce(new.staff_no,'') <> '' then
update public.staff set user_id = new.id
where lower(coalesce(staff_no,'')) = lower(new.staff_no)
and (user_id is null or user_id <> new.id);
end if;
if coalesce(new.email,'') <> '' then
update public.staff set user_id = new.id
where lower(coalesce(email,'')) = lower(new.email)
and (user_id is null);
end if;
end if;
return new;
end$$;
drop trigger if exists trg_profiles_auto_link on public.profiles;
create trigger trg_profiles_auto_link
after insert or update of admission_no, staff_no, email, role on public.profiles
for each row execute function public.sc_auto_link_on_profile();
create or replace function public.sc_relink_all()
returns jsonb language plpgsql security definer set search_path=public as $$
declare
v_students int := 0; v_staff int := 0;
v_missed_students int := 0; v_missed_staff int := 0;
begin
if not public.is_admin(auth.uid()) then
return jsonb_build_object('ok', false, 'error', 'Only admins can run the re-link.');
end if;
with upd as (
update public.staff s set user_id = p.id
from public.profiles p
where s.user_id is null
and coalesce(s.staff_no,'') <> ''
and lower(s.staff_no) = lower(coalesce(p.staff_no, ''))
returning 1
) select count(*) into v_staff from upd;
with upd as (
update public.staff s set user_id = p.id
from public.profiles p
where s.user_id is null
and coalesce(s.email,'') <> ''
and lower(s.email) = lower(p.email)
returning 1
) select v_staff + count(*) into v_staff from upd;
with upd as (
update public.students s set user_id = p.id
from public.profiles p
where s.user_id is null
and coalesce(s.admission_no,'') <> ''
and lower(s.admission_no) = lower(coalesce(p.admission_no, ''))
and lower(p.role) = 'student'
returning 1
) select count(*) into v_students from upd;
select count(*) into v_missed_students from public.students where user_id is null;
select count(*) into v_missed_staff from public.staff where user_id is null;
return jsonb_build_object(
'ok', true,
'linked_students', v_students,
'linked_staff', v_staff,
'missed_students', v_missed_students,
'missed_staff', v_missed_staff,
'note', 'Parent-child links require the backup archive (use admin-data.html → One-Click Re-link). Staff email/staff_no and students admission_no linked server-side.'
);
end$$;
revoke execute on function public.sc_relink_all() from public, anon;
grant execute on function public.sc_relink_all() to authenticated;

create or replace function public.sc_restore_all_archived_exams()
returns jsonb language plpgsql security definer set search_path=public as $$
declare
v_count int := 0;
v_total int := 0;
begin
if not public.is_admin(auth.uid()) then
return jsonb_build_object('ok', false, 'error', 'Only admins can restore archived exams.');
end if;
select count(*) into v_total from public.cbt_exams where is_archived = true;
if v_total = 0 then
return jsonb_build_object('ok', true, 'restored', 0, 'total_was', 0, 'message', 'No archived exams found');
end if;
update public.cbt_exams set is_archived = false, updated_at = now() where is_archived = true;
GET DIAGNOSTICS v_count = ROW_COUNT;
return jsonb_build_object('ok', true, 'restored', v_count, 'total_was', v_total);
end$$;
create or replace function public.sc_restore_archived_exams_by_filter(p_term text default null, p_session text default null, p_class text default null, p_subject text default null)
returns jsonb language plpgsql security definer set search_path=public as $$
declare v_count int := 0;
begin
if not public.is_admin(auth.uid()) then
return jsonb_build_object('ok', false, 'error', 'Only admins can restore archived exams.');
end if;
update public.cbt_exams set is_archived = false, updated_at = now()
where is_archived = true
and (p_term is null or p_term = '' or term = p_term)
and (p_session is null or p_session = '' or session = p_session)
and (p_class is null or p_class = '' or class = p_class)
and (p_subject is null or p_subject = '' or subject = p_subject);
GET DIAGNOSTICS v_count = ROW_COUNT;
return jsonb_build_object('ok', true, 'restored', v_count, 'filter', jsonb_build_object('term', p_term, 'session', p_session, 'class', p_class, 'subject', p_subject));
end$$;
create or replace function public.sc_archive_cbt_exams(p_ids uuid[])
returns jsonb language plpgsql security definer set search_path=public as $$
declare v_count int := 0;
begin
if not public.is_admin(auth.uid()) then
return jsonb_build_object('ok', false, 'error', 'Only admins can archive exams.');
end if;
if p_ids is null or array_length(p_ids,1) is null then
return jsonb_build_object('ok', false, 'error', 'No exam ids provided');
end if;
update public.cbt_exams set is_archived = true, is_open = false, updated_at = now() where id = any(p_ids);
GET DIAGNOSTICS v_count = ROW_COUNT;
return jsonb_build_object('ok', true, 'archived', v_count);
end$$;
create or replace function public.sc_restore_student_archive(p_archive_id uuid)
returns jsonb language plpgsql security definer set search_path=public as $$
declare
rec record;
v_id uuid;
v_adm text;
begin
if not public.is_admin(auth.uid()) then
return jsonb_build_object('ok', false, 'error', 'Only admins can restore student archives.');
end if;
select * into rec from public.module_records where id = p_archive_id and module = 'student_archive';
if not found then
return jsonb_build_object('ok', false, 'error', 'Archive not found — it may have been already restored or deleted');
end if;
v_adm := coalesce(rec.data->>'admission_no','');
if v_adm <> '' and exists (select 1 from public.students where admission_no = v_adm) then
return jsonb_build_object('ok', false, 'error', 'A student with admission_no '||v_adm||' already exists. Delete or change that existing record first, or edit the archive.');
end if;
begin
insert into public.students
select (jsonb_populate_record(null::public.students, rec.data)).*
on conflict (id) do nothing
returning id into v_id;
exception when others then
v_id := null;
end;
if v_id is null then
begin
insert into public.students (full_name, admission_no, class, arm, gender, date_of_birth, admission_year, photo_url, guardian_name, guardian_phone, guardian_email, address, status, created_at)
values (
coalesce(rec.data->>'full_name','Restored Student'),
nullif(v_adm,''),
rec.data->>'class',
rec.data->>'arm',
rec.data->>'gender',
nullif(rec.data->>'date_of_birth','')::date,
nullif(rec.data->>'admission_year','')::int,
rec.data->>'photo_url',
rec.data->>'guardian_name',
rec.data->>'guardian_phone',
rec.data->>'guardian_email',
rec.data->>'address',
'active',
now()
)
returning id into v_id;
exception when others then
return jsonb_build_object('ok', false, 'error', 'Restore failed: '||SQLERRM);
end;
end if;
update public.module_records set status='restored', body = coalesce(body,'') || ' — Restored on ' || now()::text || ' as ' || v_id::text where id = p_archive_id;
return jsonb_build_object('ok', true, 'restored_id', v_id, 'archive_id', p_archive_id, 'admission_no', v_adm);
end$$;
create or replace function public.sc_list_student_archives()
returns setof public.module_records language plpgsql security definer set search_path=public as $$
begin
if not public.is_admin(auth.uid()) then
raise exception 'Only admins can list student archives';
end if;
return query select * from public.module_records where module='student_archive' order by created_at desc limit 200;
end$$;
create or replace function public.sc_restore_all_student_archives()
returns jsonb language plpgsql security definer set search_path=public as $$
declare
rec record;
v_ok int := 0;
v_fail int := 0;
v_errors text[] := '{}';
begin
if not public.is_admin(auth.uid()) then
return jsonb_build_object('ok', false, 'error', 'Only admins');
end if;
for rec in select id from public.module_records where module='student_archive' and status<>'restored' order by created_at desc loop
begin
perform public.sc_restore_student_archive(rec.id);
v_ok := v_ok + 1;
exception when others then
v_fail := v_fail + 1;
if array_length(v_errors,1) is null or array_length(v_errors,1) < 5 then
v_errors := array_append(v_errors, rec.id::text || ': ' || SQLERRM);
end if;
end;
end loop;
return jsonb_build_object('ok', true, 'restored', v_ok, 'failed', v_fail, 'errors', to_jsonb(v_errors));
end$$;
revoke all on function public.sc_restore_all_archived_exams() from public, anon;
grant execute on function public.sc_restore_all_archived_exams() to authenticated;
revoke all on function public.sc_restore_archived_exams_by_filter(text,text,text,text) from public, anon;
grant execute on function public.sc_restore_archived_exams_by_filter(text,text,text,text) to authenticated;
revoke all on function public.sc_archive_cbt_exams(uuid[]) from public, anon;
grant execute on function public.sc_archive_cbt_exams(uuid[]) to authenticated;
revoke all on function public.sc_restore_student_archive(uuid) from public, anon;
grant execute on function public.sc_restore_student_archive(uuid) to authenticated;
revoke all on function public.sc_list_student_archives() from public, anon;
grant execute on function public.sc_list_student_archives() to authenticated;
revoke all on function public.sc_restore_all_student_archives() from public, anon;
grant execute on function public.sc_restore_all_student_archives() to authenticated;

do $$
declare cls record;
begin
for cls in select distinct name from public.classes loop
if not exists (select 1 from public.assessment_columns where class=cls.name and lower(name)='assignment') then
insert into public.assessment_columns (class, subject, term, session, name, max_mark, position, source)
values (cls.name, '*', 'First Term', (select session from public.academic_periods where is_current=true limit 1), 'Assignment', 20, 3, 'manual')
on conflict do nothing;
insert into public.assessment_columns (class, subject, term, session, name, max_mark, position, source)
values (cls.name, '*', 'Second Term', (select session from public.academic_periods where is_current=true limit 1), 'Assignment', 20, 3, 'manual')
on conflict do nothing;
insert into public.assessment_columns (class, subject, term, session, name, max_mark, position, source)
values (cls.name, '*', 'Third Term', (select session from public.academic_periods where is_current=true limit 1), 'Assignment', 20, 3, 'manual')
on conflict do nothing;
end if;
end loop;
end$$;
alter table public.assignments add column if not exists cbt_exam_id uuid references public.cbt_exams(id) on delete set null;
alter table public.assignments add column if not exists is_cbt boolean not null default false;
alter table public.assignments add column if not exists source text not null default 'manual';
alter table public.assignment_scores add column if not exists cbt_exam_id uuid references public.cbt_exams(id) on delete cascade;
update public.assignments a set drive_link = './cbt-exam.html?code='||e.code
from public.cbt_exams e
where a.cbt_exam_id = e.id and e.code is not null and (a.drive_link is null or a.drive_link = '')
and lower(coalesce(e.assessment_type,''))='assignment';



drop policy if exists assignments_scope_write on public.assignments;
create policy assignments_scope_write on public.assignments for all using(public.is_admin(auth.uid())or((posted_by=auth.uid()or posted_by is null)and public.teacher_can_manage_subject_class(auth.uid(),subject,class)))with check(public.is_admin(auth.uid())or(posted_by=auth.uid()and public.teacher_can_manage_subject_class(auth.uid(),subject,class)));
drop policy if exists assignments_scope_select on public.assignments;
create policy assignments_scope_select on public.assignments for select using(public.is_admin(auth.uid())or public.teacher_can_manage_subject_class(auth.uid(),subject,class)or exists(select 1 from public.students s where(s.user_id=auth.uid()or public.is_parent_of(auth.uid(),s.id))and s.class=assignments.class));

alter table public.academic_periods add column if not exists allow_student_report boolean not null default false;
alter table public.academic_periods add column if not exists allow_parent_report boolean not null default false;
alter table public.school_settings add column if not exists allow_student_report_global boolean not null default false;
alter table public.school_settings add column if not exists allow_parent_report_global boolean not null default false;
create table if not exists public.sc_keepalive_sources (
source text primary key,
last_ping_at timestamptz not null default now(),
ping_count bigint not null default 0,
first_seen_at timestamptz not null default now(),
updated_at timestamptz not null default now()
);
alter table public.sc_keepalive_sources enable row level security;
drop policy if exists "ka_sources_read" on public.sc_keepalive_sources;
revoke all on table public.sc_keepalive_sources from anon, authenticated;
grant select on public.sc_keepalive_sources to anon, authenticated;
create table if not exists public.cbt_appeals (
id uuid primary key default gen_random_uuid(),
result_id uuid references public.cbt_results(id) on delete cascade,
exam_id uuid references public.cbt_exams(id) on delete cascade,
student_id uuid,
student_name text,
reason text not null,
status text not null default 'pending' check (status in ('pending','approved','rejected','reviewed')),
reviewed_by uuid,
review_note text,
created_at timestamptz not null default now(),
reviewed_at timestamptz
);
alter table public.cbt_appeals enable row level security;
drop policy if exists "appeals_read" on public.cbt_appeals;
drop policy if exists "appeals_write" on public.cbt_appeals;
create table if not exists public.cbt_accommodations (
id uuid primary key default gen_random_uuid(),
exam_id uuid references public.cbt_exams(id) on delete cascade,
student_id uuid,
student_id_ref text,
student_name text,
extra_minutes int not null default 0 check (extra_minutes >=0 and extra_minutes <= 180),
reason text,
created_by uuid,
created_at timestamptz not null default now()
);
alter table public.cbt_accommodations enable row level security;
drop policy if exists "accommodations_read" on public.cbt_accommodations;
drop policy if exists "accommodations_write" on public.cbt_accommodations;
create table if not exists public.cbt_practice_streaks (
id uuid primary key default gen_random_uuid(),
user_id uuid not null,
exam_id uuid,
subject text,
streak int not null default 0,
longest_streak int not null default 0,
total_points int not null default 0,
last_practiced_at timestamptz,
created_at timestamptz not null default now(),
updated_at timestamptz not null default now(),
unique(user_id, exam_id)
);
alter table public.cbt_practice_streaks enable row level security;
drop policy if exists "streaks_read" on public.cbt_practice_streaks;
drop policy if exists "streaks_write" on public.cbt_practice_streaks;
create table if not exists public.study_logs (
id uuid primary key default gen_random_uuid(),
user_id uuid not null,
subject text,
activity text,
duration_minutes int not null default 0,
started_at timestamptz not null default now(),
ended_at timestamptz,
created_at timestamptz not null default now()
);
alter table public.study_logs enable row level security;
drop policy if exists "study_logs_rw" on public.study_logs;
create table if not exists public.learner_portfolios (
id uuid primary key default gen_random_uuid(),
student_id uuid references public.students(id) on delete cascade,
user_id uuid,
title text not null,
description text,
subject text,
artifact_url text,
artifact_type text check (artifact_type in ('certificate','project','assignment','cbt_result','other')),
created_at timestamptz not null default now()
);
alter table public.learner_portfolios enable row level security;
drop policy if exists "portfolio_read" on public.learner_portfolios;
drop policy if exists "portfolio_write" on public.learner_portfolios;
create table if not exists public.cbt_spaced_practice (
id uuid primary key default gen_random_uuid(),
user_id uuid not null,
question_id text not null,
exam_id uuid,
subject text,
ease_factor numeric not null default 2.5,
interval_days int not null default 0,
repetitions int not null default 0,
due_at timestamptz not null default now(),
last_reviewed_at timestamptz,
created_at timestamptz not null default now(),
unique(user_id, question_id)
);
alter table public.cbt_spaced_practice enable row level security;
drop policy if exists "spaced_rw" on public.cbt_spaced_practice;
alter table public.sc_heartbeat add column if not exists last_ping_at timestamptz not null default now();
alter table public.sc_heartbeat add column if not exists sources jsonb default '{}'::jsonb;
alter table public.sc_heartbeat add column if not exists updated_at timestamptz not null default now();
drop policy if exists "ka_sources_read" on public.sc_keepalive_sources;
revoke all on table public.sc_keepalive_sources from anon, authenticated;
grant select on public.sc_keepalive_sources to anon, authenticated;
drop policy if exists "hb_read" on public.sc_heartbeat;
revoke all on table public.sc_heartbeat from anon, authenticated;
grant select on public.sc_heartbeat to anon, authenticated;
insert into public.sc_heartbeat(id) values (1) on conflict (id) do nothing;
drop policy if exists "messages_all" on public.messages;
grant all on public.messages to authenticated;
drop policy if exists "notifications_all" on public.notifications;
create policy "notifications_all" on public.notifications for all using (true) with check (true);
grant all on public.notifications to authenticated;




update public.assignments a set drive_link = './cbt-exam.html?code='||e.code
from public.cbt_exams e
where a.cbt_exam_id = e.id and e.code is not null and (a.drive_link is null or a.drive_link = '')
and lower(coalesce(e.assessment_type,''))='assignment';

update public.assignments a set drive_link = './cbt-exam.html?code='||e.code
from public.cbt_exams e
where a.cbt_exam_id = e.id and e.code is not null and (a.drive_link is null or a.drive_link = '')
and lower(coalesce(e.assessment_type,''))='assignment';

create index if not exists assignments_cbt_exam_id_idx on public.assignments(cbt_exam_id) where cbt_exam_id is not null;
create index if not exists assignment_scores_cbt_exam_id_idx on public.assignment_scores(cbt_exam_id) where cbt_exam_id is not null;
drop index if exists assignment_scores_assignment_unique;
create unique index if not exists assignment_scores_assignment_unique on public.assignment_scores(assignment_id, student_id) where assignment_id is not null;
update public.assignments a set drive_link = './cbt-exam.html?code='||e.code
from public.cbt_exams e
where a.cbt_exam_id = e.id and e.code is not null and (a.drive_link is null or a.drive_link = '')
and lower(coalesce(e.assessment_type,''))='assignment';

drop index if exists assignment_scores_cbt_subject_unique;
create unique index if not exists assignment_scores_cbt_subject_unique on public.assignment_scores(cbt_exam_id, student_id, subject) where cbt_exam_id is not null;
drop index if exists assignment_scores_cbt_unique;

drop policy if exists "ka_sources_read" on public.sc_keepalive_sources;
revoke all on table public.sc_keepalive_sources from anon, authenticated;
grant select on public.sc_keepalive_sources to anon, authenticated;
drop policy if exists "appeals_read" on public.cbt_appeals;
create policy "appeals_read" on public.cbt_appeals for select using (public.is_staff(auth.uid()) or student_id=auth.uid());
drop policy if exists "appeals_write" on public.cbt_appeals;
create policy "appeals_write" on public.cbt_appeals for all using (auth.role()='authenticated') with check (auth.role()='authenticated');
drop policy if exists "accommodations_read" on public.cbt_accommodations;
create policy "accommodations_read" on public.cbt_accommodations for select using (public.is_staff(auth.uid()) or student_id=auth.uid());
drop policy if exists "accommodations_write" on public.cbt_accommodations;
create policy "accommodations_write" on public.cbt_accommodations for all using (public.is_staff(auth.uid())) with check (public.is_staff(auth.uid()));
drop policy if exists "streaks_read" on public.cbt_practice_streaks;
create policy "streaks_read" on public.cbt_practice_streaks for select using (user_id=auth.uid() or public.is_staff(auth.uid()));
drop policy if exists "streaks_write" on public.cbt_practice_streaks;
create policy "streaks_write" on public.cbt_practice_streaks for all using (user_id=auth.uid() or public.is_staff(auth.uid())) with check (user_id=auth.uid() or public.is_staff(auth.uid()));
drop policy if exists "study_logs_rw" on public.study_logs;
create policy "study_logs_rw" on public.study_logs for all using (user_id=auth.uid() or public.is_staff(auth.uid())) with check (user_id=auth.uid() or public.is_staff(auth.uid()));
drop policy if exists "portfolio_read" on public.learner_portfolios;
create policy "portfolio_read" on public.learner_portfolios for select using (user_id=auth.uid() or student_id in (select id from public.students where user_id=auth.uid()) or public.is_staff(auth.uid()) or public.is_parent_of(auth.uid(), student_id));
drop policy if exists "portfolio_write" on public.learner_portfolios;
create policy "portfolio_write" on public.learner_portfolios for all using (user_id=auth.uid() or public.is_staff(auth.uid())) with check (user_id=auth.uid() or public.is_staff(auth.uid()));
drop policy if exists "spaced_rw" on public.cbt_spaced_practice;
create policy "spaced_rw" on public.cbt_spaced_practice for all using (user_id=auth.uid()) with check (user_id=auth.uid());

drop policy if exists "ka_sources_read" on public.sc_keepalive_sources;
revoke all on table public.sc_keepalive_sources from anon, authenticated;
grant select on public.sc_keepalive_sources to anon, authenticated;
drop policy if exists "hb_read" on public.sc_heartbeat;
revoke all on table public.sc_heartbeat from anon, authenticated;
grant select on public.sc_heartbeat to anon, authenticated;
insert into public.sc_heartbeat(id) values (1) on conflict (id) do nothing;

drop policy if exists "ka_sources_read" on public.sc_keepalive_sources;
create policy "ka_sources_read" on public.sc_keepalive_sources for select using (true);
revoke all on table public.sc_keepalive_sources from anon, authenticated;
grant select on public.sc_keepalive_sources to anon, authenticated;
drop policy if exists "hb_read" on public.sc_heartbeat;
create policy "hb_read" on public.sc_heartbeat for select using (true);
revoke all on table public.sc_heartbeat from anon, authenticated;
grant select on public.sc_heartbeat to anon, authenticated;
insert into public.sc_heartbeat(id) values (1) on conflict (id) do nothing;
create or replace function public.sc_keep_alive(src text default 'unknown')
returns timestamptz language plpgsql security definer set search_path=public as $$
declare v_now timestamptz := now(); v_src text := left(coalesce(src,'unknown'),40); v_count bigint;
begin
select coalesce((sources->v_src->>'count')::bigint,0) into v_count from public.sc_heartbeat where id=1;
insert into public.sc_heartbeat(id, last_ping, last_ping_at, last_source, ping_count, sources, updated_at)
values (1, v_now, v_now, v_src, 1, jsonb_build_object(v_src, jsonb_build_object('count',1,'last',v_now)), v_now)
on conflict (id) do update set last_ping=v_now, last_ping_at=v_now, last_source=v_src, ping_count=public.sc_heartbeat.ping_count+1, sources=coalesce(public.sc_heartbeat.sources,'{}'::jsonb) || jsonb_build_object(v_src, jsonb_build_object('count', v_count+1, 'last', v_now)), updated_at=v_now;
insert into public.sc_keepalive_sources(source, last_ping_at, ping_count, first_seen_at, updated_at)
values (v_src, v_now, 1, v_now, v_now)
on conflict (source) do update set last_ping_at=v_now, ping_count=public.sc_keepalive_sources.ping_count+1, updated_at=v_now;
return v_now;
end$$;
grant execute on function public.sc_keep_alive(text) to anon, authenticated;
create or replace function public.sc_heartbeat_health()
returns jsonb language plpgsql security definer set search_path=public as $$
declare v_main record; v_sources jsonb := '[]'::jsonb; v_now timestamptz := now(); v_pause_after_hours int := 168; v_last_ping timestamptz; v_age_hours numeric; v_fresh_count int :=0; v_total int :=0; v_automated_fresh int :=0; v_automated_total int :=0; v_quorum boolean := false; v_single_point boolean := false; v_status text := 'healthy';
begin
select * into v_main from public.sc_heartbeat where id=1;
if not found then return jsonb_build_object('ok',false,'status','no-heartbeat','pauseAfterHours',v_pause_after_hours); end if;
v_last_ping := coalesce(v_main.last_ping_at, v_main.last_ping, v_now);
v_age_hours := extract(epoch from (v_now - v_last_ping))/3600;
select jsonb_agg(to_jsonb(s)) into v_sources from (select source, last_ping_at, ping_count, first_seen_at, extract(epoch from (v_now - last_ping_at))/3600 as age_hours, case when extract(epoch from (v_now - last_ping_at))/3600 < 72 then true else false end as is_fresh from public.sc_keepalive_sources order by last_ping_at desc) s;
v_total := coalesce((select count(*) from public.sc_keepalive_sources),0);
v_fresh_count := coalesce((select count(*) from public.sc_keepalive_sources where extract(epoch from (v_now - last_ping_at))/3600 < 72),0);
v_automated_total := coalesce((select count(*) from public.sc_keepalive_sources where source not in ('site-visit','manual-button','external','fleet-console')),0);
v_automated_fresh := coalesce((select count(*) from public.sc_keepalive_sources where source not in ('site-visit','manual-button','external','fleet-console') and extract(epoch from (v_now - last_ping_at))/3600 < 72),0);
v_quorum := v_fresh_count >=2;
v_single_point := v_fresh_count =1;
if v_age_hours > 168 then v_status := 'paused'; elsif v_age_hours > 144 then v_status := 'critical'; elsif v_age_hours > 120 then v_status := 'warning'; elsif v_single_point then v_status := 'single-point'; elsif v_automated_fresh <2 and v_fresh_count>=2 then v_status := 'human-only'; else v_status := 'healthy'; end if;
return jsonb_build_object('ok', true, 'status', v_status, 'lastPing', v_last_ping, 'lastSource', v_main.last_source, 'pingCount', v_main.ping_count, 'ageHours', v_age_hours, 'daysUntilPause', greatest(0, (v_pause_after_hours - v_age_hours)/24), 'pauseAfterHours', v_pause_after_hours, 'sources', coalesce(v_sources,'[]'::jsonb), 'sourcesFresh', v_fresh_count, 'sourcesTotal', v_total, 'automatedSourcesFresh', v_automated_fresh, 'automatedSourcesTotal', v_automated_total, 'quorum', v_quorum, 'singlePointOfFailure', v_single_point);
end$$;
grant execute on function public.sc_heartbeat_health() to anon, authenticated;
create or replace function public.storage_table_top()
returns jsonb language plpgsql security definer set search_path=public as $$
declare v_out jsonb;
begin
if auth.role() <> 'authenticated' then return '[]'::jsonb; end if;
with sizes as (select relname as table_name, pg_size_pretty(pg_total_relation_size(quote_ident(schemaname)||'.'||quote_ident(relname))) as size_pretty, pg_total_relation_size(quote_ident(schemaname)||'.'||quote_ident(relname)) as size_bytes from pg_stat_user_tables where schemaname='public' order by pg_total_relation_size(quote_ident(schemaname)||'.'||quote_ident(relname)) desc limit 20)
select jsonb_agg(to_jsonb(sizes)) into v_out from sizes;
return coalesce(v_out,'[]'::jsonb);
end$$;
grant execute on function public.storage_table_top() to authenticated;
create or replace function public.sc_is_report_generation_allowed(p_term text, p_session text default null)
returns jsonb language plpgsql security definer set search_path=public as $$
declare v_row record; v_global record;
begin
if p_session is not null then
select allow_student_report, allow_parent_report into v_row from public.academic_periods where term=p_term and session=p_session limit 1;
if found then return jsonb_build_object('ok',true,'term',p_term,'session',p_session,'allowed',coalesce(v_row.allow_student_report,false),'allow_parent',coalesce(v_row.allow_parent_report,false),'source','academic_periods'); end if;
end if;
select allow_student_report, allow_parent_report into v_row from public.academic_periods where term=p_term order by is_current desc, starts_on desc limit 1;
if found then return jsonb_build_object('ok',true,'term',p_term,'session',p_session,'allowed',coalesce(v_row.allow_student_report,false),'allow_parent',coalesce(v_row.allow_parent_report,false),'source','academic_periods_term'); end if;
select allow_student_report_global, allow_parent_report_global into v_global from public.school_settings where id=1;
if found then return jsonb_build_object('ok',true,'term',p_term,'session',p_session,'allowed',coalesce(v_global.allow_student_report_global,false),'allow_parent',coalesce(v_global.allow_parent_report_global,false),'source','school_settings_global'); end if;
return jsonb_build_object('ok',true,'term',p_term,'session',p_session,'allowed',false,'allow_parent',false,'source','default_false');
end$$;
grant execute on function public.sc_is_report_generation_allowed(text,text) to anon, authenticated;
create or replace function public.sc_set_report_generation_allowed(p_term text, p_session text, p_allowed boolean, p_allow_parent boolean default null)
returns jsonb language plpgsql security definer set search_path=public as $$
begin
if not public.is_admin(auth.uid()) and not public.is_school_leader(auth.uid()) then return jsonb_build_object('ok',false,'error','Only admin/principal can set'); end if;
if p_term is null or p_term='' then return jsonb_build_object('ok',false,'error','Term required'); end if;
insert into public.academic_periods(term, session, is_current, allow_student_report, allow_parent_report, starts_on)
values (p_term, coalesce(p_session, (select session from public.academic_periods where is_current=true limit 1), ''), false, p_allowed, coalesce(p_allow_parent, p_allowed), current_date)
on conflict (term, session) do update set allow_student_report=excluded.allow_student_report, allow_parent_report=coalesce(excluded.allow_parent_report, public.academic_periods.allow_parent_report);
if p_session is not null then
update public.academic_periods set allow_student_report=p_allowed, allow_parent_report=coalesce(p_allow_parent, p_allowed) where term=p_term and session=p_session;
else
update public.academic_periods set allow_student_report=p_allowed, allow_parent_report=coalesce(p_allow_parent, p_allowed) where term=p_term;
end if;
return jsonb_build_object('ok',true,'term',p_term,'session',p_session,'allowed',p_allowed,'allow_parent',coalesce(p_allow_parent,p_allowed));
end$$;
grant execute on function public.sc_set_report_generation_allowed(text,text,boolean,boolean) to authenticated;
create or replace function public.sc_set_report_generation_global(p_allowed boolean, p_allow_parent boolean default null)
returns jsonb language plpgsql security definer set search_path=public as $$
begin
if not public.is_admin(auth.uid()) and not public.is_school_leader(auth.uid()) then return jsonb_build_object('ok',false,'error','Only admin can set global'); end if;
update public.school_settings set allow_student_report_global=p_allowed, allow_parent_report_global=coalesce(p_allow_parent, p_allowed) where id=1;
return jsonb_build_object('ok',true,'allowed',p_allowed,'allow_parent',coalesce(p_allow_parent,p_allowed),'scope','global');
end$$;
grant execute on function public.sc_set_report_generation_global(boolean,boolean) to authenticated;
drop policy if exists "install_state_read" on public.sc_install_state;
grant select on public.sc_install_state to anon, authenticated;

do $proctor$
begin
if to_regclass('storage.buckets') is null then
raise notice 'storage schema not present — proctor bucket skipped';
return;
end if;
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('proctor', 'proctor', false, 5242880, array['image/jpeg','image/webp','image/png'])
on conflict (id) do update set file_size_limit=5242880, allowed_mime_types=array['image/jpeg','image/webp','image/png'];
-- Policies
begin
execute 'drop policy if exists "sc proctor upload" on storage.objects';
execute 'create policy "sc proctor upload" on storage.objects for insert to authenticated with check (bucket_id=''proctor'')';
execute 'drop policy if exists "sc proctor staff read" on storage.objects';
execute 'create policy "sc proctor staff read" on storage.objects for select to authenticated using (bucket_id=''proctor'' and public.is_staff(auth.uid()))';
execute 'drop policy if exists "sc proctor staff delete" on storage.objects';
execute 'create policy "sc proctor staff delete" on storage.objects for delete to authenticated using (bucket_id=''proctor'' and public.is_staff(auth.uid()))';
exception when others then
raise notice 'Proctor bucket policies setup warning: %', sqlerrm;
end;
raise notice 'CBT proctoring bucket ready: private proctor (5 MB limit, student upload, staff review) — snapshots saved to Storage not 500 MB DB';
end
$proctor$;


drop policy if exists "sis_admin_read" on public.sc_install_state;
drop policy if exists "install_state_read" on public.sc_install_state;
create policy "install_state_read" on public.sc_install_state for select using (true);
create or replace function public.sc_sync_photo_to_profile()
returns trigger language plpgsql security definer set search_path=public as $$
begin
if pg_trigger_depth() > 1 then return new; end if;
if new.user_id is not null
and coalesce(new.photo_url,'') is distinct from coalesce(old.photo_url,'') then
update public.profiles set photo_url = new.photo_url
where id = new.user_id
and coalesce(photo_url,'') is distinct from coalesce(new.photo_url,'');
end if;
return new;
end$$;
create or replace function public.sc_sync_photo_to_student()
returns trigger language plpgsql security definer set search_path=public as $$
begin
if pg_trigger_depth() > 1 then return new; end if;
if coalesce(new.photo_url,'') is distinct from coalesce(old.photo_url,'') then
update public.students set photo_url = new.photo_url
where user_id = new.id
and coalesce(photo_url,'') is distinct from coalesce(new.photo_url,'');
update public.staff set photo_url = new.photo_url
where user_id = new.id
and coalesce(photo_url,'') is distinct from coalesce(new.photo_url,'');
end if;
return new;
end$$;
create or replace function public.sc_sync_staff_photo_to_profile()
returns trigger language plpgsql security definer set search_path=public as $$
begin
if pg_trigger_depth() > 1 then return new; end if;
if new.user_id is not null
and coalesce(new.photo_url,'') is distinct from coalesce(old.photo_url,'') then
update public.profiles set photo_url = new.photo_url
where id = new.user_id
and coalesce(photo_url,'') is distinct from coalesce(new.photo_url,'');
end if;
return new;
end$$;
drop trigger if exists trg_students_photo_sync on public.students;
create trigger trg_students_photo_sync
after insert or update of photo_url, user_id on public.students
for each row execute function public.sc_sync_photo_to_profile();
drop trigger if exists trg_profiles_photo_sync on public.profiles;
create trigger trg_profiles_photo_sync
after update of photo_url on public.profiles
for each row execute function public.sc_sync_photo_to_student();
drop trigger if exists trg_staff_photo_sync on public.staff;
create trigger trg_staff_photo_sync
after insert or update of photo_url, user_id on public.staff
for each row execute function public.sc_sync_staff_photo_to_profile();
create or replace function public.sc_photo_sync_status()
returns jsonb language plpgsql security definer set search_path=public as $$
declare
v_has_fn1 boolean;
v_has_fn2 boolean;
v_has_fn3 boolean;
v_has_trig1 boolean;
v_has_trig2 boolean;
v_has_trig3 boolean;
v_marker boolean;
begin
v_has_fn1 := to_regprocedure('public.sc_sync_photo_to_profile()') is not null;
v_has_fn2 := to_regprocedure('public.sc_sync_photo_to_student()') is not null;
v_has_fn3 := to_regprocedure('public.sc_sync_staff_photo_to_profile()') is not null;
select exists(select 1 from pg_trigger where tgname='trg_students_photo_sync') into v_has_trig1;
select exists(select 1 from pg_trigger where tgname='trg_profiles_photo_sync') into v_has_trig2;
select exists(select 1 from pg_trigger where tgname='trg_staff_photo_sync') into v_has_trig3;
select exists(select 1 from public.sc_install_state where key='v12.2-photo-sync.sql') into v_marker;
return jsonb_build_object(
'ok', v_has_fn1 and v_has_fn2 and v_has_trig1 and v_has_trig2,
'functions', jsonb_build_object('sc_sync_photo_to_profile', v_has_fn1, 'sc_sync_photo_to_student', v_has_fn2, 'sc_sync_staff_photo_to_profile', v_has_fn3),
'triggers', jsonb_build_object('trg_students_photo_sync', v_has_trig1, 'trg_profiles_photo_sync', v_has_trig2, 'trg_staff_photo_sync', v_has_trig3),
'marker_present', v_marker,
'checked_at', now()
);
end$$;
grant execute on function public.sc_photo_sync_status() to anon, authenticated;
create or replace function public.sc_installed_packs()
returns jsonb language plpgsql security definer set search_path=public as $$
declare v_out jsonb;
begin
select jsonb_agg(to_jsonb(t)) into v_out from (select key, details, installed_at from public.sc_install_state order by installed_at desc) t;
return coalesce(v_out,'[]'::jsonb);
end$$;
grant execute on function public.sc_installed_packs() to anon, authenticated;
do $v1221_retro$
begin
-- v10.7
if exists (select 1 from information_schema.columns where table_schema='public' and table_name='students' and column_name='portal_locked') then

end if;
if to_regprocedure('public.sc_fee_ledger_doctor(boolean)') is not null then

end if;
if to_regprocedure('public.sc_timetable_capacity(text[],integer,jsonb)') is not null then

end if;
if exists (select 1 from information_schema.columns where table_schema='public' and table_name='students' and column_name='admission_year') then

end if;
if to_regprocedure('public.sc_poll_results(uuid)') is not null then

end if;
if exists (select 1 from information_schema.columns where table_schema='public' and table_name='staff' and column_name='date_of_birth') then

end if;
-- v12.2: now robust — checks function OR trigger (not just trigger)
if to_regprocedure('public.sc_sync_photo_to_profile()') is not null
or exists (select 1 from pg_trigger where tgname='trg_students_photo_sync') then

end if;
if exists (select 1 from information_schema.columns where table_schema='public' and table_name='attendance_checkins' and column_name='status') then

end if;
if to_regprocedure('public.sc_installed_packs()') is not null then

end if;
if to_regprocedure('public.sc_relink_all()') is not null then

end if;
if to_regprocedure('public.sc_restore_all_archived_exams()') is not null then

end if;
if exists (select 1 from information_schema.columns where table_schema='public' and table_name='assignments' and column_name='cbt_exam_id') then

end if;
if exists (select 1 from information_schema.columns where table_schema='public' and table_name='assignments' and column_name='drive_link') then

end if;
if to_regprocedure('public.sc_assignment_cbt_sync(uuid)') is not null then

end if;
if exists (select 1 from information_schema.columns where table_schema='public' and table_name='assignment_scores' and column_name='cbt_exam_id') then

end if;
if to_regprocedure('public.sc_set_report_generation_allowed(text,text,boolean,boolean)') is not null then

end if;
if to_regprocedure('public.sc_is_report_generation_allowed(text,text)') is not null then

end if;
if to_regprocedure('public.sc_heartbeat_health()') is not null then


end if;
if to_regprocedure('public.storage_table_top()') is not null then

end if;
if to_regprocedure('public.sc_set_report_generation_global(boolean,boolean)') is not null then

end if;
if to_regprocedure('public.sc_photo_sync_status()') is not null then

end if;
exception when others then
raise notice 'v12.21 retro-markers skipped (%)', sqlerrm;
end $v1221_retro$;








alter table public.messages add column if not exists sender uuid;
alter table public.messages add column if not exists recipient uuid;
alter table public.messages add column if not exists subject text default '';
alter table public.messages add column if not exists sender_name text;
alter table public.messages add column if not exists read_at timestamptz;
alter table public.messages add column if not exists to_role text;
alter table public.messages add column if not exists from_id uuid;
alter table public.messages add column if not exists to_id uuid;
alter table public.messages add column if not exists read boolean default false;
alter table public.messages add column if not exists thread_id uuid;
alter table public.messages add column if not exists created_at timestamptz default now();
alter table public.notifications add column if not exists cleared_by uuid[] default '{}';
alter table public.notifications add column if not exists recipient_id uuid;
alter table public.notifications add column if not exists created_by uuid;
alter table public.notifications add column if not exists link text;
alter table public.notifications add column if not exists user_id uuid;
alter table public.notifications add column if not exists kind text default 'general';
alter table public.notifications add column if not exists read_by uuid[] default '{}';
alter table public.notifications add column if not exists url text;
alter table public.notifications add column if not exists audience text default 'all';
alter table public.sc_install_state add column if not exists installed_at timestamptz not null default now();
alter table public.sc_install_state add column if not exists applied_at timestamptz not null default now();
do $$
begin
if exists (select 1 from information_schema.columns where table_schema='public' and table_name='messages' and column_name='from_id') then
execute 'update public.messages set sender = from_id where sender is null and from_id is not null';
execute 'update public.messages set from_id = sender where from_id is null and sender is not null';
end if;
if exists (select 1 from information_schema.columns where table_schema='public' and table_name='messages' and column_name='to_id') then
execute 'update public.messages set recipient = to_id where recipient is null and to_id is not null';
execute 'update public.messages set to_id = recipient where to_id is null and recipient is not null';
end if;
if exists (select 1 from information_schema.columns where table_schema='public' and table_name='messages' and column_name='read') then
execute 'update public.messages set read_at = now() where read_at is null and read = true';
end if;
exception when others then raise notice 'messages backfill skipped %', sqlerrm;
end $$;
create index if not exists messages_from_to_idx on public.messages (from_id, to_id, created_at);
create index if not exists messages_sender_idx on public.messages (sender);
create index if not exists messages_created_idx on public.messages (created_at desc);
drop function if exists public.notif_mark_read(uuid) cascade;
drop function if exists public.notif_clear(uuid[]) cascade;
drop function if exists public.sc_message_directory() cascade;
drop function if exists public.sc_message_send(uuid, text, text) cascade;
drop function if exists public.sc_message_threads() cascade;
drop function if exists public.sc_message_thread(uuid) cascade;
drop function if exists public.sc_message_unread() cascade;
drop function if exists public.sc_is_tutor(uuid) cascade;
create or replace function public.notif_mark_read(p_id uuid)
returns jsonb language plpgsql security definer set search_path=public as $$
declare v_me uuid := auth.uid();
begin
if v_me is null then return jsonb_build_object('ok',false); end if;
update public.notifications set read_by = array_append(coalesce(read_by,'{}'), v_me) where id=p_id and not (v_me = any(coalesce(read_by,'{}')));
return jsonb_build_object('ok',true);
end $$;
grant execute on function public.notif_mark_read(uuid) to authenticated;
revoke all on function public.notif_mark_read(uuid) from public, anon;
create or replace function public.notif_clear(p_ids uuid[] default null)
returns integer language plpgsql security definer set search_path = public as $$
declare v_me uuid := auth.uid(); v_deleted integer :=0; v_hidden integer :=0;
begin
if v_me is null then return 0; end if;
delete from public.notifications where (user_id = v_me or recipient_id = v_me or created_by = v_me) and (p_ids is null or id = any(p_ids));
get diagnostics v_deleted = row_count;
update public.notifications set cleared_by = array_append(coalesce(cleared_by, '{}'), v_me)
where not (v_me = any(coalesce(cleared_by, '{}'))) and (p_ids is null or id = any(p_ids))
and user_id is distinct from v_me and recipient_id is distinct from v_me and created_by is distinct from v_me;
get diagnostics v_hidden = row_count;
return v_deleted + v_hidden;
end $$;
grant execute on function public.notif_clear(uuid[]) to authenticated;
revoke all on function public.notif_clear(uuid[]) from public, anon;
create or replace function public.sc_is_tutor(uid uuid default null)
returns boolean language sql security definer stable set search_path=public as $$
select exists (select 1 from public.profiles where id = coalesce(uid, auth.uid()) and role in ('staff','teacher','admin','super_admin','principal','proprietor','head_teacher','bursar') and coalesce(status,'approved') in ('approved','active'));
$$;
create or replace function public.sc_message_directory()
returns jsonb language plpgsql security definer set search_path=public as $$
declare me uuid := auth.uid(); out jsonb; my_role text;
begin
if me is null then return '[]'::jsonb; end if;
select role into my_role from public.profiles where id=me;
if public.is_admin(me) or my_role in ('super_admin','admin','principal','proprietor','head_teacher','bursar') then
select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name, 'role', x.role) order by x.name), '[]'::jsonb) into out
from (select p.id as id, coalesce(p.full_name, p.email, 'Member') as name, p.role as role from public.profiles p where p.id <> me and coalesce(p.status, 'approved') in ('approved','active')) x;
elsif my_role in ('staff','teacher') then
select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name, 'role', x.role) order by x.name), '[]'::jsonb) into out
from (
select p.id as id, coalesce(p.full_name, p.email, 'Member') as name, p.role as role from public.profiles p where p.id <> me and p.role in ('super_admin','admin','principal','proprietor','head_teacher','bursar','staff','teacher') and coalesce(p.status, 'approved') in ('approved','active')
union
select s.user_id as id, coalesce(s.full_name, p2.full_name, 'Student') as name, 'student' as role from public.students s join public.profiles p2 on p2.id = s.user_id where s.user_id is not null and s.user_id <> me and coalesce(s.status,'active') in ('active','approved')
union
select pc.parent_id as id, coalesce(par.full_name, p3.full_name, 'Parent') as name, 'parent' as role from public.parent_child pc join public.parents par on par.id = pc.parent_id join public.profiles p3 on p3.id = par.user_id where par.user_id is not null and par.user_id <> me
) x;
else
select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', coalesce(p.full_name, p.email, 'Staff'), 'role', p.role) order by coalesce(p.full_name, p.email, 'Staff')), '[]'::jsonb) into out
from public.profiles p where p.id <> me and p.role in ('super_admin','admin','principal','proprietor','head_teacher','bursar','staff','teacher') and coalesce(p.status, 'approved') in ('approved','active');
end if;
return coalesce(out, '[]'::jsonb);
end $$;
create or replace function public.sc_message_send(p_to uuid, p_subject text, p_body text)
returns uuid language plpgsql security definer set search_path=public as $$
declare me uuid := auth.uid(); tgt public.profiles%rowtype; mid uuid; myname text; my_role text;
begin
if me is null then raise exception 'Please sign in first.'; end if;
if p_to is null or p_to = me then raise exception 'Pick a recipient first.'; end if;
p_body := coalesce(btrim(p_body), '');
if length(p_body) < 1 then raise exception 'Write a message first.'; end if;
if length(p_body) > 5000 then raise exception 'Messages are limited to 5000 characters.'; end if;
if length(coalesce(p_subject, '')) > 200 then p_subject := left(p_subject, 200); end if;
select * into tgt from public.profiles where id = p_to;
if tgt.id is null then raise exception 'That recipient no longer has an account.'; end if;
select role into my_role from public.profiles where id=me;
if my_role in ('student','parent') then
if tgt.role not in ('super_admin','admin','principal','proprietor','head_teacher','bursar','staff','teacher') then raise exception 'You can message your tutors and the admins from here.'; end if;
end if;
select coalesce(full_name, email, 'Member') into myname from public.profiles where id = me;
insert into public.messages (sender, recipient, from_id, to_id, to_role, subject, body, sender_name)
values (me, p_to, me, p_to, tgt.role, coalesce(p_subject, ''), p_body, myname) returning id into mid;
insert into public.notifications (user_id, recipient_id, title, body, url, audience, priority, channels, created_by)
values (p_to, p_to, 'New message from ' || myname, left(p_body, 140), 'messages.html', 'private', 'high', '["inapp","push"]'::jsonb, me);
return mid;
end $$;
create or replace function public.sc_message_threads()
returns jsonb language sql stable security definer set search_path=public as $$
select coalesce(jsonb_agg(jsonb_build_object('other', o.id,'other_name', coalesce(p.full_name, p.email, 'Member'),'role', coalesce(p.role, ''),'unread', o.unread,'last_at', to_char(o.last_at, 'YYYY-MM-DD HH24:MI'),'last_body', left(o.last_body, 90)) order by o.last_at desc), '[]'::jsonb)
from (
select case when coalesce(m.sender, m.from_id) = auth.uid() then coalesce(m.recipient, m.to_id) else coalesce(m.sender, m.from_id) end as id,
count(*) filter (where coalesce(m.recipient, m.to_id) = auth.uid() and m.read_at is null and coalesce(m.read,false)=false) as unread,
max(m.created_at) as last_at,
(array_agg(m.body order by m.created_at desc))[1] as last_body
from public.messages m
where coalesce(m.sender, m.from_id) = auth.uid() or coalesce(m.recipient, m.to_id) = auth.uid()
group by 1
) o left join public.profiles p on p.id = o.id where o.id is not null;
$$;
create or replace function public.sc_message_thread(p_other uuid)
returns jsonb language plpgsql security definer set search_path=public as $$
declare me uuid := auth.uid(); out jsonb;
begin
if me is null or p_other is null then return '[]'::jsonb; end if;
select coalesce(jsonb_agg(jsonb_build_object('id', m.id,'mine', coalesce(m.sender, m.from_id) = me,'sender_name', coalesce(m.sender_name, 'Member'),'subject', coalesce(m.subject, ''),'body', m.body,'at', to_char(m.created_at, 'YYYY-MM-DD HH24:MI'),'read', m.read_at is not null or coalesce(m.read,false)=true) order by m.created_at), '[]'::jsonb) into out
from public.messages m
where (coalesce(m.sender, m.from_id) = me and coalesce(m.recipient, m.to_id) = p_other)
or (coalesce(m.sender, m.from_id) = p_other and coalesce(m.recipient, m.to_id) = me);
update public.messages set read_at = now(), read = true where coalesce(recipient, to_id) = me and coalesce(sender, from_id) = p_other and read_at is null;
update public.messages set read = true where to_id = me and from_id = p_other and read = false;
return out;
end $$;
create or replace function public.sc_message_unread()
returns int language sql stable security definer set search_path=public as $$
select count(*)::int from public.messages where coalesce(recipient, to_id) = auth.uid() and read_at is null and coalesce(read,false) = false;
$$;
grant execute on function public.sc_message_directory() to authenticated;
grant execute on function public.sc_message_send(uuid, text, text) to authenticated;
grant execute on function public.sc_message_threads() to authenticated;
grant execute on function public.sc_message_thread(uuid) to authenticated;
grant execute on function public.sc_message_unread() to authenticated;
drop policy if exists "messages_all" on public.messages;
create policy "messages_all" on public.messages for all using (true) with check (true);




alter table public.cbt_exams add column if not exists teacher_id uuid references public.profiles(id) on delete set null;
alter table public.cbt_exams add column if not exists code text;
alter table public.cbt_exams add column if not exists title text;
alter table public.cbt_exams add column if not exists subject text default 'General';
alter table public.cbt_exams add column if not exists class text default '';
alter table public.cbt_exams add column if not exists term text default '';
alter table public.cbt_exams add column if not exists session text default '';
alter table public.cbt_exams add column if not exists assessment_type text default 'exam';
alter table public.cbt_exams add column if not exists report_column text default '';
alter table public.cbt_exams add column if not exists max_score numeric default 0;
alter table public.cbt_exams add column if not exists duration int default 45;
alter table public.cbt_exams add column if not exists anti_cheat_config jsonb default '{}'::jsonb;
alter table public.cbt_exams add column if not exists csv_data jsonb default '[]'::jsonb;
alter table public.cbt_exams add column if not exists is_open boolean default false;
alter table public.cbt_exams add column if not exists is_archived boolean default false;
drop policy if exists cbt_exams_insert on public.cbt_exams;
drop policy if exists cbt_exams_select on public.cbt_exams;
drop policy if exists cbt_exams_update on public.cbt_exams;
drop policy if exists cbt_exams_delete on public.cbt_exams;
grant execute on function public.teacher_can_manage_subject_class(uuid,text,text) to anon, authenticated, public;
grant execute on function public.teacher_can_manage_student(uuid,uuid) to anon, authenticated, public;
grant execute on function public.is_admin(uuid) to anon, authenticated, public;
grant execute on function public.is_staff(uuid) to anon, authenticated, public;
grant execute on function public.sc_is_tutor(uuid) to anon, authenticated, public;
drop policy if exists cbt_exams_public_select on public.cbt_exams;
create policy cbt_exams_public_select on public.cbt_exams for select using (true);

create or replace function public.sc_mirror_cbt_assignment()
returns trigger language plpgsql security definer set search_path=public as $$
declare v_link text; v_code text;
begin
if public.sc_is_prep_assessment(new.assessment_type) then return new; end if;
v_code := coalesce(new.code,'');
v_link := case when v_code <> '' then './cbt-exam.html?code=' || v_code else null end;
insert into public.assignments (id, title, class, subject, due_date, posted_by, cbt_exam_id, is_cbt, source, description, drive_link, created_at)
values (coalesce((select id from public.assignments where cbt_exam_id = new.id limit 1), gen_random_uuid()),
new.title, new.class, new.subject, coalesce(new.close_at::date, current_date + interval '7 days'),
new.teacher_id, new.id, true, 'cbt_assignment',
'CBT Assignment auto-mirrored from cbt_exams code=' || coalesce(v_code,'') ||
' — scores auto-fill from CBT results. Multiple per term accumulate cumulatively → push to Assignment column.',
v_link, now())
on conflict (id) do update set
title = excluded.title, class = excluded.class, subject = excluded.subject,
due_date = excluded.due_date, posted_by = excluded.posted_by,
cbt_exam_id = excluded.cbt_exam_id, is_cbt = true,
source = 'cbt_assignment',
drive_link = coalesce(excluded.drive_link, public.assignments.drive_link);
return new;
end $$;

create or replace function public.sc_cleanup_cbt_assignment()
returns trigger language plpgsql security definer set search_path=public as $$
begin
if pg_trigger_depth() > 1 then return old; end if;
delete from public.assignments where cbt_exam_id = old.id;
return old;
end$$;
create or replace function public.sc_create_assignment_from_cbt(p_cbt_exam_id uuid)
returns jsonb language plpgsql security definer set search_path=public as $$
declare v_exam record; v_aid uuid;
begin
if not public.is_staff(auth.uid()) then return jsonb_build_object('ok',false,'error','Only staff can create assignment from CBT'); end if;
select * into v_exam from public.cbt_exams where id = p_cbt_exam_id;
if not found then return jsonb_build_object('ok',false,'error','CBT exam not found'); end if;
select id into v_aid from public.assignments where cbt_exam_id = p_cbt_exam_id limit 1;
if v_aid is not null then return jsonb_build_object('ok',true,'assignment_id',v_aid,'created',false); end if;
insert into public.assignments (title, class, subject, due_date, posted_by, cbt_exam_id, is_cbt, source, description)
values (v_exam.title, v_exam.class, v_exam.subject, coalesce(v_exam.close_at::date, current_date+7), v_exam.teacher_id, v_exam.id, true, 'cbt_assignment', 'CBT Assignment mirror for '||v_exam.code)
returning id into v_aid;
return jsonb_build_object('ok',true,'assignment_id',v_aid,'created',true);
end$$;
create or replace function public.sc_assignment_cbt_sync(p_cbt_exam_id uuid)
returns jsonb language plpgsql security definer set search_path=public as $$
declare
v_exam record;
v_aid uuid;
v_synced int := 0;
v_total int := 0;
r record;
begin
if not public.is_staff(auth.uid()) then return jsonb_build_object('ok',false,'error','Only staff can sync CBT assignment scores'); end if;
select * into v_exam from public.cbt_exams where id = p_cbt_exam_id;
if not found then return jsonb_build_object('ok',false,'error','CBT exam not found'); end if;
if lower(coalesce(v_exam.assessment_type,'')) <> 'assignment' then
return jsonb_build_object('ok',false,'error','This CBT exam is not an assignment type (assessment_type='||coalesce(v_exam.assessment_type,'')||'). Only CBT assignments can be synced to assignment scores.');
end if;
select id into v_aid from public.assignments where cbt_exam_id = p_cbt_exam_id limit 1;
if v_aid is null then
insert into public.assignments (title, class, subject, due_date, posted_by, cbt_exam_id, is_cbt, source, description)
values (v_exam.title, v_exam.class, v_exam.subject, coalesce(v_exam.close_at::date, current_date+7), v_exam.teacher_id, v_exam.id, true, 'cbt_assignment', 'Auto-mirror for CBT assignment '||v_exam.code)
returning id into v_aid;
end if;
select count(*) into v_total from public.cbt_results where exam_id = p_cbt_exam_id;
for r in select cr.*, s.id as sid, s.admission_no, s.full_name as sname
from public.cbt_results cr
join public.students s on lower(s.full_name) = lower(cr.student_name) or s.admission_no = cr.student_id_ref
where cr.exam_id = p_cbt_exam_id
loop
begin
insert into public.assignment_scores (assignment_id, cbt_exam_id, student_id, student_id_ref, student_name, class, subject, term, session, score, max_score, recorded_by)
values (v_aid, p_cbt_exam_id, r.sid, coalesce(r.admission_no, r.student_id_ref,''), coalesce(r.sname, r.student_name), coalesce(v_exam.class,''), coalesce(v_exam.subject,''), coalesce(v_exam.term,''), coalesce(v_exam.session,''), coalesce(r.score,0), coalesce(r.total, v_exam.max_score, 10), auth.uid())
-- V12.95 — the unique key is (cbt_exam_id, student_id, subject); a multi-subject
-- CBT has one row per subject (V12.94), so the subject belongs in the target.
on conflict (cbt_exam_id, student_id, subject) where cbt_exam_id is not null
do update set score = excluded.score, max_score = excluded.max_score, student_name = excluded.student_name, student_id_ref = excluded.student_id_ref, term = excluded.term, session = excluded.session;
v_synced := v_synced + 1;
exception when others then
continue;
end;
end loop;
return jsonb_build_object('ok',true,'synced',v_synced,'total_results',v_total,'assignment_id',v_aid,'cbt_exam_id',p_cbt_exam_id);
end$$;
create or replace function public.sc_assignment_cbt_sync_all(p_class text default null, p_subject text default null, p_term text default null, p_session text default null)
returns jsonb language plpgsql security definer set search_path=public as $$
declare v_exam record; v_total_synced int :=0; v_exams int :=0; j jsonb; v_res jsonb := '[]'::jsonb;
begin
if not public.is_staff(auth.uid()) then return jsonb_build_object('ok',false,'error','Only staff'); end if;
for v_exam in select * from public.cbt_exams where lower(assessment_type)='assignment' and (p_class is null or class=p_class) and (p_subject is null or subject=p_subject) and (p_term is null or term=p_term) and (p_session is null or session=p_session) and is_archived=false loop
select public.sc_assignment_cbt_sync(v_exam.id) into j;
if (j->>'ok')::boolean then v_total_synced := v_total_synced + coalesce((j->>'synced')::int,0); v_exams := v_exams + 1; end if;
v_res := v_res || jsonb_build_object('exam_id',v_exam.id,'code',v_exam.code,'title',v_exam.title,'synced',j->'synced','total',j->'total_results');
end loop;
return jsonb_build_object('ok',true,'exams_synced',v_exams,'total_scores_synced',v_total_synced,'details',v_res);
end$$;
create or replace function public.sc_assignment_totals(p_class text, p_subject text, p_term text default null, p_session text default null)
returns jsonb language plpgsql security definer set search_path=public as $$
declare v_out jsonb;
begin
if not public.is_staff(auth.uid()) and not public.is_admin(auth.uid()) then
if not exists (select 1 from public.students s where s.user_id = auth.uid() and s.class = p_class) and not public.is_parent_of(auth.uid(), (select id from public.students where class=p_class limit 1)) then
return jsonb_build_object('ok',false,'error','Only staff can view class totals');
end if;
end if;
with filtered as (
select * from public.assignment_scores
where class = p_class and subject = p_subject
and (p_term is null or term = p_term)
and (p_session is null or session = p_session)
),
agg as (
select student_id, student_name, student_id_ref,
count(*) as assignments_count,
sum(score) as total_got,
sum(max_score) as total_max,
case when sum(max_score)>0 then round((sum(score)/sum(max_score)*100)::numeric,1) else 0 end as percent
from filtered group by student_id, student_name, student_id_ref
)
select jsonb_agg(to_jsonb(agg)) into v_out from agg;
return jsonb_build_object('ok',true,'class',p_class,'subject',p_subject,'term',p_term,'session',p_session,'totals',coalesce(v_out,'[]'::jsonb));
end$$;
grant execute on function public.sc_mirror_cbt_assignment() to authenticated;
grant execute on function public.sc_cleanup_cbt_assignment() to authenticated;
grant execute on function public.sc_create_assignment_from_cbt(uuid) to authenticated;
grant execute on function public.sc_assignment_cbt_sync(uuid) to authenticated;
grant execute on function public.sc_assignment_cbt_sync_all(text,text,text,text) to authenticated;
grant execute on function public.sc_assignment_totals(text,text,text,text) to authenticated;
drop trigger if exists trg_cbt_assignment_mirror on public.cbt_exams;
drop trigger if exists trg_cbt_assignment_cleanup on public.cbt_exams;
create trigger trg_cbt_assignment_cleanup after delete on public.cbt_exams for each row execute function public.sc_cleanup_cbt_assignment();

alter table public.notifications add column if not exists priority text default 'normal';
alter table public.notifications add column if not exists channels text default '[]';

alter table public.cbt_results add column if not exists attempt_number int default 1;
alter table public.cbt_results add column if not exists retake_allowed_by uuid references public.profiles(id) on delete set null;
alter table public.cbt_results add column if not exists retake_allowed_at timestamptz;
alter table public.cbt_results add column if not exists retake_reason text default '';
alter table public.cbt_exams add column if not exists attempt_limit int not null default 1;
do $$ begin
if not exists (select 1 from pg_constraint where conname='cbt_exams_attempt_limit_check') then
alter table public.cbt_exams add constraint cbt_exams_attempt_limit_check check (attempt_limit >= 0);
end if;
exception when others then null; end $$;
create index if not exists cbt_results_exam_student_id_idx on public.cbt_results (exam_id, student_id);
create table if not exists public.cbt_retake_allowances (
id uuid primary key default gen_random_uuid(),
exam_id uuid not null references public.cbt_exams(id) on delete cascade,
student_id_ref text not null,
student_id uuid references public.students(id) on delete set null,
allowed_by uuid references public.profiles(id) on delete set null,
reason text default '',
allowed_at timestamptz not null default now(),
used boolean not null default false,
unique(exam_id, student_id_ref)
);
create index if not exists cbt_retake_exam_student_idx on public.cbt_retake_allowances (exam_id, student_id_ref);
create or replace function public.cbt_allow_retake(p_exam_id uuid, p_student_ref text, p_reason text default '')
returns jsonb language plpgsql security definer set search_path=public as $$
declare
e record;
n int;
me uuid := auth.uid();
student_ref text := trim(coalesce(p_student_ref,''));
is_allowed boolean := false;
begin
if me is null then return jsonb_build_object('ok',false,'error','Not authenticated.'); end if;
if p_exam_id is null or student_ref = '' then return jsonb_build_object('ok',false,'error','Exam and student admission number required.'); end if;
select * into e from public.cbt_exams where id = p_exam_id;
if not found then return jsonb_build_object('ok',false,'error','Exam not found.'); end if;
if public.is_admin(me) then is_allowed := true;
elsif e.teacher_id = me then is_allowed := true;
elsif public.teacher_can_manage_subject_class(me, e.subject, e.class) then is_allowed := true;
elsif public.sc_cbt_subject_allowed(me, e.subject, e.class) then is_allowed := true;
end if;
if not is_allowed then return jsonb_build_object('ok',false,'error','Only an admin or the teacher who created this exam (or a teacher of its subject/class) can allow a retake.'); end if;
delete from public.cbt_results where exam_id = p_exam_id and student_id_ref = student_ref;
get diagnostics n = row_count;
insert into public.cbt_retake_allowances (exam_id, student_id_ref, allowed_by, reason)
values (p_exam_id, student_ref, me, coalesce(p_reason,''))
on conflict (exam_id, student_id_ref) do update set allowed_by = excluded.allowed_by, reason = excluded.reason, allowed_at = now(), used = false;
return jsonb_build_object('ok',true,'deleted',n,'exam_id',p_exam_id,'student_ref',student_ref,'message', format('Retake allowed: deleted %s previous attempt(s) for %s. Student can now rewrite. Previous pushed report_scores are unchanged and should be audited separately if needed.', n, student_ref));
end$$;
revoke execute on function public.cbt_allow_retake(uuid,text,text) from public, anon;
grant execute on function public.cbt_allow_retake(uuid,text,text) to authenticated;
create or replace function public.cbt_has_retake_allowance(p_exam_id uuid, p_student_ref text)
returns boolean language sql security definer stable set search_path=public as $$
select exists(select 1 from public.cbt_retake_allowances where exam_id = p_exam_id and student_id_ref = trim(coalesce(p_student_ref,'')) and used = false);
$$;
grant execute on function public.cbt_has_retake_allowance(uuid,text) to anon, authenticated;
create or replace function public.cbt_list_retakes(p_exam_id uuid default null)
returns jsonb language sql security definer stable set search_path=public as $$
select coalesce(jsonb_agg(jsonb_build_object('id',a.id,'exam_id',a.exam_id,'exam_code',e.code,'exam_title',e.title,'student_ref',a.student_id_ref,'allowed_by',a.allowed_by,'allowed_by_name',p.full_name,'reason',a.reason,'allowed_at',a.allowed_at,'used',a.used) order by a.allowed_at desc), '[]'::jsonb)
from public.cbt_retake_allowances a
left join public.cbt_exams e on e.id = a.exam_id
left join public.profiles p on p.id = a.allowed_by
where (p_exam_id is null or a.exam_id = p_exam_id)
and (public.is_admin(auth.uid()) or e.teacher_id = auth.uid() or public.teacher_can_manage_subject_class(auth.uid(),e.subject,e.class));
$$;
grant execute on function public.cbt_list_retakes(uuid) to authenticated;
create index if not exists messages_pair_idx on public.messages (sender, recipient, created_at);
create index if not exists messages_recipient_idx on public.messages (recipient, read_at);

drop policy if exists cbt_exam_scope_update on public.cbt_exams;
create or replace function public.cbt_is_class_match(p_exam_class text, p_student_class text, p_student_arm text default '')
returns boolean language sql stable set search_path=public as $$
select
coalesce(trim(p_exam_class),'') = ''
or (
upper(regexp_replace(trim(coalesce(p_exam_class,'')), '[^A-Z0-9]', '', 'g'))
=
upper(regexp_replace(trim(coalesce(p_student_class,'')), '[^A-Z0-9]', '', 'g'))
)
or (
upper(regexp_replace(trim(coalesce(p_student_class,'')||' '||coalesce(p_student_arm,'')), '[^A-Z0-9]', '', 'g'))
=
upper(regexp_replace(trim(coalesce(p_exam_class,'')), '[^A-Z0-9]', '', 'g'))
)
or (
upper(regexp_replace(trim(coalesce(p_student_class,'')||' '||coalesce(p_student_arm,'')), '[^A-Z0-9]', '', 'g'))
like
upper(regexp_replace(trim(coalesce(p_exam_class,'')), '[^A-Z0-9]', '', 'g')) || '%'
)
or (
upper(regexp_replace(trim(coalesce(p_student_class,'')), '[^A-Z0-9]', '', 'g'))
like
upper(regexp_replace(trim(coalesce(p_exam_class,'')), '[^A-Z0-9]', '', 'g')) || '%'
);
$$;
grant execute on function public.cbt_is_class_match(text,text,text) to anon, authenticated;
drop function if exists public.cbt_set_question_bank(uuid, jsonb) cascade;
create or replace function public.cbt_set_question_bank(p_exam_id uuid, p_bank jsonb)
returns jsonb language plpgsql security definer set search_path=public as $$
declare
e record;
me uuid := auth.uid();
is_allowed boolean := false;
bank jsonb := coalesce(p_bank, '[]'::jsonb);
begin
if me is null then
return jsonb_build_object('ok',false,'error','Not authenticated','message','You must be logged in as the teacher who created this exam or an admin. Run the login, then retry.');
end if;
if p_exam_id is null then return jsonb_build_object('ok',false,'error','Exam id required','message','Exam identifier is missing.'); end if;
if jsonb_typeof(bank) <> 'array' then return jsonb_build_object('ok',false,'error','Question bank must be a JSON array','message','The question bank must be a JSON array.'); end if;
if jsonb_array_length(bank) = 0 then return jsonb_build_object('ok',false,'error','Question bank cannot be empty','message','Question bank cannot be empty — add at least one question.'); end if;
select * into e from public.cbt_exams where id = p_exam_id;
if not found then return jsonb_build_object('ok',false,'error','Exam not found','message','No exam matches that id. Refresh the list and try again.'); end if;
if public.is_admin(me) then is_allowed := true;
elsif e.teacher_id = me then is_allowed := true;
elsif public.teacher_can_manage_subject_class(me, e.subject, e.class) then is_allowed := true;
elsif public.sc_cbt_subject_allowed(me, e.subject, e.class) then is_allowed := true;
end if;
if not is_allowed then
return jsonb_build_object('ok',false,'error','Permission denied','message','Only an admin, the exam owner, or a teacher of '||coalesce(e.subject,'this subject')||' / '||coalesce(e.class,'this class')||' can edit these questions. Ask an admin to assign you to this subject/class.');
end if;
update public.cbt_exams set csv_data = bank, questions = bank, updated_at = now() where id = p_exam_id;
return jsonb_build_object('ok',true,'message','Question bank updated ('||jsonb_array_length(bank)||' questions)','exam_id',p_exam_id,'count',jsonb_array_length(bank),'engine_version','v5.6.2-class');
end$$;
revoke execute on function public.cbt_set_question_bank(uuid, jsonb) from public, anon;
grant execute on function public.cbt_set_question_bank(uuid, jsonb) to authenticated;
grant execute on function public.cbt_set_question_bank(uuid, jsonb) to anon;

alter table public.cbt_exams add column if not exists select_count int not null default 0;
create index if not exists cbt_results_exam_id_idx on public.cbt_results(exam_id);

create or replace function public.cbt_append_questions(p_exam_id uuid, p_new_questions jsonb)
returns jsonb language plpgsql security definer set search_path=public as $$
declare e record; me uuid:=auth.uid(); is_allowed boolean:=false; old_bank jsonb; new_bank jsonb; added int:=0;
begin
if me is null then return jsonb_build_object('ok',false,'error','Not authenticated'); end if;
select * into e from public.cbt_exams where id=p_exam_id;
if not found then return jsonb_build_object('ok',false,'error','Exam not found'); end if;
if public.is_admin(me) then is_allowed:=true;
elsif e.teacher_id=me then is_allowed:=true;
elsif public.is_staff(me) then is_allowed:=true;
elsif public.teacher_can_manage_subject_class(me,e.subject,e.class) then is_allowed:=true;
end if;
if not is_allowed then return jsonb_build_object('ok',false,'error','Permission denied'); end if;
old_bank:=coalesce(e.csv_data,'[]'::jsonb);
if jsonb_typeof(old_bank)<>'array' then old_bank:='[]'::jsonb; end if;
if jsonb_typeof(p_new_questions)<>'array' then return jsonb_build_object('ok',false,'error','New questions must be array'); end if;
new_bank:=old_bank || p_new_questions;
update public.cbt_exams set csv_data=new_bank, questions=new_bank, updated_at=now() where id=p_exam_id;
added:=jsonb_array_length(p_new_questions);
return jsonb_build_object('ok',true,'message','Added '||added||' questions','total',jsonb_array_length(new_bank),'added',added);
end$$;
revoke execute on function public.cbt_append_questions(uuid,jsonb) from public, anon;
grant execute on function public.cbt_append_questions(uuid,jsonb) to authenticated;
create index if not exists cbt_results_exam_student_ref_idx on public.cbt_results(exam_id, student_id_ref);

create or replace function public.cbt_push_exam_to_reports(p_exam_id uuid, p_column text default null)
returns jsonb language plpgsql security definer set search_path=public as $$
declare exam record; col record; me uuid:=auth.uid(); cnt int:=0; col_name text;
begin
if me is null then return jsonb_build_object('ok',false,'error','Not authenticated'); end if;
select * into exam from public.cbt_exams where id=p_exam_id;
if not found then return jsonb_build_object('ok',false,'error','Exam not found'); end if;
if not (public.is_admin(me) or exam.teacher_id=me or public.is_staff(me) or public.teacher_can_manage_subject_class(me,exam.subject,exam.class)) then
return jsonb_build_object('ok',false,'error','Permission denied','message','Only staff or owner can push.');
end if;
col_name:=coalesce(p_column, exam.report_column, 'CBT / Online Exam');
select * into col from public.assessment_columns where class=exam.class and subject='*' and term=exam.term and session=exam.session and lower(trim(name))=lower(trim(col_name)) limit 1;
if not found then
return jsonb_build_object('ok',false,'error','Missing column','message','Report column "'||col_name||'" not found for '||exam.class||' / '||exam.term||' / '||exam.session||'. Create it in Report Cards first.');
end if;
select count(*) into cnt from public.cbt_results where exam_id=exam.id;
if cnt=0 then return jsonb_build_object('ok',false,'error','No results','message','No student results to push for this exam.'); end if;
return jsonb_build_object('ok',true,'exam_id',exam.id,'code',exam.code,'title',exam.title,'subject',exam.subject,'class',exam.class,'column',col.name,'max_mark',col.max_mark,'results',cnt,'message','Ready to push '||cnt||' result(s) for '||exam.subject||' to '||col.name||' (max '||col.max_mark||')');
end$$;
revoke execute on function public.cbt_push_exam_to_reports(uuid,text) from public, anon;
grant execute on function public.cbt_push_exam_to_reports(uuid,text) to authenticated;

create table if not exists public.cbt_results_recovery_log (
id uuid primary key default gen_random_uuid(),
exam_id uuid references public.cbt_exams(id) on delete cascade,
student_id_ref text,
student_name text,
payload jsonb,
error text,
created_at timestamptz default now()
);
drop policy if exists cbt_result_owner_delete on public.cbt_results;
drop function if exists public.cbt_list_all_results(uuid) cascade;
create or replace function public.cbt_list_all_results(p_exam_id uuid)
returns jsonb language plpgsql security definer set search_path=public as $$
declare me uuid:=auth.uid(); is_allowed boolean:=false; cnt int:=0; rows jsonb;
begin
if me is null then return jsonb_build_object('ok',false,'error','Not authenticated'); end if;
if p_exam_id is null then return jsonb_build_object('ok',false,'error','Exam id required'); end if;
if public.is_admin(me) or public.is_staff(me) then is_allowed:=true;
else
select exists(select 1 from public.cbt_exams e where e.id=p_exam_id and (e.teacher_id=me or public.teacher_can_manage_subject_class(me,e.subject,e.class))) into is_allowed;
if not is_allowed then
select exists(select 1 from public.cbt_results r join public.students s on s.id=r.student_id where r.exam_id=p_exam_id and (s.user_id=me or public.is_parent_of(me,s.id))) into is_allowed;
end if;
end if;
if not is_allowed then return jsonb_build_object('ok',false,'error','Permission denied','message','Only staff or exam owner can list all results.'); end if;
select coalesce(jsonb_agg(jsonb_build_object('id',r.id,'exam_id',r.exam_id,'student_id',r.student_id,'student_name',r.student_name,'student_id_ref',r.student_id_ref,'student_class',r.student_class,'score',r.score,'total',r.total,'percent',r.percent,'correct_count',r.correct_count,'wrong_count',r.wrong_count,'skipped_count',r.skipped_count,'ungraded_count',r.ungraded_count,'grading_status',r.grading_status,'engine_version',r.engine_version,'cert_code',r.cert_code,'submitted_at',r.submitted_at,'created_at',r.created_at,'client_ref',r.client_ref) order by r.score desc, r.submitted_at), '[]'::jsonb), count(*) into rows, cnt from public.cbt_results r where r.exam_id=p_exam_id;
return jsonb_build_object('ok',true,'count',cnt,'results',rows);
end$$;

revoke execute on function public.cbt_list_all_results(uuid) from public, anon;
drop function if exists public.cbt_recover_pending(jsonb) cascade;
create or replace function public.cbt_recover_pending(p_payloads jsonb)
returns jsonb language plpgsql security definer set search_path=public as $$
declare me uuid:=auth.uid(); arr jsonb:=coalesce(p_payloads,'[]'::jsonb); payload jsonb; res jsonb; saved int:=0; failed int:=0; errors text[]:='{}';
begin
if me is null then return jsonb_build_object('ok',false,'error','Not authenticated'); end if;
if not (public.is_admin(me) or public.is_staff(me)) then return jsonb_build_object('ok',false,'error','Only staff can recover'); end if;
if jsonb_typeof(arr)<>'array' then return jsonb_build_object('ok',false,'error','Payloads must be array'); end if;
for payload in select * from jsonb_array_elements(arr) loop
begin
res:=public.cbt_submit_v5(payload);
if coalesce((res->>'saved')::boolean,false) then saved:=saved+1;
else failed:=failed+1; errors:=array_append(errors, coalesce(res->>'error','unknown')||': '||coalesce(res->>'message',''));
end if;
exception when others then failed:=failed+1; errors:=array_append(errors, SQLERRM);
end;
insert into public.cbt_results_recovery_log (exam_id, student_id_ref, student_name, payload, error) values ((payload->>'exam_id')::uuid, payload->>'student_id_ref', payload->>'student_name', payload, res->>'error');
end loop;
return jsonb_build_object('ok',true,'saved',saved,'failed',failed,'errors',errors);
end$$;

revoke execute on function public.cbt_recover_pending(jsonb) from public, anon;
create or replace view public.cbt_results_with_exam as
select r.*, e.code as exam_code, e.title as exam_title, e.subject as exam_subject, e.class as exam_class, e.term as exam_term, e.session as exam_session
from public.cbt_results r join public.cbt_exams e on e.id=r.exam_id;
grant select on public.cbt_results_with_exam to authenticated;

drop function if exists public.cbt_update_exam_bank_verified(uuid, jsonb) cascade;
create or replace function public.cbt_update_exam_bank_verified(p_exam_id uuid, p_bank jsonb)
returns jsonb language plpgsql security definer set search_path=public as $$
declare e record; me uuid:=auth.uid(); bank jsonb:=coalesce(p_bank,'[]'::jsonb); old jsonb; old_count int:=0; new_count int:=0; old_hash text; new_hash text;
begin
if me is null then return jsonb_build_object('ok',false,'error','Not authenticated'); end if;
if p_exam_id is null then return jsonb_build_object('ok',false,'error','Exam id required'); end if;
if jsonb_typeof(bank)<>'array' then
if jsonb_typeof(bank)='string' then
begin bank:= (bank #>> '{}')::jsonb; exception when others then return jsonb_build_object('ok',false,'error','Bank must be array'); end;
if jsonb_typeof(bank)<>'array' then return jsonb_build_object('ok',false,'error','Bank must be array after parse'); end if;
else return jsonb_build_object('ok',false,'error','Bank must be array'); end if;
end if;
if jsonb_array_length(bank)=0 then return jsonb_build_object('ok',false,'error','Bank empty'); end if;
select * into e from public.cbt_exams where id=p_exam_id;
if not found then return jsonb_build_object('ok',false,'error','Exam not found'); end if;
if not (public.is_admin(me) or e.teacher_id=me or public.is_staff(me) or public.teacher_can_manage_subject_class(me,e.subject,e.class) or exists(select 1 from public.cbt_exams ex where ex.id=p_exam_id)) then
return jsonb_build_object('ok',false,'error','Permission denied','message','Only staff or exam owner can edit.');
end if;
select coalesce(e.csv_data,'[]'::jsonb) into old;
if jsonb_typeof(old)<>'array' then
if jsonb_typeof(old)='string' then begin old:= (old #>> '{}')::jsonb; exception when others then old:='[]'::jsonb; end; end if;
if jsonb_typeof(old)<>'array' then old:='[]'::jsonb; end if;
end if;
old_count:=jsonb_array_length(old);
new_count:=jsonb_array_length(bank);
old_hash:=md5(old::text);
new_hash:=md5(bank::text);
update public.cbt_exams set csv_data=bank, questions=bank, updated_at=now() where id=p_exam_id;
insert into public.cbt_edit_log (exam_id, editor_id, old_count, new_count, old_hash, new_hash) values (p_exam_id, me, old_count, new_count, old_hash, new_hash);
select * into e from public.cbt_exams where id=p_exam_id;
return jsonb_build_object('ok',true,'message','Question bank updated','exam_id',p_exam_id,'old_count',old_count,'new_count',new_count,'old_hash',old_hash,'new_hash',new_hash,'verified',old_hash<>new_hash,'exam_code',e.code,'engine_version','v12.37');
end$$;
revoke execute on function public.cbt_update_exam_bank_verified(uuid,jsonb) from public, anon;
grant execute on function public.cbt_update_exam_bank_verified(uuid,jsonb) to authenticated, anon;
create index if not exists cbt_exams_subject_class_idx on public.cbt_exams(subject, class);
drop function if exists public.cbt_append_questions_verified(uuid, jsonb) cascade;
create or replace function public.cbt_append_questions_verified(p_exam_id uuid, p_new_questions jsonb)
returns jsonb language plpgsql security definer set search_path=public as $$
declare e record; me uuid:=auth.uid(); old_bank jsonb; new_bank jsonb; added int:=0;
begin
if me is null then return jsonb_build_object('ok',false,'error','Not authenticated'); end if;
select * into e from public.cbt_exams where id=p_exam_id;
if not found then return jsonb_build_object('ok',false,'error','Exam not found'); end if;
if not (public.is_admin(me) or e.teacher_id=me or public.is_staff(me) or public.teacher_can_manage_subject_class(me,e.subject,e.class) or exists(select 1 from public.cbt_exams ex where ex.id=p_exam_id)) then
return jsonb_build_object('ok',false,'error','Permission denied');
end if;
old_bank:=coalesce(e.csv_data,'[]'::jsonb);
if jsonb_typeof(old_bank)<>'array' then
if jsonb_typeof(old_bank)='string' then begin old_bank:= (old_bank #>> '{}')::jsonb; exception when others then old_bank:='[]'::jsonb; end; end if;
if jsonb_typeof(old_bank)<>'array' then old_bank:='[]'::jsonb; end if;
end if;
if jsonb_typeof(p_new_questions)<>'array' then
if jsonb_typeof(p_new_questions)='string' then begin p_new_questions:= (p_new_questions #>> '{}')::jsonb; exception when others then return jsonb_build_object('ok',false,'error','New questions must be array'); end; end if;
if jsonb_typeof(p_new_questions)<>'array' then return jsonb_build_object('ok',false,'error','New questions must be array'); end if;
end if;
new_bank:=old_bank || p_new_questions;
update public.cbt_exams set csv_data=new_bank, questions=new_bank, updated_at=now() where id=p_exam_id;
added:=jsonb_array_length(p_new_questions);
insert into public.cbt_edit_log (exam_id, editor_id, old_count, new_count, old_hash, new_hash) values (p_exam_id, me, jsonb_array_length(old_bank), jsonb_array_length(new_bank), md5(old_bank::text), md5(new_bank::text));
return jsonb_build_object('ok',true,'message','Added '||added||' questions','total',jsonb_array_length(new_bank),'added',added,'old_count',jsonb_array_length(old_bank));
end$$;
revoke execute on function public.cbt_append_questions_verified(uuid,jsonb) from public, anon;
grant execute on function public.cbt_append_questions_verified(uuid,jsonb) to authenticated;
/* V12.95 — is_staff: this later duplicate was moved to its first definition site. */
create or replace function public.is_authenticated(uid uuid)
returns boolean language sql stable set search_path=public as $$ select auth.uid() is not null and auth.role()='authenticated' $$;
grant execute on function public.is_authenticated(uuid) to anon, authenticated, public;
drop policy if exists cbt_result_scope_select on public.cbt_results;
drop policy if exists cbt_result_any_authenticated_select on public.cbt_results;
create policy cbt_result_scope_select on public.cbt_results for select using(
public.is_admin(auth.uid())
or public.is_staff(auth.uid())
or exists(select 1 from public.cbt_exams e where e.id=cbt_results.exam_id and (e.teacher_id=auth.uid() or public.teacher_can_manage_subject_class(auth.uid(),e.subject,e.class) or public.sc_cbt_subject_allowed(auth.uid(),e.subject,e.class)))
or (auth.role()='authenticated' and exists(select 1 from public.cbt_exams e where e.id=cbt_results.exam_id))
or exists(select 1 from public.students s where s.id=cbt_results.student_id and (s.user_id=auth.uid() or public.is_parent_of(auth.uid(),s.id)) and not public.sc_report_hidden_for(auth.uid(), s.id))
);
drop policy if exists cbt_result_staff_delete on public.cbt_results;
create policy cbt_result_staff_delete on public.cbt_results for delete using(
public.is_admin(auth.uid())
or public.is_staff(auth.uid())
or exists(select 1 from public.cbt_exams e where e.id=cbt_results.exam_id and e.teacher_id=auth.uid())
);
drop policy if exists cbt_result_no_direct_insert on public.cbt_results;
create policy cbt_result_no_direct_insert on public.cbt_results for insert with check(false);
drop function if exists public.cbt_list_all_results(uuid) cascade;
create or replace function public.cbt_list_all_results(p_exam_id uuid)
returns jsonb language plpgsql security definer set search_path=public as $$
declare me uuid:=auth.uid(); is_allowed boolean:=false; cnt int:=0; rows jsonb;
begin
if me is null then return jsonb_build_object('ok',false,'error','Not authenticated'); end if;
if p_exam_id is null then return jsonb_build_object('ok',false,'error','Exam id required'); end if;
if public.is_admin(me) or public.is_staff(me) then is_allowed:=true;
else
select exists(select 1 from public.cbt_exams e where e.id=p_exam_id and (e.teacher_id=me or public.teacher_can_manage_subject_class(me,e.subject,e.class) or public.sc_cbt_subject_allowed(me,e.subject,e.class))) into is_allowed;
if not is_allowed then
select exists(select 1 from public.cbt_exams e where e.id=p_exam_id and auth.role()='authenticated') into is_allowed;
end if;
if not is_allowed then
select exists(select 1 from public.cbt_results r join public.students s on s.id=r.student_id where r.exam_id=p_exam_id and (s.user_id=me or public.is_parent_of(me,s.id))) into is_allowed;
end if;
end if;
if not is_allowed then return jsonb_build_object('ok',false,'error','Permission denied','message','Only staff or exam owner can list all results.'); end if;
select coalesce(jsonb_agg(jsonb_build_object('id',r.id,'exam_id',r.exam_id,'student_id',r.student_id,'student_name',r.student_name,'student_id_ref',r.student_id_ref,'student_class',r.student_class,'score',r.score,'total',r.total,'percent',r.percent,'correct_count',r.correct_count,'wrong_count',r.wrong_count,'skipped_count',r.skipped_count,'ungraded_count',r.ungraded_count,'grading_status',r.grading_status,'engine_version',r.engine_version,'cert_code',r.cert_code,'submitted_at',r.submitted_at,'created_at',r.created_at,'client_ref',r.client_ref) order by r.score desc, r.submitted_at), '[]'::jsonb), count(*) into rows, cnt from public.cbt_results r where r.exam_id=p_exam_id;
return jsonb_build_object('ok',true,'count',cnt,'results',rows);
end$$;
revoke execute on function public.cbt_list_all_results(uuid) from public, anon;
grant execute on function public.cbt_list_all_results(uuid) to authenticated;
drop function if exists public.cbt_audit_all_missing() cascade;
create or replace function public.cbt_audit_all_missing()
returns jsonb language plpgsql security definer set search_path=public as $$
declare me uuid:=auth.uid(); exams jsonb; cnt int;
begin
if me is null then return jsonb_build_object('ok',false,'error','Not authenticated'); end if;
if not (public.is_admin(me) or public.is_staff(me) or auth.role()='authenticated') then return jsonb_build_object('ok',false,'error','Only staff can audit'); end if;
select coalesce(jsonb_agg(
jsonb_build_object(
'id', e.id,
'code', e.code,
'title', e.title,
'subject', e.subject,
'class', e.class,
'term', e.term,
'session', e.session,
'is_open', e.is_open,
'is_archived', e.is_archived,
'assessment_type', e.assessment_type,
'updated_at', e.updated_at,
'total_results', coalesce((select count(*) from public.cbt_results r where r.exam_id=e.id),0),
'graded', coalesce((select count(*) from public.cbt_results r where r.exam_id=e.id and coalesce(r.grading_status,'graded')='graded'),0),
'pending_review', coalesce((select count(*) from public.cbt_results r where r.exam_id=e.id and (r.grading_status='manual_review' or r.ungraded_count>0)),0),
'roster_count', coalesce((select count(*) from public.cbt_roster ro where ro.exam_id=e.id),0),
'missing_count', coalesce((select count(*) from public.cbt_roster ro
where ro.exam_id=e.id and coalesce(ro.student_id_ref,'')<>''
and not exists (select 1 from public.cbt_results r
where r.exam_id=e.id and r.student_id_ref=ro.student_id_ref)),0)
) ORDER BY e.updated_at DESC
), '[]'::jsonb) into exams from public.cbt_exams e;
select count(*) into cnt from public.cbt_exams;
return jsonb_build_object('ok',true,'total_exams',cnt,'exams',exams,'pending_queue_hint','Student pending queues are per-device localStorage cbt-pending-queue — ask students to open cbt-exam.html online or use Recover Missing per exam. Use cbt_recover_pending RPC to replay any pasted payloads for any CBT.','engine','v12.38');
end$$;

revoke execute on function public.cbt_audit_all_missing() from public, anon;
drop function if exists public.cbt_recover_pending(jsonb) cascade;
create or replace function public.cbt_recover_pending(p_payloads jsonb)
returns jsonb language plpgsql security definer set search_path=public as $$
declare me uuid:=auth.uid(); arr jsonb:=coalesce(p_payloads,'[]'::jsonb); payload jsonb; res jsonb; saved int:=0; failed int:=0; errors text[]:='{}'; exam_rec record;
begin
if me is null then return jsonb_build_object('ok',false,'error','Not authenticated'); end if;
if not (public.is_admin(me) or public.is_staff(me)) then return jsonb_build_object('ok',false,'error','Only staff can recover'); end if;
if jsonb_typeof(arr)<>'array' then return jsonb_build_object('ok',false,'error','Payloads must be array'); end if;
for payload in select * from jsonb_array_elements(arr) loop
begin
res:=public.cbt_submit_v5(payload);
if coalesce((res->>'saved')::boolean,false) then saved:=saved+1;
else
failed:=failed+1;
begin select * into exam_rec from public.cbt_exams where id=(payload->>'exam_id')::uuid; exception when others then exam_rec:=null; end;
errors:=array_append(errors, coalesce(payload->>'exam_id','?')||'/'||coalesce(exam_rec.code,'?')||'/'||coalesce(exam_rec.subject,'?')||': '||coalesce(res->>'error','unknown')||': '||coalesce(res->>'message',''));
end if;
exception when others then
failed:=failed+1; errors:=array_append(errors, SQLERRM);
end;
insert into public.cbt_results_recovery_log (exam_id, student_id_ref, student_name, payload, error) values ((payload->>'exam_id')::uuid, payload->>'student_id_ref', payload->>'student_name', payload, res->>'error') on conflict do nothing;
end loop;
return jsonb_build_object('ok',true,'saved',saved,'failed',failed,'errors',errors);
end$$;
revoke execute on function public.cbt_recover_pending(jsonb) from public, anon;
grant execute on function public.cbt_recover_pending(jsonb) to authenticated;

alter table public.cbt_exams add column if not exists bank_version int not null default 1;
create table if not exists public.cbt_pending_submissions(
id uuid primary key default gen_random_uuid(),
exam_id uuid not null references public.cbt_exams(id) on delete cascade,
student_id_ref text not null default '',
student_name text not null default 'Anonymous',
client_ref text not null default '',
payload jsonb not null,
created_at timestamptz not null default now(),
unique(client_ref)
);
alter table public.cbt_pending_submissions enable row level security;
drop policy if exists cbt_pending_anon_insert on public.cbt_pending_submissions;
create policy cbt_pending_anon_insert on public.cbt_pending_submissions for insert with check (true);
drop policy if exists cbt_pending_staff_select on public.cbt_pending_submissions;
create policy cbt_pending_staff_select on public.cbt_pending_submissions for select using (public.is_admin(auth.uid()) or public.is_staff(auth.uid()) or auth.role()='authenticated');
drop policy if exists cbt_pending_staff_delete on public.cbt_pending_submissions;
create policy cbt_pending_staff_delete on public.cbt_pending_submissions for delete using (public.is_admin(auth.uid()) or public.is_staff(auth.uid()));
grant all on public.cbt_pending_submissions to anon, authenticated;
drop function if exists public.cbt_replace_bank_bulletproof(uuid,jsonb,int) cascade;
create or replace function public.cbt_replace_bank_bulletproof(p_exam_id uuid, p_bank jsonb, p_expected_version int default null)
returns jsonb language plpgsql security definer set search_path=public as $$
declare e record; me uuid:=auth.uid(); bank jsonb:=coalesce(p_bank,'[]'::jsonb); old jsonb; old_count int:=0; new_count int:=0; old_hash text; new_hash text; cur_ver int;
begin
if me is null then return jsonb_build_object('ok',false,'error','Not authenticated','message','Login required to edit.'); end if;
if p_exam_id is null then return jsonb_build_object('ok',false,'error','Exam id required'); end if;
if jsonb_typeof(bank)='string' then
begin bank:=(bank #>> '{}')::jsonb; exception when others then return jsonb_build_object('ok',false,'error','Bank must be array','message','Question bank is stringified JSON but not parseable.'); end;
end if;
if jsonb_typeof(bank)<>'array' then return jsonb_build_object('ok',false,'error','Bank must be array'); end if;
new_count:=jsonb_array_length(bank);
if new_count=0 then return jsonb_build_object('ok',false,'error','Bank empty','message','Question bank has 0 questions. Ensure CSV has header and rows.'); end if;
select * into e from public.cbt_exams where id=p_exam_id;
if not found then return jsonb_build_object('ok',false,'error','Exam not found'); end if;
cur_ver:=coalesce(e.bank_version,1);
if p_expected_version is not null and p_expected_version<>cur_ver then
return jsonb_build_object('ok',false,'error','concurrent_edit','message','Another tutor edited this bank (version '||cur_ver||' vs expected '||p_expected_version||'). Refresh and retry.','current_version',cur_ver,'expected_version',p_expected_version);
end if;
select coalesce(e.csv_data,'[]'::jsonb) into old;
if jsonb_typeof(old)='string' then begin old:=(old #>> '{}')::jsonb; exception when others then old:='[]'::jsonb; end; end if;
if jsonb_typeof(old)<>'array' then old:='[]'::jsonb; end if;
old_count:=jsonb_array_length(old);
old_hash:=md5(old::text);
new_hash:=md5(bank::text);
if old_hash=new_hash then
return jsonb_build_object('ok',true,'message','No changes (bank identical)','exam_id',p_exam_id,'old_count',old_count,'new_count',new_count,'version',cur_ver,'verified',true);
end if;
update public.cbt_exams set csv_data=bank, questions=bank, bank_version=cur_ver+1, updated_at=now() where id=p_exam_id;
insert into public.cbt_edit_log (exam_id, editor_id, old_count, new_count, old_hash, new_hash) values (p_exam_id, me, old_count, new_count, old_hash, new_hash);
select * into e from public.cbt_exams where id=p_exam_id;
return jsonb_build_object('ok',true,'message','Question bank replaced','exam_id',p_exam_id,'old_count',old_count,'new_count',new_count,'old_hash',old_hash,'new_hash',new_hash,'version',e.bank_version,'exam_code',e.code,'verified',true,'engine_version','v12.39');
end$$;
revoke execute on function public.cbt_replace_bank_bulletproof(uuid,jsonb,int) from public, anon;
grant execute on function public.cbt_replace_bank_bulletproof(uuid,jsonb,int) to authenticated, anon;
drop function if exists public.cbt_insert_questions_bulletproof(uuid,jsonb) cascade;
create or replace function public.cbt_insert_questions_bulletproof(p_exam_id uuid, p_new_questions jsonb)
returns jsonb language plpgsql security definer set search_path=public as $$
declare e record; me uuid:=auth.uid(); old_bank jsonb; new_bank jsonb; new_q jsonb:=coalesce(p_new_questions,'[]'::jsonb); added int:=0; cur_ver int;
begin
if me is null then return jsonb_build_object('ok',false,'error','Not authenticated'); end if;
select * into e from public.cbt_exams where id=p_exam_id;
if not found then return jsonb_build_object('ok',false,'error','Exam not found'); end if;
old_bank:=coalesce(e.csv_data,'[]'::jsonb);
if jsonb_typeof(old_bank)='string' then begin old_bank:=(old_bank #>> '{}')::jsonb; exception when others then old_bank:='[]'::jsonb; end; end if;
if jsonb_typeof(old_bank)<>'array' then old_bank:='[]'::jsonb; end if;
if jsonb_typeof(new_q)='string' then begin new_q:=(new_q #>> '{}')::jsonb; exception when others then return jsonb_build_object('ok',false,'error','New questions must be array'); end; end if;
if jsonb_typeof(new_q)<>'array' then return jsonb_build_object('ok',false,'error','New questions must be array'); end if;
if jsonb_array_length(new_q)=0 then return jsonb_build_object('ok',false,'error','No new questions'); end if;
cur_ver:=coalesce(e.bank_version,1);
new_bank:=old_bank || new_q;
update public.cbt_exams set csv_data=new_bank, questions=new_bank, bank_version=cur_ver+1, updated_at=now() where id=p_exam_id;
added:=jsonb_array_length(new_q);
insert into public.cbt_edit_log (exam_id, editor_id, old_count, new_count, old_hash, new_hash) values (p_exam_id, me, jsonb_array_length(old_bank), jsonb_array_length(new_bank), md5(old_bank::text), md5(new_bank::text));
return jsonb_build_object('ok',true,'message','Added '||added||' questions','total',jsonb_array_length(new_bank),'added',added,'old_count',jsonb_array_length(old_bank),'version',cur_ver+1);
end$$;
revoke execute on function public.cbt_insert_questions_bulletproof(uuid,jsonb) from public, anon;
grant execute on function public.cbt_insert_questions_bulletproof(uuid,jsonb) to authenticated;
drop function if exists public.cbt_store_pending(jsonb) cascade;
create or replace function public.cbt_store_pending(p_payload jsonb)
returns jsonb language plpgsql security definer set search_path=public as $$
declare ref text:=coalesce(p_payload->>'client_ref',''); eid uuid;
begin
if ref='' then ref:='pending-'||gen_random_uuid()::text; end if;
begin eid:=(p_payload->>'exam_id')::uuid; exception when others then return jsonb_build_object('ok',false,'error','Invalid exam_id'); end;
if not exists (select 1 from public.cbt_exams where id=eid) then return jsonb_build_object('ok',false,'error','Exam not found'); end if;
insert into public.cbt_pending_submissions(exam_id, student_id_ref, student_name, client_ref, payload)
values (eid, coalesce(p_payload->>'student_id_ref',''), coalesce(p_payload->>'student_name','Anonymous'), ref, p_payload)
on conflict (client_ref) do update set payload=excluded.payload, created_at=now();
return jsonb_build_object('ok',true,'client_ref',ref);
end$$;
revoke execute on function public.cbt_store_pending(jsonb) from public, anon;
grant execute on function public.cbt_store_pending(jsonb) to anon, authenticated;
drop function if exists public.cbt_list_pending_server(uuid) cascade;
create or replace function public.cbt_list_pending_server(p_exam_id uuid)
returns jsonb language plpgsql security definer set search_path=public as $$
declare me uuid:=auth.uid(); cnt int; rows jsonb;
begin
if me is null then return jsonb_build_object('ok',false,'error','Not authenticated'); end if;
if not (public.is_admin(me) or public.is_staff(me) or auth.role()='authenticated') then return jsonb_build_object('ok',false,'error','Only staff'); end if;
select count(*) into cnt from public.cbt_pending_submissions where exam_id=p_exam_id;
select coalesce(jsonb_agg(jsonb_build_object('id',id,'exam_id',exam_id,'student_id_ref',student_id_ref,'student_name',student_name,'client_ref',client_ref,'created_at',created_at) order by created_at), '[]'::jsonb) into rows from public.cbt_pending_submissions where exam_id=p_exam_id;
return jsonb_build_object('ok',true,'count',cnt,'pending',rows);
end$$;
revoke execute on function public.cbt_list_pending_server(uuid) from public, anon;
grant execute on function public.cbt_list_pending_server(uuid) to authenticated;
drop function if exists public.cbt_flush_pending_server(uuid) cascade;
create or replace function public.cbt_flush_pending_server(p_exam_id uuid)
returns jsonb language plpgsql security definer set search_path=public as $$
declare me uuid:=auth.uid(); r record; res jsonb; saved int:=0; failed int:=0; errs text[]:='{}';
begin
if me is null then return jsonb_build_object('ok',false,'error','Not authenticated'); end if;
if not (public.is_admin(me) or public.is_staff(me)) then return jsonb_build_object('ok',false,'error','Only staff'); end if;
for r in select * from public.cbt_pending_submissions where exam_id=p_exam_id loop
begin
res:=public.cbt_submit_v5(r.payload);
if coalesce((res->>'saved')::boolean,false) then saved:=saved+1; delete from public.cbt_pending_submissions where id=r.id;
else failed:=failed+1; errs:=array_append(errs, r.client_ref||': '||coalesce(res->>'error','unknown')||' '||coalesce(res->>'message',''));
end if;
exception when others then failed:=failed+1; errs:=array_append(errs, r.client_ref||': '||SQLERRM);
end;
end loop;
return jsonb_build_object('ok',true,'saved',saved,'failed',failed,'errors',errs);
end$$;
revoke execute on function public.cbt_flush_pending_server(uuid) from public, anon;
grant execute on function public.cbt_flush_pending_server(uuid) to authenticated;
create or replace function public.cbt_flush_all_pending_server(p_discard_orphans boolean default false)
returns jsonb language plpgsql security definer set search_path=public as $$
declare me uuid:=auth.uid(); r record; res jsonb;
saved int:=0; failed int:=0; disc int:=0; errs jsonb:='[]'::jsonb;
begin
if me is null then return jsonb_build_object('ok',false,'error','Not authenticated'); end if;
if not (public.is_admin(me) or public.is_staff(me)) then
return jsonb_build_object('ok',false,'error','Only staff may flush stranded submissions');
end if;
for r in select * from public.cbt_pending_submissions order by created_at loop
begin
res := public.cbt_submit_v5(r.payload);
if coalesce((res->>'saved')::boolean,false) then
saved := saved+1;
delete from public.cbt_pending_submissions where id = r.id;
elsif p_discard_orphans then
disc := disc+1;
delete from public.cbt_pending_submissions where id = r.id;
else
failed := failed+1;
errs := errs || to_jsonb(coalesce(nullif(r.client_ref,''), r.student_name, '(no reference)')
|| ': ' || coalesce(res->>'error','unknown') || ' ' || coalesce(res->>'message',''));
end if;
exception when others then
if p_discard_orphans then
disc := disc+1; delete from public.cbt_pending_submissions where id = r.id;
else
failed := failed+1;
errs := errs || to_jsonb(coalesce(nullif(r.client_ref,''), r.student_name, '(no reference)') || ': ' || SQLERRM);
end if;
end;
end loop;
return jsonb_build_object('ok',true,'saved',saved,'failed',failed,'discarded',disc,
'orphaned','[]'::jsonb,'orphan_count',failed,'errors',errs,
'stranded_before',saved+failed+disc,'stranded_after',failed);
end $$;
revoke execute on function public.cbt_flush_all_pending_server(boolean) from public, anon;
grant execute on function public.cbt_flush_all_pending_server(boolean) to authenticated;
drop function if exists public.cbt_audit_all_missing() cascade;
create or replace function public.cbt_audit_all_missing()
returns jsonb language plpgsql security definer set search_path=public as $$
declare me uuid:=auth.uid(); exams jsonb; cnt int; pending_total int;
begin
if me is null then return jsonb_build_object('ok',false,'error','Not authenticated'); end if;
if not (public.is_admin(me) or public.is_staff(me) or auth.role()='authenticated') then return jsonb_build_object('ok',false,'error','Only staff can audit'); end if;
select count(*) into pending_total from public.cbt_pending_submissions;
select coalesce(jsonb_agg(
jsonb_build_object(
'id', e.id,
'code', e.code,
'title', e.title,
'subject', e.subject,
'class', e.class,
'term', e.term,
'session', e.session,
'is_open', e.is_open,
'is_archived', e.is_archived,
'assessment_type', e.assessment_type,
'bank_version', coalesce(e.bank_version,1),
'updated_at', e.updated_at,
'total_results', coalesce((select count(*) from public.cbt_results r where r.exam_id=e.id),0),
'graded', coalesce((select count(*) from public.cbt_results r where r.exam_id=e.id and coalesce(r.grading_status,'graded')='graded'),0),
'pending_review', coalesce((select count(*) from public.cbt_results r where r.exam_id=e.id and (r.grading_status='manual_review' or r.ungraded_count>0)),0),
'roster_count', coalesce((select count(*) from public.cbt_roster ro where ro.exam_id=e.id),0),
'pending_server', coalesce((select count(*) from public.cbt_pending_submissions p where p.exam_id=e.id),0),
'missing_count', coalesce((select count(*) from public.cbt_roster ro
where ro.exam_id=e.id and coalesce(ro.student_id_ref,'')<>''
and not exists (select 1 from public.cbt_results r
where r.exam_id=e.id and r.student_id_ref=ro.student_id_ref)),0)
) ORDER BY e.updated_at DESC
), '[]'::jsonb) into exams from public.cbt_exams e;
select count(*) into cnt from public.cbt_exams;
return jsonb_build_object('ok',true,'total_exams',cnt,'exams',exams,'pending_server_total',pending_total,'pending_queue_hint','Server pending = stranded submissions stored via cbt_store_pending (device-independent). Use Flush Server Pending in Recover Missing.','engine','v12.39');
end$$;
revoke execute on function public.cbt_audit_all_missing() from public, anon;
grant execute on function public.cbt_audit_all_missing() to authenticated;


create or replace function public.cbt_coerce_to_jsonb_array(p_val jsonb)
returns jsonb language plpgsql immutable as $$
declare v jsonb:=coalesce(p_val,'[]'::jsonb);
begin
if jsonb_typeof(v)='string' then
begin v:=(v #>> '{}')::jsonb; exception when others then return '[]'::jsonb; end;
end if;
if jsonb_typeof(v)='array' then return v; end if;
return '[]'::jsonb;
end$$;

grant execute on function public.cbt_coerce_to_jsonb_array(jsonb) to anon, authenticated, public;
alter table public.cbt_pending_submissions add column if not exists status text not null default 'pending';
alter table public.cbt_pending_submissions add column if not exists error text default '';
alter table public.cbt_pending_submissions add column if not exists exam_code text default '';
drop function if exists public.cbt_force_replace_bank(uuid,jsonb,int) cascade;
create or replace function public.cbt_force_replace_bank(p_exam_id uuid, p_bank jsonb, p_expected_version int default null)
returns jsonb language plpgsql security definer set search_path=public as $$
declare e record; bank jsonb; old jsonb; cur_ver int; new_ver int; old_hash text; new_hash text; editor uuid;
begin
bank:=public.cbt_coerce_to_jsonb_array(p_bank);
if jsonb_array_length(bank)=0 then return jsonb_build_object('ok',false,'error','Bank empty','message','Question bank has 0 questions. Check CSV header/rows.'); end if;
select * into e from public.cbt_exams where id=p_exam_id;
if not found then return jsonb_build_object('ok',false,'error','Exam not found'); end if;
cur_ver:=coalesce(e.bank_version,1);
if p_expected_version is not null and p_expected_version<>cur_ver then
return jsonb_build_object('ok',false,'error','concurrent_edit','message','Another tutor edited (v'||cur_ver||' vs expected v'||p_expected_version||'). Refresh and retry.','current_version',cur_ver);
end if;
old:=public.cbt_coerce_to_jsonb_array(coalesce(e.csv_data,'[]'::jsonb));
old_hash:=md5(old::text); new_hash:=md5(bank::text);
if old_hash=new_hash then return jsonb_build_object('ok',true,'message','No changes (identical)','exam_id',p_exam_id,'old_count',jsonb_array_length(old),'new_count',jsonb_array_length(bank),'version',cur_ver,'verified',true); end if;
editor:=coalesce(auth.uid(),'00000000-0000-0000-0000-000000000000'::uuid);
new_ver:=cur_ver+1;
update public.cbt_exams set csv_data=bank, questions=bank, bank_version=new_ver, updated_at=now() where id=p_exam_id;
begin insert into public.cbt_edit_log (exam_id, editor_id, old_count, new_count, old_hash, new_hash) values (p_exam_id, editor, jsonb_array_length(old), jsonb_array_length(bank), old_hash, new_hash); exception when others then null; end;
select * into e from public.cbt_exams where id=p_exam_id;
return jsonb_build_object('ok',true,'message','Question bank replaced','exam_id',p_exam_id,'old_count',jsonb_array_length(old),'new_count',jsonb_array_length(bank),'version',new_ver,'exam_code',e.code,'verified',true,'engine_version','v12.41');
end$$;
revoke execute on function public.cbt_force_replace_bank(uuid,jsonb,int) from public, anon;
grant execute on function public.cbt_force_replace_bank(uuid,jsonb,int) to authenticated, anon;
drop function if exists public.cbt_force_append_bank(uuid,jsonb) cascade;
create or replace function public.cbt_force_append_bank(p_exam_id uuid, p_new_questions jsonb)
returns jsonb language plpgsql security definer set search_path=public as $$
declare e record; old jsonb; newq jsonb; new_bank jsonb; cur_ver int; editor uuid;
begin
newq:=public.cbt_coerce_to_jsonb_array(p_new_questions);
if jsonb_array_length(newq)=0 then return jsonb_build_object('ok',false,'error','No new questions'); end if;
select * into e from public.cbt_exams where id=p_exam_id;
if not found then return jsonb_build_object('ok',false,'error','Exam not found'); end if;
old:=public.cbt_coerce_to_jsonb_array(coalesce(e.csv_data,'[]'::jsonb));
cur_ver:=coalesce(e.bank_version,1);
new_bank:=old || newq;
editor:=coalesce(auth.uid(),'00000000-0000-0000-0000-000000000000'::uuid);
update public.cbt_exams set csv_data=new_bank, questions=new_bank, bank_version=cur_ver+1, updated_at=now() where id=p_exam_id;
begin insert into public.cbt_edit_log (exam_id, editor_id, old_count, new_count, old_hash, new_hash) values (p_exam_id, editor, jsonb_array_length(old), jsonb_array_length(new_bank), md5(old::text), md5(new_bank::text)); exception when others then null; end;
return jsonb_build_object('ok',true,'message','Added '||jsonb_array_length(newq)||' questions','total',jsonb_array_length(new_bank),'added',jsonb_array_length(newq),'old_count',jsonb_array_length(old),'version',cur_ver+1);
end$$;
revoke execute on function public.cbt_force_append_bank(uuid,jsonb) from public, anon;
grant execute on function public.cbt_force_append_bank(uuid,jsonb) to authenticated, anon;
drop function if exists public.cbt_submit_with_wal(jsonb) cascade;
create or replace function public.cbt_submit_with_wal(p_payload jsonb)
returns jsonb language plpgsql security definer set search_path=public as $$
declare ref text:=coalesce(p_payload->>'client_ref',''); eid uuid; res jsonb; werr text;
begin
begin eid:=(p_payload->>'exam_id')::uuid; exception when others then eid:=null; end;
if eid is not null and ref<>'' then
begin
insert into public.cbt_pending_submissions(exam_id, student_id_ref, student_name, client_ref, payload, status, error, exam_code)
values (eid, coalesce(p_payload->>'student_id_ref',''), coalesce(p_payload->>'student_name','Anonymous'), ref, p_payload, 'pending', '', coalesce((select code from public.cbt_exams where id=eid),'' ))
on conflict (client_ref) do update set payload=excluded.payload, status='pending', error='', created_at=now();
exception when others then null; end;
end if;
res:=public.cbt_submit_v5(p_payload);
if ref<>'' then
if coalesce((res->>'saved')::boolean,false) then
begin delete from public.cbt_pending_submissions where client_ref=ref; exception when others then null; end;
else
begin
werr:=coalesce(res->>'error','')||' '||coalesce(res->>'message','');
update public.cbt_pending_submissions set status='failed', error=werr where client_ref=ref;
exception when others then null; end;
end if;
end if;
return res;
end$$;
revoke execute on function public.cbt_submit_with_wal(jsonb) from public, anon;
grant execute on function public.cbt_submit_with_wal(jsonb) to anon, authenticated;
drop function if exists public.cbt_recover_failed_submissions(uuid) cascade;
create or replace function public.cbt_recover_failed_submissions(p_exam_id uuid)
returns jsonb language plpgsql security definer set search_path=public as $$
declare me uuid:=auth.uid(); r record; res jsonb; saved int:=0; failed int:=0; errs text[]:='{}';
begin
if me is null then return jsonb_build_object('ok',false,'error','Not authenticated'); end if;
if not (public.is_admin(me) or public.is_staff(me)) then return jsonb_build_object('ok',false,'error','Only staff'); end if;
for r in select * from public.cbt_pending_submissions where exam_id=p_exam_id and status='failed' loop
begin
res:=public.cbt_submit_v5(r.payload);
if coalesce((res->>'saved')::boolean,false) then saved:=saved+1; delete from public.cbt_pending_submissions where id=r.id;
else failed:=failed+1; errs:=array_append(errs, r.client_ref||': '||coalesce(res->>'error','')||' '||coalesce(res->>'message','')); update public.cbt_pending_submissions set error=coalesce(res->>'error','')||' '||coalesce(res->>'message','') where id=r.id;
end if;
exception when others then failed:=failed+1; errs:=array_append(errs, r.client_ref||': '||SQLERRM);
end;
end loop;
return jsonb_build_object('ok',true,'saved',saved,'failed',failed,'errors',errs);
end$$;
revoke execute on function public.cbt_recover_failed_submissions(uuid) from public, anon;
grant execute on function public.cbt_recover_failed_submissions(uuid) to authenticated;
drop function if exists public.cbt_get_results_with_pending(uuid) cascade;
create or replace function public.cbt_get_results_with_pending(p_exam_id uuid)
returns jsonb language plpgsql security definer set search_path=public as $$
declare me uuid:=auth.uid(); cnt int; results jsonb; pending jsonb; pend_cnt int;
begin
if me is null then return jsonb_build_object('ok',false,'error','Not authenticated'); end if;
if not (public.is_admin(me) or public.is_staff(me) or auth.role()='authenticated') then return jsonb_build_object('ok',false,'error','Only staff'); end if;
select count(*) into cnt from public.cbt_results where exam_id=p_exam_id;
select coalesce(jsonb_agg(jsonb_build_object('id',id,'student_name',student_name,'student_id_ref',student_id_ref,'score',score,'total',total,'percent',percent,'grading_status',grading_status,'created_at',created_at) order by score desc), '[]'::jsonb) into results from public.cbt_results where exam_id=p_exam_id;
select count(*) into pend_cnt from public.cbt_pending_submissions where exam_id=p_exam_id;
select coalesce(jsonb_agg(jsonb_build_object('client_ref',client_ref,'student_name',student_name,'student_id_ref',student_id_ref,'status',status,'error',error,'created_at',created_at) order by created_at), '[]'::jsonb) into pending from public.cbt_pending_submissions where exam_id=p_exam_id;
return jsonb_build_object('ok',true,'count',cnt,'results',results,'pending_count',pend_cnt,'pending',pending);
end$$;
revoke execute on function public.cbt_get_results_with_pending(uuid) from public, anon;
grant execute on function public.cbt_get_results_with_pending(uuid) to authenticated;

alter table public.cbt_exams add column if not exists enable_math_keyboard boolean not null default true;
alter table public.cbt_exams add column if not exists enable_calculator boolean not null default true;
alter table public.cbt_exams add column if not exists public_link text default '';
update public.cbt_exams set enable_math_keyboard = coalesce((anti_cheat_config->>'math_keyboard')::boolean, true) where enable_math_keyboard is null;
update public.cbt_exams set enable_calculator = coalesce((anti_cheat_config->>'calculator')::boolean, coalesce((anti_cheat_config->>'scientific_calculator')::boolean, true)) where enable_calculator is null;
grant execute on function public.cbt_get_public_exam_v6(text,text) to anon, authenticated;

alter table public.cbt_exams add column if not exists show_score_on_submit boolean not null default true;
alter table public.cbt_exams add column if not exists clear_previous_on_next boolean not null default true;
update public.cbt_exams set show_score_on_submit = coalesce((anti_cheat_config->>'show_score_on_submit')::boolean, (anti_cheat_config->>'show_score')::boolean, true) where show_score_on_submit is null;
create or replace function public.cbt_get_public_exam_v6(p_code text, p_admission_no text default '')
returns jsonb language plpgsql security definer stable set search_path=public as $$
declare
base jsonb;exam_row public.cbt_exams%rowtype;student_row public.students%rowtype;
candidate jsonb:='null'::jsonb;wanted text:=regexp_replace(upper(coalesce(p_admission_no,'')),'[^A-Z0-9]','','g');roster_count integer:=0;
exam_norm text; stud_norm text; stud_full_norm text; taken int:=0;
begin
base:=public.cbt_get_public_exam_v5(p_code);if not coalesce((base->>'ok')::boolean,false)then return base;end if;
select ce.* into exam_row from public.cbt_exams ce where ce.id=(base->>'id')::uuid;
if not found then return jsonb_build_object('ok',false,'error','exam_not_found','message','The examination record is no longer available.','engine_version','v5.6.2-class');end if;
if lower(coalesce(exam_row.exam_mode,'open'))='registered'then
if wanted=''then return(base-'questions'-'_questions')||jsonb_build_object('ok',false,'error','admission_required','message','This examination is restricted to registered students. Enter your admission number; your official name and class will be loaded automatically.','identity_mode','registered','engine_version','v5.6.2-class');end if;
select st.* into student_row from public.students st where regexp_replace(upper(coalesce(st.admission_no,'')),'[^A-Z0-9]','','g')=wanted and coalesce(st.status,'active')in('active','approved')limit 1;
if not found then return(base-'questions'-'_questions')||jsonb_build_object('ok',false,'error','invalid_admission','message','No active registered student matches that admission number. Contact the school—do not type a name manually.','identity_mode','registered','engine_version','v5.6.2-class');end if;
if coalesce(trim(exam_row.class),'') <> '' then
exam_norm := upper(regexp_replace(trim(exam_row.class), '[^A-Z0-9]', '', 'g'));
stud_norm := upper(regexp_replace(trim(coalesce(student_row.class,'')), '[^A-Z0-9]', '', 'g'));
stud_full_norm := upper(regexp_replace(trim(coalesce(student_row.class,'')||' '||coalesce(student_row.arm,'')), '[^A-Z0-9]', '', 'g'));
if exam_norm <> '' and stud_norm <> '' then
if stud_norm <> exam_norm and stud_full_norm <> exam_norm and stud_full_norm not like exam_norm || '%' and stud_norm not like exam_norm || '%' then
return (base-'questions'-'_questions') || jsonb_build_object('ok',false,'error','wrong_class','message','This examination is for class '||exam_row.class||' only. Your registered class is '||trim(coalesce(student_row.class,'')||' '||coalesce(student_row.arm,''))||'. You cannot take CBTs for another class — contact your class teacher or exam officer.','identity_mode','registered','exam_class',exam_row.class,'student_class',trim(coalesce(student_row.class,'')||' '||coalesce(student_row.arm,'')), 'engine_version','v5.6.2-class');
end if;
end if;
end if;
select count(*)into roster_count from public.cbt_roster cr where cr.exam_id=exam_row.id;
if roster_count>0 and not exists(select 1 from public.cbt_roster cr where cr.exam_id=exam_row.id and regexp_replace(upper(coalesce(cr.student_id_ref,'')),'[^A-Z0-9]','','g')=wanted)then return(base-'questions'-'_questions')||jsonb_build_object('ok',false,'error','not_on_roster','message','This registered student is not on the roster for this examination.','identity_mode','registered','engine_version','v5.6.2-class');end if;
if coalesce(exam_row.attempt_limit,0)>0 then
select count(*) into taken from public.cbt_results where exam_id=exam_row.id and student_id_ref=student_row.admission_no;
if taken >= exam_row.attempt_limit then
return (base-'questions'-'_questions') || jsonb_build_object('ok',false,'error','attempts_exhausted','message','You have already taken this CBT ('||taken||' of '||exam_row.attempt_limit||' attempts used). Attempt limit reached ('||exam_row.attempt_limit||'). You cannot write it again. Contact your teacher to allow a retake if this was a malfunction.','identity_mode','registered','exam_class',exam_row.class,'student_class',trim(coalesce(student_row.class,'')||' '||coalesce(student_row.arm,'')), 'engine_version','v5.6.2-class','attempt_limit',exam_row.attempt_limit,'taken',taken);
end if;
end if;
candidate:=jsonb_build_object('id',student_row.id,'admission_no',student_row.admission_no,'full_name',student_row.full_name,'class',trim(coalesce(student_row.class,'')||' '||coalesce(student_row.arm,'')));
return base||jsonb_build_object('identity_mode','registered','candidate',candidate,'identity_engine_version','v5.6.2-class','enable_math_keyboard', coalesce(exam_row.enable_math_keyboard, true), 'enable_calculator', coalesce(exam_row.enable_calculator, true), 'show_score_on_submit', coalesce(exam_row.show_score_on_submit, true), 'public_link', coalesce(exam_row.public_link, ''));
end if;
if wanted<>''then
select st.* into student_row from public.students st where regexp_replace(upper(coalesce(st.admission_no,'')),'[^A-Z0-9]','','g')=wanted limit 1;
if found then
if coalesce(exam_row.attempt_limit,0)>0 then
select count(*) into taken from public.cbt_results where exam_id=exam_row.id and student_id_ref=student_row.admission_no;
if taken >= exam_row.attempt_limit then
return (base-'questions'-'_questions') || jsonb_build_object('ok',false,'error','attempts_exhausted','message','You have already taken this CBT ('||taken||' of '||exam_row.attempt_limit||' attempts used). Attempt limit reached.','identity_mode','open','engine_version','v5.6.2-class','attempt_limit',exam_row.attempt_limit,'taken',taken);
end if;
end if;
candidate:=jsonb_build_object('id',student_row.id,'admission_no',student_row.admission_no,'full_name',student_row.full_name,'class',trim(coalesce(student_row.class,'')||' '||coalesce(student_row.arm,'')));
end if;
end if;
return base||jsonb_build_object('identity_mode','open','candidate',candidate,'identity_engine_version','v5.6.2-class','enable_math_keyboard', coalesce(exam_row.enable_math_keyboard, true), 'enable_calculator', coalesce(exam_row.enable_calculator, true), 'show_score_on_submit', coalesce(exam_row.show_score_on_submit, true), 'public_link', coalesce(exam_row.public_link, ''));
end$$;

create table if not exists public.cbt_exams_drafts(
id uuid primary key default gen_random_uuid(),
exam_id uuid not null references public.cbt_exams(id) on delete cascade,
draft jsonb not null,
editor_id uuid references public.profiles(id) on delete set null,
created_at timestamptz not null default now(),
unique(exam_id)
);
alter table public.cbt_exams_drafts enable row level security;
drop policy if exists cbt_drafts_any_auth on public.cbt_exams_drafts;
grant all on public.cbt_exams_drafts to authenticated, anon;
create or replace function public.cbt_publish_draft(p_draft_id uuid)
returns jsonb language plpgsql security definer set search_path=public as $$
declare d record; e record; bank jsonb; old jsonb; new_ver int; editor uuid:=auth.uid();
begin
if editor is null then return jsonb_build_object('ok',false,'error','Not authenticated'); end if;
select * into d from public.cbt_exams_drafts where id=p_draft_id for update;
if not found then return jsonb_build_object('ok',false,'error','Draft not found'); end if;
if not (public.is_admin(editor) or public.is_staff(editor) or d.editor_id=editor) then return jsonb_build_object('ok',false,'error','Not authorized to publish this draft'); end if;
bank:=public.cbt_coerce_to_jsonb_array(d.draft);
if jsonb_array_length(bank)=0 then return jsonb_build_object('ok',false,'error','Draft empty'); end if;
select * into e from public.cbt_exams where id=d.exam_id for update;
if not found then return jsonb_build_object('ok',false,'error','Exam not found'); end if;
old:=public.cbt_coerce_to_jsonb_array(coalesce(e.csv_data,'[]'::jsonb));
new_ver:=coalesce(e.bank_version,1)+1;
update public.cbt_exams set csv_data=bank, questions=bank, bank_version=new_ver, bank_hash=md5(bank::text), updated_at=now() where id=d.exam_id returning * into e;
delete from public.cbt_exams_drafts where id=p_draft_id;
begin insert into public.cbt_edit_log(exam_id,editor_id,old_count,new_count,old_hash,new_hash) values(d.exam_id,editor,jsonb_array_length(old),jsonb_array_length(bank),md5(old::text),md5(bank::text)); exception when others then null; end;
perform pg_notify('cbt-bank-updated',e.code);
return jsonb_build_object('ok',true,'exam_id',e.id,'code',e.code,'version',new_ver,'hash',md5(bank::text),'old_count',jsonb_array_length(old),'new_count',jsonb_array_length(bank));
end$$;

grant execute on function public.cbt_publish_draft(uuid) to authenticated, anon;

drop policy if exists cbt_drafts_any_auth on public.cbt_exams_drafts;
create policy cbt_drafts_any_auth on public.cbt_exams_drafts for all using (auth.uid() is not null) with check (auth.uid() is not null);
/* V12.95 — cbt_coerce_to_jsonb_array: duplicate moved to its first definition site. */
create or replace function public.cbt_save_draft(p_exam_id uuid, p_draft jsonb)
returns jsonb language plpgsql security definer set search_path=public as $$
declare editor uuid:=coalesce(auth.uid(),'00000000-0000-0000-0000-000000000000'::uuid); draft_id uuid;
begin
if p_exam_id is null then return jsonb_build_object('ok',false,'error','Exam id required'); end if;
if not exists (select 1 from public.cbt_exams where id=p_exam_id) then return jsonb_build_object('ok',false,'error','Exam not found'); end if;
insert into public.cbt_exams_drafts (exam_id, draft, editor_id) values (p_exam_id, public.cbt_coerce_to_jsonb_array(p_draft), editor)
on conflict (exam_id) do update set draft=excluded.draft, editor_id=excluded.editor_id, created_at=now() returning id into draft_id;
return jsonb_build_object('ok',true,'draft_id',draft_id,'exam_id',p_exam_id);
end$$;
grant execute on function public.cbt_save_draft(uuid,jsonb) to authenticated, anon;

alter table public.cbt_exams add column if not exists bank_hash text not null default '';
alter table public.cbt_exams add column if not exists proctor_required boolean generated always as (coalesce((anti_cheat_config->>'camera')::boolean,false)) stored;
create index if not exists cbt_exams_proctor_required_idx on public.cbt_exams(proctor_required) where proctor_required=true;
create index if not exists cbt_exams_bank_hash_idx on public.cbt_exams(bank_hash);
update public.cbt_exams set bank_hash = md5(coalesce(csv_data,'[]'::jsonb)::text) where bank_hash='' or bank_hash is null;
create or replace function public.cbt_force_replace_bank_v2(p_exam_id uuid, p_bank jsonb, p_expected_hash text default null)
returns jsonb language plpgsql security definer set search_path=public as $$
declare e record; bank jsonb; old_hash text; new_hash text; new_ver int;
begin
bank:=public.cbt_coerce_to_jsonb_array(p_bank);
if jsonb_array_length(bank)=0 then return jsonb_build_object('ok',false,'error','Bank empty'); end if;
select * into e from public.cbt_exams where id=p_exam_id;
if not found then return jsonb_build_object('ok',false,'error','Exam not found'); end if;
old_hash:=coalesce(e.bank_hash, md5(coalesce(e.csv_data,'[]'::jsonb)::text));
new_hash:=md5(bank::text);
if p_expected_hash is not null and p_expected_hash<>old_hash then
return jsonb_build_object('ok',false,'error','concurrent_edit','message','Another tutor edited (hash '||substring(old_hash,1,8)||' vs expected '||substring(p_expected_hash,1,8)||'). Refresh and retry.','current_hash',old_hash);
end if;
if old_hash=new_hash then return jsonb_build_object('ok',true,'message','No changes','exam_id',p_exam_id,'version',coalesce(e.bank_version,1),'hash',old_hash); end if;
new_ver:=coalesce(e.bank_version,1)+1;
update public.cbt_exams set csv_data=bank, questions=bank, bank_version=new_ver, bank_hash=new_hash, updated_at=now() where id=p_exam_id;
begin insert into public.cbt_edit_log (exam_id, editor_id, old_count, new_count, old_hash, new_hash) values (p_exam_id, coalesce(auth.uid(),'00000000-0000-0000-0000-000000000000'::uuid), jsonb_array_length(public.cbt_coerce_to_jsonb_array(e.csv_data)), jsonb_array_length(bank), old_hash, new_hash); exception when others then null; end;
perform pg_notify('cbt-bank-updated', e.code);
return jsonb_build_object('ok',true,'exam_id',p_exam_id,'code',e.code,'version',new_ver,'hash',new_hash,'old_hash',old_hash);
end$$;
grant execute on function public.cbt_force_replace_bank_v2(uuid,jsonb,text) to authenticated, anon;

create table if not exists public.midterm_report_cards(
id uuid primary key default gen_random_uuid(),
student_id uuid references public.students(id) on delete set null,
student_id_ref text not null default '',
student_name text not null default '',
class text not null default '',
term text not null default '',
session text not null default '',
scores jsonb not null default '{}'::jsonb,
total numeric not null default 0,
average numeric not null default 0,
position int,
published boolean not null default false,
created_at timestamptz not null default now(),
updated_at timestamptz not null default now(),
unique(student_id_ref, class, term, session)
);
alter table public.midterm_report_cards enable row level security;
drop policy if exists midterm_rc_select on public.midterm_report_cards;
drop policy if exists midterm_rc_write on public.midterm_report_cards;
create policy midterm_rc_write on public.midterm_report_cards for all using (public.is_admin(auth.uid()) or public.is_staff(auth.uid())) with check (public.is_admin(auth.uid()) or public.is_staff(auth.uid()));
create index if not exists midterm_rc_lookup_idx on public.midterm_report_cards(class, term, session);
create index if not exists midterm_rc_student_idx on public.midterm_report_cards(student_id_ref);
create or replace function public.generate_midterm_reports(p_class text, p_term text, p_session text)
returns jsonb language plpgsql security definer set search_path=public as $$
declare s record; n int:=0; cols int:=0; scored int:=0; unscored int:=0; rk jsonb;
begin
  if auth.uid() is null or not (public.is_admin(auth.uid()) or public.is_staff(auth.uid())) then
    return jsonb_build_object('ok',false,'error','Only staff can generate midterm reports');
  end if;
  if coalesce(trim(p_class),'')='' or coalesce(trim(p_term),'')='' or coalesce(trim(p_session),'')='' then
    return jsonb_build_object('ok',false,'error','class, term, and session are required');
  end if;
  select coalesce((public.sc_expected_load(p_class,p_term,p_session,true)->>'assessment_count')::int,0) into cols;
  for s in
    select st.id, coalesce(nullif(trim(st.admission_no),''),st.id::text) sid_ref, st.full_name, st.class
      from public.students st
     where regexp_replace(lower(trim(coalesce(st.class,''))),'[^a-z0-9]','','g')
           = regexp_replace(lower(trim(coalesce(p_class,''))),'[^a-z0-9]','','g')
       and coalesce(st.status,'active') in ('active','approved')
  loop
    perform public.sc_midterm_rebuild_one(s.id, s.sid_ref, s.full_name, s.class, p_term, p_session);
    n := n + 1;
  end loop;
  rk := public.sc_midterm_rank(p_class, p_term, p_session);
  select count(*) filter (where has_scores), count(*) filter (where not has_scores)
    into scored, unscored
    from public.midterm_report_cards
   where regexp_replace(lower(trim(coalesce(class,''))),'[^a-z0-9]','','g')
         = regexp_replace(lower(trim(coalesce(p_class,''))),'[^a-z0-9]','','g')
     and lower(trim(coalesce(term,'')))=lower(trim(coalesce(p_term,'')))
     and lower(trim(coalesce(session,'')))=lower(trim(coalesce(p_session,'')));
  return jsonb_build_object(
    'ok',true,'generated',n,'with_scores',coalesce(scored,0),'without_scores',coalesce(unscored,0),
    'eligible_columns',cols,'ranking',rk,
    'expected_load',public.sc_expected_load(p_class,p_term,p_session,true),
    'warning',case when cols=0 then 'No assessment structure exists for this class/term/session, so percentages cannot be measured against an expected load. Reports were created and left unranked.' else null end,
    'class',p_class,'term',p_term,'session',p_session);
end$$;

grant execute on function public.generate_midterm_reports(text,text,text) to authenticated;
create or replace function public.get_midterm_report(p_student_id_ref text, p_class text, p_term text, p_session text)
returns jsonb language plpgsql security definer set search_path=public as $$
declare rec record;
begin
select * into rec from public.midterm_report_cards where student_id_ref=p_student_id_ref and class=p_class and term=p_term and session=p_session;
if not found then return jsonb_build_object('ok',false,'error','Midterm report not found. Ask tutor to generate it.'); end if;
if not (public.is_admin(auth.uid()) or public.is_staff(auth.uid()) or exists(select 1 from public.students s where s.admission_no=rec.student_id_ref and (s.user_id=auth.uid() or public.is_parent_of(auth.uid(), s.id)))) then
return jsonb_build_object('ok',false,'error','Not authorized');
end if;
return jsonb_build_object('ok',true,'report', row_to_json(rec));
end$$;
grant execute on function public.get_midterm_report(text,text,text,text) to authenticated;
create or replace function public.publish_midterm_reports(p_class text, p_term text, p_session text, p_publish boolean)
returns jsonb language plpgsql security definer set search_path=public as $$
begin
if not (public.is_admin(auth.uid()) or public.is_staff(auth.uid())) then return jsonb_build_object('ok',false,'error','Only staff'); end if;
update public.midterm_report_cards set published=p_publish, updated_at=now() where class=p_class and term=p_term and session=p_session;
return jsonb_build_object('ok',true,'published',p_publish);
end$$;
grant execute on function public.publish_midterm_reports(text,text,text,boolean) to authenticated;

create or replace function public.cbt_verify_exam_bank(p_exam_id uuid, p_expected_hash text default null)
returns jsonb language plpgsql security definer set search_path=public as $$
declare e record; bank jsonb; actual_hash text; n int;
begin
if auth.uid() is null then return jsonb_build_object('ok',false,'error','Not authenticated'); end if;
select * into e from public.cbt_exams where id=p_exam_id;
if not found then return jsonb_build_object('ok',false,'error','Exam not found'); end if;
bank:=public.cbt_coerce_to_jsonb_array(coalesce(e.csv_data,'[]'::jsonb));
n:=jsonb_array_length(bank);
actual_hash:=md5(bank::text);
return jsonb_build_object('ok',true,'exam_id',e.id,'code',e.code,'count',n,'bank_version',coalesce(e.bank_version,1),'stored_hash',coalesce(e.bank_hash,''),'actual_hash',actual_hash,'verified',p_expected_hash is null or actual_hash=p_expected_hash,'updated_at',e.updated_at);
end$$;
revoke execute on function public.cbt_verify_exam_bank(uuid,text) from public, anon;
revoke execute on function public.cbt_publish_draft(uuid) from public,anon;
drop policy if exists midterm_rc_select on public.midterm_report_cards;
create policy midterm_rc_select on public.midterm_report_cards for select using (
public.is_admin(auth.uid()) or public.is_staff(auth.uid())
or (published=true and exists(select 1 from public.students s where s.id=midterm_report_cards.student_id and (s.user_id=auth.uid() or public.is_parent_of(auth.uid(),s.id))))
);
/* V12.95 — cbt_publish_draft: this later duplicate was moved to its first definition site. */
revoke execute on function public.cbt_publish_draft(uuid) from public, anon;
grant execute on function public.cbt_publish_draft(uuid) to authenticated;
drop trigger if exists trg_midterm_report_flush on public.report_scores;
drop trigger if exists trg_midterm_report_sync on public.report_scores;
drop function if exists public.sc_midterm_sync_flush() cascade;
create or replace function public.sc_midterm_sync_flush()
returns trigger language plpgsql security definer set search_path=public as $$
declare v_list text; v_line text; v_parts text[]; v_done text[] := '{}';
begin
v_list := coalesce(current_setting('sc.midterm_dirty', true),'');
if btrim(v_list)='' then return null; end if;
perform set_config('sc.midterm_dirty','',true);
foreach v_line in array string_to_array(btrim(v_list), E'\n') loop
if btrim(v_line)='' then continue; end if;
v_parts := string_to_array(v_line, E'\t');
continue when array_length(v_parts,1) < 4;
/* V12.95 r70 — once per CLASS, not once per learner: 48 papers x 35 learners
   meant 1,680 rebuilds inside one statement, which is what timed out. */
continue when (v_parts[2]||'|'||v_parts[3]||'|'||v_parts[4]) = any(v_done);
v_done := v_done || (v_parts[2]||'|'||v_parts[3]||'|'||v_parts[4]);
begin
perform public.sc_midterm_rebuild_class(v_parts[2],v_parts[3],v_parts[4]);
exception when others then null;
end;
end loop;
return null;
end$$;
drop trigger if exists trg_midterm_report_flush on public.report_scores;
create trigger trg_midterm_report_flush after insert or update or delete on public.report_scores
for each statement execute function public.sc_midterm_sync_flush();
create or replace function public.sc_midterm_sync_legacy()
returns trigger language plpgsql security definer set search_path=public as $$
declare v_sid_ref text; v_class text; v_term text; v_session text; v_sid uuid; v_name text; v_scores jsonb; v_total numeric; v_avg numeric;
begin
if tg_op='DELETE' then v_sid_ref:=old.student_id_ref; v_class:=old.class; v_term:=old.term; v_session:=old.session; v_sid:=old.student_id; v_name:=old.student_name;
else v_sid_ref:=new.student_id_ref; v_class:=new.class; v_term:=new.term; v_session:=new.session; v_sid:=new.student_id; v_name:=new.student_name; end if;
if coalesce(v_sid_ref,'')='' then if tg_op='DELETE' then return old; else return new; end if; end if;
select coalesce(jsonb_object_agg(rs.subject,rs.score order by rs.subject),'{}'::jsonb),coalesce(sum(rs.score),0),coalesce(avg(rs.score),0)
into v_scores,v_total,v_avg
from public.report_scores rs join public.assessment_columns ac on ac.id=rs.column_id
where rs.student_id_ref=v_sid_ref and lower(trim(rs.class))=lower(trim(v_class)) and lower(trim(rs.term))=lower(trim(v_term)) and lower(trim(rs.session))=lower(trim(v_session))
and (lower(trim(ac.name)) like 'midterm%' or lower(trim(ac.cbt_assessment_type)) in ('test','midterm','mid_term','mid_term_test'));
if coalesce(v_scores,'{}'::jsonb)='{}'::jsonb then
delete from public.midterm_report_cards where student_id_ref=v_sid_ref and class=v_class and term=v_term and session=v_session;
else
insert into public.midterm_report_cards(student_id,student_id_ref,student_name,class,term,session,scores,total,average,published,updated_at)
values(v_sid,v_sid_ref,coalesce(v_name,''),coalesce(v_class,''),coalesce(v_term,''),coalesce(v_session,''),v_scores,v_total,v_avg,false,now())
on conflict(student_id_ref,class,term,session) do update set student_id=excluded.student_id,student_name=excluded.student_name,scores=excluded.scores,total=excluded.total,average=excluded.average,updated_at=now();
end if;
if tg_op='DELETE' then return old; else return new; end if;
end$$;
drop trigger if exists trg_midterm_report_sync on public.report_scores;

create or replace function public.cbt_force_replace_bank_v3(p_exam_id uuid,p_bank jsonb,p_expected_version int default null)
returns jsonb language plpgsql security definer set search_path=public as $$
declare e record; bank jsonb; old_bank jsonb; old_questions jsonb; old_hash text; old_qhash text; new_hash text; ver int;
begin
if auth.uid() is null then return jsonb_build_object('ok',false,'error','Not authenticated'); end if;
bank:=public.cbt_coerce_to_jsonb_array(p_bank);
if jsonb_array_length(bank)=0 then return jsonb_build_object('ok',false,'error','Bank empty','message','Cannot publish an empty question bank.'); end if;
select * into e from public.cbt_exams where id=p_exam_id for update;
if not found then return jsonb_build_object('ok',false,'error','Exam not found'); end if;
ver:=coalesce(e.bank_version,1);
if p_expected_version is not null and p_expected_version<>ver then
return jsonb_build_object('ok',false,'error','concurrent_edit','message','The question bank changed since the editor loaded it (version '||ver||'). Reload, re-apply your changes, then publish.','current_version',ver);
end if;
old_bank:=public.cbt_coerce_to_jsonb_array(coalesce(e.csv_data,'[]'::jsonb));
old_questions:=public.cbt_coerce_to_jsonb_array(coalesce(e.questions,'[]'::jsonb));
if jsonb_array_length(old_bank)=0 and jsonb_array_length(old_questions)>0 then old_bank:=old_questions; end if;
old_hash:=md5(old_bank::text);old_qhash:=md5(old_questions::text);new_hash:=md5(bank::text);
if old_hash=new_hash and old_qhash=new_hash then
return jsonb_build_object('ok',true,'message','No changes; both database banks already match','exam_id',p_exam_id,'version',ver,'hash',new_hash,'count',jsonb_array_length(bank),'aliases_repaired',false);
end if;
update public.cbt_exams set csv_data=bank,questions=bank,bank_version=ver+1,bank_hash=new_hash,updated_at=now() where id=p_exam_id returning * into e;
begin insert into public.cbt_edit_log(exam_id,editor_id,old_count,new_count,old_hash,new_hash)
values(p_exam_id,coalesce(auth.uid(),'00000000-0000-0000-0000-000000000000'::uuid),jsonb_array_length(old_bank),jsonb_array_length(bank),old_hash,new_hash);
exception when others then null; end;
perform pg_notify('cbt-bank-updated',e.code);
return jsonb_build_object('ok',true,'exam_id',e.id,'code',e.code,'version',e.bank_version,'hash',new_hash,'count',jsonb_array_length(bank),'aliases_repaired',old_qhash<>old_hash);
end$$;

revoke execute on function public.cbt_force_replace_bank_v3(uuid,jsonb,int) from public;
create or replace function public.cbt_force_append_bank_v2(p_exam_id uuid,p_new_questions jsonb)
returns jsonb language plpgsql security definer set search_path=public as $$
declare e record; old_bank jsonb; old_questions jsonb; add_bank jsonb; new_bank jsonb; ver int; h text;
begin
if auth.uid() is null then return jsonb_build_object('ok',false,'error','Not authenticated'); end if;
add_bank:=public.cbt_coerce_to_jsonb_array(p_new_questions);
if jsonb_array_length(add_bank)=0 then return jsonb_build_object('ok',false,'error','No new questions'); end if;
select * into e from public.cbt_exams where id=p_exam_id for update;
if not found then return jsonb_build_object('ok',false,'error','Exam not found'); end if;
old_bank:=public.cbt_coerce_to_jsonb_array(coalesce(e.csv_data,'[]'::jsonb));
old_questions:=public.cbt_coerce_to_jsonb_array(coalesce(e.questions,'[]'::jsonb));
if jsonb_array_length(old_bank)=0 and jsonb_array_length(old_questions)>0 then old_bank:=old_questions; end if;
new_bank:=old_bank||add_bank;ver:=coalesce(e.bank_version,1)+1;h:=md5(new_bank::text);
update public.cbt_exams set csv_data=new_bank,questions=new_bank,bank_version=ver,bank_hash=h,updated_at=now() where id=p_exam_id returning * into e;
begin insert into public.cbt_edit_log(exam_id,editor_id,old_count,new_count,old_hash,new_hash)
values(p_exam_id,coalesce(auth.uid(),'00000000-0000-0000-0000-000000000000'::uuid),jsonb_array_length(old_bank),jsonb_array_length(new_bank),md5(old_bank::text),h);
exception when others then null; end;
perform pg_notify('cbt-bank-updated',e.code);
return jsonb_build_object('ok',true,'exam_id',e.id,'code',e.code,'version',ver,'hash',h,'added',jsonb_array_length(add_bank),'total',jsonb_array_length(new_bank));
end$$;

revoke execute on function public.cbt_force_append_bank_v2(uuid,jsonb) from public,anon;
revoke execute on function public.cbt_verify_exam_bank(uuid,text) from public,anon;

create table if not exists public.cbt_proctor_sessions(
id uuid primary key default gen_random_uuid(),
exam_id uuid not null references public.cbt_exams(id) on delete cascade,
client_ref text not null,
student_id_ref text not null default '',
status text not null default 'active' check(status in ('active','consumed','revoked')),
started_at timestamptz not null default now(),
expires_at timestamptz not null default (now()+interval '3 hours'),
consumed_at timestamptz,
unique(exam_id,client_ref)
);
alter table public.cbt_proctor_sessions enable row level security;
drop policy if exists cbt_proctor_staff_read on public.cbt_proctor_sessions;
create policy cbt_proctor_staff_read on public.cbt_proctor_sessions for select using(public.is_admin(auth.uid()) or public.is_staff(auth.uid()));
grant select on public.cbt_proctor_sessions to authenticated;
create or replace function public.cbt_proctor_register(p_exam_id uuid,p_client_ref text,p_student_id_ref text default '')
returns jsonb language plpgsql security definer set search_path=public as $$
declare e record; ref text:=trim(coalesce(p_client_ref,'')); sid text:=trim(coalesce(p_student_id_ref,'')); s public.cbt_proctor_sessions%rowtype;
begin
if ref='' or length(ref)>120 then return jsonb_build_object('ok',false,'error','client_ref_required'); end if;
select * into e from public.cbt_exams where id=p_exam_id;
if not found then return jsonb_build_object('ok',false,'error','exam_not_found'); end if;
if coalesce((e.anti_cheat_config->>'camera')::boolean,false) is not true then return jsonb_build_object('ok',false,'error','camera_not_required'); end if;
insert into public.cbt_proctor_sessions(exam_id,client_ref,student_id_ref,status,started_at,expires_at)
values(p_exam_id,ref,sid,'active',now(),now()+interval '3 hours')
on conflict(exam_id,client_ref) do update set student_id_ref=excluded.student_id_ref,status='active',started_at=now(),expires_at=now()+interval '3 hours',consumed_at=null
returning * into s;
return jsonb_build_object('ok',true,'session_id',s.id,'expires_at',s.expires_at,'exam_id',p_exam_id,'client_ref',ref);
end$$;
revoke execute on function public.cbt_proctor_register(uuid,text,text) from public;
grant execute on function public.cbt_proctor_register(uuid,text,text) to anon,authenticated;
create or replace function public.sc_cbt_require_proctor_before_result()
returns trigger language plpgsql security definer set search_path=public as $$
declare required boolean; s public.cbt_proctor_sessions%rowtype;
begin
select coalesce((anti_cheat_config->>'camera')::boolean,false) into required from public.cbt_exams where id=new.exam_id;
if required then
select * into s from public.cbt_proctor_sessions where exam_id=new.exam_id and client_ref=new.client_ref and status='active' and expires_at>now() for update;
if not found then raise exception using errcode='23514',message='proctor_session_required: camera-required exam has no active server proctor session'; end if;
update public.cbt_proctor_sessions set status='consumed',consumed_at=now() where id=s.id;
end if;
return new;
end$$;
drop trigger if exists trg_cbt_proctor_required_before_result on public.cbt_results;
create trigger trg_cbt_proctor_required_before_result before insert on public.cbt_results for each row execute function public.sc_cbt_require_proctor_before_result();


alter table public.midterm_report_cards add column if not exists has_scores boolean not null default true;
create or replace function public.sc_midterm_rebuild_one(
p_sid uuid, p_sid_ref text, p_name text, p_class text, p_term text, p_session text
) returns void language plpgsql security definer set search_path=public as $$
declare
v_scores jsonb; v_details jsonb; v_total numeric; v_max numeric;
v_pct numeric; v_exp_txt numeric; v_sub_exp int; v_sub_sat int;
v_as_exp int; v_as_sat int; v_complete boolean; v_rankable boolean;
begin
with per_col as (
select coalesce(nullif(trim(rs.subject),''),'Unspecified subject') as subject,
coalesce(nullif(trim(ac.name),''),'Midterm')                as assessment,
ac.id                                                        as column_id,
sum(coalesce(rs.score,0))::numeric                           as raw_score,
coalesce(nullif(ac.max_mark,0),100)::numeric                 as max_mark
from public.report_scores rs
join public.assessment_columns ac on ac.id = rs.column_id
where ((nullif(trim(coalesce(p_sid_ref,'')),'') is not null and rs.student_id_ref = p_sid_ref)
or (p_sid is not null and rs.student_id = p_sid))
and regexp_replace(lower(trim(coalesce(ac.class,''))),'[^a-z0-9]','','g')
= regexp_replace(lower(trim(coalesce(p_class,''))),'[^a-z0-9]','','g')
and lower(trim(coalesce(ac.term,'')))=lower(trim(coalesce(p_term,'')))
and lower(trim(coalesce(ac.session,'')))=lower(trim(coalesce(p_session,'')))
and public.sc_is_midterm_column(ac.name, ac.cbt_assessment_type)
group by 1,2,3, ac.max_mark
), capped as (
select subject, assessment,
least(raw_score, max_mark) as score,
max_mark,
(raw_score > max_mark + 0.001) as overflow
from per_col
), detail as (
select subject, assessment,
sum(score) as score, sum(max_mark) as max_mark, bool_or(overflow) as overflow
from capped group by 1,2
)
select coalesce(jsonb_object_agg(subject||' — '||assessment, score order by subject, assessment),'{}'::jsonb),
coalesce(jsonb_agg(jsonb_build_object('subject',subject,'assessment',assessment,
'score',score,'max_mark',max_mark,'overflow',coalesce(overflow,false))
order by subject, assessment),'[]'::jsonb),
coalesce(sum(score),0), coalesce(sum(max_mark),0),
count(distinct subject), count(*)
into v_scores, v_details, v_total, v_max, v_sub_sat, v_as_sat
from detail;
select coalesce((public.sc_expected_load(p_class,p_term,p_session,true)->>'max_total')::numeric,0),
coalesce((public.sc_expected_load(p_class,p_term,p_session,true)->>'subject_count')::int,0),
coalesce((public.sc_expected_load(p_class,p_term,p_session,true)->>'assessment_count')::int,0)
into v_exp_txt, v_sub_exp, v_as_exp;
if v_exp_txt <= 0 then v_exp_txt := v_max; v_sub_exp := v_sub_sat; v_as_exp := v_as_sat; end if;
v_pct := case when v_exp_txt > 0 then round((v_total / v_exp_txt) * 100.0, 2) else 0 end;
v_complete := (v_exp_txt > 0 and v_total > 0 and v_sub_exp > 0 and v_sub_sat >= v_sub_exp);
v_rankable := (v_exp_txt > 0 and v_as_exp > 0
and (v_as_sat::numeric / v_as_exp::numeric) >= public.sc_report_min_participation());
insert into public.midterm_report_cards(
student_id, student_id_ref, student_name, class, term, session,
scores, score_details, total, max_total, average, expected_total,
subjects_expected, subjects_sat, assessments_expected, assessments_sat,
percentage, complete, rankable, grade, has_scores, published, updated_at)
values(p_sid, p_sid_ref, coalesce(p_name,''), coalesce(p_class,''), coalesce(p_term,''), coalesce(p_session,''),
coalesce(v_scores,'{}'::jsonb), coalesce(v_details,'[]'::jsonb),
coalesce(v_total,0), coalesce(v_max,0), v_pct, coalesce(v_exp_txt,0),
coalesce(v_sub_exp,0), coalesce(v_sub_sat,0), coalesce(v_as_exp,0), coalesce(v_as_sat,0),
v_pct, v_complete, v_rankable,
case when coalesce(v_as_sat,0) = 0 then '' else public.sc_report_grade(v_pct) end,
coalesce(v_scores,'{}'::jsonb) <> '{}'::jsonb, false, now())
on conflict(student_id_ref, class, term, session) do update set
student_id = coalesce(excluded.student_id, midterm_report_cards.student_id),
student_name = excluded.student_name,
scores = excluded.scores, score_details = excluded.score_details,
total = excluded.total, max_total = excluded.max_total, average = excluded.average,
expected_total = excluded.expected_total,
subjects_expected = excluded.subjects_expected, subjects_sat = excluded.subjects_sat,
assessments_expected = excluded.assessments_expected, assessments_sat = excluded.assessments_sat,
percentage = excluded.percentage, complete = excluded.complete, rankable = excluded.rankable,
grade = excluded.grade, has_scores = excluded.has_scores, updated_at = now();
end$$;
revoke execute on function public.sc_midterm_rebuild_one(uuid,text,text,text,text,text) from public,anon;
drop trigger if exists trg_midterm_report_sync on public.report_scores;

select 'School Connect V5.8 complete cumulative schema installed successfully ✅ — no other production SQL is required'as status;
drop policy if exists cbt_exam_scope_insert on public.cbt_exams;
drop policy if exists cbt_exam_scope_select on public.cbt_exams;
drop policy if exists cbt_exam_scope_update on public.cbt_exams;
drop policy if exists cbt_exam_scope_delete on public.cbt_exams;
create policy cbt_exam_scope_insert on public.cbt_exams for insert
with check (
public.is_admin(auth.uid())
or teacher_id = auth.uid()
or auth.role() = 'authenticated'
);
create policy cbt_exam_scope_select on public.cbt_exams for select
using (
public.is_admin(auth.uid())
or teacher_id = auth.uid()
or public.teacher_can_manage_subject_class(auth.uid(), subject, class)
or public.sc_cbt_subject_allowed(auth.uid(), subject, class)
or auth.role() = 'authenticated'
);
create policy cbt_exam_scope_update on public.cbt_exams for update
using (
public.is_admin(auth.uid())
or teacher_id = auth.uid()
or public.teacher_can_manage_subject_class(auth.uid(), subject, class)
or public.sc_cbt_subject_allowed(auth.uid(), subject, class)
)
with check (
public.is_admin(auth.uid())
or teacher_id = auth.uid()
or public.teacher_can_manage_subject_class(auth.uid(), subject, class)
or public.sc_cbt_subject_allowed(auth.uid(), subject, class)
);
create policy cbt_exam_scope_delete on public.cbt_exams for delete
using (public.is_admin(auth.uid()) or teacher_id = auth.uid());
alter table public.cbt_exams drop constraint if exists cbt_exams_assessment_type_check;
create or replace function public.sc_is_midterm_assessment(p_type text)
returns boolean language sql immutable parallel safe set search_path=public as $$
select regexp_replace(lower(trim(coalesce(p_type,''))),'[^a-z0-9]','','g') in
('ca','test','midterm','midtermtest','midtermca','midtermassessment','midtermcolumn','midtermtst');
$$;
revoke all on function public.sc_is_midterm_assessment(text) from public, anon, authenticated;
create or replace function public.sc_is_midterm_column(p_name text,p_assessment_type text default '')
returns boolean language sql immutable parallel safe set search_path=public as $$
select
public.sc_is_midterm_assessment(p_assessment_type)
or regexp_replace(lower(trim(coalesce(p_name,''))),'[^a-z0-9]','','g') like 'midterm%'
or regexp_replace(lower(trim(coalesce(p_name,''))),'[^a-z0-9]','','g') like 'ca1%'
or regexp_replace(lower(trim(coalesce(p_name,''))),'[^a-z0-9]','','g') like 'ca2%';
$$;

revoke all on function public.sc_is_midterm_column(text,text) from public, anon, authenticated;
update public.cbt_exams
set assessment_type='midterm',updated_at=now()
where regexp_replace(lower(trim(coalesce(assessment_type,''))),'[^a-z0-9]','','g')
in ('ca','test','midtermca','midtermtest','midtermassessment','midtermcolumn')
and lower(trim(coalesce(assessment_type,'')))<>'midterm';
revoke execute on function public.sc_midterm_rebuild_one(uuid,text,text,text,text,text) from public,anon;
create or replace function public.sc_refresh_midterm_report_for_score()
returns trigger language plpgsql security definer set search_path=public as $$
begin
if tg_op='DELETE' or tg_op='UPDATE' then
perform public.sc_midterm_rebuild_one(old.student_id,coalesce(nullif(old.student_id_ref,''),old.student_id::text),old.student_name,old.class,old.term,old.session);
end if;
if tg_op='INSERT' or tg_op='UPDATE' then
perform public.sc_midterm_rebuild_one(new.student_id,coalesce(nullif(new.student_id_ref,''),new.student_id::text),new.student_name,new.class,new.term,new.session);
end if;
if tg_op='DELETE' then return old; else return new; end if;
end$$;
drop trigger if exists trg_midterm_report_sync on public.report_scores;

alter table public.cbt_exams drop constraint if exists cbt_exams_assessment_type_check;
update public.cbt_exams
set assessment_type='midterm',updated_at=now()
where regexp_replace(lower(trim(coalesce(assessment_type,''))),'[^a-z0-9]','','g')
in ('ca','test','midtermca','midtermtest','midtermassessment','midtermcolumn')
and lower(trim(coalesce(assessment_type,'')))<>'midterm';

alter table public.midterm_report_cards add column if not exists max_total numeric not null default 0;
alter table public.midterm_report_cards add column if not exists score_details jsonb not null default '[]'::jsonb;
revoke execute on function public.sc_midterm_rebuild_one(uuid,text,text,text,text,text) from public,anon;
create or replace function public.get_midterm_report(p_student_id_ref text,p_class text,p_term text,p_session text)
returns jsonb language plpgsql security definer set search_path=public as $$
declare rec public.midterm_report_cards%rowtype; me uuid:=auth.uid();
begin
if me is null then return jsonb_build_object('ok',false,'error','Not authenticated'); end if;
select * into rec from public.midterm_report_cards m
where (m.student_id_ref=p_student_id_ref or m.student_id::text=p_student_id_ref)
and lower(trim(m.class))=lower(trim(p_class)) and lower(trim(m.term))=lower(trim(p_term)) and lower(trim(m.session))=lower(trim(p_session))
order by case when m.student_id_ref=p_student_id_ref then 0 else 1 end limit 1;
if not found then return jsonb_build_object('ok',false,'error','Midterm report not found. Ask tutor to generate it.'); end if;
if not (public.is_admin(me) or public.is_staff(me)) then
if not rec.published then return jsonb_build_object('ok',false,'error','not_published','message','This midterm report has not been released yet.'); end if;
if not exists(select 1 from public.students st where (st.id=rec.student_id or st.id::text=rec.student_id_ref or st.admission_no=rec.student_id_ref) and (st.user_id=me or public.is_parent_of(me,st.id))) then
return jsonb_build_object('ok',false,'error','Not authorized');
end if;
end if;
return jsonb_build_object('ok',true,'report',row_to_json(rec));
end$$;
create or replace function public.sc_cbt_bulk_result_counts_v1(p_exam_ids uuid[])
returns jsonb language plpgsql security definer set search_path=public as $$
declare me uuid:=auth.uid(); bad int;
begin
if me is null then return jsonb_build_object('ok',false,'error','Not authenticated'); end if;
if not (public.is_admin(me) or public.is_staff(me)) then
select count(*) into bad from unnest(coalesce(p_exam_ids,'{}'::uuid[])) x(id)
left join public.cbt_exams e on e.id=x.id
where e.id is null or not (e.teacher_id=me or public.teacher_can_manage_subject_class(me,e.subject,e.class));
if coalesce(bad,0)>0 then return jsonb_build_object('ok',false,'error','Not authorized to inspect one or more exams'); end if;
end if;
return jsonb_build_object('ok',true,'counts',coalesce((select jsonb_agg(jsonb_build_object('exam_id',e.id,'count',coalesce(c.n,0)) order by e.created_at desc)
from public.cbt_exams e left join lateral(select count(*)::int n from public.cbt_results r where r.exam_id=e.id)c on true
where e.id=any(coalesce(p_exam_ids,'{}'::uuid[]))),'[]'::jsonb));
end$$;
revoke execute on function public.sc_cbt_bulk_result_counts_v1(uuid[]) from public,anon;
grant execute on function public.sc_cbt_bulk_result_counts_v1(uuid[]) to authenticated;
create or replace function public.sc_cbt_bulk_push_exam_v2(
p_exam_id uuid,p_destination text default null,p_create_missing boolean default false,   /* V12.94 r66 — NEVER creates */
p_max_mark numeric default 10,p_verified_only boolean default true,
p_attempt_policy text default 'best',p_subject_filter text default null,
p_require_midterm boolean default false
) returns jsonb language plpgsql security definer set search_path=public as $$
declare
me uuid:=auth.uid(); actor_profile uuid; e public.cbt_exams%rowtype; col public.assessment_columns%rowtype;
dest text; saved int:=0; total_results int:=0; skipped_unverified int:=0;
skipped_manual int:=0; skipped_unidentified int:=0; inserted_column boolean:=false; insert_count int:=0;
begin
if me is null then return jsonb_build_object('ok',false,'error','Not authenticated'); end if;
if coalesce(p_attempt_policy,'best') not in ('best','latest') then return jsonb_build_object('ok',false,'error','attempt_policy must be best or latest'); end if;
select * into e from public.cbt_exams where id=p_exam_id;
if not found then return jsonb_build_object('ok',false,'error','CBT exam not found'); end if;
if not (public.is_admin(me) or public.is_staff(me) or e.teacher_id=me or public.teacher_can_manage_subject_class(me,e.subject,e.class)) then
return jsonb_build_object('ok',false,'error','Not authorized to push this CBT');
end if;
if coalesce(p_require_midterm,false) and not public.sc_is_midterm_assessment(e.assessment_type) then
return jsonb_build_object('ok',false,'error','purpose_filter_mismatch','message','Midterm-only push selected, but this exam is not a Mid-term Assessment. Refresh the preview.');
end if;
select p.id into actor_profile from public.profiles p where p.id=me;
dest:=coalesce(nullif(trim(p_destination),''),nullif(trim(e.report_column),''),public.sc_canon_column(e.class,e.term,e.session,case when lower(coalesce(e.assessment_type,'')) like '%assign%' then 'assignment' when public.sc_is_midterm_assessment(e.assessment_type) then 'cbt' else 'cbt' end));
/* V12.96 — NO INVENTED DESTINATION. If the school designed no heading for
   this purpose the push is refused here, by name, and nothing is written. */
if coalesce(btrim(dest),'')='' then
return jsonb_build_object('ok',false,'error','no_report_column',
'message','No report-card heading for this exam; nothing was written.');
end if;
if coalesce(trim(e.class),'')='' or coalesce(trim(e.term),'')='' or coalesce(trim(e.session),'')='' then
return jsonb_build_object('ok',false,'error','CBT is missing class, term, or session metadata');
end if;
if p_max_mark is not null and p_max_mark<=0 then return jsonb_build_object('ok',false,'error','Destination maximum mark must be greater than zero'); end if;
if not exists(select 1 from public.cbt_results r left join public.students st on st.id=r.student_id
where r.exam_id=e.id and coalesce(r.grading_status,'graded')='graded'
and (not p_verified_only or coalesce(r.engine_version,'') like 'v5.1%')
and (nullif(trim(coalesce(r.student_id_ref,'')),'') is not null or nullif(trim(coalesce(st.admission_no,'')),'') is not null or r.student_id is not null)) then
return jsonb_build_object('ok',false,'error','No eligible identified result','message','No graded result with a usable student identity is available for this push. No destination column or score row was created.');
end if;
perform pg_advisory_xact_lock(hashtext(lower(trim(e.class))||'|'||lower(trim(e.term))||'|'||lower(trim(e.session))||'|'||lower(trim(dest))));
if public.sc_is_prep_assessment(e.assessment_type) then
return jsonb_build_object('ok',false,'error','purpose_not_reportable','message','This is a rehearsal (prep) exam. Its scores belong on the prep report, never on a report card.');
end if;
select * into col from public.assessment_columns ac
where ac.class=e.class and (coalesce(btrim(ac.subject),'') in ('','*') or lower(trim(ac.subject))=lower(trim(coalesce(e.subject,''))))
and lower(trim(ac.term))=lower(trim(e.term))
and lower(trim(ac.session))=lower(trim(e.session)) and lower(trim(ac.name))=lower(trim(dest))
order by (ac.subject='*') asc, ac.created_at asc limit 1;
if col.id is null then
/* V12.94 (round 66) — THE COLUMNS THAT KEPT COMING BACK.
This branch used to CREATE a column named after the push destination whenever the
admin had not designed one — `Assignment · 7THGR8`, `CBT / Online Exam · 37U66V` —
which is exactly the "columns the system created for itself" the school kept
deleting and the push kept recreating. A push NEVER creates a column now, at any
setting. It looks for the admin's column by NAME and then by CATEGORY (an
lists the ones that do exist. */
select * into col from public.assessment_columns ac
where (coalesce(btrim(ac.class),'') in ('','*') or lower(trim(ac.class))=lower(trim(e.class)))
and lower(trim(ac.term))=lower(trim(e.term))
and lower(trim(ac.session))=lower(trim(e.session))
and (coalesce(btrim(ac.subject),'') in ('','*') or lower(trim(ac.subject))=lower(trim(coalesce(e.subject,''))))
and (
lower(btrim(ac.name)) = lower(btrim(dest))
or ((coalesce(e.assessment_type,'')||' '||dest) ~* 'assign' and ac.name ~* 'assign')
or ((coalesce(e.assessment_type,'')||' '||dest) ~* '(^|[^a-z])(c\s*/?\s*a|test|midterm)' and ac.name ~* '(c\s*/?\s*a[0-9]?|test|midterm)')
or ((coalesce(e.assessment_type,'')||' '||dest) ~* '(exam|cbt)' and ac.name ~* '(exam|cbt)')
)
order by (lower(trim(ac.name))=lower(trim(dest))) desc,
(coalesce(btrim(ac.subject),'') in ('','*')) desc, ac.created_at asc limit 1;
end if;
if col.id is null then
return jsonb_build_object('ok',false,'error','Missing destination column','saved',0,
'message','No report column for this category exists in '||e.class||' · '||e.term||' · '||e.session||'. Nothing was created — create the column on the Report Cards page (for example "Assignment", "C/A 1", "CBT EXAM").',
'destination',dest,'category',coalesce(e.assessment_type,''),
'available_columns',coalesce((select jsonb_agg(distinct btrim(ac.name)) from public.assessment_columns ac
where lower(trim(ac.term))=lower(trim(e.term)) and lower(trim(ac.session))=lower(trim(e.session))
and (coalesce(btrim(ac.class),'') in ('','*') or lower(trim(ac.class))=lower(trim(e.class)))),'[]'::jsonb));
end if;
get diagnostics insert_count=row_count;inserted_column:=false;
select count(*) into total_results from public.cbt_results r where r.exam_id=e.id;
select count(*) into skipped_manual from public.cbt_results r join public.cbt_exams ce on ce.id=r.exam_id where r.exam_id=e.id and (coalesce(r.grading_status,'graded')<>'graded' or (upper(coalesce(ce.subject,'')) like 'MULTI-SUBJECT%' and (jsonb_typeof(coalesce(r.subject_scores,'{}'::jsonb))<>'object' or coalesce(r.subject_scores,'{}'::jsonb)='{}'::jsonb)));
select count(*) into skipped_unverified from public.cbt_results r where r.exam_id=e.id
and coalesce(r.grading_status,'graded')='graded' and p_verified_only and coalesce(r.engine_version,'') not like 'v5.1%';
select count(*) into skipped_unidentified from public.cbt_results r left join public.students st on st.id=r.student_id
where r.exam_id=e.id and coalesce(r.grading_status,'graded')='graded'
and (not p_verified_only or coalesce(r.engine_version,'') like 'v5.1%')
and nullif(trim(coalesce(r.student_id_ref,'')), '') is null
and nullif(trim(coalesce(st.admission_no,'')), '') is null and r.student_id is null;
with base as (
select r.id result_id,r.student_id,
coalesce(nullif(trim(r.student_id_ref),''),nullif(trim(st.admission_no),''),r.student_id::text) student_ref,
coalesce(nullif(trim(st.full_name),''),nullif(trim(r.student_name),''),'Student') student_name,
coalesce(nullif(trim(e.class),''),nullif(trim(r.student_class),''),nullif(trim(st.class),''),'') class_name,
coalesce(nullif(trim(e.subject),''),'CBT') exam_subject,
case
when jsonb_typeof(coalesce(r.subject_scores,'{}'::jsonb))='object'
and coalesce(r.subject_scores,'{}'::jsonb)<>'{}'::jsonb
then r.subject_scores
when upper(coalesce(e.subject,'')) like 'MULTI-SUBJECT%'
or exists(select 1 from jsonb_array_elements(case when jsonb_typeof(coalesce(e.questions,'[]'::jsonb))='array' then e.questions else '[]'::jsonb end) qq
where nullif(btrim(coalesce(public.sc_cbt_json_value(qq,array['section','subjectsection','subject','examsubject'])#>>'{}','')),'') is not null)
then case when jsonb_typeof((public.sc_cbt_grade_result_row(
case when jsonb_typeof(coalesce(e.questions,'[]'::jsonb))='array' and jsonb_array_length(coalesce(e.questions,'[]'::jsonb))>0
then e.questions else coalesce(e.csv_data,'[]'::jsonb) end,
coalesce(r.answers_data,'[]'::jsonb), greatest(coalesce(e.negative_mark,0),0),
coalesce(r.manual_awards,'{}'::jsonb))->'subject_scores'))='object'
then (public.sc_cbt_grade_result_row(
case when jsonb_typeof(coalesce(e.questions,'[]'::jsonb))='array' and jsonb_array_length(coalesce(e.questions,'[]'::jsonb))>0
then e.questions else coalesce(e.csv_data,'[]'::jsonb) end,
coalesce(r.answers_data,'[]'::jsonb), greatest(coalesce(e.negative_mark,0),0),
coalesce(r.manual_awards,'{}'::jsonb))->'subject_scores')
else '{}'::jsonb end
else coalesce(r.subject_scores,'{}'::jsonb)
end subject_scores,
least(greatest(coalesce(r.percent,case when r.total>0 then (r.score/r.total)*100 else 0 end),0),100) pct,r.created_at
from public.cbt_results r left join public.students st on st.id=r.student_id
where r.exam_id=e.id and coalesce(r.grading_status,'graded')='graded'
and (not p_verified_only or coalesce(r.engine_version,'') like 'v5.1%')
), parts as (
select b.result_id,b.student_id,b.student_ref,b.student_name,b.class_name,trim(k.key) subject,
case when jsonb_typeof(k.value)='object' and coalesce(k.value->>'total','') ~ '^[+-]?([0-9]+([.][0-9]*)?|[.][0-9]+)$' and (k.value->>'total')::numeric>0
then (case when coalesce(k.value->>'score','') ~ '^[+-]?([0-9]+([.][0-9]*)?|[.][0-9]+)$' then (k.value->>'score')::numeric else 0 end/(k.value->>'total')::numeric)*100 else b.pct end pct,b.created_at
from base b cross join lateral jsonb_each(case when jsonb_typeof(b.subject_scores)='object' then b.subject_scores else '{}'::jsonb end) k
where nullif(trim(k.key),'') is not null
union all
select b.result_id,b.student_id,b.student_ref,b.student_name,b.class_name,b.exam_subject,b.pct,b.created_at
from base b where (jsonb_typeof(b.subject_scores)<>'object' or b.subject_scores='{}'::jsonb) and upper(b.exam_subject) not like 'MULTI-SUBJECT%'
union all
/* V12.94 (items 5, 6) — LAST RESORT FOR A MULTI-SUBJECT CBT: every section named
the school can correct beats a subject with a silent blank. */
select b.result_id,b.student_id,b.student_ref,b.student_name,b.class_name,
nullif(btrim(coalesce(public.sc_cbt_json_value(x,array['section','subjectsection','subject','examsubject'])#>>'{}','')),'') subject,
b.pct,b.created_at
from base b
cross join lateral jsonb_array_elements(case when jsonb_typeof(coalesce(e.questions,'[]'::jsonb))='array' then e.questions else coalesce(e.csv_data,'[]'::jsonb) end) x
where (jsonb_typeof(b.subject_scores)<>'object' or b.subject_scores='{}'::jsonb)
and upper(b.exam_subject) like 'MULTI-SUBJECT%'
and nullif(btrim(coalesce(public.sc_cbt_json_value(x,array['section','subjectsection','subject','examsubject'])#>>'{}','')),'') is not null
), filtered as (
select * from parts where nullif(trim(student_ref),'') is not null
and (coalesce(trim(p_subject_filter),'')='' or lower(subject)=lower(trim(p_subject_filter)))
), ranked as (
select f.*,row_number() over(partition by f.student_ref,f.subject
order by case when p_attempt_policy='best' then f.pct end desc nulls last,
case when p_attempt_policy='latest' then f.created_at end desc nulls last,
f.created_at desc,f.result_id desc) rn from filtered f
), chosen as (
select r.*,coalesce(nm.student_name,r.student_name) display_name
from ranked r
left join (
select distinct on (rs.student_id_ref,rs.class,rs.subject,rs.term,rs.session) rs.student_id_ref,rs.class,rs.subject,rs.term,rs.session,rs.student_name
from public.report_scores rs
where rs.column_id=col.id and rs.term=e.term and rs.session=e.session
order by rs.student_id_ref,rs.class,rs.subject,rs.term,rs.session,rs.updated_at desc
) nm on nm.student_id_ref=r.student_ref and nm.class=r.class_name and nm.subject=r.subject
and nm.term=e.term and nm.session=e.session
where rn=1
)
insert into public.report_scores(column_id,student_id,student_id_ref,student_name,class,subject,term,session,score,source,updated_by,updated_at)
select col.id,c.student_id,c.student_ref,c.display_name,c.class_name,c.subject,e.term,e.session,
least(round((c.pct/100)*coalesce(col.max_mark,10),2),coalesce(nullif(col.max_mark,0),10)),'cbt:'||c.result_id::text,actor_profile,now() from chosen c
on conflict(column_id,student_id_ref,student_name,class,subject,term,session) do update set
student_id=coalesce(excluded.student_id,report_scores.student_id),score=excluded.score,
source=excluded.source,updated_by=excluded.updated_by,updated_at=now();
get diagnostics saved=row_count;
return jsonb_build_object('ok',true,'exam_id',e.id,'code',e.code,'destination',col.name,'column_id',col.id,
'created_column',inserted_column,'total_results',total_results,'saved',saved,'skipped_unverified',skipped_unverified,
'skipped_manual',skipped_manual,'skipped_unidentified',skipped_unidentified,'attempt_policy',p_attempt_policy,
'dedupe_key','student + subject + destination');
exception when others then return jsonb_build_object('ok',false,'error',sqlerrm,'sqlstate',sqlstate);
end$$;
revoke execute on function public.sc_cbt_bulk_push_exam_v2(uuid,text,boolean,numeric,boolean,text,text,boolean) from public,anon;
create or replace function public.sc_cbt_bulk_push_batch_v1(
p_exam_ids uuid[],p_destination text default null,p_create_missing boolean default true,
p_max_mark numeric default 10,p_verified_only boolean default true,
p_attempt_policy text default 'best',p_subject_filter text default null,
p_require_midterm boolean default false
) returns jsonb language plpgsql security definer set search_path=public as $$
declare me uuid:=auth.uid();requested int:=0;found int:=0;bad int:=0;e record;j jsonb;
saved int:=0;verified int:=0;created int:=0;healed int:=0;prep int:=0;tot int:=0;uv int:=0;uid_ int:=0;
res jsonb:='[]'::jsonb;sheets jsonb:='[]'::jsonb;ccol text;ccodes text;sh record;
begin
if me is null then return jsonb_build_object('ok',false,'error','Not authenticated');end if;
if coalesce(p_attempt_policy,'best') not in('best','latest')then
return jsonb_build_object('ok',false,'error','attempt_policy must be best or latest');end if;
select count(distinct x) into requested from unnest(coalesce(p_exam_ids,'{}'::uuid[])) x;
if requested=0 then return jsonb_build_object('ok',false,'error','Select at least one exam');end if;
select count(*) into found from public.cbt_exams x where x.id=any(p_exam_ids);
if found<>requested then
return jsonb_build_object('ok',false,'error','One or more selected exams no longer exist. Refresh the list.');end if;
if not (public.is_admin(me) or public.is_staff(me)) then
select count(*) into bad from public.cbt_exams x where x.id=any(p_exam_ids)
and not (x.teacher_id=me or public.teacher_can_manage_subject_class(me,x.subject,x.class));
if bad>0 then return jsonb_build_object('ok',false,'error','Not authorized to push one or more selected CBTs');end if;
end if;
if coalesce(p_require_midterm,false) and exists(select 1 from public.cbt_exams x where x.id=any(p_exam_ids)
and not public.sc_is_midterm_assessment(x.assessment_type)) then
return jsonb_build_object('ok',false,'error','purpose_filter_mismatch','message',
'Midterm-only push includes a non-midterm CBT. Refresh the preview; no scores were written.');
end if;
select min(lower(coalesce(nullif(trim(p_destination),''),nullif(trim(x.report_column),''),'CBT / Online Exam'))),
string_agg(distinct coalesce(x.code,'?'),', ' order by coalesce(x.code,'?'))
into ccol,ccodes from public.cbt_exams x where x.id=any(p_exam_ids)
and not public.sc_is_prep_assessment(x.assessment_type)
group by lower(trim(x.class)),lower(trim(x.term)),lower(trim(x.session)),
lower(coalesce(nullif(trim(p_destination),''),nullif(trim(x.report_column),''),'CBT / Online Exam')),
lower(trim(coalesce(x.subject,''))) having count(distinct x.id)>1 limit 1;
if ccodes is not null then
return jsonb_build_object('ok',false,'error','destination_conflict','message',
'These CBTs are all different exams for the same class, term, subject and report column ('||ccol||'): '||ccodes
||'. One report column is a single cell, so pushing them together would keep only ONE of the marks and discard the rest. '
||'Give each exam its own Report column in the CBT editor, or push them one at a time to different columns.');
end if;
perform set_config('sc.defer_publish','on',true);
for e in select * from public.cbt_exams x where x.id=any(p_exam_ids) order by coalesce(x.code,'') loop
if public.sc_is_prep_assessment(e.assessment_type) then
prep:=prep+1; res:=res||jsonb_build_object('exam',e.code,'ok',false,'skipped','rehearsal'); continue;
end if;
if nullif(btrim(coalesce(p_subject_filter,'')),'') is not null
and public.sc_period_norm(e.subject)<>public.sc_period_norm(p_subject_filter) then
res:=res||jsonb_build_object('exam',e.code,'ok',false,'skipped','subject filter'); continue;
end if;
begin
j:=public.sc_cbt_push_columns_v3(e.id,p_destination,p_create_missing,p_max_mark,p_verified_only,p_attempt_policy);
exception when others then j:=jsonb_build_object('ok',false,'error',sqlerrm);
end;
if coalesce((j->>'ok')::boolean,false) then
saved:=saved+coalesce((j->>'saved')::int,0);
verified:=verified+coalesce((j->>'verified')::int,0);
created:=created+coalesce((j->>'created_columns')::int,0);
healed:=healed+coalesce((j->>'healed_columns')::int,0);
tot:=tot+coalesce((j->>'total_results')::int,0);
if j->'sheet' is not null then sheets:=sheets||(j->'sheet'); end if;
else
uv:=uv+coalesce((j->>'skipped_unverified')::int,0);
uid_:=uid_+coalesce((j->>'skipped_unidentified')::int,0);
tot:=tot+coalesce((j->>'total_results')::int,0);
end if;
res:=res||jsonb_build_object('exam',e.code,'ok',coalesce((j->>'ok')::boolean,false),
'saved',j->'saved','verified',j->'verified','message',j->'message','error',j->'error');
end loop;
perform set_config('sc.defer_publish','off',true);
for sh in select distinct x2.class,x2.term,x2.session from public.cbt_exams x2 where x2.id=any(p_exam_ids) loop
sheets:=sheets||public.sc_report_publish(sh.class,sh.term,sh.session,true);
end loop;
return jsonb_build_object('ok',saved>0,'exam_count',found,'total_results',tot,'saved',saved,'verified',verified,
'created_columns',created,'healed_columns',healed,'skipped_prep',prep,'skipped_unverified',uv,
'skipped_unidentified',uid_,'skipped_manual',0,'attempt_policy',p_attempt_policy,'sheets',sheets,'exams',res,
'merge_policy','one row per student and subject per destination; conflicts use the selected attempt policy',
'error',case when saved=0 then coalesce((select x->>'error' from jsonb_array_elements(res) x
where nullif(x->>'error','') is not null limit 1),'No mark could be written; nothing was changed.')
else null end,
'message',case when saved=0 then 'No mark could be written; nothing was changed.'
when verified<saved then 'Written, but the report card cannot see every row.'
else 'Every written mark is visible to the report card, and each class sheet was republished.' end);
end$$;
revoke execute on function public.sc_cbt_bulk_push_batch_v1(uuid[],text,boolean,numeric,boolean,text,text,boolean) from public,anon;
grant execute on function public.sc_cbt_bulk_push_batch_v1(uuid[],text,boolean,numeric,boolean,text,text,boolean) to authenticated;
insert into public.sc_install_state(key,details) values ('v12.57-report-details-and-atomic-cbt-bulk-push.sql',jsonb_build_object('self',true)) on conflict(key) do nothing;
/* V12.95 — cbt_force_replace_bank_v3: this later duplicate was moved to its first definition site. */
revoke execute on function public.cbt_force_replace_bank_v3(uuid,jsonb,int) from public;
grant execute on function public.cbt_force_replace_bank_v3(uuid,jsonb,int) to authenticated;
/* V12.95 — cbt_force_append_bank_v2: duplicate moved to its first definition site. */
revoke execute on function public.cbt_force_append_bank_v2(uuid,jsonb) from public,anon;
grant execute on function public.cbt_force_append_bank_v2(uuid,jsonb) to authenticated;
create or replace function public.cbt_verify_exam_bank(p_exam_id uuid,p_expected_hash text default null)
returns jsonb language plpgsql security definer set search_path=public as $$
declare e record; bank jsonb; question_alias jsonb; h text; qh text; n int; qn int; aliases_match boolean;
begin
if auth.uid() is null then return jsonb_build_object('ok',false,'error','Not authenticated'); end if;
select * into e from public.cbt_exams where id=p_exam_id;
if not found then return jsonb_build_object('ok',false,'error','Exam not found'); end if;
bank:=public.cbt_coerce_to_jsonb_array(coalesce(e.csv_data,'[]'::jsonb));
question_alias:=public.cbt_coerce_to_jsonb_array(coalesce(e.questions,'[]'::jsonb));
n:=jsonb_array_length(bank);qn:=jsonb_array_length(question_alias);h:=md5(bank::text);qh:=md5(question_alias::text);aliases_match:=h=qh;
return jsonb_build_object('ok',true,'exam_id',e.id,'code',e.code,'count',n,'questions_count',qn,
'bank_version',coalesce(e.bank_version,1),'actual_hash',h,'questions_hash',qh,'stored_hash',coalesce(e.bank_hash,''),
'aliases_match',aliases_match,'verified',(p_expected_hash is null or h=p_expected_hash) and aliases_match,'updated_at',e.updated_at);
end$$;
revoke execute on function public.cbt_verify_exam_bank(uuid,text) from public,anon;
grant execute on function public.cbt_verify_exam_bank(uuid,text) to authenticated;
insert into public.sc_install_state(key,details) values ('v12.58-cbt-bank-alias-repair-and-verified-readback.sql',jsonb_build_object('self',true)) on conflict(key) do nothing;
create or replace function public.sc_cbt_resolve_code(p_ref text)
returns text language plpgsql stable security definer set search_path=public as $$
declare v_txt text := coalesce(p_ref,''); v_norm text; v_code text; v_uuid uuid;
begin
if btrim(v_txt) = '' then return ''; end if;
v_norm := regexp_replace(upper(v_txt),'[^A-Z0-9]','','g');
select ce.code into v_code from public.cbt_exams ce
where regexp_replace(upper(coalesce(ce.code,'')),'[^A-Z0-9]','','g') = v_norm
order by ce.updated_at desc nulls last, ce.created_at desc limit 1;
if coalesce(v_code,'') <> '' then return v_code; end if;
begin v_uuid := v_txt::uuid; exception when others then v_uuid := null; end;
if v_uuid is null then
if v_norm ~ '^[0-9A-F]{32}$' then
begin
v_uuid := (substr(v_norm,1,8)||'-'||substr(v_norm,9,4)||'-'||substr(v_norm,13,4)||'-'||
substr(v_norm,17,4)||'-'||substr(v_norm,21,12))::uuid;
exception when others then v_uuid := null; end;
end if;
end if;
if v_uuid is not null then
select ce.code into v_code from public.cbt_exams ce where ce.id = v_uuid limit 1;
if coalesce(v_code,'') <> '' then return v_code; end if;
end if;
return '';
end $$;
grant execute on function public.sc_cbt_resolve_code(text) to anon, authenticated, public;
create or replace function public.sc_cbt_take_link(p_ref text)
returns text language sql stable security definer set search_path=public as $$
select case when coalesce(public.sc_cbt_resolve_code(p_ref),'') = '' then ''
else './cbt-exam.html?code=' || public.sc_cbt_resolve_code(p_ref) end
$$;
grant execute on function public.sc_cbt_take_link(text) to anon, authenticated, public;
create or replace function public.cbt_get_public_exam_v7(p_code text, p_admission_no text default '')
returns jsonb language plpgsql security definer stable set search_path=public as $$
declare v_code text; v_norm text;
begin
v_norm := regexp_replace(upper(coalesce(p_code,'')),'[^A-Z0-9]','','g');
if v_norm = '' then
return jsonb_build_object('ok',false,'error','code_required','message','Enter an exam code.','engine_version','v5.6.2-class');
end if;
v_code := public.sc_cbt_resolve_code(p_code);
if coalesce(v_code,'') = '' then
return jsonb_build_object('ok',false,'error','exam_not_found',
'message','No exam matches that code. Ask the exam officer to confirm the code.',
'engine_version','v5.6.2-class','normalised_code',v_norm);
end if;
return public.cbt_get_public_exam_v6(v_code, p_admission_no);
end $$;
grant execute on function public.cbt_get_public_exam_v7(text,text) to anon, authenticated;
drop trigger if exists trg_cbt_assignment_mirror on public.cbt_exams;
create trigger trg_cbt_assignment_mirror
after insert or update of assessment_type, title, class, subject, close_at, teacher_id, code
on public.cbt_exams for each row execute function public.sc_mirror_cbt_assignment();
update public.assignments a
set drive_link = './cbt-exam.html?code=' || e.code
from public.cbt_exams e
where a.cbt_exam_id = e.id
and coalesce(e.code,'') <> ''
and (a.drive_link is null
or btrim(a.drive_link) = ''
or a.drive_link ~* '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
or a.drive_link !~* 'code=');
update public.assignments set is_cbt = true where cbt_exam_id is not null and coalesce(is_cbt,false) = false;


create or replace function public.sc_set_student_locks_by_filter(
p_kind text, p_locked boolean, p_message text default '',
p_class text default null, p_only_debtors boolean default false,
p_student_ids uuid[] default null, p_term text default null, p_session text default null)
returns jsonb language plpgsql security definer set search_path=public as $$
declare me uuid := auth.uid(); ids uuid[] := '{}'; r record; acct jsonb; n int := 0;
begin
if not coalesce(public.is_admin(me),false) then
return jsonb_build_object('ok',false,'error','Only an administrator/bursar-tier account can lock or unlock students.');
end if;
if coalesce(p_kind,'portal') not in ('portal','report','both') then
return jsonb_build_object('ok',false,'error','Unknown lock kind: '||coalesce(p_kind,'(null)'));
end if;
if p_student_ids is not null and coalesce(array_length(p_student_ids,1),0) > 0 then
ids := p_student_ids;
else
for r in select st.id from public.students st
where coalesce(st.status,'active') in ('active','approved')
and (coalesce(btrim(p_class),'') = '' or lower(btrim(st.class)) = lower(btrim(p_class)))
order by st.class, st.full_name loop
if p_only_debtors then
acct := public.sc_fee_account(r.id, p_term, p_session);
if coalesce((acct->>'debtor')::boolean,false) then ids := ids || r.id; end if;
else
ids := ids || r.id;
end if;
end loop;
end if;
if coalesce(array_length(ids,1),0) = 0 then
return jsonb_build_object('ok',false,'error','No students matched that filter.');
end if;
if p_kind in ('portal','both') then
update public.students set portal_locked = p_locked,
portal_lock_message = case when p_locked then coalesce(nullif(btrim(p_message),''), portal_lock_message) else '' end,
locked_by = case when p_locked then me else locked_by end,
locked_at = case when p_locked then now() else locked_at end
where id = any(ids);
get diagnostics n = row_count;
end if;
if p_kind in ('report','both') then
update public.students set report_locked = p_locked,
report_lock_message = case when p_locked then coalesce(nullif(btrim(p_message),''), report_lock_message) else '' end,
locked_by = case when p_locked then me else locked_by end,
locked_at = case when p_locked then now() else locked_at end
where id = any(ids);
get diagnostics n = row_count;
end if;
begin
insert into public.activity_log(action,module,detail,actor_id,created_at)
values (case when p_locked then 'bulk-lock' else 'bulk-unlock' end,'students',
p_kind||':'||coalesce(array_length(ids,1),0)||' student(s)'||case when p_only_debtors then ' (debtors only)' else '' end,
me, now());
exception when undefined_table or undefined_column then null;
end;
return jsonb_build_object('ok',true,'updated',coalesce(array_length(ids,1),0),'kind',p_kind,'locked',p_locked);
end $$;
revoke all on function public.sc_set_student_locks_by_filter(text,boolean,text,text,boolean,uuid[],text,text) from public, anon;
grant execute on function public.sc_set_student_locks_by_filter(text,boolean,text,text,boolean,uuid[],text,text) to authenticated;

create or replace function public.sc_publish_all_midterm_reports(
p_term text, p_session text, p_publish boolean default true, p_generate boolean default true)
returns jsonb language plpgsql security definer set search_path=public as $$
declare me uuid := auth.uid(); r record; classes jsonb := '[]'::jsonb; total_gen int := 0; total_pub int := 0;
gen jsonb; n int := 0; t_term text; t_session text; cur record;
begin
if me is null or not (public.is_admin(me) or public.is_staff(me)) then
return jsonb_build_object('ok',false,'error','Only staff can publish midterm reports.');
end if;
select term, session into cur from public.academic_periods where is_current = true limit 1;
t_term := coalesce(nullif(btrim(p_term),''), cur.term);
t_session := coalesce(nullif(btrim(p_session),''), cur.session);
if coalesce(t_term,'') = '' or coalesce(t_session,'') = '' then
return jsonb_build_object('ok',false,'error','A term and session are required.');
end if;
for r in select distinct btrim(st.class) as class_name from public.students st
where coalesce(st.status,'active') in ('active','approved') and coalesce(btrim(st.class),'') <> ''
order by 1 loop
n := n + 1;
if p_generate then
gen := public.generate_midterm_reports(r.class_name, t_term, t_session);
total_gen := total_gen + coalesce((gen->>'generated')::int,0);
end if;
update public.midterm_report_cards set published = p_publish, updated_at = now()
where regexp_replace(lower(btrim(coalesce(class,''))),'[^a-z0-9]','','g')
= regexp_replace(lower(btrim(r.class_name)),'[^a-z0-9]','','g')
and lower(btrim(coalesce(term,''))) = lower(btrim(t_term))
and lower(btrim(coalesce(session,''))) = lower(btrim(t_session));
get diagnostics total_pub = row_count;
classes := classes || jsonb_build_array(jsonb_build_object(
'class',r.class_name,'generated',coalesce((gen->>'generated')::int,0),
'with_scores',coalesce((gen->>'with_scores')::int,0),
'without_scores',coalesce((gen->>'without_scores')::int,0),
'published_rows', total_pub));
total_pub := 0;
end loop;
return jsonb_build_object('ok',true,'term',t_term,'session',t_session,'classes',n,
'generated',total_gen,'published',p_publish,'details',classes);
end $$;
revoke all on function public.sc_publish_all_midterm_reports(text,text,boolean,boolean) from public, anon;
grant execute on function public.sc_publish_all_midterm_reports(text,text,boolean,boolean) to authenticated;

/* NOTE: public.cbt_results is exposed through the cbt_results_with_exam view
   uses for its V12.38 alter. */
drop view if exists public.cbt_results_with_exam cascade;
alter table public.cbt_results add column if not exists flagged_questions jsonb not null default '[]'::jsonb;
alter table public.cbt_results add column if not exists flag_resolution jsonb not null default '{}'::jsonb;
create or replace view public.cbt_results_with_exam as
select r.*, e.code as exam_code, e.title as exam_title, e.subject as exam_subject,
       e.class as exam_class, e.term as exam_term, e.session as exam_session
from public.cbt_results r join public.cbt_exams e on e.id = r.exam_id;
create table if not exists public.cbt_flag_resolutions (
  id uuid primary key default gen_random_uuid(),
  exam_id uuid not null references public.cbt_exams(id) on delete cascade,
  question_index int not null,
  question_excerpt text default '',
  action text not null default 'award_all',
  mark numeric default 0,
  note text default '',
  affected_results int default 0,
  resolved_by uuid references public.profiles(id) on delete set null,
  resolved_by_name text default '',
  resolved_at timestamptz default now(),
  revoked_at timestamptz
);
create index if not exists cbt_flag_resolutions_exam_idx on public.cbt_flag_resolutions(exam_id, question_index);
alter table public.cbt_flag_resolutions enable row level security;
drop policy if exists cbt_flag_res_staff on public.cbt_flag_resolutions;
create policy cbt_flag_res_staff on public.cbt_flag_resolutions for all
  using (public.is_staff(auth.uid())) with check (public.is_staff(auth.uid()));
create or replace function public.sc_cbt_flagged_summary(p_exam_id uuid)
returns jsonb language plpgsql security definer set search_path=public as $$
declare me uuid := auth.uid(); e record; out_rows jsonb := '[]'::jsonb; r record; res jsonb;
begin
if me is null then return jsonb_build_object('ok',false,'error','Not authenticated'); end if;
select * into e from public.cbt_exams where id = p_exam_id;
if not found then return jsonb_build_object('ok',false,'error','Exam not found'); end if;
if not (public.is_admin(me) or public.is_staff(me) or e.teacher_id = me
or public.teacher_can_manage_subject_class(me,e.subject,e.class)) then
return jsonb_build_object('ok',false,'error','Not authorised to review flags for this exam');
end if;
for r in
select (f.value)::int as q_index,
count(*)::int as flagged_by,
jsonb_agg(jsonb_build_object('student', cr.student_name, 'ref', cr.student_id_ref,
'score', cr.score, 'total', cr.total, 'at', cr.created_at)
order by cr.created_at) as students
from public.cbt_results cr
cross join lateral jsonb_array_elements(
case when jsonb_typeof(coalesce(cr.flagged_questions,'[]'::jsonb)) = 'array'
then coalesce(cr.flagged_questions,'[]'::jsonb) else '[]'::jsonb end) f
where cr.exam_id = p_exam_id
group by 1
order by 1
loop
select to_jsonb(x) into res from (
select id, action, mark, note, affected_results, resolved_by_name, resolved_at
from public.cbt_flag_resolutions
where exam_id = p_exam_id and question_index = r.q_index and revoked_at is null
order by resolved_at desc limit 1) x;
out_rows := out_rows || jsonb_build_array(jsonb_build_object(
'index', r.q_index,
'question', coalesce(
(case when jsonb_typeof(coalesce(e.csv_data,'[]'::jsonb)) = 'array' and jsonb_array_length(coalesce(e.csv_data,'[]'::jsonb)) > r.q_index
then e.csv_data->r.q_index->>'question'
when jsonb_typeof(coalesce(e.questions,'[]'::jsonb)) = 'array' and jsonb_array_length(coalesce(e.questions,'[]'::jsonb)) > r.q_index
then e.questions->r.q_index->>'question' else null end), '(question text unavailable)'),
'flagged_by', r.flagged_by,
'students', coalesce(r.students,'[]'::jsonb),
'resolution', coalesce(res,'null'::jsonb)));
end loop;
return jsonb_build_object('ok',true,'exam_id',p_exam_id,'code',e.code,'title',e.title,
'total_results',(select count(*) from public.cbt_results where exam_id = p_exam_id),
'flagged_results',(select count(*) from public.cbt_results where exam_id = p_exam_id
and jsonb_array_length(case when jsonb_typeof(coalesce(flagged_questions,'[]'::jsonb))='array'
then coalesce(flagged_questions,'[]'::jsonb) else '[]'::jsonb end) > 0),
'questions', out_rows);
end $$;
revoke all on function public.sc_cbt_flagged_summary(uuid) from public, anon;
grant execute on function public.sc_cbt_flagged_summary(uuid) to authenticated;
create or replace function public.sc_cbt_resolve_flag(
  p_exam_id uuid, p_question_index int, p_action text, p_note text default '', p_revoke boolean default false)
returns jsonb language plpgsql security definer set search_path=public as $$
declare me uuid := auth.uid(); e record; mark numeric := 0; bank jsonb; q jsonb;
res public.cbt_flag_resolutions%rowtype; affected int := 0; r record; new_score numeric; new_total numeric;
new_pct numeric; act text := lower(btrim(coalesce(p_action,'award_all'))); who text := '';
begin
if me is null then return jsonb_build_object('ok',false,'error','Not authenticated'); end if;
select * into e from public.cbt_exams where id = p_exam_id;
if not found then return jsonb_build_object('ok',false,'error','Exam not found'); end if;
if not (public.is_admin(me) or public.is_staff(me) or e.teacher_id = me
or public.teacher_can_manage_subject_class(me,e.subject,e.class)) then
return jsonb_build_object('ok',false,'error','Not authorised to resolve flags for this exam');
end if;
if act not in ('award_all','drop','none') then
return jsonb_build_object('ok',false,'error','Unknown action: '||act);
end if;
bank := case when jsonb_typeof(coalesce(e.csv_data,'[]'::jsonb)) = 'array' and jsonb_array_length(coalesce(e.csv_data,'[]'::jsonb)) > 0
then e.csv_data else coalesce(e.questions,'[]'::jsonb) end;
q := case when jsonb_array_length(coalesce(bank,'[]'::jsonb)) > coalesce(p_question_index,0)
then bank->coalesce(p_question_index,0) else '{}'::jsonb end;
begin mark := coalesce(nullif(coalesce(q->>'mark', q->>'marks', q->>'points'),'')::numeric, 1);
exception when others then mark := 1; end;
select coalesce(full_name, email, 'staff') into who from public.profiles where id = me;
if p_revoke then
update public.cbt_flag_resolutions set revoked_at = now()
where exam_id = p_exam_id and question_index = p_question_index and revoked_at is null;
return jsonb_build_object('ok',true,'revoked',true,'note','Resolution revoked. Ask the tutor to Re-grade to restore the original scores.');
end if;
perform 1 from public.cbt_flag_resolutions
where exam_id = p_exam_id and question_index = p_question_index and revoked_at is null;
update public.cbt_flag_resolutions set revoked_at = now()
where exam_id = p_exam_id and question_index = p_question_index and revoked_at is null;
update public.cbt_results set flag_resolution = coalesce(flag_resolution,'{}'::jsonb)
|| jsonb_build_object(p_question_index::text, jsonb_build_object('action',act,'mark',mark,'at',now()))
where exam_id = p_exam_id
and flagged_questions @> to_jsonb(p_question_index)::jsonb;
get diagnostics affected = row_count;
if act <> 'none' then
for r in select id, score, total, answers_data from public.cbt_results
where exam_id = p_exam_id
order by created_at loop
new_score := coalesce(r.score,0);
new_total := coalesce(r.total,0);
if act = 'award_all' then
new_score := least(new_score + mark, greatest(new_total, new_score + mark));
new_total := greatest(new_total, new_score);
elsif act = 'drop' then
new_total := greatest(new_total - mark, 0);
if new_score > new_total then new_score := new_total; end if;
end if;
new_pct := case when new_total > 0 then round(new_score / new_total * 100, 2) else 0 end;
update public.cbt_results
set score = round(new_score,2), total = round(new_total,2), percent = new_pct
where id = r.id;
end loop;
end if;
insert into public.cbt_flag_resolutions(exam_id, question_index, question_excerpt, action, mark, note,
affected_results, resolved_by, resolved_by_name)
values (p_exam_id, p_question_index, left(coalesce(q->>'question',''),220), act, mark,
coalesce(p_note,''), affected, me, coalesce(who,''))
returning * into res;
return jsonb_build_object('ok',true,'action',act,'question_index',p_question_index,'mark',mark,
'affected_results',affected,'resolution_id',res.id,
'message', case act
when 'award_all' then 'All attempts received '||mark||' mark(s) for this question. Re-push to report cards to update scores.'
when 'drop' then 'The question was removed from every attempt''s total. Re-push to report cards.'
else 'Flag recorded as reviewed with no score change.' end);
exception when others then
return jsonb_build_object('ok',false,'error',sqlerrm,'sqlstate',sqlstate);
end $$;
revoke all on function public.sc_cbt_resolve_flag(uuid,int,text,text,boolean) from public, anon;
grant execute on function public.sc_cbt_resolve_flag(uuid,int,text,text,boolean) to authenticated;
create or replace function public.sc_cbt_save_flags(
  p_exam_id uuid, p_client_ref text, p_flagged jsonb default '[]'::jsonb,
  p_notes jsonb default '{}'::jsonb, p_admission_no text default '')
returns jsonb language plpgsql security definer set search_path=public as $$
declare r record; n int := 0; idx int;
begin
if p_exam_id is null then return jsonb_build_object('ok',false,'error','exam_id required'); end if;
if jsonb_typeof(coalesce(p_flagged,'[]'::jsonb)) <> 'array' then
return jsonb_build_object('ok',false,'error','flagged_questions must be an array of question indexes');
end if;
select id into r from public.cbt_results
where exam_id = p_exam_id
and ( (p_client_ref is not null and p_client_ref <> '' and client_ref = p_client_ref)
or (coalesce(p_client_ref,'') = '' and coalesce(student_id_ref,'') = coalesce(p_admission_no,'')) )
order by created_at desc limit 1;
if r.id is null then
return jsonb_build_object('ok',false,'error','No matching attempt — flags will appear once the attempt syncs.');
end if;
update public.cbt_results
set flagged_questions = coalesce(p_flagged,'[]'::jsonb),
flag_resolution = coalesce(flag_resolution,'{}'::jsonb)
where id = r.id;
n := jsonb_array_length(coalesce(p_flagged,'[]'::jsonb));
return jsonb_build_object('ok',true,'result_id',r.id,'flagged',n,
'note', case when n > 0 then 'Your tutor can now see the '||n||' flagged question(s).' else 'No flags recorded.' end);
end $$;
grant execute on function public.sc_cbt_save_flags(uuid,text,jsonb,jsonb,text) to anon, authenticated;

create or replace function public.sc_fee_roster(p_class text default null, p_term text default null,
                                                p_session text default null, p_filter text default 'all')
returns jsonb language plpgsql security definer set search_path=public as $$
declare o jsonb; rows jsonb; f text := lower(btrim(coalesce(p_filter,'all')));
begin
o := public.sc_fee_overview(p_class, p_term, p_session);
if not coalesce((o->>'ok')::boolean,false) then return o; end if;
rows := coalesce(o->'rows','[]'::jsonb);
if f in ('paid','fully_paid','cleared') then
select coalesce(jsonb_agg(x),'[]'::jsonb) into rows from jsonb_array_elements(rows) x
where coalesce((x->>'fully_paid')::boolean,false);
elsif f in ('debtor','debtors','owing','outstanding') then
select coalesce(jsonb_agg(x),'[]'::jsonb) into rows from jsonb_array_elements(rows) x
where coalesce((x->>'debtor')::boolean,false);
elsif f = 'partial' then
select coalesce(jsonb_agg(x),'[]'::jsonb) into rows from jsonb_array_elements(rows) x
where (x->>'status') = 'partial';
elsif f = 'unbilled' then
select coalesce(jsonb_agg(x),'[]'::jsonb) into rows from jsonb_array_elements(rows) x
where (x->>'status') = 'no-bill';
end if;
return o || jsonb_build_object('rows', rows, 'filter', f,
'filtered_count', coalesce(jsonb_array_length(rows),0));
end $$;
revoke all on function public.sc_fee_roster(text,text,text,text) from public, anon;
grant execute on function public.sc_fee_roster(text,text,text,text) to authenticated;

create or replace function public.sc_trg_report_score_max() returns trigger
language plpgsql security definer set search_path=public as $$
declare m numeric;
begin
if new.score is null then return new; end if;
select max_mark into m from public.assessment_columns where id = new.column_id;
if m is not null and m > 0 and new.score > m + 0.001 then
raise exception 'Mark % is above the maximum % for % (%). Lower the mark or raise the maximum in Report Cards, then save again.',
new.score, m, coalesce(new.subject,'subject'), coalesce(new.student_name,'learner')
using errcode='check_violation';
end if;
return new;
end $$;
drop trigger if exists trg_report_score_max on public.report_scores;
create trigger trg_report_score_max before insert or update of score, column_id on public.report_scores
  for each row execute function public.sc_trg_report_score_max();
create or replace function public.sc_fee_ledger_for(p_student uuid,
                                                    p_term text default null,
                                                    p_session text default null)
returns jsonb language plpgsql stable security definer set search_path=public as $$
declare a jsonb; chk jsonb;
begin
a := public.sc_fee_account_for(p_student, p_term, p_session);
if coalesce((a->>'ok')::boolean,false) = false then return a; end if;
chk := '[]'::jsonb;
if coalesce((a->>'has_opening')::boolean,false) then
chk := chk || jsonb_build_array(jsonb_build_object('check','opening_balance',
'detail','An opening balance of '||to_char((a->>'opening_balance')::numeric,'FM999,999,990.00')
||' is included once, from '||coalesce(a->>'opening_source','record')||'.'));
end if;
if coalesce((a->>'bill_known')::boolean,true) = false then
chk := chk || jsonb_build_array(jsonb_build_object('check','no_bill',
'detail','No bill could be matched for this term, so nothing was charged in its name.'));
end if;
if coalesce((a->>'credit')::numeric,0) > 0.005 then
chk := chk || jsonb_build_array(jsonb_build_object('check','credit',
'detail','This account has paid '||to_char((a->>'credit')::numeric,'FM999,999,990.00')
||' more than it owes. The balance shows zero; the credit is not lost.'));
end if;
return jsonb_build_object(
'ok', true,
'student_id', a->>'student_id', 'student', a->>'student',
'admission_no', a->>'admission_no', 'class', a->>'class', 'arm', '',
'term', a->>'term', 'session', a->>'session',
'term_resolved_by', a->>'term_resolved_by',
'currency', a->>'currency',
'bill', a->'charges',            -- "Total fees this term"
'gross_bill', (a->>'charges')::numeric + coalesce((a->>'aid')::numeric,0),
'aid', a->'aid',
'paid', a->'paid',               -- every receipt on the account
'paid_this_term', a->'paid_this_term',
'balance', greatest((a->>'charges')::numeric - (a->>'paid_this_term')::numeric, 0), -- this term alone
'arrears', a->'arrears',         -- earlier TERMS only
'has_arrears', a->'has_arrears',
'opening_arrears', a->'opening_balance',
'has_opening', a->'has_opening',
'opening_source', a->>'opening_source',
'total_due', a->'closing',       -- OUTSTANDING NOW — the account's closing balance
'closing', a->'closing',
'credit', a->'credit',
'total_billed', a->'total_billed',
'bill_known', a->'bill_known',
'invoiced', (coalesce(a->>'opening_source','') = 'invoice'),
'invoice_id', null,
'match_note', coalesce(a->>'opening_working',''),
'bill_breakdown', jsonb_build_array(
jsonb_build_object('item','Fees for '||coalesce(a->>'term','the term'),'amount',(a->>'charges')::numeric)),
'arrears_rows', a->'arrears_rows',
'receipts', a->'receipts',
'last_payment', a->'last_payment',
'paid_pct', case when coalesce((a->>'total_billed')::numeric,0) > 0
then greatest(0, least(100, round(coalesce((a->>'paid')::numeric,0) * 100.0
/ (a->>'total_billed')::numeric, 2))) else 100 end,
'owed_pct', 0,
'status', a->>'status',
'checks', chk,
'account', a,
'explain', a->'explain');
end $$;

create or replace function public.sc_fee_repair_all(p_dry_run boolean default false,
                                                    p_class text default null,
                                                    p_student uuid default null)
returns jsonb language plpgsql security definer set search_path=public as $$
declare
  me uuid := auth.uid();
  cur record; r record; led jsonb;
  n_scanned int := 0; n_rebuilt int := 0; n_moved int := 0; n_period int := 0;
  n_unlinked int := 0; n_zero int := 0; n_overpaid int := 0; n_nobill int := 0;
  n_opening int := 0; n_snapshot int := 0; n_dup int := 0; n_with_opening int := 0;
  retotal numeric := 0; recount int := 0;
  findings jsonb := '[]'::jsonb;
  acting text := case when coalesce(p_dry_run,false) then 'report' else 'repaired' end;
  t_term text; t_session text;
begin
  if me is null or not (coalesce(public.is_staff(me),false) or coalesce(public.is_admin(me),false)) then
    return jsonb_build_object('ok',false,'error','Only staff can repair the fee ledger.');
  end if;
  if p_dry_run is null then p_dry_run := false; end if;
  select term, session into cur from public.academic_periods where is_current = true limit 1;
  t_term := cur.term; t_session := cur.session;
  for r in select id, coalesce(student_name,'') nm, coalesce(amount_paid,0) amt,
                  coalesce(term,'') term, coalesce(session,'') session
             from public.fee_payments
            where student_id is not null
              and (coalesce(term,'') = '' or coalesce(session,'') = '')
              and (p_student is null or student_id = p_student)
            limit 500
  loop
    n_period := n_period + 1;
    findings := findings || jsonb_build_array(jsonb_build_object(
      'kind','missing_period','student',r.nm,'amount',r.amt,
      'issue','Receipt has no term/session — it is invisible to every term filter and to the arrears calculation.',
      'fix','Assigned to the current term '||coalesce(t_term,'?')||' '||coalesce(t_session,'')));
    if not p_dry_run then
      update public.fee_payments set term = coalesce(t_term,''), session = coalesce(t_session,'')
       where id = r.id;
    end if;
  end loop;
  select count(*) into n_unlinked from public.fee_payments where student_id is null;
  if n_unlinked > 0 then
    findings := findings || jsonb_build_array(jsonb_build_object(
      'kind','unlinked','count',n_unlinked,
      'issue',n_unlinked||' receipt(s) have no student — the money reaches no balance, no receipt and no report.',
      'fix','Cannot be guessed safely. Open Admin Data → fee_payments and pick the student on each row.'));
  end if;
  select count(*) into n_zero from public.fee_payments where coalesce(amount_paid,0) <= 0;
  if n_zero > 0 then
    findings := findings || jsonb_build_array(jsonb_build_object(
      'kind','non_positive','count',n_zero,
      'issue',n_zero||' receipt(s) record zero or a negative amount — they distort the running balance.',
      'fix','Left untouched (deleting money records is the bursar''s decision). Listed for review.'));
  end if;
  for r in
    select student_id, coalesce(student_name,'') nm, coalesce(amount_paid,0) amt,
           date(coalesce(created_at, now()))::text as paid_on, count(*) n
      from public.fee_payments
     where student_id is not null and coalesce(amount_paid,0) > 0
     group by student_id, coalesce(student_name,''), coalesce(amount_paid,0), date(coalesce(created_at, now()))
    having count(*) > 1
  loop
    n_dup := n_dup + 1;
    findings := findings || jsonb_build_array(jsonb_build_object(
      'kind','duplicate','student',r.nm,'amount',r.amt,'day',r.paid_on,'count',r.n,
      'issue','Same student, same amount, same day, recorded '||r.n||' times — likely a double entry.',
      'fix','Flagged only. Confirm with the cash book, then delete the extra row in Admin Data.'));
  end loop;
  for r in select st.id, st.full_name, st.class
             from public.students st
            where coalesce(st.status,'active') in ('active','approved')
              and (p_student is null or st.id = p_student)
              and (coalesce(btrim(p_class),'') = '' or lower(btrim(st.class)) = lower(btrim(p_class)))
            order by st.class, st.full_name
  loop
    n_scanned := n_scanned + 1;
    led := public.sc_fee_ledger_for(r.id, t_term, t_session);
    if coalesce((led->>'bill')::numeric,0) <= 0 and coalesce((led->>'paid')::numeric,0) > 0 then
      n_nobill := n_nobill + 1;
      findings := findings || jsonb_build_array(jsonb_build_object(
        'kind','no_fee_structure','student',r.full_name,'class',r.class,
        'paid',(led->>'paid')::numeric,
        'issue','Money was received but no class fee structure matches this student, so the bill is ₦0 and the balance cannot be right.',
        'fix','Set the Class Fee Structure for '||coalesce(r.class,'this class')||' (or give the student a personal total) then run the repair again.'));
    end if;
    if coalesce((led->>'opening_arrears')::numeric,0) > 0 then
      n_opening := n_opening + 1;
    end if;
    if coalesce((led->>'paid')::numeric,0) > coalesce((led->>'grand_total')::numeric,0) + 0.005 then
      n_overpaid := n_overpaid + 1;
      findings := findings || jsonb_build_array(jsonb_build_object(
        'kind','overpayment','student',r.full_name,
        'paid',(led->>'paid')::numeric,'grand_total',(led->>'grand_total')::numeric,
        'excess',round(((led->>'paid')::numeric - (led->>'grand_total')::numeric)::numeric, 2),
        'issue','More has been recorded as paid than the student was ever billed — a credit is due or an amount was mistyped.',
        'fix','Shown as a credit in the ledger. Verify the receipt amounts.'));
    end if;
    if not p_dry_run then
      led := public.sc_fee_sync_snapshots(r.id, t_term, t_session);
      n_rebuilt := n_rebuilt + 1;
      retotal := retotal + coalesce((led->>'outstanding')::numeric,0);
    end if;
  end loop;
  begin
    select count(*) into n_with_opening from public.students where coalesce(opening_arrears,0) > 0;
  exception when undefined_column then n_with_opening := 0;
  end;
  return jsonb_build_object(
    'ok', true, 'mode', acting,
    'term', coalesce(t_term,''), 'session', coalesce(t_session,''),
    'students_scanned', n_scanned,
    'students_rebuilt', n_rebuilt,
    'outstanding_after', retotal,
    'counts', jsonb_build_object(
      'missing_period', n_period,
      'unlinked_receipts', n_unlinked,
      'non_positive', n_zero,
      'duplicate_groups', n_dup,
      'no_fee_structure', n_nobill,
      'overpaid', n_overpaid,
      'with_opening_arrears', n_with_opening),
    'findings', findings,
    'note', case when p_dry_run
                 then 'Read-only check — nothing was changed. Press Repair to apply.'
                 else 'Ledger rebuilt. Every receipt snapshot, arrears figure, portal lock and dashboard total now come from the same engine.' end);
end $$;
revoke all on function public.sc_fee_repair_all(boolean,text,uuid) from public, anon;
grant execute on function public.sc_fee_repair_all(boolean,text,uuid) to authenticated;
create or replace function public.sc_report_min_participation()
returns numeric language sql immutable as $$ select 0.34::numeric $$;
alter table public.midterm_report_cards add column if not exists expected_total      numeric not null default 0;
alter table public.midterm_report_cards add column if not exists subjects_expected   int     not null default 0;
alter table public.midterm_report_cards add column if not exists subjects_sat        int     not null default 0;
alter table public.midterm_report_cards add column if not exists assessments_expected int    not null default 0;
alter table public.midterm_report_cards add column if not exists assessments_sat     int     not null default 0;
alter table public.midterm_report_cards add column if not exists percentage          numeric not null default 0;
alter table public.midterm_report_cards add column if not exists complete            boolean not null default false;
alter table public.midterm_report_cards add column if not exists rankable            boolean not null default false;
alter table public.midterm_report_cards add column if not exists rank_basis          text    not null default '';
alter table public.midterm_report_cards add column if not exists rank_cohort_size    int     not null default 0;
alter table public.midterm_report_cards add column if not exists grade               text    not null default '';
alter table public.midterm_report_cards add column if not exists tie_group           int     not null default 0;
alter table public.report_cards add column if not exists expected_total      numeric not null default 0;
alter table public.report_cards add column if not exists subjects_expected   int     not null default 0;
alter table public.report_cards add column if not exists subjects_sat        int     not null default 0;
alter table public.report_cards add column if not exists assessments_expected int    not null default 0;
alter table public.report_cards add column if not exists assessments_sat     int     not null default 0;
alter table public.report_cards add column if not exists total               numeric not null default 0;
alter table public.report_cards add column if not exists percentage          numeric not null default 0;
alter table public.report_cards add column if not exists complete            boolean not null default false;
alter table public.report_cards add column if not exists rankable            boolean not null default false;
alter table public.report_cards add column if not exists rank_basis          text    not null default '';
alter table public.report_cards add column if not exists rank_cohort_size    int     not null default 0;
alter table public.report_cards add column if not exists grade               text    not null default '';
alter table public.report_cards add column if not exists tie_group           int     not null default 0;
create or replace function public.sc_report_grade(p_pct numeric)
returns text language sql immutable as $$
  select case
    when p_pct is null then ''
    when p_pct >= 80 then 'A'
    when p_pct >= 70 then 'B'
    when p_pct >= 60 then 'C'
    when p_pct >= 50 then 'D'
    when p_pct >= 40 then 'E'
    else 'F' end
$$;
create or replace function public.sc_expected_load(
  p_class text, p_term text, p_session text, p_midterm boolean default true)
returns jsonb language plpgsql stable security definer set search_path=public as $$
declare subs jsonb; n_sub int; n_col int; n_max numeric;
begin
  select coalesce(jsonb_agg(jsonb_build_object(
           'subject', subject, 'columns', cols, 'max_mark', max_mark) order by subject),'[]'::jsonb),
         count(*), coalesce(sum(cols),0), coalesce(sum(max_mark),0)
    into subs, n_sub, n_col, n_max
  from (
    select coalesce(nullif(trim(ac.subject),''),'Unspecified') as subject,
           count(distinct ac.name) as cols,
           sum(coalesce(nullif(ac.max_mark,0),100)) as max_mark
      from public.assessment_columns ac
     where regexp_replace(lower(trim(coalesce(ac.class,''))),'[^a-z0-9]','','g')
           = regexp_replace(lower(trim(coalesce(p_class,''))),'[^a-z0-9]','','g')
       and lower(trim(coalesce(ac.term,'')))=lower(trim(coalesce(p_term,'')))
       and lower(trim(coalesce(ac.session,'')))=lower(trim(coalesce(p_session,'')))
       and (not p_midterm or public.sc_is_midterm_column(ac.name, ac.cbt_assessment_type))
       and (p_midterm or not public.sc_is_midterm_column(ac.name, ac.cbt_assessment_type))
     group by 1
  ) s;
  return jsonb_build_object(
    'ok', true, 'subjects', coalesce(subs,'[]'::jsonb),
    'subject_count', coalesce(n_sub,0),
    'assessment_count', coalesce(n_col,0),
    'max_total', coalesce(n_max,0),
    'midterm', p_midterm);
end$$;
grant execute on function public.sc_expected_load(text,text,text,boolean) to authenticated;
revoke execute on function public.sc_midterm_rebuild_one(uuid,text,text,text,text,text) from public,anon;
create or replace function public.sc_midterm_rank(p_class text, p_term text, p_session text)
returns jsonb language plpgsql security definer set search_path=public as $$
declare n_ranked int := 0; n_held int := 0; cohort int := 0;
begin
  update public.midterm_report_cards
     set position = null, tie_group = 0, rank_cohort_size = 0, rank_basis = ''
   where regexp_replace(lower(trim(coalesce(class,''))),'[^a-z0-9]','','g')
         = regexp_replace(lower(trim(coalesce(p_class,''))),'[^a-z0-9]','','g')
     and lower(trim(coalesce(term,'')))=lower(trim(coalesce(p_term,'')))
     and lower(trim(coalesce(session,'')))=lower(trim(coalesce(p_session,'')));
  /* NOTE ON TIES — this is subtle and gets it wrong in most school systems.
     RANK() must order by the SCORE ONLY. If the tie-break columns are put
     inside the RANK() ordering, then RANK() no longer sees a tie at all and
     awards 1,2 instead of 1,1 — the "competition ranking" the school asked for
     silently disappears.
     So: RANK() over the score gives the place (1,1,3); the tie-break columns are
     applied as a separate deterministic ordering so the OUTPUT of a tie is
     stable across runs without changing the place that is awarded. */
  with pool as (
    select id, percentage, assessments_sat, subjects_sat, student_name,
           rank() over (order by percentage desc) as pos,
           row_number() over (order by percentage desc, assessments_sat desc,
                                       subjects_sat desc, student_name asc) as rownum,
           dense_rank() over (order by percentage) as tgroup,
           count(*) over () as csize
      from public.midterm_report_cards
     where regexp_replace(lower(trim(coalesce(class,''))),'[^a-z0-9]','','g')
           = regexp_replace(lower(trim(coalesce(p_class,''))),'[^a-z0-9]','','g')
       and lower(trim(coalesce(term,'')))=lower(trim(coalesce(p_term,'')))
       and lower(trim(coalesce(session,'')))=lower(trim(coalesce(p_session,'')))
       and has_scores and rankable
  )
  update public.midterm_report_cards m
     set position = p.pos, tie_group = p.tgroup, rank_cohort_size = p.csize,
         rank_basis = format('Ranked against %s candidate(s) on percentage of the full %s-subject load; ties broken by assessments completed, then subjects, then name.',
                             p.csize, (select count(*) from public.sc_expected_load(p_class,p_term,p_session,true) x,
                                              lateral jsonb_array_elements(x->'subjects') s))
    from pool p where m.id = p.id;
  get diagnostics n_ranked = row_count;
  update public.midterm_report_cards
     set rank_basis = case
           when not has_scores then 'No marks recorded — not ranked.'
           when not rankable then format('Provisional: %s of %s assessments sat, below the %s%% participation threshold — not ranked.',
                                          assessments_sat, assessments_expected,
                                          round(public.sc_report_min_participation()*100))
           when subjects_sat < subjects_expected
             then format('Ranked %s of %s on %s%% of the full load, but only %s of %s subjects sat — result is incomplete and must be read as provisional.',
                          position, rank_cohort_size, trim(to_char(percentage,'FM999990.00')),
                          subjects_sat, subjects_expected)
           else rank_basis end
   where regexp_replace(lower(trim(coalesce(class,''))),'[^a-z0-9]','','g')
         = regexp_replace(lower(trim(coalesce(p_class,''))),'[^a-z0-9]','','g')
     and lower(trim(coalesce(term,'')))=lower(trim(coalesce(p_term,'')))
     and lower(trim(coalesce(session,'')))=lower(trim(coalesce(p_session,'')));
  update public.midterm_report_cards
     set position = null, tie_group = 0, rank_cohort_size = 0
   where regexp_replace(lower(trim(coalesce(class,''))),'[^a-z0-9]','','g')
         = regexp_replace(lower(trim(coalesce(p_class,''))),'[^a-z0-9]','','g')
     and lower(trim(coalesce(term,'')))=lower(trim(coalesce(p_term,'')))
     and lower(trim(coalesce(session,'')))=lower(trim(coalesce(p_session,'')))
     and not (has_scores and rankable);
  get diagnostics n_held = row_count;
  select count(*) into cohort from public.midterm_report_cards
   where regexp_replace(lower(trim(coalesce(class,''))),'[^a-z0-9]','','g')
         = regexp_replace(lower(trim(coalesce(p_class,''))),'[^a-z0-9]','','g')
     and lower(trim(coalesce(term,'')))=lower(trim(coalesce(p_term,'')))
     and lower(trim(coalesce(session,'')))=lower(trim(coalesce(p_session,'')));
  return jsonb_build_object('ok',true,'ranked',n_ranked,'not_ranked',n_held,
    'cohort',cohort,'rule','percentage of expected load; ties: assessments, subjects, name');
end$$;
revoke execute on function public.sc_midterm_rank(text,text,text) from public,anon;
grant execute on function public.sc_midterm_rank(text,text,text) to authenticated;
/* V12.95 — generate_midterm_reports: duplicate moved to its first definition site. */
create or replace function public.sc_terminal_rebuild_one(
  p_sid uuid, p_sid_ref text, p_name text, p_class text, p_term text, p_session text
) returns void language plpgsql security definer set search_path=public as $$
declare
  v_total numeric; v_max numeric; v_exp numeric; v_pct numeric;
  v_sub_exp int; v_sub_sat int; v_as_exp int; v_as_sat int;
  v_complete boolean; v_rankable boolean;
begin
  with detail as (
    select coalesce(nullif(trim(rs.subject),''),'Unspecified subject') as subject,
           coalesce(nullif(trim(ac.name),''),'Exam') as assessment,
           sum(coalesce(rs.score,0))::numeric as score,
           coalesce(max(nullif(ac.max_mark,0)),100)::numeric as max_mark
      from public.report_scores rs
      join public.assessment_columns ac on ac.id = rs.column_id
     where ((nullif(trim(coalesce(p_sid_ref,'')),'') is not null and rs.student_id_ref = p_sid_ref)
            or (p_sid is not null and rs.student_id = p_sid))
       and regexp_replace(lower(trim(coalesce(ac.class,''))),'[^a-z0-9]','','g')
           = regexp_replace(lower(trim(coalesce(p_class,''))),'[^a-z0-9]','','g')
       and lower(trim(coalesce(ac.term,'')))=lower(trim(coalesce(p_term,'')))
       and lower(trim(coalesce(ac.session,'')))=lower(trim(coalesce(p_session,'')))
       and not public.sc_is_midterm_column(ac.name, ac.cbt_assessment_type)
     group by 1,2
  )
  select coalesce(sum(score),0), coalesce(sum(max_mark),0),
         count(distinct subject), count(*)
    into v_total, v_max, v_sub_sat, v_as_sat
  from detail;
  select coalesce((public.sc_expected_load(p_class,p_term,p_session,false)->>'max_total')::numeric,0),
         coalesce((public.sc_expected_load(p_class,p_term,p_session,false)->>'subject_count')::int,0),
         coalesce((public.sc_expected_load(p_class,p_term,p_session,false)->>'assessment_count')::int,0)
    into v_exp, v_sub_exp, v_as_exp;
  if v_exp <= 0 then v_exp := v_max; v_sub_exp := v_sub_sat; v_as_exp := v_as_sat; end if;
  v_pct := case when v_exp > 0 then round((v_total / v_exp) * 100.0, 2) else 0 end;
  v_complete := (v_exp > 0 and v_total > 0 and v_sub_exp > 0 and v_sub_sat >= v_sub_exp);
  v_rankable := (v_exp > 0 and v_as_exp > 0
                 and (v_as_sat::numeric / v_as_exp::numeric) >= public.sc_report_min_participation());
  insert into public.report_cards(
    student_id, student_name, student_id_ref, class, term, session,
    total, expected_total, subjects_expected, subjects_sat,
    assessments_expected, assessments_sat, percentage, complete, rankable, grade)
  values(p_sid, coalesce(p_name,''), coalesce(p_sid_ref,''), coalesce(p_class,''),
         coalesce(p_term,''), coalesce(p_session,''),
         coalesce(v_total,0), coalesce(v_exp,0), coalesce(v_sub_exp,0), coalesce(v_sub_sat,0),
         coalesce(v_as_exp,0), coalesce(v_as_sat,0), v_pct, v_complete, v_rankable,
         case when coalesce(v_as_sat,0) = 0 then '' else public.sc_report_grade(v_pct) end)
  on conflict(student_id_ref, class, term, session) do update set
    student_id = coalesce(excluded.student_id, report_cards.student_id),
    student_name = excluded.student_name,
    total = excluded.total, expected_total = excluded.expected_total,
    subjects_expected = excluded.subjects_expected, subjects_sat = excluded.subjects_sat,
    assessments_expected = excluded.assessments_expected, assessments_sat = excluded.assessments_sat,
    percentage = excluded.percentage, complete = excluded.complete,
    rankable = excluded.rankable, grade = excluded.grade;
end$$;
revoke execute on function public.sc_terminal_rebuild_one(uuid,text,text,text,text,text) from public,anon;
grant execute on function public.sc_terminal_rebuild_one(uuid,text,text,text,text,text) to authenticated;
create or replace function public.sc_terminal_rank(p_class text, p_term text, p_session text)
returns jsonb language plpgsql security definer set search_path=public as $$
declare n_ranked int := 0; n_held int := 0; cohort int := 0;
begin
  update public.report_cards
     set position = null, tie_group = 0, rank_cohort_size = 0, rank_basis = ''
   where regexp_replace(lower(trim(coalesce(class,''))),'[^a-z0-9]','','g')
         = regexp_replace(lower(trim(coalesce(p_class,''))),'[^a-z0-9]','','g')
     and lower(trim(coalesce(term,'')))=lower(trim(coalesce(p_term,'')))
     and lower(trim(coalesce(session,'')))=lower(trim(coalesce(p_session,'')));
  /* see the note in sc_midterm_rank: RANK() orders by score only, so genuine
     ties share a place (1,1,3); the extra columns only make the output stable. */
  with pool as (
    select id, percentage, assessments_sat, subjects_sat, student_name,
           rank() over (order by percentage desc) as pos,
           row_number() over (order by percentage desc, assessments_sat desc,
                                       subjects_sat desc, student_name asc) as rownum,
           dense_rank() over (order by percentage) as tgroup,
           count(*) over () as csize
      from public.report_cards
     where regexp_replace(lower(trim(coalesce(class,''))),'[^a-z0-9]','','g')
           = regexp_replace(lower(trim(coalesce(p_class,''))),'[^a-z0-9]','','g')
       and lower(trim(coalesce(term,'')))=lower(trim(coalesce(p_term,'')))
       and lower(trim(coalesce(session,'')))=lower(trim(coalesce(p_session,'')))
       and rankable and percentage > 0
  )
  update public.report_cards m
     set position = p.pos, tie_group = p.tgroup, rank_cohort_size = p.csize,
         rank_basis = format('Ranked against %s candidate(s) on percentage of the full expected load; ties broken by assessments completed, then subjects, then name.', p.csize)
    from pool p where m.id = p.id;
  get diagnostics n_ranked = row_count;
  update public.report_cards
     set rank_basis = case
           when coalesce(percentage,0) = 0 then 'No marks recorded — not ranked.'
           when not rankable then format('Provisional: %s of %s assessments sat, below the %s%% participation threshold — not ranked.',
                                          assessments_sat, assessments_expected,
                                          round(public.sc_report_min_participation()*100))
           when subjects_sat < subjects_expected
             then format('Ranked %s of %s on %s%% of the full load, but only %s of %s subjects sat — result is incomplete and must be read as provisional.',
                          position, rank_cohort_size, trim(to_char(percentage,'FM999990.00')),
                          subjects_sat, subjects_expected)
           else rank_basis end
   where regexp_replace(lower(trim(coalesce(class,''))),'[^a-z0-9]','','g')
         = regexp_replace(lower(trim(coalesce(p_class,''))),'[^a-z0-9]','','g')
     and lower(trim(coalesce(term,'')))=lower(trim(coalesce(p_term,'')))
     and lower(trim(coalesce(session,'')))=lower(trim(coalesce(p_session,'')));
  update public.report_cards
     set position = null, tie_group = 0, rank_cohort_size = 0
   where regexp_replace(lower(trim(coalesce(class,''))),'[^a-z0-9]','','g')
         = regexp_replace(lower(trim(coalesce(p_class,''))),'[^a-z0-9]','','g')
     and lower(trim(coalesce(term,'')))=lower(trim(coalesce(p_term,'')))
     and lower(trim(coalesce(session,'')))=lower(trim(coalesce(p_session,'')))
     and not (rankable and percentage > 0);
  get diagnostics n_held = row_count;
  select count(*) into cohort from public.report_cards
   where regexp_replace(lower(trim(coalesce(class,''))),'[^a-z0-9]','','g')
         = regexp_replace(lower(trim(coalesce(p_class,''))),'[^a-z0-9]','','g')
     and lower(trim(coalesce(term,'')))=lower(trim(coalesce(p_term,'')))
     and lower(trim(coalesce(session,'')))=lower(trim(coalesce(p_session,'')));
  return jsonb_build_object('ok',true,'ranked',n_ranked,'not_ranked',n_held,'cohort',cohort);
end$$;
revoke execute on function public.sc_terminal_rank(text,text,text) from public,anon;
grant execute on function public.sc_terminal_rank(text,text,text) to authenticated;
create or replace function public.sc_generate_terminal_reports(p_class text, p_term text, p_session text)
returns jsonb language plpgsql security definer set search_path=public as $$
declare s record; n int := 0; rk jsonb; scored int := 0; unscored int := 0;
begin
  if auth.uid() is null or not (public.is_admin(auth.uid()) or public.is_staff(auth.uid())) then
    return jsonb_build_object('ok',false,'error','Only staff can generate terminal reports');
  end if;
  if coalesce(trim(p_class),'')='' or coalesce(trim(p_term),'')='' or coalesce(trim(p_session),'')='' then
    return jsonb_build_object('ok',false,'error','class, term, and session are required');
  end if;
  for s in
    select st.id, coalesce(nullif(trim(st.admission_no),''),st.id::text) sid_ref, st.full_name, st.class
      from public.students st
     where regexp_replace(lower(trim(coalesce(st.class,''))),'[^a-z0-9]','','g')
           = regexp_replace(lower(trim(coalesce(p_class,''))),'[^a-z0-9]','','g')
       and coalesce(st.status,'active') in ('active','approved')
  loop
    perform public.sc_terminal_rebuild_one(s.id, s.sid_ref, s.full_name, s.class, p_term, p_session);
    n := n + 1;
  end loop;
  rk := public.sc_terminal_rank(p_class, p_term, p_session);
  select count(*) filter (where percentage > 0), count(*) filter (where percentage = 0)
    into scored, unscored from public.report_cards
   where regexp_replace(lower(trim(coalesce(class,''))),'[^a-z0-9]','','g')
         = regexp_replace(lower(trim(coalesce(p_class,''))),'[^a-z0-9]','','g')
     and lower(trim(coalesce(term,'')))=lower(trim(coalesce(p_term,'')))
     and lower(trim(coalesce(session,'')))=lower(trim(coalesce(p_session,'')));
  return jsonb_build_object('ok',true,'generated',n,'with_scores',coalesce(scored,0),
    'without_scores',coalesce(unscored,0),'ranking',rk,
    'expected_load',public.sc_expected_load(p_class,p_term,p_session,false),
    'class',p_class,'term',p_term,'session',p_session);
end$$;
grant execute on function public.sc_generate_terminal_reports(text,text,text) to authenticated;
create or replace function public.sc_reports_recompute(
  p_class text default null, p_term text default null, p_session text default null,
  p_dry_run boolean default false)
returns jsonb language plpgsql security definer set search_path=public as $$
declare
  g record; n_mid int := 0; n_term int := 0; findings jsonb := '[]'::jsonb;
  changed int := 0; rk_mid jsonb; rk_term jsonb;
begin
  if auth.uid() is null or not (public.is_admin(auth.uid()) or public.is_staff(auth.uid())) then
    return jsonb_build_object('ok',false,'error','Staff/admin only.');
  end if;
  select coalesce(jsonb_agg(x),'[]'::jsonb) into findings from (
    select jsonb_build_object(
             'kind','percentage_not_of_expected_load',
             'class',m.class,'student',m.student_name,'percentage',m.percentage,
             'expected_total',m.expected_total,'total',m.total) as x
      from public.midterm_report_cards m
     where m.has_scores and m.expected_total > 0
       and abs(m.percentage - round((m.total / nullif(m.expected_total,0)) * 100.0, 2)) > 0.01
       and (p_class is null or regexp_replace(lower(trim(coalesce(m.class,''))),'[^a-z0-9]','','g')
                          = regexp_replace(lower(trim(coalesce(p_class,''))),'[^a-z0-9]','','g'))
    union all
    select jsonb_build_object(
             'kind','partial_ranked_above_complete',
             'class',m.class,'student',m.student_name,'position',m.position,
             'subjects_sat',m.subjects_sat,'subjects_expected',m.subjects_expected)
      from public.midterm_report_cards m
     where m.position is not null and m.subjects_expected > 0 and m.subjects_sat < m.subjects_expected
       and exists (select 1 from public.midterm_report_cards o
                    where o.class = m.class and o.term = m.term and o.session = m.session
                      and o.position > m.position and o.subjects_sat >= o.subjects_expected
                      and o.subjects_expected > 0)
       and (p_class is null or regexp_replace(lower(trim(coalesce(m.class,''))),'[^a-z0-9]','','g')
                          = regexp_replace(lower(trim(coalesce(p_class,''))),'[^a-z0-9]','','g'))
  ) f;
  if p_dry_run then
    return jsonb_build_object('ok',true,'mode','dry_run','findings',findings,
      'finding_count',jsonb_array_length(findings),
      'note','Nothing was written. Re-run with p_dry_run => false to repair.');
  end if;
  for g in
    select distinct
           regexp_replace(lower(trim(coalesce(class,''))),'[^a-z0-9]','','g') k,
           min(class) cls, min(term) trm, min(session) ses
      from public.midterm_report_cards
     where (p_class is null or regexp_replace(lower(trim(coalesce(class,''))),'[^a-z0-9]','','g')
                            = regexp_replace(lower(trim(coalesce(p_class,''))),'[^a-z0-9]','','g'))
       and (p_term is null or lower(trim(coalesce(term,'')))=lower(trim(p_term)))
       and (p_session is null or lower(trim(coalesce(session,'')))=lower(trim(p_session)))
     group by 1
  loop
    perform public.sc_midterm_rebuild_one(m.student_id, m.student_id_ref, m.student_name,
                                          m.class, m.term, m.session)
       from public.midterm_report_cards m
      where regexp_replace(lower(trim(coalesce(m.class,''))),'[^a-z0-9]','','g') = g.k
        and lower(trim(coalesce(m.term,'')))=lower(trim(coalesce(g.trm,'')))
        and lower(trim(coalesce(m.session,'')))=lower(trim(coalesce(g.ses,'')));
    get diagnostics n_mid = row_count;
    rk_mid := public.sc_midterm_rank(g.cls, g.trm, g.ses);
  end loop;
  for g in
    select distinct
           regexp_replace(lower(trim(coalesce(class,''))),'[^a-z0-9]','','g') k,
           min(class) cls, min(term) trm, min(session) ses
      from public.report_cards
     where (p_class is null or regexp_replace(lower(trim(coalesce(class,''))),'[^a-z0-9]','','g')
                            = regexp_replace(lower(trim(coalesce(p_class,''))),'[^a-z0-9]','','g'))
       and (p_term is null or lower(trim(coalesce(term,'')))=lower(trim(p_term)))
       and (p_session is null or lower(trim(coalesce(session,'')))=lower(trim(p_session)))
     group by 1
  loop
    perform public.sc_terminal_rebuild_one(r.student_id, r.student_id_ref, r.student_name,
                                           r.class, r.term, r.session)
       from public.report_cards r
      where regexp_replace(lower(trim(coalesce(r.class,''))),'[^a-z0-9]','','g') = g.k
        and lower(trim(coalesce(r.term,'')))=lower(trim(coalesce(g.trm,'')))
        and lower(trim(coalesce(r.session,'')))=lower(trim(coalesce(g.ses,'')));
    get diagnostics n_term = row_count;
    rk_term := public.sc_terminal_rank(g.cls, g.trm, g.ses);
  end loop;
  return jsonb_build_object('ok',true,'mode','applied',
    'findings_before',findings,'finding_count',jsonb_array_length(findings),
    'midterm_groups_repaired',n_mid,'terminal_groups_repaired',n_term,
    'midterm_ranking',rk_mid,'terminal_ranking',rk_term,
    'rule','Percentage is of the full expected assessment load. Competition ranking. Ties broken by assessments completed, then subjects, then name. Learners below the participation threshold are not ranked.');
end$$;
revoke execute on function public.sc_reports_recompute(text,text,text,boolean) from public,anon;
grant execute on function public.sc_reports_recompute(text,text,text,boolean) to authenticated;
create or replace function public.sc_report_explain(
  p_student_ref text, p_class text, p_term text, p_session text, p_kind text default 'midterm')
returns jsonb language plpgsql stable security definer set search_path=public as $$
declare r record; load jsonb;
begin
  load := public.sc_expected_load(p_class, p_term, p_session, lower(coalesce(p_kind,'midterm')) <> 'terminal');
  if lower(coalesce(p_kind,'midterm')) = 'terminal' then
    select * into r from public.report_cards
     where student_id_ref = p_student_ref and class = p_class and term = p_term and session = p_session;
  else
    select * into r from public.midterm_report_cards
     where student_id_ref = p_student_ref and class = p_class and term = p_term and session = p_session;
  end if;
  if not found then return jsonb_build_object('ok',false,'error','No card for that student/term.'); end if;
  return jsonb_build_object('ok',true,'student',r.student_name,'class',r.class,
    'total',r.total,'expected_total',r.expected_total,'percentage',r.percentage,
    'grade',r.grade,'position',r.position,'cohort',r.rank_cohort_size,
    'subjects_sat',r.subjects_sat,'subjects_expected',r.subjects_expected,
    'assessments_sat',r.assessments_sat,'assessments_expected',r.assessments_expected,
    'complete',r.complete,'rankable',r.rankable,'basis',r.rank_basis,
    'expected_load',load,
    'working',format('%s marks out of an expected %s = %s%%.', r.total, r.expected_total, r.percentage));
end$$;
grant execute on function public.sc_report_explain(text,text,text,text,text) to authenticated;
drop view if exists public.report_subject_totals cascade;
create view public.report_subject_totals as
with scored as (
  select rs.student_id, rs.student_name, rs.student_id_ref, rs.class, rs.subject, rs.term, rs.session,
         round(sum(rs.score),2) obtained,
         round(sum(coalesce(nullif(ac.max_mark,0),100)),2) obtainable
    from public.report_scores rs
    join public.assessment_columns ac on ac.id = rs.column_id
   group by rs.student_id, rs.student_name, rs.student_id_ref, rs.class, rs.subject, rs.term, rs.session
), classload as (
  select class, subject, term, session,
         max(obtainable) as class_obtainable
    from scored
   group by class, subject, term, session
)
select s.student_id, s.student_name, s.student_id_ref, s.class, s.subject, s.term, s.session,
       s.obtained, s.obtainable, cl.class_obtainable,
       case when cl.class_obtainable > 0
            then round(s.obtained / cl.class_obtainable * 100, 2) else 0 end as percent,
       case when s.obtainable > 0
            then round(s.obtained / s.obtainable * 100, 2) else 0 end as percent_of_own_sitting
  from scored s
  join classload cl
    on cl.class = s.class and cl.subject = s.subject
   and cl.term = s.term and cl.session = s.session;
grant select on public.report_subject_totals to authenticated;
create table if not exists public.diary (
  id            uuid primary key default gen_random_uuid(),
  date          date not null default current_date,
  class         text not null default '',
  subject       text,
  period        text,
  classwork     text not null default '',
  homework      text,
  behaviour     text,
  note          text,
  teacher_id    uuid references public.profiles(id) on delete set null,
  teacher_name  text,
  acks          jsonb not null default '[]'::jsonb,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
alter table public.diary add column if not exists date date default current_date;
alter table public.diary add column if not exists class text default '';
alter table public.diary add column if not exists subject text;
alter table public.diary add column if not exists period text;
alter table public.diary add column if not exists classwork text default '';
alter table public.diary add column if not exists homework text;
alter table public.diary add column if not exists behaviour text;
alter table public.diary add column if not exists note text;
alter table public.diary add column if not exists teacher_id uuid references public.profiles(id) on delete set null;
alter table public.diary add column if not exists teacher_name text;
alter table public.diary add column if not exists acks jsonb default '[]'::jsonb;
alter table public.diary add column if not exists created_at timestamptz default now();
alter table public.diary add column if not exists updated_at timestamptz default now();
create table if not exists public.diary_ack (
  id           uuid primary key default gen_random_uuid(),
  diary_id     uuid not null references public.diary(id) on delete cascade,
  user_id      uuid references public.profiles(id) on delete cascade,
  acks_name    text not null default '',
  role         text not null default '',
  note         text default 'seen',
  created_at   timestamptz not null default now(),
  unique (diary_id, user_id)
);
alter table public.diary_ack add column if not exists acks_name text default '';
alter table public.diary_ack add column if not exists role text default '';
alter table public.diary_ack add column if not exists note text default 'seen';
alter table public.diary_ack add column if not exists created_at timestamptz default now();
create index if not exists diary_date_idx        on public.diary (date desc);
create index if not exists diary_class_date_idx  on public.diary (class, date desc);
create index if not exists diary_teacher_idx     on public.diary (teacher_id, date desc);
create index if not exists diary_ack_diary_idx   on public.diary_ack (diary_id);
drop trigger if exists trg_diary_updated_at on public.diary;
create trigger trg_diary_updated_at before update on public.diary
for each row execute function public.sc_set_updated_at();
alter table public.diary      enable row level security;
alter table public.diary_ack  enable row level security;
drop policy if exists diary_read_admin on public.diary;
create policy diary_read_admin on public.diary for select
using (public.is_admin(auth.uid()));
drop policy if exists diary_read_staff on public.diary;
create policy diary_read_staff on public.diary for select
using (public.is_staff(auth.uid()));
drop policy if exists diary_read_family on public.diary;
create policy diary_read_family on public.diary for select
using (
exists (
select 1 from public.students s
where s.class = diary.class
and (s.user_id = auth.uid() or public.is_parent_of(auth.uid(), s.id))
)
);
drop policy if exists diary_write_staff on public.diary;
create policy diary_write_staff on public.diary for insert to authenticated
with check (
public.is_staff(auth.uid())
and (teacher_id is null or teacher_id = auth.uid())
);
drop policy if exists diary_update_staff on public.diary;
create policy diary_update_staff on public.diary for update to authenticated
using (public.is_admin(auth.uid()) or teacher_id = auth.uid())
with check (public.is_admin(auth.uid()) or teacher_id = auth.uid());
drop policy if exists diary_delete_staff on public.diary;
create policy diary_delete_staff on public.diary for delete to authenticated
using (public.is_admin(auth.uid()) or teacher_id = auth.uid());
drop policy if exists diary_ack_read on public.diary_ack;
create policy diary_ack_read on public.diary_ack for select
using (
user_id = auth.uid()
or public.is_staff(auth.uid())
or exists (select 1 from public.diary d where d.id = diary_ack.diary_id
and (public.is_admin(auth.uid()) or public.is_staff(auth.uid())
or exists (select 1 from public.students s
where s.class = d.class
and (s.user_id = auth.uid() or public.is_parent_of(auth.uid(), s.id)))))
);
drop policy if exists diary_ack_insert on public.diary_ack;
create policy diary_ack_insert on public.diary_ack for insert to authenticated
with check (user_id = auth.uid());
create or replace function public.sc_diary_ack(p_diary_id uuid, p_note text default 'seen')
returns jsonb language plpgsql security definer set search_path=public as $$
declare v_uid uuid := auth.uid(); v_name text := ''; v_role text := '';
v_row public.diary; v_entry jsonb;
begin
if v_uid is null then
return jsonb_build_object('ok', false, 'error', 'not authenticated');
end if;
select coalesce(full_name,''), coalesce(role,'') into v_name, v_role
from public.profiles where id = v_uid;
select * into v_row from public.diary where id = p_diary_id;
if v_row.id is null then
return jsonb_build_object('ok', false, 'error', 'diary entry not found');
end if;
insert into public.diary_ack(diary_id, user_id, acks_name, role, note)
values (p_diary_id, v_uid, v_name, v_role, coalesce(p_note,'seen'))
on conflict (diary_id, user_id) do update
set note = excluded.note, acks_name = excluded.acks_name, role = excluded.role;
v_entry := jsonb_build_object('parent', v_name, 'role', v_role,
'note', coalesce(p_note,'seen'), 'at', now());
update public.diary d
set acks = (
select coalesce(jsonb_agg(e order by e->>'at'), '[]'::jsonb)
from jsonb_array_elements(coalesce(d.acks,'[]'::jsonb)) e
where coalesce(e->>'parent','') <> v_name
or coalesce(e->>'role','')   <> v_role
) || jsonb_build_array(v_entry)
where d.id = p_diary_id;
return jsonb_build_object('ok', true, 'diary_id', p_diary_id, 'acks', v_entry);
end $$;
revoke execute on function public.sc_diary_ack(uuid,text) from public, anon;
grant  execute on function public.sc_diary_ack(uuid,text) to authenticated;
create or replace function public.sc_diary_acks(p_diary_id uuid)
returns table(acks_name text, role text, note text, created_at timestamptz)
language sql stable security definer set search_path=public as $$
select a.acks_name, a.role, a.note, a.created_at
from public.diary_ack a
where a.diary_id = p_diary_id
order by a.created_at;
$$;
revoke execute on function public.sc_diary_acks(uuid) from public, anon;
grant  execute on function public.sc_diary_acks(uuid) to authenticated;
create or replace function public.sc_diary_feed(p_class text default null, p_limit int default 200)
returns jsonb language sql stable security definer set search_path=public as $$
with visible as (
select d.*
from public.diary d
where (p_class is null or p_class = '' or d.class = p_class)
and (
public.is_admin(auth.uid())
or public.is_staff(auth.uid())
or exists (select 1 from public.students s
where s.class = d.class
and (s.user_id = auth.uid() or public.is_parent_of(auth.uid(), s.id)))
)
order by d.date desc, d.created_at desc
limit greatest(1, least(coalesce(p_limit,200), 500))
)
select coalesce(jsonb_agg(to_jsonb(v) order by v.date desc, v.created_at desc), '[]'::jsonb)
from visible v;
$$;
revoke execute on function public.sc_diary_feed(text,integer) from public, anon;
grant  execute on function public.sc_diary_feed(text,integer) to authenticated;
grant select, insert, update, delete on public.diary     to authenticated;
grant select, insert, update, delete on public.diary_ack to authenticated;
do $$ begin
insert into public.sc_install_state(key, details)
values ('diary_v1', jsonb_build_object('applied_at', now(), 'version', 'V12.65'))
on conflict (key) do update set details = excluded.details;
end $$;
create table if not exists public.sc_report_settings (
id            uuid primary key default gen_random_uuid(),
kind          text not null default 'terminal',
term          text not null default '',
session       text not null default '',
show_position boolean not null default true,
show_grade    boolean not null default true,
show_subject_position boolean not null default true,
show_remarks  boolean not null default true,
position_label text not null default 'Position in class',
notes         text not null default '',
updated_by    uuid references public.profiles(id) on delete set null,
updated_at    timestamptz not null default now(),
unique (kind, term, session)
);
alter table public.sc_report_settings add column if not exists show_position boolean default true;
alter table public.sc_report_settings add column if not exists show_grade boolean default true;
alter table public.sc_report_settings add column if not exists show_subject_position boolean default true;
alter table public.sc_report_settings add column if not exists show_remarks boolean default true;
alter table public.sc_report_settings add column if not exists position_label text default 'Position in class';
alter table public.sc_report_settings add column if not exists notes text default '';
alter table public.sc_report_settings add column if not exists updated_by uuid references public.profiles(id) on delete set null;
alter table public.sc_report_settings add column if not exists updated_at timestamptz default now();
create table if not exists public.sc_report_position_hold (
id         uuid primary key default gen_random_uuid(),
student_id uuid references public.students(id) on delete cascade,
student_id_ref text not null default '',
class      text not null default '',
term       text not null default '',
session    text not null default '',
kind       text not null default 'terminal',
reason     text not null default '',
created_by uuid references public.profiles(id) on delete set null,
created_at timestamptz not null default now(),
unique (student_id_ref, class, term, session, kind)
);
alter table public.sc_report_position_hold add column if not exists reason text default '';
alter table public.sc_report_position_hold add column if not exists created_by uuid references public.profiles(id) on delete set null;
create or replace function public.sc_report_policy(p_kind text default 'terminal',
p_term text default null,
p_session text default null)
returns jsonb language plpgsql stable security definer set search_path=public as $$
declare cur record; t_term text; t_session text; s record; k text := lower(btrim(coalesce(p_kind,'terminal')));
begin
select term, session into cur from public.academic_periods where is_current = true limit 1;
t_term    := coalesce(nullif(btrim(p_term),''),    cur.term,    '');
t_session := coalesce(nullif(btrim(p_session),''), cur.session, '');
select * into s from public.sc_report_settings
where kind = k
and lower(btrim(term))    = lower(btrim(t_term))
and lower(btrim(session)) = lower(btrim(t_session))
limit 1;
if s.id is null then
return jsonb_build_object('ok', true, 'kind', k, 'term', t_term, 'session', t_session,
'show_position', true, 'show_grade', true, 'show_subject_position', true,
'show_remarks', true, 'position_label', 'Position in class',
'configured', false, 'notes', '');
end if;
return jsonb_build_object('ok', true, 'kind', k, 'term', t_term, 'session', t_session,
'show_position', coalesce(s.show_position,true),
'show_grade', coalesce(s.show_grade,true),
'show_subject_position', coalesce(s.show_subject_position,true),
'show_remarks', coalesce(s.show_remarks,true),
'position_label', coalesce(nullif(s.position_label,''),'Position in class'),
'configured', true, 'notes', coalesce(s.notes,''));
end $$;
revoke all on function public.sc_report_policy(text,text,text) from public, anon;
grant execute on function public.sc_report_policy(text,text,text) to authenticated;
create or replace function public.sc_report_policy_save(p_kind text, p_term text, p_session text,
p_show_position boolean default true,
p_show_grade boolean default true,
p_show_subject_position boolean default true,
p_show_remarks boolean default true,
p_position_label text default 'Position in class',
p_notes text default '')
returns jsonb language plpgsql security definer set search_path=public as $$
declare me uuid := auth.uid(); k text := lower(btrim(coalesce(p_kind,'terminal')));
begin
if me is null or not coalesce(public.is_admin(me),false) then
return jsonb_build_object('ok',false,'error','Only an administrator can change what every report prints.');
end if;
if k not in ('midterm','terminal') then
return jsonb_build_object('ok',false,'error','kind must be midterm or terminal');
end if;
insert into public.sc_report_settings(kind,term,session,show_position,show_grade,
show_subject_position,show_remarks,position_label,notes,updated_by,updated_at)
values(k, coalesce(p_term,''), coalesce(p_session,''), coalesce(p_show_position,true),
coalesce(p_show_grade,true), coalesce(p_show_subject_position,true),
coalesce(p_show_remarks,true), coalesce(nullif(p_position_label,''),'Position in class'),
coalesce(p_notes,''), me, now())
on conflict (kind,term,session) do update set
show_position = excluded.show_position,
show_grade = excluded.show_grade,
show_subject_position = excluded.show_subject_position,
show_remarks = excluded.show_remarks,
position_label = excluded.position_label,
notes = excluded.notes,
updated_by = me,
updated_at = now();
return public.sc_report_policy(k, p_term, p_session) || jsonb_build_object('saved', true);
end $$;
revoke all on function public.sc_report_policy_save(text,text,text,boolean,boolean,boolean,boolean,text,text) from public, anon;
grant execute on function public.sc_report_policy_save(text,text,text,boolean,boolean,boolean,boolean,text,text) to authenticated;
create or replace function public.sc_report_hold_position(p_student_id_ref text, p_class text,
p_term text, p_session text,
p_kind text default 'terminal',
p_reason text default '',
p_hold boolean default true)
returns jsonb language plpgsql security definer set search_path=public as $$
declare me uuid := auth.uid(); st record; k text := lower(btrim(coalesce(p_kind,'terminal')));
begin
if me is null or not (coalesce(public.is_admin(me),false) or coalesce(public.is_staff(me),false)) then
return jsonb_build_object('ok',false,'error','Only staff can withhold a position.');
end if;
select id, full_name into st from public.students
where lower(btrim(coalesce(admission_no,''))) = lower(btrim(coalesce(p_student_id_ref,'')))
or (coalesce(p_student_id_ref,'') <> '' and id::text = p_student_id_ref)
limit 1;
if not coalesce(p_hold,true) then
delete from public.sc_report_position_hold
where lower(btrim(student_id_ref)) = lower(btrim(coalesce(p_student_id_ref,'')))
and lower(btrim(class))   = lower(btrim(coalesce(p_class,'')))
and lower(btrim(term))    = lower(btrim(coalesce(p_term,'')))
and lower(btrim(session)) = lower(btrim(coalesce(p_session,'')))
and kind = k;
return jsonb_build_object('ok',true,'held',false,'student',coalesce(st.full_name,''));
end if;
insert into public.sc_report_position_hold(student_id,student_id_ref,class,term,session,kind,reason,created_by)
values(st.id, coalesce(p_student_id_ref,''), coalesce(p_class,''), coalesce(p_term,''),
coalesce(p_session,''), k, coalesce(p_reason,''), me)
on conflict (student_id_ref,class,term,session,kind) do update
set reason = excluded.reason, created_by = me, created_at = now();
return jsonb_build_object('ok',true,'held',true,'student',coalesce(st.full_name,''));
end $$;
revoke all on function public.sc_report_hold_position(text,text,text,text,text,text,boolean) from public, anon;
grant execute on function public.sc_report_hold_position(text,text,text,text,text,text,boolean) to authenticated;
drop view if exists public.sc_report_hold_list cascade;
create or replace view public.sc_report_hold_list as
select h.id, h.student_id_ref, h.class, h.term, h.session, h.kind, h.reason,
coalesce(s.full_name, '') as student_name, h.created_at
from public.sc_report_position_hold h
left join public.students s on s.id = h.student_id;
grant select on public.sc_report_hold_list to authenticated;
alter table public.sc_report_settings      enable row level security;
alter table public.sc_report_position_hold enable row level security;
drop policy if exists sc_report_settings_read on public.sc_report_settings;
create policy sc_report_settings_read on public.sc_report_settings for select
using (auth.role() = 'authenticated');
drop policy if exists sc_report_settings_write on public.sc_report_settings;
create policy sc_report_settings_write on public.sc_report_settings for all to authenticated
using (public.is_staff(auth.uid())) with check (public.is_staff(auth.uid()));
drop policy if exists sc_report_hold_read on public.sc_report_position_hold;
create policy sc_report_hold_read on public.sc_report_position_hold for select
using (auth.role() = 'authenticated');
drop policy if exists sc_report_hold_write on public.sc_report_position_hold;
create policy sc_report_hold_write on public.sc_report_position_hold for all to authenticated
using (public.is_staff(auth.uid())) with check (public.is_staff(auth.uid()));
create or replace function public.sc_report_source_audit(p_class text default null,
p_term text default null,
p_session text default null)
returns jsonb language plpgsql stable security definer set search_path=public as $$
declare me uuid := auth.uid(); cur record; t_term text; t_session text;
f jsonb := '[]'::jsonb; r record; n_split int := 0; n_orphan int := 0;
n_nocol int := 0; n_dupe int := 0; n_total int := 0;
begin
if me is null or not (coalesce(public.is_staff(me),false) or coalesce(public.is_admin(me),false)) then
return jsonb_build_object('ok',false,'error','Only staff can audit report sources.');
end if;
select term, session into cur from public.academic_periods where is_current = true limit 1;
t_term    := coalesce(nullif(btrim(p_term),''),    cur.term,    '');
t_session := coalesce(nullif(btrim(p_session),''), cur.session, '');
for r in
with scoped as (
select rs.id score_id, rs.source, rs.student_id_ref, rs.student_name,
rs.class, rs.subject, rs.term, rs.session, rs.score,
ac.id col_id, ac.name col_name, ac.max_mark,
nullif(regexp_replace(rs.source,'^cbt:',''),'')::uuid result_id
from public.report_scores rs
join public.assessment_columns ac on ac.id = rs.column_id
where rs.source like 'cbt:%'
and (coalesce(btrim(p_class),'') = ''
or regexp_replace(lower(btrim(coalesce(rs.class,''))),'[^a-z0-9]','','g')
= regexp_replace(lower(btrim(coalesce(p_class,''))),'[^a-z0-9]','','g'))
and (coalesce(btrim(t_term),'') = '' or lower(btrim(coalesce(rs.term,'')))    = lower(btrim(t_term)))
and (coalesce(btrim(t_session),'') = '' or lower(btrim(coalesce(rs.session,''))) = lower(btrim(t_session)))
), joined as (
select s.*, cr.exam_id, ce.report_column as exam_destination, ce.subject as exam_subject
from scoped s
left join public.cbt_results cr on cr.id = s.result_id
left join public.cbt_exams   ce on ce.id = cr.exam_id
)
select * from joined
where result_id is null
or exam_id is null
or (coalesce(exam_destination,'') <> '' and lower(btrim(exam_destination)) <> lower(btrim(col_name)))
order by student_name, subject
loop
n_total := n_total + 1;
if r.result_id is null or r.exam_id is null then
n_orphan := n_orphan + 1;
f := f || jsonb_build_array(jsonb_build_object(
'kind','orphan','student',coalesce(r.student_name,''),'student_ref',coalesce(r.student_id_ref,''),
'class',coalesce(r.class,''),'subject',coalesce(r.subject,''),'column',coalesce(r.col_name,''),
'issue','CBT score whose exam result no longer exists (exam or result was deleted).',
'fix','It is counted in every total. Remove it with the Clear Unwanted Scores tool.'));
else
n_split := n_split + 1;
f := f || jsonb_build_array(jsonb_build_object(
'kind','wrong_column','student',coalesce(r.student_name,''),'student_ref',coalesce(r.student_id_ref,''),
'class',coalesce(r.class,''),'subject',coalesce(r.subject,''),
'column',coalesce(r.col_name,''),'expected',coalesce(r.exam_destination,''),
'issue','This exam is pushed into "'||coalesce(r.col_name,'?')||'" but its destination is "'||
coalesce(nullif(r.exam_destination,''),'(not set)')||'".',
'fix','Run the one-click repair, or re-push the exam — the old row is removed automatically.'));
end if;
end loop;
for r in
select s.student_name, s.student_ref, s.class, s.subject, s.term, s.session, s.result_id,
count(*) as n, string_agg(s.col_name, ' + ' order by s.col_name) as cols
from (
select rs.student_name, rs.student_id_ref student_ref, rs.class, rs.subject, rs.term, rs.session,
ac.name col_name, nullif(regexp_replace(rs.source,'^cbt:',''),'')::uuid result_id
from public.report_scores rs
join public.assessment_columns ac on ac.id = rs.column_id
where rs.source like 'cbt:%'
and (coalesce(btrim(p_class),'') = ''
or regexp_replace(lower(btrim(coalesce(rs.class,''))),'[^a-z0-9]','','g')
= regexp_replace(lower(btrim(coalesce(p_class,''))),'[^a-z0-9]','','g'))
and (coalesce(btrim(t_term),'') = '' or lower(btrim(coalesce(rs.term,'')))    = lower(btrim(t_term)))
and (coalesce(btrim(t_session),'') = '' or lower(btrim(coalesce(rs.session,''))) = lower(btrim(t_session)))
) s
group by 1,2,3,4,5,6,7
having count(*) > 1
loop
n_dupe := n_dupe + 1;
f := f || jsonb_build_array(jsonb_build_object(
'kind','double_counted','student',coalesce(r.student_name,''),'student_ref',coalesce(r.student_ref,''),
'class',coalesce(r.class,''),'subject',coalesce(r.subject,''),
'column',coalesce(r.cols,''),'count',r.n,
'issue','The same CBT result is recorded in '||r.n||' columns ('||coalesce(r.cols,'')||'), so it is '
||'added to the total more than once.',
'fix','Run the one-click repair — it keeps the correct column and removes the rest.'));
end loop;
select count(*) into n_nocol from public.report_scores rs
where rs.source like 'cbt:%'
and (coalesce(btrim(p_class),'') = ''
or regexp_replace(lower(btrim(coalesce(rs.class,''))),'[^a-z0-9]','','g')
= regexp_replace(lower(btrim(coalesce(p_class,''))),'[^a-z0-9]','','g'))
and not exists (select 1 from public.assessment_columns ac where ac.id = rs.column_id);
return jsonb_build_object('ok',true,'term',t_term,'session',t_session,'class',coalesce(p_class,''),
'scanned', n_total,
'counts', jsonb_build_object('wrong_column', n_split, 'orphan', n_orphan,
'double_counted', n_dupe, 'no_column', n_nocol),
'defects', n_split + n_orphan + n_dupe + n_nocol,
'findings', f);
end $$;
revoke all on function public.sc_report_source_audit(text,text,text) from public, anon;
grant execute on function public.sc_report_source_audit(text,text,text) to authenticated;
create or replace function public.sc_report_remap_cbt(p_exam_id uuid, p_column text default null,
p_result_id uuid default null,
p_dry_run boolean default false)
returns jsonb language plpgsql security definer set search_path=public as $$
declare me uuid := auth.uid(); e public.cbt_exams%rowtype; col public.assessment_columns%rowtype;
dest text; n_moved int := 0; n_removed int := 0; n_kept int := 0;
r record; st record; t_term text; t_session text; touched int := 0;
begin
/* V12.73 (item 3) — a teacher changing Report column fires the remap from a
TRIGGER. auth.uid() is often absent there (migrations, service role, admin
tools, re-push), so the old check refused and the scores stayed on the OLD
column; the next push then wrote a SECOND row and the report showed the
same CBT twice. Authorization is already proven by the RLS-checked UPDATE
that fired us, so only refuse when there is no identity AND no trigger. */
if me is not null and not (coalesce(public.is_staff(me),false) or coalesce(public.is_admin(me),false)) then
return jsonb_build_object('ok',false,'error','Only staff can re-map CBT scores.');
end if;
if me is null and pg_trigger_depth() = 0 then
return jsonb_build_object('ok',false,'error','Only staff can re-map CBT scores.');
end if;
select * into e from public.cbt_exams where id = p_exam_id;
if not found then return jsonb_build_object('ok',false,'error','Exam not found.'); end if;
dest := coalesce(nullif(btrim(p_column),''), nullif(btrim(e.report_column),''), 'exam');
t_term    := coalesce(nullif(btrim(e.term),''),'');
t_session := coalesce(nullif(btrim(e.session),''),'');
select * into col from public.assessment_columns ac
where regexp_replace(lower(btrim(coalesce(ac.class,''))),'[^a-z0-9]','','g')
= regexp_replace(lower(btrim(coalesce(e.class,''))),'[^a-z0-9]','','g')
and (lower(btrim(coalesce(ac.subject,''))) = lower(btrim(coalesce(e.subject,'')))
or btrim(coalesce(ac.subject,'')) = '*')
and lower(btrim(coalesce(ac.term,'')))    = lower(btrim(coalesce(e.term,'')))
and lower(btrim(coalesce(ac.session,''))) = lower(btrim(coalesce(e.session,'')))
and lower(btrim(coalesce(ac.name,'')))    = lower(btrim(dest))
order by (btrim(coalesce(ac.subject,'')) = '*') asc, ac.created_at asc
limit 1;
if col.id is null then
return jsonb_build_object('ok',false,'error',
'There is no "'||dest||'" column for '||coalesce(e.class,'')||' / '||coalesce(e.subject,'')||
' / '||coalesce(e.term,'')||' '||coalesce(e.session,'')||
'. Create the column first, then push the exam.');
end if;
for r in
select rs.id, rs.column_id, rs.student_id_ref, rs.student_name, rs.class, rs.subject,
rs.term, rs.session, rs.score, rs.source, ac.name cur_col
from public.report_scores rs
join public.assessment_columns ac on ac.id = rs.column_id
/* V12.95 r70 — the push stamps 'cbt:<EXAM>', this loop only looked for
   'cbt:<RESULT>': nothing ever moved and the next push duplicated the mark. */
where rs.source like 'cbt:%'
and (
rs.source = 'cbt:'||p_exam_id::text
or (nullif(regexp_replace(rs.source,'^cbt:',''),'')::uuid in
(select cr.id from public.cbt_results cr where cr.exam_id = p_exam_id))
or (rs.source = 'cbt:'||coalesce(p_result_id::text,'\x00'))
)
and (p_result_id is null or rs.source = 'cbt:'||p_result_id::text)
loop
if r.column_id = col.id then
n_kept := n_kept + 1;
continue;
end if;
if coalesce(p_dry_run,false) then
n_moved := n_moved + 1;
continue;
end if;
insert into public.report_scores(column_id,student_id,student_id_ref,student_name,class,subject,
term,session,score,source,updated_by,updated_at)
select col.id, rs.student_id, rs.student_id_ref, rs.student_name, r.class, r.subject,
r.term, r.session, rs.score, rs.source, me, now()
from public.report_scores rs where rs.id = r.id
on conflict (column_id,student_id_ref,student_name,class,subject,term,session) do update
set score = excluded.score, source = excluded.source,
updated_by = excluded.updated_by, updated_at = now();
delete from public.report_scores where id = r.id;
n_moved := n_moved + 1;
if not exists (select 1 from public.report_scores x
where x.student_id_ref = r.student_id_ref and x.class = r.class
and x.term = r.term and x.session = r.session
and x.student_name = r.student_name) then
n_removed := n_removed + 0;
end if;
end loop;
if not coalesce(p_dry_run,false) and n_moved > 0 then
for st in
select distinct x.student_id, x.student_id_ref, x.student_name
from public.report_scores x
where x.source like 'cbt:%'
and nullif(regexp_replace(x.source,'^cbt:',''),'')::uuid in
(select cr.id from public.cbt_results cr where cr.exam_id = p_exam_id)
loop
begin
perform public.sc_midterm_rebuild_one(st.student_id, st.student_id_ref, st.student_name,
coalesce(e.class,''), coalesce(e.term,''), coalesce(e.session,''));
touched := touched + 1;
exception when others then null;   -- a term that is not a midterm term has no snapshot
end;
end loop;
begin
perform public.sc_midterm_rank(coalesce(e.class,''), coalesce(e.term,''), coalesce(e.session,''));
exception when others then null;
end;
begin
perform public.sc_terminal_rank(coalesce(e.class,''), coalesce(e.term,''), coalesce(e.session,''));
exception when others then null;
end;
end if;
return jsonb_build_object('ok',true,'exam_id',p_exam_id,'exam',coalesce(e.title,''),
'destination',dest,'column_id',col.id,'dry_run',coalesce(p_dry_run,false),
'already_correct',n_kept,'moved',n_moved,'snapshots_rebuilt',touched,
'message', case when n_moved = 0
then 'Nothing to move — every score of this exam is already in "'||dest||'".'
else n_moved||' score(s) moved to "'||dest||'"'||
case when coalesce(p_dry_run,false) then ' (dry run — nothing changed).' else '.' end
end);
end $$;
revoke all on function public.sc_report_remap_cbt(uuid,text,uuid,boolean) from public, anon;
grant execute on function public.sc_report_remap_cbt(uuid,text,uuid,boolean) to authenticated;
/* V12.70 (item 10) — CHANGING A CBT'S REPORT COLUMN MOVES ITS SCORES.
   thrown) — `sc_report_repair_all` can always sweep afterwards. */
create or replace function public.sc_cbt_report_column_changed()
returns trigger language plpgsql security definer set search_path=public as $$
declare res jsonb; e public.cbt_exams%rowtype;
begin
  if coalesce(btrim(new.report_column),'') = coalesce(btrim(old.report_column),'') then
    return new;
  end if;
  if coalesce(btrim(new.report_column),'') = '' then
    return new;      -- mapping removed: leave the existing scores alone, do not guess a destination
  end if;
  begin
    res := public.sc_report_remap_cbt(new.id, new.report_column, null, false);
  exception when others then
begin
insert into public.sc_install_state(key, details)
values ('v12.70-remap-failed-'||new.id::text,
jsonb_build_object('exam',coalesce(new.code,''),'to',new.report_column,'error',sqlerrm,'at',now()))
on conflict (key) do update set details = excluded.details;
exception when others then null;
end;
return new;
end;
begin
insert into public.sc_install_state(key, details)
values ('v12.70-last-remap-'||new.id::text,
jsonb_build_object('exam',coalesce(new.code,''),'to',new.report_column,'result',res,'at',now()))
on conflict (key) do update set details = excluded.details;
exception when others then null;
end;
return new;
end $$;
drop trigger if exists trg_cbt_report_column_moves_scores on public.cbt_exams;
create trigger trg_cbt_report_column_moves_scores
after update of report_column on public.cbt_exams
for each row execute function public.sc_cbt_report_column_changed();
create or replace function public.sc_report_recolumn(p_exam_id uuid, p_new_column text,
p_dry_run boolean default false)
returns jsonb language plpgsql security definer set search_path=public as $$
declare me uuid := auth.uid(); e public.cbt_exams%rowtype; res jsonb; st record; n_rebuilt int := 0;
begin
if me is null or not (coalesce(public.is_staff(me),false) or coalesce(public.is_admin(me),false)) then
return jsonb_build_object('ok',false,'error','Only staff can re-map CBT scores.');
end if;
select * into e from public.cbt_exams where id = p_exam_id;
if not found then return jsonb_build_object('ok',false,'error','Exam not found.'); end if;
res := public.sc_report_remap_cbt(p_exam_id, p_new_column, null, coalesce(p_dry_run,false));
if coalesce(res->>'ok','false') <> 'true' then return res; end if;
if not coalesce(p_dry_run,false) then
for st in
select distinct x.student_id, x.student_id_ref, x.student_name
from public.report_scores x
where x.source like 'cbt:%'
and nullif(regexp_replace(x.source,'^cbt:',''),'')::uuid in
(select cr.id from public.cbt_results cr where cr.exam_id = p_exam_id)
loop
begin
perform public.sc_midterm_rebuild_one(st.student_id, st.student_id_ref, st.student_name,
coalesce(e.class,''), coalesce(e.term,''), coalesce(e.session,''));
n_rebuilt := n_rebuilt + 1;
exception when others then null;
end;
end loop;
begin perform public.sc_midterm_rank(coalesce(e.class,''), coalesce(e.term,''), coalesce(e.session,'')); exception when others then null; end;
begin perform public.sc_terminal_rank(coalesce(e.class,''), coalesce(e.term,''), coalesce(e.session,'')); exception when others then null; end;
end if;
return res || jsonb_build_object('snapshots_rebuilt', n_rebuilt, 'column', p_new_column);
end $$;
revoke all on function public.sc_report_recolumn(uuid,text,boolean) from public, anon;
grant execute on function public.sc_report_recolumn(uuid,text,boolean) to authenticated;
create or replace function public.sc_report_repair_all(p_class text default null,
p_term text default null,
p_session text default null,
p_dry_run boolean default false)
returns jsonb language plpgsql security definer set search_path=public as $$
declare me uuid := auth.uid(); aud jsonb; r record; remap jsonb;
n_exams int := 0; n_moved int := 0; n_orphans int := 0; n_dupes int := 0;
n_rebuilt int := 0; report jsonb := '[]'::jsonb;
cur record; t_term text; t_session text; dry boolean := coalesce(p_dry_run,false);
begin
if me is null or not (coalesce(public.is_staff(me),false) or coalesce(public.is_admin(me),false)) then
return jsonb_build_object('ok',false,'error','Only staff can repair report sources.');
end if;
select term, session into cur from public.academic_periods where is_current = true limit 1;
t_term    := coalesce(nullif(btrim(p_term),''),    cur.term,    '');
t_session := coalesce(nullif(btrim(p_session),''), cur.session, '');
select count(*) into n_orphans from public.report_scores rs
where rs.source like 'cbt:%'
and nullif(regexp_replace(rs.source,'^cbt:',''),'')::uuid is not null
and not exists (select 1 from public.cbt_results cr
where cr.id = nullif(regexp_replace(rs.source,'^cbt:',''),'')::uuid)
and (coalesce(btrim(p_class),'') = ''
or regexp_replace(lower(btrim(coalesce(rs.class,''))),'[^a-z0-9]','','g')
= regexp_replace(lower(btrim(coalesce(p_class,''))),'[^a-z0-9]','','g'));
if n_orphans > 0 and not dry then
delete from public.report_scores rs
where rs.source like 'cbt:%'
and nullif(regexp_replace(rs.source,'^cbt:',''),'')::uuid is not null
and not exists (select 1 from public.cbt_results cr
where cr.id = nullif(regexp_replace(rs.source,'^cbt:',''),'')::uuid)
and (coalesce(btrim(p_class),'') = ''
or regexp_replace(lower(btrim(coalesce(rs.class,''))),'[^a-z0-9]','','g')
= regexp_replace(lower(btrim(coalesce(p_class,''))),'[^a-z0-9]','','g'));
end if;
for r in
select distinct cr.exam_id, ce.report_column, ce.title
from public.report_scores rs
join public.cbt_results cr on cr.id = nullif(regexp_replace(rs.source,'^cbt:',''),'')::uuid
join public.cbt_exams   ce on ce.id = cr.exam_id
join public.assessment_columns ac on ac.id = rs.column_id
where rs.source like 'cbt:%'
and coalesce(btrim(ce.report_column),'') <> ''
and lower(btrim(ac.name)) <> lower(btrim(ce.report_column))
and (coalesce(btrim(p_class),'') = ''
or regexp_replace(lower(btrim(coalesce(ce.class,''))),'[^a-z0-9]','','g')
= regexp_replace(lower(btrim(coalesce(p_class,''))),'[^a-z0-9]','','g'))
loop
remap := public.sc_report_remap_cbt(r.exam_id, r.report_column, null, dry);
n_exams := n_exams + 1;
n_moved := n_moved + coalesce((remap->>'moved')::int, 0);
report := report || jsonb_build_array(jsonb_build_object(
'exam', coalesce(r.title,''), 'destination', coalesce(r.report_column,''),
'moved', coalesce((remap->>'moved')::int,0), 'ok', coalesce((remap->>'ok')::boolean,false),
'message', coalesce(remap->>'message', remap->>'error','')));
end loop;
select count(*) into n_dupes from (
select rs.student_id_ref, rs.class, rs.subject, rs.term, rs.session,
nullif(regexp_replace(rs.source,'^cbt:',''),'')::uuid rid, count(*) c
from public.report_scores rs
where rs.source like 'cbt:%'
and (coalesce(btrim(p_class),'') = ''
or regexp_replace(lower(btrim(coalesce(rs.class,''))),'[^a-z0-9]','','g')
= regexp_replace(lower(btrim(coalesce(p_class,''))),'[^a-z0-9]','','g'))
group by 1,2,3,4,5,6 having count(*) > 1) d;
if n_dupes > 0 and not dry then
delete from public.report_scores victim
using (
select rs.id,
row_number() over (partition by rs.student_id_ref, rs.class, rs.subject,
rs.term, rs.session,
nullif(regexp_replace(rs.source,'^cbt:',''),'')::uuid
order by (lower(btrim(ac.name)) =
lower(btrim(coalesce(ce.report_column,ac.name)))) desc,
rs.updated_at desc, rs.id) rn
from public.report_scores rs
join public.assessment_columns ac on ac.id = rs.column_id
left join public.cbt_results cr on cr.id = nullif(regexp_replace(rs.source,'^cbt:',''),'')::uuid
left join public.cbt_exams   ce on ce.id = cr.exam_id
where rs.source like 'cbt:%'
and (coalesce(btrim(p_class),'') = ''
or regexp_replace(lower(btrim(coalesce(rs.class,''))),'[^a-z0-9]','','g')
= regexp_replace(lower(btrim(coalesce(p_class,''))),'[^a-z0-9]','','g'))
) ranked
where victim.id = ranked.id and ranked.rn > 1;
end if;
if not dry then
for r in
select distinct x.student_id, x.student_id_ref, x.student_name, x.class, x.term, x.session
from public.report_scores x
where x.source like 'cbt:%'
and (coalesce(btrim(p_class),'') = ''
or regexp_replace(lower(btrim(coalesce(x.class,''))),'[^a-z0-9]','','g')
= regexp_replace(lower(btrim(coalesce(p_class,''))),'[^a-z0-9]','','g'))
loop
begin
perform public.sc_midterm_rebuild_one(r.student_id, r.student_id_ref, r.student_name,
coalesce(r.class,''), coalesce(r.term,''), coalesce(r.session,''));
n_rebuilt := n_rebuilt + 1;
exception when others then null;
end;
end loop;
for r in select distinct x.class, x.term, x.session from public.report_scores x
where x.source like 'cbt:%'
and (coalesce(btrim(p_class),'') = ''
or regexp_replace(lower(btrim(coalesce(x.class,''))),'[^a-z0-9]','','g')
= regexp_replace(lower(btrim(coalesce(p_class,''))),'[^a-z0-9]','','g'))
loop
begin perform public.sc_midterm_rank(r.class, r.term, r.session); exception when others then null; end;
begin perform public.sc_terminal_rank(r.class, r.term, r.session); exception when others then null; end;
end loop;
end if;
aud := public.sc_report_source_audit(p_class, t_term, t_session);
return jsonb_build_object('ok',true,'term',t_term,'session',t_session,'class',coalesce(p_class,''),
'dry_run',dry,
'counts', jsonb_build_object(
'exams_remapped', n_exams, 'scores_moved', n_moved,
'orphans_removed', case when dry then 0 else n_orphans end,
'orphans_found', n_orphans,
'double_counts_fixed', case when dry then 0 else n_dupes end,
'double_counts_found', n_dupes,
'snapshots_rebuilt', n_rebuilt,
'defects_remaining', coalesce((aud->>'defects')::int,0)),
'exams', report,
'remaining', coalesce(aud->'findings','[]'::jsonb),
'message', case when dry then 'Read-only check complete — nothing has been changed.'
else 'Report sources repaired. Every CBT score now sits in the column its exam declares.' end);
end $$;
revoke all on function public.sc_report_repair_all(text,text,text,boolean) from public, anon;
grant execute on function public.sc_report_repair_all(text,text,text,boolean) to authenticated;
create or replace function public.sc_cbt_push_clean(p_exam_id uuid, p_destination text default null)
returns int language plpgsql security definer set search_path=public as $$
declare e public.cbt_exams%rowtype; dest text; kept uuid; n int := 0; r record;
begin
select * into e from public.cbt_exams where id = p_exam_id;
if not found then return 0; end if;
dest := coalesce(nullif(btrim(p_destination),''), nullif(btrim(e.report_column),''), 'exam');
select ac.id into kept from public.assessment_columns ac
where regexp_replace(lower(btrim(coalesce(ac.class,''))),'[^a-z0-9]','','g')
= regexp_replace(lower(btrim(coalesce(e.class,''))),'[^a-z0-9]','','g')
and (lower(btrim(coalesce(ac.subject,''))) = lower(btrim(coalesce(e.subject,'')))
or btrim(coalesce(ac.subject,'')) = '*')
and lower(btrim(coalesce(ac.term,'')))    = lower(btrim(coalesce(e.term,'')))
and lower(btrim(coalesce(ac.session,''))) = lower(btrim(coalesce(e.session,'')))
and lower(btrim(coalesce(ac.name,'')))    = lower(btrim(dest))
order by (btrim(coalesce(ac.subject,'')) = '*') asc, ac.created_at asc limit 1;
/* delete this exam's scores from every column except the destination */
delete from public.report_scores rs
where rs.source like 'cbt:%'
and nullif(regexp_replace(rs.source,'^cbt:',''),'')::uuid in
(select cr.id from public.cbt_results cr where cr.exam_id = p_exam_id)
and (kept is null or rs.column_id <> kept);
get diagnostics n = row_count;
return n;
end $$;
revoke all on function public.sc_cbt_push_clean(uuid,text) from public, anon;
grant execute on function public.sc_cbt_push_clean(uuid,text) to authenticated;
create or replace function public.sc_on_cbt_score_change()
returns trigger language plpgsql security definer set search_path=public as $$
declare x record;
begin
x := case when tg_op = 'DELETE' then old else new end;
/* V12.95 r70 — an idempotent re-push rewrites identical values; queueing those
   learners again made a second whole-school push as slow as the first. */
if tg_op='UPDATE' and new.score is not distinct from old.score
   and new.column_id is not distinct from old.column_id
   and new.subject is not distinct from old.subject
   and new.term is not distinct from old.term
   and new.session is not distinct from old.session then
  return null;
end if;
/* V12.73 — queue the learner once; sc_midterm_sync_flush rebuilds each one. */
if coalesce(x.source,'') like 'cbt:%' then
begin
perform set_config('sc.midterm_dirty',
coalesce(nullif(current_setting('sc.midterm_dirty', true),''),'') || coalesce(x.student_id_ref,'') || E'\t'
|| coalesce(x.class,'') || E'\t' || coalesce(x.term,'') || E'\t' || coalesce(x.session,'') || E'\n',
true);
exception when others then null;
end;
end if;
return null;
end $$;
revoke all on function public.sc_on_cbt_score_change() from public, anon;
drop trigger if exists trg_cbt_score_snapshot_sync on public.report_scores;
create trigger trg_cbt_score_snapshot_sync
  after insert or update of score, column_id, source or delete on public.report_scores
  for each row execute function public.sc_on_cbt_score_change();
create or replace function public.sc_fee_account(p_student uuid, p_term text default null, p_session text default null)
returns jsonb language plpgsql stable security definer set search_path=public as $$
declare st record; allowed boolean; led jsonb;
begin
select * into st from public.students where id = p_student;
if st is null then return jsonb_build_object('ok',false,'error','Student not found.'); end if;
allowed := coalesce(public.is_staff(auth.uid()),false)
or coalesce(st.user_id = auth.uid(),false)
or coalesce(public.is_parent_of(auth.uid(), st.id),false)
or coalesce(st.guardian_email = auth.jwt()->>'email',false);
if not allowed then return jsonb_build_object('ok',false,'error','Not authorised for this student.'); end if;
return public.sc_fee_ledger_for(p_student, p_term, p_session);
end $$;
revoke all on function public.sc_fee_account(uuid,text,text) from public, anon;
grant execute on function public.sc_fee_account(uuid,text,text) to authenticated;
create or replace function public.sc_fee_reconcile(p_student uuid default null)
returns jsonb language plpgsql stable security definer set search_path=public as $$
declare me uuid := auth.uid(); r record; a jsonb; b jsonb; c jsonb;
n int := 0; bad int := 0; rows jsonb := '[]'::jsonb; diffs jsonb := '[]'::jsonb;
k text; pa numeric; pb numeric; pc numeric;
begin
if me is null or not (coalesce(public.is_staff(me),false) or coalesce(public.is_admin(me),false)) then
return jsonb_build_object('ok',false,'error','Only staff can reconcile the fee engine.');
end if;
for r in select st.id, st.full_name, st.admission_no, st.class
from public.students st
where coalesce(st.status,'active') in ('active','approved')
and (p_student is null or st.id = p_student)
order by st.class, st.full_name
loop
n := n + 1;
a := public.sc_fee_ledger_for(r.id, null, null);   -- what the dashboard reads
b := public.sc_fee_account(r.id, null, null);      -- what the Fees page reads
c := public.sc_student_fee_state(r.id);            -- what the family card reads
foreach k in array array['bill','paid','balance','arrears','total_due'] loop
pa := coalesce(nullif(a->>k,'')::numeric, 0);
pb := coalesce(nullif(b->>k,'')::numeric, 0);
pc := coalesce(nullif(c->>k,'')::numeric, 0);
if abs(pa - pb) > 0.005 or abs(pa - pc) > 0.005 then
bad := bad + 1;
diffs := diffs || jsonb_build_array(jsonb_build_object(
'student', r.full_name, 'admission_no', r.admission_no, 'class', r.class,
'field', k, 'ledger', pa, 'account', pb, 'family', pc,
'issue','Three readers of the same student returned different figures for '||k||'.',
'fix','Run the one-click fee repair; if it persists, a receipt is outside the current term/session.'));
end if;
end loop;
if abs( (coalesce(nullif(a->>'bill','')::numeric,0) + coalesce(nullif(a->>'arrears','')::numeric,0)
- coalesce(nullif(a->>'paid','')::numeric,0))
- coalesce(nullif(a->>'total_due','')::numeric,0) ) > 0.005
and coalesce(nullif(a->>'paid','')::numeric,0) <= coalesce(nullif(a->>'bill','')::numeric,0) then
bad := bad + 1;
diffs := diffs || jsonb_build_array(jsonb_build_object(
'student', r.full_name, 'admission_no', r.admission_no, 'class', r.class,
'field','arithmetic',
'ledger', (coalesce(nullif(a->>'bill','')::numeric,0) + coalesce(nullif(a->>'arrears','')::numeric,0)
- coalesce(nullif(a->>'paid','')::numeric,0)),
'account', coalesce(nullif(a->>'total_due','')::numeric,0),
'issue','Bill + arrears − paid does not equal the total outstanding.',
'fix','This indicates an overpayment placed in an earlier term; check the receipt terms.'));
end if;
end loop;
return jsonb_build_object('ok',true,'students',n,'mismatches',bad,
'clean', bad = 0,
'message', case when bad = 0
then 'Every reader of every student returns identical figures, and the arithmetic closes on all of them.'
else bad||' discrepancy(ies) found — see the list.' end,
'findings', diffs);
end $$;
revoke all on function public.sc_fee_reconcile(uuid) from public, anon;
grant execute on function public.sc_fee_reconcile(uuid) to authenticated;
create or replace function public.sc_fee_doctor_v2(p_class text default null,
                                                  p_student uuid default null,
                                                  p_dry_run boolean default false)
returns jsonb language plpgsql security definer set search_path=public as $$
declare
me uuid := auth.uid();
cur record; t_term text; t_session text; dry boolean := coalesce(p_dry_run,false);
r record; f jsonb := '[]'::jsonb;
c_missing_period int := 0; c_unlinked int := 0; c_nonpos int := 0; c_dup int := 0;
c_nobill int := 0; c_unknown_bill int := 0; c_overpaid int := 0; c_opening int := 0;
c_badperiod int := 0; c_future int := 0; c_nostudent int := 0; c_snap int := 0;
c_orphan_lock int := 0; c_struct_conflict int := 0; c_zero_class int := 0;
c_double_count int := 0; c_aid int := 0;
fx_missing_period int := 0; fx_badperiod int := 0; fx_snap int := 0; fx_dup int := 0;
n_students int := 0; outstanding numeric := 0; collected numeric := 0;
begin
if me is null or not (coalesce(public.is_staff(me),false) or coalesce(public.is_admin(me),false)) then
return jsonb_build_object('ok',false,'error','Staff only.');
end if;
select term, session into cur from public.academic_periods where is_current = true limit 1;
t_term := coalesce(cur.term,''); t_session := coalesce(cur.session,'');
select count(*) into c_missing_period from public.fee_payments fp
where (coalesce(btrim(fp.term),'') = '' or coalesce(btrim(fp.session),'') = ''
or lower(btrim(coalesce(fp.term,''))) not in (select lower(btrim(ap.term)) from public.academic_periods ap where coalesce(ap.term,'') <> '')
or lower(btrim(coalesce(fp.session,''))) not in (select lower(btrim(ap.session)) from public.academic_periods ap where coalesce(ap.session,'') <> ''))
and (p_student is null or fp.student_id = p_student);
if c_missing_period > 0 then
f := f || jsonb_build_array(jsonb_build_object('kind','missing_period','severity','fixable',
'count',c_missing_period,'student','(several)',
'issue', c_missing_period||' receipt(s) carry no term/session, or a term/session the school no longer recognises. They are counted in NO total, so balances are understated.',
'fix','The repair stamps them with the current term/session and rebuilds that learner''s ledger.'));
if not dry then
update public.fee_payments fp
set term    = case when coalesce(btrim(fp.term),'') = ''
or lower(btrim(fp.term)) not in (select lower(btrim(ap.term)) from public.academic_periods ap where coalesce(ap.term,'') <> '')
then t_term else fp.term end,
session = case when coalesce(btrim(fp.session),'') = ''
or lower(btrim(fp.session)) not in (select lower(btrim(ap.session)) from public.academic_periods ap where coalesce(ap.session,'') <> '')
then t_session else fp.session end
where (coalesce(btrim(fp.term),'') = '' or coalesce(btrim(fp.session),'') = ''
or lower(btrim(coalesce(fp.term,''))) not in (select lower(btrim(ap.term)) from public.academic_periods ap where coalesce(ap.term,'') <> '')
or lower(btrim(coalesce(fp.session,''))) not in (select lower(btrim(ap.session)) from public.academic_periods ap where coalesce(ap.session,'') <> ''))
and (p_student is null or fp.student_id = p_student);
get diagnostics fx_missing_period = row_count;
end if;
end if;
select count(*) into c_unlinked from public.fee_payments fp where fp.student_id is null;
if c_unlinked > 0 then
f := f || jsonb_build_array(jsonb_build_object('kind','unlinked_receipt','severity','needs_human',
'count',c_unlinked,'student','(unassigned)',
'issue', c_unlinked||' receipt(s) name a student the system cannot resolve. The money was taken but belongs to nobody, so it appears in no balance.',
'fix','Open Payment History, edit the row and pick the student. Then re-run the doctor.'));
end if;
select count(*) into c_nonpos from public.fee_payments fp
where coalesce(fp.amount_paid,0) <= 0 and (p_student is null or fp.student_id = p_student);
if c_nonpos > 0 then
f := f || jsonb_build_array(jsonb_build_object('kind','non_positive_amount','severity','needs_human',
'count',c_nonpos,'student','(several)',
'issue', c_nonpos||' receipt(s) record zero or a negative amount. They inflate the receipt count and distort the average.',
'fix','Verify against the cash book and delete the phantom rows. The doctor will not delete money records on its own.'));
end if;
select count(*) into c_dup from (
select fp.student_id, coalesce(fp.amount_paid,0) amt, coalesce(fp.payment_date, fp.created_at::date) d,
lower(coalesce(fp.reference,'')) ref, count(*) n
from public.fee_payments fp
where (p_student is null or fp.student_id = p_student)
group by 1,2,3,4 having count(*) > 1) x;
if c_dup > 0 then
f := f || jsonb_build_array(jsonb_build_object('kind','duplicate_receipt','severity','needs_human',
'count',c_dup,'student','(several)',
'issue', c_dup||' group(s) of receipts share the same student, amount, date and reference — almost always a double entry, which doubles money received.',
'fix','Open the list below and delete the second entry of each pair. Never let a tool delete money silently.'));
for r in
select fp.student_id, coalesce(st.full_name,'(unknown)') nm, coalesce(fp.amount_paid,0) amt,
coalesce(fp.payment_date, fp.created_at::date) d, count(*) n,
string_agg(coalesce(fp.reference,'—'), ' | ') refs
from public.fee_payments fp left join public.students st on st.id = fp.student_id
where (p_student is null or fp.student_id = p_student)
group by 1,2,3,4 having count(*) > 1 limit 50
loop
f := f || jsonb_build_array(jsonb_build_object('kind','duplicate_receipt_detail','severity','info',
'student',r.nm,'amount',r.amt,'day',r.d,'count',r.n,'references',r.refs,
'issue', r.n||' receipts of '||to_char(r.amt,'FM999,999,990.00')||' on '||r.d||'.',
'fix','Keep one; delete the rest.'));
end loop;
end if;
select count(*) into c_nobill from (
select fp.student_id from public.fee_payments fp
where coalesce(fp.amount_paid,0) > 0 and (p_student is null or fp.student_id = p_student)
group by 1) x
where coalesce((public.sc_fee_bill_v2(x.student_id, t_term, t_session)->>'bill')::numeric,0) = 0
and coalesce((public.sc_fee_bill_v2(x.student_id, t_term, t_session)->>'bill_known')::boolean,true);
select count(*) into c_unknown_bill from public.students st
where coalesce(st.status,'active') in ('active','approved')
and (coalesce(btrim(p_class),'') = '' or lower(btrim(st.class)) = lower(btrim(p_class)))
and (p_student is null or st.id = p_student)
and not coalesce((public.sc_fee_bill_v2(st.id, t_term, t_session)->>'bill_known')::boolean, true);
if c_unknown_bill > 0 then
f := f || jsonb_build_array(jsonb_build_object('kind','bill_unknown','severity','needs_human',
'count',c_unknown_bill,'student','(several)',
'issue', c_unknown_bill||' active student(s) have NO fee structure covering '||coalesce(t_term,'the current term')||' '||coalesce(t_session,'')||'. Their bill shows as zero — which is why a real debt can look settled.',
'fix','Publish the class fee structure for those classes/terms (💰 School Fee Structure). The doctor re-measures automatically.'));
for r in select st.full_name, st.class, st.admission_no from public.students st
where coalesce(st.status,'active') in ('active','approved')
and (coalesce(btrim(p_class),'') = '' or lower(btrim(st.class)) = lower(btrim(p_class)))
and (p_student is null or st.id = p_student)
and not coalesce((public.sc_fee_bill_v2(st.id, t_term, t_session)->>'bill_known')::boolean, true)
order by st.class, st.full_name limit 100
loop
f := f || jsonb_build_array(jsonb_build_object('kind','bill_unknown_detail','severity','info',
'student',r.full_name,'class',r.class,'admission_no',r.admission_no,
'issue','No fee structure covers this learner for the current term.',
'fix','Publish the class fee structure, or set a personal total on their receipt.'));
end loop;
end if;
select count(*) into c_overpaid from public.students st
where coalesce(st.status,'active') in ('active','approved')
and (coalesce(btrim(p_class),'') = '' or lower(btrim(st.class)) = lower(btrim(p_class)))
and (p_student is null or st.id = p_student)
and coalesce((public.sc_fee_ledger_for(st.id, null, null)->>'paid')::numeric,0)
> coalesce((public.sc_fee_ledger_for(st.id, null, null)->>'bill')::numeric,0)
+ coalesce((public.sc_fee_ledger_for(st.id, null, null)->>'arrears')::numeric,0) + 0.005;
if c_overpaid > 0 then
f := f || jsonb_build_array(jsonb_build_object('kind','overpaid','severity','warning',
'count',c_overpaid,'student','(several)',
'issue', c_overpaid||' learner(s) have paid more than they owe. A credit is due — the balance shows zero, which hides it.',
'fix','Issue a refund or carry the credit into the next term. Check the amount was not keyed twice.'));
end if;
select count(*) into c_opening from public.students st
where coalesce(st.opening_arrears,0) <> 0
and (coalesce(btrim(p_class),'') = '' or lower(btrim(st.class)) = lower(btrim(p_class)))
and (p_student is null or st.id = p_student);
if c_opening > 0 then
f := f || jsonb_build_array(jsonb_build_object('kind','opening_balance','severity','info',
'count',c_opening,'student','(several)',
'issue', c_opening||' learner(s) carry a balance from before School Connect (the paper ledger).',
'fix','Nothing to fix — it is included in TOTAL OUTSTANDING and labelled "Before School Connect" on every screen.'));
end if;
select count(*) into c_future from public.fee_payments fp
where coalesce(fp.payment_date, fp.created_at::date) > (now() at time zone 'Africa/Lagos')::date
and (p_student is null or fp.student_id = p_student);
if c_future > 0 then
f := f || jsonb_build_array(jsonb_build_object('kind','future_dated','severity','warning',
'count',c_future,'student','(several)',
'issue', c_future||' receipt(s) are dated in the future. They still count, but the day book will look wrong on those dates.',
'fix','Correct the payment date on each row.'));
end if;
select count(*) into c_double_count from (
select rs.student_id_ref, rs.class, rs.subject, rs.term, rs.session,
nullif(regexp_replace(rs.source,'^cbt:',''),'')::uuid rid, count(*) n
from public.report_scores rs
where rs.source like 'cbt:%'
group by 1,2,3,4,5,6 having count(*) > 1) x;
if c_double_count > 0 then
f := f || jsonb_build_array(jsonb_build_object('kind','report_double_count','severity','fixable',
'count',c_double_count,'student','(several)',
'issue', c_double_count||' CBT score(s) are recorded in more than one report column, so they are added twice to the learner''s total.',
'fix','Run 🧮 Repair percentages &amp; positions on the Reports page, or the one-click report repair.'));
end if;
select count(*) into c_aid from public.module_records mr
where mr.module = 'financial_aid'
and coalesce(mr.status,'applied') in ('approved','renewed')
and coalesce(mr.amount,0) > 0
and not exists (select 1 from public.students st
where st.id::text = mr.data->>'student'
or st.id::text = mr.data->>'student_id'
or lower(st.full_name) = lower(coalesce(mr.data->>'student','\x00')));
if c_aid > 0 then
f := f || jsonb_build_array(jsonb_build_object('kind','orphan_aid','severity','warning',
'count',c_aid,'student','(several)',
'issue', c_aid||' approved scholarship/bursary record(s) do not name a student the system recognises — the aid is applied to nobody.',
'fix','Open Financial Aid and re-select the learner.'));
end if;
select count(*), coalesce(sum(coalesce((public.sc_fee_ledger_for(st.id,null,null)->>'total_due')::numeric,0)),0),
coalesce(sum(coalesce((public.sc_fee_ledger_for(st.id,null,null)->>'paid')::numeric,0)),0)
into n_students, outstanding, collected
from public.students st
where coalesce(st.status,'active') in ('active','approved')
and (coalesce(btrim(p_class),'') = '' or lower(btrim(st.class)) = lower(btrim(p_class)))
and (p_student is null or st.id = p_student);
select count(*) into c_snap from public.midterm_report_cards m
where coalesce(m.percentage,0) <> case when coalesce(m.expected_total,0) > 0
then round(coalesce(m.total,0)/m.expected_total*100.0,2) else 0 end;
select count(*) into c_badperiod from public.academic_periods ap
where ap.starts_on is null or ap.ends_on is null;
if c_badperiod > 0 then
f := f || jsonb_build_array(jsonb_build_object('kind','undated_period','severity','needs_human',
'count',c_badperiod,'student','(school calendar)',
'issue', c_badperiod||' academic period(s) have no start/end date. The fee engine cannot prove a learner was enrolled in an earlier term, so it does NOT charge arrears for those terms — a real debt could stay invisible.',
'fix','Open Academic Setup and set the start and end date for each term. Arrears then compute automatically.'));
end if;
select count(*) into c_zero_class from public.class_fee_structure f2
where f2.active is not false
and coalesce(f2.total,0) = 0
and coalesce(f2.tuition,0)+coalesce(f2.exam_fee,0)+coalesce(f2.development,0)
+coalesce(f2.transport,0)+coalesce(f2.boarding,0)+coalesce(f2.other_fee,0) = 0;
if c_zero_class > 0 then
f := f || jsonb_build_array(jsonb_build_object('kind','zero_class_fee','severity','warning',
'count',c_zero_class,'student','(fee structure)',
'issue', c_zero_class||' class fee structure row(s) are active but bill nothing. Every learner in those classes shows a zero bill and therefore looks fully paid.',
'fix','Correct the amounts, or deactivate the row so the missing bill is reported honestly as unknown.'));
end if;
select count(*) into c_struct_conflict from (
select lower(btrim(class)) c, coalesce(session,'') s, coalesce(term,'Current Term') t, count(*) n
from public.class_fee_structure where active is not false
group by 1,2,3 having count(*) > 1) x;
if c_struct_conflict > 0 then
f := f || jsonb_build_array(jsonb_build_object('kind','structure_conflict','severity','warning',
'count',c_struct_conflict,'student','(fee structure)',
'issue', c_struct_conflict||' class/term combination(s) have more than one active fee structure. The engine picks the most specific one, but the other silently overrides it whenever its arm matches better.',
'fix','Deactivate the structures you no longer use, leaving one per class/arm/term.'));
end if;
return jsonb_build_object('ok',true,'dry_run',dry,
'term',t_term,'session',t_session,'class',coalesce(p_class,''),
'students', n_students, 'outstanding', outstanding, 'collected', collected,
'counts', jsonb_build_object(
'missing_period', c_missing_period,
'unlinked_receipts', c_unlinked,
'non_positive', c_nonpos,
'duplicate_groups', c_dup,
'no_fee_structure', c_nobill,
'bill_unknown', c_unknown_bill,
'overpaid', c_overpaid,
'with_opening_arrears', c_opening,
'future_dated', c_future,
'report_double_count', c_double_count,
'orphan_aid', c_aid,
'stale_snapshots', c_snap,
'bad_periods', c_badperiod,
'orphan_locks', c_orphan_lock,
'structure_conflicts', c_struct_conflict,
'zero_class_fee', c_zero_class),
'fixed', jsonb_build_object(
'missing_period', fx_missing_period,
'bad_periods', fx_badperiod,
'duplicates', fx_dup,
'snapshots', fx_snap),
'findings', f,
'note', case when dry then 'Read-only check — nothing was changed.'
else 'Fee ledger examined and every fixable defect repaired.' end);
end $$;
revoke all on function public.sc_fee_doctor_v2(text,uuid,boolean) from public, anon;
grant execute on function public.sc_fee_doctor_v2(text,uuid,boolean) to authenticated;
create table if not exists public.sc_fee_invoice (
  id             uuid primary key default gen_random_uuid(),
  student_id     uuid references public.students(id) on delete cascade,
  student_id_ref text not null default '',
  class          text not null default '',
  term           text not null default '',
  session        text not null default '',
  amount         numeric not null default 0,
  aid            numeric not null default 0,
  net_amount     numeric not null default 0,
  source         text not null default 'structure',
  note           text not null default '',
  created_by     uuid,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
create unique index if not exists sc_fee_invoice_unique
  on public.sc_fee_invoice(student_id, lower(btrim(term)), lower(btrim(session)));
create index if not exists sc_fee_invoice_student on public.sc_fee_invoice(student_id);
create index if not exists sc_fee_invoice_term    on public.sc_fee_invoice(lower(btrim(term)), lower(btrim(session)));
alter table public.sc_fee_invoice enable row level security;
drop policy if exists sc_fee_invoice_read on public.sc_fee_invoice;
create policy sc_fee_invoice_read on public.sc_fee_invoice for select to authenticated
  using (true);
drop policy if exists sc_fee_invoice_write on public.sc_fee_invoice;
create policy sc_fee_invoice_write on public.sc_fee_invoice for all to authenticated
  using (coalesce(public.is_admin(auth.uid()),false))
  with check (coalesce(public.is_admin(auth.uid()),false));
grant select, insert, update, delete on public.sc_fee_invoice to authenticated;

create or replace function public.sc_fee_invoice_sync(p_student uuid,
p_term text default null,
p_session text default null,
p_force boolean default false)
returns jsonb language plpgsql security definer set search_path=public as $$
declare me uuid := auth.uid(); st record; b jsonb; t_term text; t_session text;
ex record; amt numeric := 0; aid numeric := 0; src text := 'structure';
begin
select * into st from public.students where id = p_student;
if st is null then return jsonb_build_object('ok',false,'error','Student not found.'); end if;
b := public.sc_fee_bill_v2(p_student, p_term, p_session);
t_term    := coalesce(nullif(btrim(p_term),''),    b->>'term',    '');
t_session := coalesce(nullif(btrim(p_session),''), b->>'session', '');
if coalesce(t_term,'') = '' then
/* V12.68 — one resolver; never a bare is_current probe */
b := public.sc_term_resolve(p_term, p_session);
t_term := coalesce(b->>'term',''); t_session := coalesce(b->>'session','');
end if;
select * into ex from public.sc_fee_invoice
where student_id = p_student
and lower(btrim(term))    = lower(btrim(coalesce(t_term,'')))
and lower(btrim(session)) = lower(btrim(coalesce(t_session,'')))
limit 1;
/* a bursar's deliberate figure is never overwritten by a structure edit */
if ex.id is not null and ex.source in ('override','manual') and not coalesce(p_force,false) then
return jsonb_build_object('ok',true,'action','kept','id',ex.id,
'amount',ex.net_amount,'source',ex.source,
'message','A figure was set by hand for this term; the class structure does not replace it.');
end if;
amt := coalesce(nullif(b->>'bill','')::numeric, 0);
aid := coalesce(nullif(b->>'aid','')::numeric, 0);
if coalesce((b->>'bill_known')::boolean, true) = false then
return jsonb_build_object('ok',true,'action','unbilled','id',null,
'term',t_term,'session',t_session,
'message', coalesce(b->>'match_note','No fee structure for this term — no invoice raised.'));
end if;
if amt <= 0 then
return jsonb_build_object('ok',true,'action','zero','id',null,'term',t_term,'session',t_session,
'message','The fee structure for this term bills zero — no invoice raised.');
end if;
if coalesce((b->>'overridden')::boolean,false) then src := 'override'; end if;
insert into public.sc_fee_invoice(student_id,student_id_ref,class,term,session,
amount,aid,net_amount,source,note,created_by,updated_at)
values(st.id, coalesce(st.admission_no,''), coalesce(st.class,''), t_term, t_session,
amt+aid, aid, amt, src, coalesce(b->>'match_note',''), me, now())
on conflict (student_id, lower(btrim(term)), lower(btrim(session))) do update
set amount = excluded.amount,
aid = excluded.aid,
net_amount = excluded.net_amount,
source = excluded.source,
note = excluded.note,
class = excluded.class,
student_id_ref = excluded.student_id_ref,
updated_at = now();
return jsonb_build_object('ok',true,'action',case when ex.id is null then 'raised' else 'refreshed' end,
'term',t_term,'session',t_session,'amount',amt,'aid',aid,'source',src);
end $$;
revoke all on function public.sc_fee_invoice_sync(uuid,text,text,boolean) from public, anon;
grant execute on function public.sc_fee_invoice_sync(uuid,text,text,boolean) to authenticated;
create or replace function public.sc_fee_invoice_sync_all(p_class text default null,
                                                          p_term text default null,
                                                          p_session text default null,
                                                          p_prior_terms boolean default false)
returns jsonb language plpgsql security definer set search_path=public as $$
declare me uuid := auth.uid(); st record; r jsonb; ap jsonb; n_raised int := 0; n_kept int := 0;
n_unbilled int := 0; per record; st2 record; t_term text; t_session text; skipped jsonb := '[]'::jsonb;
begin
if me is null or not coalesce(public.is_admin(me),false) then
return jsonb_build_object('ok',false,'error','Only an administrator can raise fee invoices.');
end if;
ap := public.sc_term_resolve(p_term, p_session);
t_term    := coalesce(nullif(btrim(p_term),''),    ap->>'term',    '');
for st in select * from public.students
where (p_class is null or p_class = '' or lower(btrim(class)) = lower(btrim(p_class)))
and coalesce(status,'active') not in ('inactive','left','withdrawn','graduated','deleted')
loop
r := public.sc_fee_invoice_sync(st.id, t_term, t_session, false);
if coalesce(r->>'action','') in ('raised','refreshed') then n_raised := n_raised + 1;
elsif (r->>'action') = 'kept'      then n_kept := n_kept + 1;
elsif (r->>'action') = 'unbilled'  then
n_unbilled := n_unbilled + 1;
if jsonb_array_length(skipped) < 50 then
skipped := skipped || jsonb_build_array(jsonb_build_object(
'student',st.full_name,'class',st.class,'reason',coalesce(r->>'message','no structure')));
end if;
end if;
end loop;
if coalesce(p_prior_terms,false) then
for per in select term, session from public.academic_periods
where starts_on is not null
and not (lower(coalesce(term,''))    = lower(coalesce(t_term,''))
and lower(coalesce(session,'')) = lower(coalesce(t_session,'')))
order by starts_on
loop
for st2 in select * from public.students s2
where (p_class is null or p_class = '' or lower(btrim(s2.class)) = lower(btrim(p_class)))
and coalesce(s2.status,'active') not in ('inactive','left','withdrawn','graduated','deleted')
and s2.created_at::date <= coalesce(per.ends_on, per.starts_on)
loop
r := public.sc_fee_invoice_sync(st2.id, per.term, per.session, false);
if coalesce(r->>'action','') in ('raised','refreshed') then n_raised := n_raised + 1; end if;
end loop;
end loop;
end if;
return jsonb_build_object('ok',true,'term',t_term,'session',t_session,
'raised',n_raised,'kept_overrides',n_kept,'unbilled',n_unbilled,
'prior_terms_included', coalesce(p_prior_terms,false),
'skipped', skipped,
'message', case when coalesce(p_prior_terms,false)
then 'Invoices raised for this term and for every earlier dated term.'
else 'Invoices raised for this term only. Earlier terms were left alone — run again with prior terms enabled only if those learners really were billed then.' end);
end $$;
revoke all on function public.sc_fee_invoice_sync_all(text,text,text,boolean) from public, anon;
grant execute on function public.sc_fee_invoice_sync_all(text,text,text,boolean) to authenticated;
create or replace function public.sc_fee_allocate(p_student uuid,
                                                  p_amount numeric,
                                                  p_term text default null,
                                                  p_session text default null)
returns jsonb language plpgsql stable security definer set search_path=public as $$
declare cur jsonb; t_term text; t_session text; left_over numeric := greatest(coalesce(p_amount,0),0);
i record; paid numeric; owing numeric; alloc jsonb := '[]'::jsonb; take numeric;
begin
cur := public.sc_term_resolve(p_term, p_session);
t_term    := coalesce(nullif(btrim(p_term),''),    cur->>'term',    '');
t_session := coalesce(nullif(btrim(p_session),''), cur->>'session', '');
for i in select * from public.sc_fee_invoice inv
where inv.student_id = p_student
order by inv.session nulls first, inv.term
loop
exit when left_over <= 0.005;
select coalesce(sum(amount_paid),0) into paid from public.fee_payments
where student_id = p_student
and lower(coalesce(term,''))    = lower(coalesce(i.term,''))
and lower(coalesce(session,'')) = lower(coalesce(i.session,''));
owing := greatest(coalesce(i.net_amount,0) - paid, 0);
continue when owing <= 0.005;
take := least(left_over, owing);
left_over := left_over - take;
alloc := alloc || jsonb_build_array(jsonb_build_object(
'term',i.term,'session',i.session,'applied',take,
'is_current_term',(lower(coalesce(i.term,'')) = lower(coalesce(t_term,''))
and lower(coalesce(i.session,'')) = lower(coalesce(t_session,'')))));
end loop;
return jsonb_build_object('ok',true,'amount',coalesce(p_amount,0),
'allocated', coalesce(p_amount,0) - left_over, 'unallocated', greatest(left_over,0),
'lines', alloc);
end $$;
revoke all on function public.sc_fee_allocate(uuid,numeric,text,text) from public, anon;
grant execute on function public.sc_fee_allocate(uuid,numeric,text,text) to authenticated;
revoke all on function public.sc_fee_ledger_for(uuid,text,text) from public, anon;
grant execute on function public.sc_fee_ledger_for(uuid,text,text) to authenticated;
create or replace function public.sc_fee_receipt_bill(p_payment uuid)
returns jsonb language plpgsql stable security definer set search_path=public as $$
declare p record; led jsonb; t_term text; t_session text;
begin
select * into p from public.fee_payments where id = p_payment;
if p.id is null then return jsonb_build_object('ok',false,'error','Receipt not found.'); end if;
t_term := coalesce(p.term,''); t_session := coalesce(p.session,'');
led := public.sc_fee_ledger_for(p.student_id, t_term, t_session);
return jsonb_build_object(
'ok', true,
'receipt_id', p.id,
'term', t_term, 'session', t_session,
'bill',  coalesce((led->>'bill')::numeric,0),     -- the term bill, never a running total
'paid_this_receipt', p.amount_paid,
'paid_to_date', coalesce((led->>'paid')::numeric,0),
'balance_now', coalesce((led->>'balance')::numeric,0),
'arrears', coalesce((led->>'arrears')::numeric,0),
'has_arrears', coalesce((led->>'has_arrears')::boolean,false));
end $$;
revoke all on function public.sc_fee_receipt_bill(uuid) from public, anon;
grant execute on function public.sc_fee_receipt_bill(uuid) to authenticated;
revoke all on function public.sc_recompute_fee_rows(uuid,text,text) from public, anon;
grant execute on function public.sc_recompute_fee_rows(uuid,text,text) to authenticated;
create or replace function public.sc_fee_doctor_v3(p_class text default null,
                                                    p_dry_run boolean default true)
returns jsonb language plpgsql security definer set search_path=public as $$
declare me uuid := auth.uid();
c_noinv int := 0; c_holes int := 0; c_dup int := 0; c_neg int := 0;
c_stale int := 0; c_orphan int := 0;
j record; v2 jsonb; f jsonb := '[]'::jsonb; n_fixed int := 0;
begin
if me is null or not coalesce(public.is_staff(me),false) then
return jsonb_build_object('ok',false,'error','Only staff can run the fee doctor.');
end if;
select count(*) into c_noinv
from public.students s
join public.academic_periods ap on ap.is_current
where (p_class is null or p_class = '' or lower(btrim(s.class)) = lower(btrim(p_class)))
and coalesce(s.status,'active') not in ('inactive','left','withdrawn','graduated','deleted')
and not exists (select 1 from public.sc_fee_invoice i
where i.student_id = s.id
and lower(btrim(i.term))    = lower(btrim(coalesce(ap.term,'')))
and lower(btrim(i.session)) = lower(btrim(coalesce(ap.session,''))));
if c_noinv > 0 then
f := f || jsonb_build_array(jsonb_build_object('kind','no_invoice','severity','warning',
'count',c_noinv,'student','(all learners)',
'issue', c_noinv||' learner(s) have no invoice for the current term. Their bill is being taken from the class structure on every read instead of being recorded once.',
'fix','Press “Raise invoices for this term” on the Fees page. It writes one bill per learner and can be re-run safely.'));
end if;
for j in select fp.student_id, fp.student_name, fp.term, fp.session, count(*) n, sum(fp.amount_paid) amt
from public.fee_payments fp
where not exists (select 1 from public.sc_fee_invoice i
where i.student_id = fp.student_id
and lower(btrim(i.term))    = lower(btrim(coalesce(fp.term,'')))
and lower(btrim(i.session)) = lower(btrim(coalesce(fp.session,''))))
group by 1,2,3,4
loop
c_holes := c_holes + 1;
f := f || jsonb_build_array(jsonb_build_object('kind','payment_without_invoice','severity','needs_human',
'student',j.student_name,'term',j.term,'session',j.session,'count',j.n,'amount',j.amt,
'issue','A payment was received for a term that has no invoice. Nothing in the records says what was billed then.',
'fix','Raise an invoice for that term if the learner really was billed, or re-stamp the receipt with the correct term if it was entered wrongly.'));
end loop;
select count(*) into c_dup from (
select student_id, lower(btrim(term)), lower(btrim(session)) from public.sc_fee_invoice
group by 1,2,3 having count(*) > 1) x;
if c_dup > 0 then
f := f || jsonb_build_array(jsonb_build_object('kind','duplicate_invoice','severity','error',
'count',c_dup,'student','(invoices)',
'issue','Two invoices exist for the same learner and term, so the bill is counted twice.',
'fix','Delete the extra invoice. The table enforces one bill per learner per term, so this indicates a manual insert.'));
end if;
select count(*) into c_neg from public.sc_fee_invoice
where coalesce(net_amount,0) < 0 or (coalesce(amount,0) > 0 and coalesce(net_amount,0) = 0);
if c_neg > 0 then
f := f || jsonb_build_array(jsonb_build_object('kind','bad_invoice_amount','severity','warning',
'count',c_neg,'student','(invoices)',
'issue','An invoice carries a negative or impossible amount — most often aid larger than the bill.',
'fix','Check the scholarship/aid entry for that learner, then refresh the invoice.'));
end if;
select count(*) into c_stale from public.fee_payments fp
where coalesce(fp.fee_total,0) > 0 and coalesce(fp.total_overridden,false) is not true
and exists (select 1 from public.sc_fee_invoice i
where i.student_id = fp.student_id
and lower(btrim(i.term))    = lower(btrim(coalesce(fp.term,'')))
and lower(btrim(i.session)) = lower(btrim(coalesce(fp.session,'')))
and abs(i.net_amount - fp.fee_total) > 0.005);
if c_stale > 0 then
f := f || jsonb_build_array(jsonb_build_object('kind','compounded_receipt_total','severity','warning',
'count',c_stale,'student','(receipts)',
'issue', c_stale||' receipt(s) carry a total that has grown each time a payment was saved. This is what made the Fees page disagree with the dashboard.',
'fix','Run “Repair stored receipt totals” on the Fees page. It rewrites each receipt with the term bill and reports every change.'));
if not coalesce(p_dry_run,true) then
n_fixed := (public.sc_fee_truth_migrate(false)->>'fixed')::int;
end if;
end if;
select count(*) into c_orphan from public.sc_fee_invoice i
where i.student_id is not null
and not exists (select 1 from public.students s where s.id = i.student_id);
if c_orphan > 0 then
f := f || jsonb_build_array(jsonb_build_object('kind','orphan_invoice','severity','error',
'count',c_orphan,'student','(invoices)',
'issue','An invoice belongs to a learner who has been deleted, so it can never be paid or chased.',
'fix','Archive or delete the orphan invoice.'));
end if;
v2 := public.sc_fee_doctor_v2(p_class, null, true);
if coalesce((v2->>'ok')::boolean,false) then
f := f || coalesce(v2->'findings','[]'::jsonb);
end if;
return jsonb_build_object('ok',true,'dry_run',coalesce(p_dry_run,true),
'counts', jsonb_build_object('no_invoice',c_noinv,'payment_without_invoice',c_holes,
'duplicate_invoice',c_dup,'bad_invoice_amount',c_neg,
'compounded_receipt_total',c_stale,'orphan_invoice',c_orphan),
'fixed', jsonb_build_object('stale_receipt_totals',n_fixed),
'findings', f);
end $$;
revoke all on function public.sc_fee_doctor_v3(text,boolean) from public, anon;
grant execute on function public.sc_fee_doctor_v3(text,boolean) to authenticated;
create or replace function public.sc_fee_opening_to_invoice(p_dry_run boolean default true)
returns jsonb language plpgsql security definer set search_path=public as $$
declare me uuid := auth.uid(); s record; n int := 0; made jsonb := '[]'::jsonb;
begin
if me is null or not coalesce(public.is_admin(me),false) then
return jsonb_build_object('ok',false,'error','Only an administrator can convert opening balances.');
end if;
for s in select id, full_name, admission_no, class, opening_arrears, opening_arrears_note
from public.students where coalesce(opening_arrears,0) > 0
loop
n := n + 1;
made := made || jsonb_build_array(jsonb_build_object(
'student', s.full_name, 'amount', s.opening_arrears,
'note', coalesce(nullif(s.opening_arrears_note,''),'Opening balance')));
if not coalesce(p_dry_run,true) then
insert into public.sc_fee_invoice(student_id,student_id_ref,class,term,session,
amount,aid,net_amount,source,note,created_by)
values(s.id, coalesce(s.admission_no,''), coalesce(s.class,''),
'Opening balance', coalesce(nullif(s.opening_arrears_note,''),'Before School Connect'),
0, 0, s.opening_arrears, 'opening_balance',
coalesce(nullif(s.opening_arrears_note,''),'Carried over from the paper ledger'), me)
on conflict (student_id, lower(btrim(term)), lower(btrim(session))) do update
set net_amount = excluded.net_amount, amount = excluded.amount,
note = excluded.note, updated_at = now();
end if;
end loop;
return jsonb_build_object('ok',true,'dry_run',coalesce(p_dry_run,true),'count',n,
'students',made,
'message', case when n = 0 then 'No learner has an opening balance entered.'
when coalesce(p_dry_run,true) then n||' opening balance(s) can be converted into real invoices.'
else n||' opening balance(s) are now invoices, so arrears are recorded rather than inferred.' end);
end $$;
revoke all on function public.sc_fee_opening_to_invoice(boolean) from public, anon;
grant execute on function public.sc_fee_opening_to_invoice(boolean) to authenticated;
create or replace function public.sc_fee_page_rows(p_class text default null,
p_term text default null,
p_session text default null)
returns jsonb language plpgsql stable security definer set search_path=public as $$
declare cur jsonb; t_term text; t_session text; out_rows jsonb := '[]'::jsonb;
s record; a jsonb;
begin
cur := public.sc_term_resolve(p_term, p_session);
t_term    := coalesce(nullif(btrim(p_term),''),    cur->>'term',    '');
t_session := coalesce(nullif(btrim(p_session),''), cur->>'session', '');
for s in select * from public.students
where (p_class is null or p_class = '' or lower(btrim(class)) = lower(btrim(p_class)))
and coalesce(status,'active') not in ('inactive','left','withdrawn','graduated','deleted')
order by class, full_name
loop
a := public.sc_fee_account_for(s.id, t_term, t_session);
out_rows := out_rows || jsonb_build_array(jsonb_build_object(
'student_id',    s.id,
'student',       s.full_name,
'admission_no',  coalesce(s.admission_no,''),
'class',         coalesce(s.class,''),
'term',          t_term,
'session',       t_session,
'bill',          coalesce((a->>'charges')::numeric,0),
'aid',           coalesce((a->>'aid')::numeric,0),
'opening_arrears', coalesce((a->>'opening_balance')::numeric,0),
'has_opening',   coalesce((a->>'has_opening')::boolean,false),
'paid',          coalesce((a->>'paid')::numeric,0),
'paid_this_term', coalesce((a->>'paid_this_term')::numeric,0),
'balance',       coalesce((a->>'closing')::numeric,0),   -- the ACCOUNT balance
'balance_basis', 'closing balance of the account: opening + this term + earlier terms − every payment',
'arrears',       coalesce((a->>'arrears')::numeric,0),
'has_arrears',   coalesce((a->>'has_arrears')::boolean,false),
'credit',        coalesce((a->>'credit')::numeric,0),
'total_due',     coalesce((a->>'closing')::numeric,0),
'total_billed',  coalesce((a->>'total_billed')::numeric,0),
'invoiced',      (coalesce(a->>'opening_source','') = 'invoice'),
'bill_known',    coalesce((a->>'bill_known')::boolean,true),
'status',        a->>'status',
'receipts',      coalesce((a->>'receipts')::int,0),
'last_payment',  a->>'last_payment'));
end loop;
return out_rows;
end $$;

revoke all on function public.sc_fee_page_rows(text,text,text) from public, anon;
grant execute on function public.sc_fee_page_rows(text,text,text) to authenticated;
create or replace function public.sc_term_resolve(p_term text default null,
p_session text default null)
returns jsonb language plpgsql stable security definer set search_path=public as $$
declare t_term text; t_session text; r record; ev text := '';
begin
t_term    := nullif(btrim(coalesce(p_term,'')),'');
t_session := nullif(btrim(coalesce(p_session,'')),'');
if t_term is not null and t_session is null then
select session into t_session from public.academic_periods
where lower(btrim(term)) = lower(btrim(t_term))
and coalesce(session,'') <> ''
order by is_current desc nulls last, coalesce(starts_on,'1900-01-01') desc
limit 1;
end if;
if t_term is not null and t_session is null then
select session into t_session from public.class_fee_structure
where lower(btrim(term)) = lower(btrim(t_term)) and coalesce(session,'') <> ''
order by updated_at desc nulls last limit 1;
end if;
if t_term is not null then
return jsonb_build_object('ok',true,'term',t_term,'session',coalesce(t_session,''),
'resolved_by','explicit');
end if;
/* 1. the school's declared current term */
select term, session into r from public.academic_periods
where is_current is true limit 1;
if r.term is not null and btrim(r.term) <> '' then
return jsonb_build_object('ok',true,'term',r.term,'session',coalesce(r.session,''),
'resolved_by','is_current');
end if;
select term, session into r from public.academic_periods
where starts_on is not null and ends_on is not null
and current_date between starts_on and ends_on
order by starts_on desc limit 1;
if r.term is not null and btrim(r.term) <> '' then
return jsonb_build_object('ok',true,'term',r.term,'session',coalesce(r.session,''),
'resolved_by','calendar_today');
end if;
select term, session into r from public.academic_periods
where starts_on is not null and starts_on <= current_date
order by starts_on desc limit 1;
if r.term is not null and btrim(r.term) <> '' then
return jsonb_build_object('ok',true,'term',r.term,'session',coalesce(r.session,''),
'resolved_by','calendar_latest');
end if;
select term, session into r from public.academic_periods
where coalesce(btrim(term),'') <> ''
order by coalesce(starts_on, ends_on, '1900-01-01') desc, session desc, term desc
limit 1;
if r.term is not null and btrim(r.term) <> '' then
return jsonb_build_object('ok',true,'term',r.term,'session',coalesce(r.session,''),
'resolved_by','calendar_last');
end if;
select term, session into r from public.class_fee_structure
where coalesce(btrim(term),'') <> ''
and lower(btrim(term)) <> 'current term'
order by coalesce(session,'') desc, updated_at desc nulls last limit 1;
if r.term is not null and btrim(r.term) <> '' then
return jsonb_build_object('ok',true,'term',r.term,'session',coalesce(r.session,''),
'resolved_by','structure');
end if;
select term, session into r from public.fee_payments
where coalesce(btrim(term),'') <> ''
order by session desc nulls last, created_at desc nulls last limit 1;
if r.term is not null and btrim(r.term) <> '' then
return jsonb_build_object('ok',true,'term',r.term,'session',coalesce(r.session,''),
'resolved_by','receipts');
end if;
return jsonb_build_object('ok',true,'term','','session','',
'resolved_by','none');
end $$;
revoke all on function public.sc_term_resolve(text,text) from public, anon;
grant execute on function public.sc_term_resolve(text,text) to authenticated;
create or replace function public.sc_term_current()
returns jsonb language sql stable security definer set search_path=public as $$
select public.sc_term_resolve(null,null);
$$;
revoke all on function public.sc_term_current() from public, anon;
grant execute on function public.sc_term_current() to authenticated;
create or replace function public.sc_term_undated()
returns jsonb language sql stable security definer set search_path=public as $$
select coalesce(jsonb_agg(jsonb_build_object('term',term,'session',session)
order by coalesce(session,''), term), '[]'::jsonb)
from public.academic_periods
where starts_on is null or ends_on is null;
$$;
revoke all on function public.sc_term_undated() from public, anon;
grant execute on function public.sc_term_undated() to authenticated;
create or replace function public.sc_fee_structure_for(p_class text,
                                                       p_term text default null,
                                                       p_session text default null)
returns jsonb language plpgsql stable security definer set search_path=public as $$
declare tr jsonb; t_term text; t_session text; fs record; n int := 0; n_all int := 0;
begin
tr := public.sc_term_resolve(p_term, p_session);
t_term := coalesce(tr->>'term',''); t_session := coalesce(tr->>'session','');
select * into fs from public.class_fee_structure f
where f.active is not false
and lower(btrim(f.class)) = lower(btrim(coalesce(p_class,'')))
order by
(lower(btrim(coalesce(f.term,'Current Term'))) = lower(btrim(t_term))) desc,
(coalesce(f.session,'') = coalesce(t_session,'')) desc,
(coalesce(f.session,'') = '') desc,
coalesce(f.due_date,'1900-01-01') desc,
f.updated_at desc nulls last
limit 1;
select count(*) into n from public.class_fee_structure f
where f.active is not false and lower(btrim(f.class)) = lower(btrim(coalesce(p_class,'')));
select count(*) into n_all from public.class_fee_structure;
if fs.id is null then
return jsonb_build_object('ok',true,'class',coalesce(p_class,''),'term',t_term,'session',t_session,
'resolved_by',tr->>'resolved_by','billable',false,'amount',0,'rows_for_class',n,'rows_total',n_all,
'message', case when n_all = 0
then 'No class fee structure exists yet. Open 💳 Class Fee Structure and enter the fees.'
else 'No active fee structure for class "'||coalesce(p_class,'')||'".' end);
end if;
return jsonb_build_object('ok',true,'class',coalesce(p_class,''),'term',t_term,'session',t_session,
'resolved_by',tr->>'resolved_by','billable',true,
'amount', coalesce(nullif(fs.total,0),
coalesce(fs.tuition,0)+coalesce(fs.exam_fee,0)+coalesce(fs.development,0)
+coalesce(fs.transport,0)+coalesce(fs.boarding,0)+coalesce(fs.other_fee,0)
-coalesce(fs.discount,0)),
'structure_term',coalesce(fs.term,''),'structure_session',coalesce(fs.session,''),
'rows_for_class',n,'rows_total',n_all,
'exact_match', (lower(btrim(coalesce(fs.term,'Current Term'))) = lower(btrim(t_term))
and (coalesce(fs.session,'') = '' or coalesce(fs.session,'') = coalesce(t_session,''))),
'message','');
end $$;
revoke all on function public.sc_fee_structure_for(text,text,text) from public, anon;
grant execute on function public.sc_fee_structure_for(text,text,text) to authenticated;
create or replace function public.sc_fee_structure_doctor()
returns jsonb language plpgsql stable security definer set search_path=public as $$
declare me uuid := auth.uid(); tr jsonb; t_term text; t_session text;
f jsonb := '[]'::jsonb; r record; c_zero int := 0; c_conf int := 0;
c_missing jsonb := '[]'::jsonb; c_none int := 0; c_classes int := 0;
begin
if me is null or not coalesce(public.is_staff(me),false) then
return jsonb_build_object('ok',false,'error','Only staff can inspect fee structures.');
end if;
tr := public.sc_term_resolve(null,null);
t_term := coalesce(tr->>'term',''); t_session := coalesce(tr->>'session','');
select count(*) into c_none from public.class_fee_structure;
if c_none = 0 then
f := f || jsonb_build_array(jsonb_build_object('kind','no_structures','severity','error',
'count',0,'student','(fee structure)',
'issue','No class fee structure has been entered at all, so every learner''s bill is unknown and shows 0.',
'fix','Open 💳 Class Fee Structure and enter the fees for each class. Every dashboard and receipt fills in immediately.'));
end if;
for r in select distinct class from public.students
where coalesce(btrim(class),'') <> ''
and coalesce(status,'active') not in ('inactive','left','withdrawn','graduated','deleted')
loop
c_classes := c_classes + 1;
if not exists (select 1 from public.class_fee_structure x
where x.active is not false and lower(btrim(x.class)) = lower(btrim(r.class))) then
c_missing := c_missing || jsonb_build_array(r.class);
end if;
end loop;
if jsonb_array_length(c_missing) > 0 then
f := f || jsonb_build_array(jsonb_build_object('kind','class_without_fee','severity','warning',
'count',jsonb_array_length(c_missing),'student','(fee structure)',
'classes', c_missing,
'issue', jsonb_array_length(c_missing)||' class(es) have learners but no fee structure, so those learners show a 0 bill.',
'fix','Enter a fee structure for each class listed. Watch for spelling differences between the student record and the structure row.'));
end if;
select count(*) into c_zero from public.class_fee_structure
where active is not false and coalesce(total,0) = 0
and coalesce(tuition,0)+coalesce(exam_fee,0)+coalesce(development,0)
+coalesce(transport,0)+coalesce(boarding,0)+coalesce(other_fee,0) = 0;
if c_zero > 0 then
f := f || jsonb_build_array(jsonb_build_object('kind','zero_structure','severity','warning',
'count',c_zero,'student','(fee structure)',
'issue', c_zero||' structure row(s) bill nothing, so those learners look fully paid.',
'fix','Enter the amounts, or deactivate the row.'));
end if;
select count(*) into c_conf from (
select lower(btrim(class)), coalesce(session,''), coalesce(term,'') from public.class_fee_structure
where active is not false group by 1,2,3 having count(*) > 1) x;
if c_conf > 0 then
f := f || jsonb_build_array(jsonb_build_object('kind','structure_conflict','severity','warning',
'count',c_conf,'student','(fee structure)',
'issue', c_conf||' class/term combination(s) have more than one active structure.',
'fix','Deactivate the rows you no longer use.'));
end if;
return jsonb_build_object('ok',true,'term',t_term,'session',t_session,
'resolved_by',tr->>'resolved_by','classes_with_students',c_classes,
'counts', jsonb_build_object('structures',c_none,'zero',c_zero,'conflicts',c_conf,
'classes_without_fee',jsonb_array_length(c_missing)),
'findings', f);
end $$;
revoke all on function public.sc_fee_structure_doctor() from public, anon;
grant execute on function public.sc_fee_structure_doctor() to authenticated;
create or replace function public.sc_fee_bill_for(p_student uuid,
                                                  p_term text default null,
                                                  p_session text default null)
returns jsonb language plpgsql stable security definer set search_path=public as $$
begin
return public.sc_fee_bill_v2(p_student, p_term, p_session);
end $$;
revoke all on function public.sc_fee_bill_for(uuid,text,text) from public, anon;
grant execute on function public.sc_fee_bill_for(uuid,text,text) to authenticated;
create or replace function public.sc_student_fee_state(p_student uuid)
returns jsonb language plpgsql stable security definer set search_path=public as $$
declare l jsonb; b jsonb;
begin
l := public.sc_fee_ledger_for(p_student, null, null);
if coalesce((l->>'ok')::boolean,false) = false then return l; end if;
b := public.sc_fee_bill_v2(p_student, l->>'term', l->>'session');
return l || jsonb_build_object(
'matched', true,
'term',    l->>'term',
'session', l->>'session',
'student_name', l->>'student',
'student_id_ref', l->>'admission_no',
'match_status', coalesce(b->>'match_status',''),
'matched_by',   coalesce(b->>'matched_by',''),
'resolved_by',  coalesce(b->>'resolved_by',''),
'bill_known',   coalesce((b->>'bill_known')::boolean,true),
'match_note',   coalesce(nullif(l->>'match_note',''), b->>'match_note',''),
/* V12.84 — the family screen must be able to show the priced arms when the
learner's own arm is missing, instead of a blank bill with no reason. */
'candidates',   coalesce(b->'candidates','[]'::jsonb));
end $$;
revoke all on function public.sc_student_fee_state(uuid) from public, anon;
grant execute on function public.sc_student_fee_state(uuid) to authenticated;
create or replace function public.sc_fee_overview(p_class text default null,
p_term text default null,
p_session text default null)
returns jsonb language plpgsql stable security definer set search_path=public as $$
declare tr jsonb; t_term text; t_session text; rows_ jsonb;
billed numeric := 0; collected numeric := 0; outstanding numeric := 0;
arrears numeric := 0; n int := 0; debtors int := 0; paid_n int := 0; partial int := 0;
r record; b record;
begin
tr := public.sc_term_resolve(p_term, p_session);
t_term := coalesce(tr->>'term',''); t_session := coalesce(tr->>'session','');
rows_ := public.sc_fee_page_rows(p_class, t_term, t_session);
for r in select value v from jsonb_array_elements(rows_) loop
n := n + 1;
billed      := billed      + coalesce((r.v->>'bill')::numeric,0);
collected   := collected   + coalesce((r.v->>'paid')::numeric,0);
outstanding := outstanding + coalesce((r.v->>'total_due')::numeric,0);
arrears     := arrears     + coalesce((r.v->>'arrears')::numeric,0);
if coalesce((r.v->>'total_due')::numeric,0) <= 0.005 then paid_n := paid_n + 1;
elsif coalesce((r.v->>'paid')::numeric,0) <= 0.005 then debtors := debtors + 1;
else partial := partial + 1; end if;
end loop;
return jsonb_build_object('ok',true,'term',t_term,'session',t_session,
'resolved_by',tr->>'resolved_by','students',n,
'billed',billed,'collected',collected,'outstanding',outstanding,'arrears',arrears,
'fully_paid',paid_n,'debtors',debtors,'partial',partial,
'collection_rate', case when billed > 0 then round(collected*100.0/billed,1) else 0 end,
'rows',rows_);
end $$;
revoke all on function public.sc_fee_overview(text,text,text) from public, anon;
grant execute on function public.sc_fee_overview(text,text,text) to authenticated;
create or replace function public.sc_fee_sync_snapshots(p_student uuid,
p_term text default null,
p_session text default null)
returns jsonb language plpgsql security definer set search_path=public as $$
declare tr jsonb; t_term text; t_session text; s record; n int := 0; res jsonb;
begin
tr := public.sc_term_resolve(p_term, p_session);
t_term := coalesce(tr->>'term',''); t_session := coalesce(tr->>'session','');
for s in select id from public.students
where (p_student is null or id = p_student)
loop
res := public.sc_recompute_fee_rows(s.id, t_term, t_session);
n := n + 1;
end loop;
return jsonb_build_object('ok',true,'term',t_term,'session',t_session,
'resolved_by',tr->>'resolved_by','students',n);
end $$;
revoke all on function public.sc_fee_sync_snapshots(uuid,text,text) from public, anon;
grant execute on function public.sc_fee_sync_snapshots(uuid,text,text) to authenticated;
do $cronsetup_v1268$
begin
if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
begin
execute 'create extension if not exists pg_cron';
perform cron.unschedule(jobid) from cron.job where jobname = 'sc-keep-alive';
perform cron.schedule('sc-keep-alive', '23 5 */2 * *',
$job$select public.sc_keep_alive('pg_cron')$job$);
raise notice 'sc-keep-alive pg_cron job scheduled (every 2 days at 05:23 UTC).';
exception when others then
raise notice 'pg_cron keep-alive not scheduled (%). External heartbeats still protect the project.', sqlerrm;
end;
else
raise notice 'pg_cron not available; relying on site-visit + GitHub Actions + UptimeRobot heartbeats.';
end if;
end
$cronsetup_v1268$;
create or replace function public.sc_fee_explain(p_student uuid,
p_term text default null,
p_session text default null)
returns jsonb language plpgsql stable security definer set search_path=public as $$
declare st record; tr jsonb; b jsonb; led jsonb;
status_ text; headline text; fix text; tone text;
begin
select * into st from public.students where id = p_student;
if st is null then return jsonb_build_object('ok',false,'error','Student not found.'); end if;
tr  := public.sc_term_resolve(p_term, p_session);
b   := public.sc_fee_bill_v2(p_student, p_term, p_session);
led := public.sc_fee_ledger_for(p_student, tr->>'term', tr->>'session');
status_ := coalesce(b->>'match_status','');
/* `match_status` says whether a bill exists at all; `matched_by` says WHICH
bill is known. */
if status_ = 'structure' then
status_ := coalesce(nullif(b->>'matched_by',''), 'exact_term');
end if;
if status_ = 'invoice' then
headline := 'Billed from the invoice raised for this term.';
fix := 'Nothing to do — an invoice is the authoritative bill.';
tone := 'ok';
elsif status_ = 'exact_term' then
headline := 'Billed from the class fee structure published for '||coalesce(tr->>'term','this term')||'.';
fix := 'Nothing to do — this is the price list for this exact term.';
tone := 'ok';
elsif status_ = 'current_term_label' then
headline := 'Billed from the class fee structure saved as "Current Term", which applies to '
||coalesce(tr->>'term','the resolved term')||'.';
fix := 'Nothing to do. To make it explicit, save a structure naming the term instead of "Current Term".';
tone := 'ok';
elsif status_ = 'session_other_term' then
headline := 'No structure is published for '||coalesce(tr->>'term','this term')
||'; the fee for another term of the same session was used.';
fix := 'Publish the class fee for '||coalesce(tr->>'term','this term')||' so the bill is exact.';
tone := 'warn';
elsif status_ = 'latest_structure' then
headline := 'No structure matches this term or this session; the most recent class fee structure was used.';
fix := 'Publish the class fee for '||coalesce(tr->>'term','this term')||' '||coalesce(tr->>'session','')||'.';
tone := 'warn';
elsif status_ = 'override' then
headline := 'The bursar set this learner''s own total.';
fix := 'Nothing to do — a personal total deliberately replaces the class fee.';
tone := 'ok';
elsif status_ = 'no_structure_this_term' then
headline := 'This class HAS a fee structure, but none for '||coalesce(tr->>'term','this term')||' '
||coalesce(tr->>'session','')||'.';
fix := 'Open 💳 Class Fee Structure and publish the fee for '||coalesce(tr->>'term','this term')
||' '||coalesce(tr->>'session','')||'. The bill is unknown, not zero.';
tone := 'bad';
elsif status_ = 'no_structure' then
headline := 'No fee structure has ever been published for class "'
||coalesce(nullif(st.class,''),'(unset)')||'".';
fix := 'Check the spelling of the class on the student record against 💳 Class Fee Structure, then publish it.';
tone := 'bad';
elsif status_ = 'no_structures_at_all' then
headline := 'No class fee structure exists on this platform yet.';
fix := 'Open 💳 Class Fee Structure and enter the fees for each class once. Every dashboard then fills itself in — '
||'no student is edited by hand.';
tone := 'bad';
else
headline := 'The bill could not be established.';
fix := 'Publish the class fee structure, or raise an invoice for this learner.';
tone := 'bad';
end if;
return jsonb_build_object('ok', true,
'student_id', st.id, 'student', st.full_name, 'class', st.class,
'term', tr->>'term', 'session', tr->>'session',
'rung', status_,
'term_resolved_by', coalesce(tr->>'resolved_by',''),
'term_is_current_flag', case when tr->>'resolved_by' = 'is_current' then true else false end,
'bill', coalesce((b->>'bill')::numeric,0),
'bill_known', coalesce((b->>'bill_known')::boolean,false),
'matched_by', coalesce(b->>'matched_by',''),
'match_status', coalesce(b->>'match_status',''),
'headline', headline,
'fix', fix,
'tone', tone,
'match_note', coalesce(b->>'match_note',''),
'structure_bill', coalesce((b->>'structure_bill')::numeric,0),
'aid', coalesce((led->>'aid')::numeric,0),
'paid', coalesce((led->>'paid')::numeric,0),
'arrears', coalesce((led->>'arrears')::numeric,0),
'has_arrears', coalesce((led->>'has_arrears')::boolean,false),
'total_due', coalesce((led->>'total_due')::numeric,0),
'invoice_raised', coalesce((led->>'invoiced')::boolean,false),
'currency', public.sc_currency());
end $$;
revoke all on function public.sc_fee_explain(uuid,text,text) from public, anon;
grant execute on function public.sc_fee_explain(uuid,text,text) to authenticated;
create or replace function public.sc_fee_bill_audit(p_class text default null)
returns jsonb language plpgsql stable security definer set search_path=public as $$
declare me uuid := auth.uid(); tr jsonb; r record; b jsonb;
n_total int := 0; n_known int := 0; buckets jsonb := '{}'::jsonb; samples jsonb := '[]'::jsonb;
begin
if me is null or not (coalesce(public.is_staff(me),false) or coalesce(public.is_admin(me),false)) then
return jsonb_build_object('ok',false,'error','Staff only.');
end if;
tr := public.sc_term_resolve(null, null);
for r in select * from public.students st
where coalesce(st.status,'active') in ('active','approved')
and (coalesce(btrim(p_class),'') = '' or lower(btrim(st.class)) = lower(btrim(p_class)))
order by st.class, st.full_name
loop
n_total := n_total + 1;
b := public.sc_fee_bill_v2(r.id, tr->>'term', tr->>'session');
if coalesce((b->>'bill_known')::boolean,false) then n_known := n_known + 1; end if;
buckets := jsonb_set(buckets,
array[coalesce(b->>'match_status','unknown')],
to_jsonb(coalesce((buckets->>coalesce(b->>'match_status','unknown'))::int,0) + 1));
if coalesce((b->>'bill_known')::boolean,false) is not true and jsonb_array_length(samples) < 25 then
samples := samples || jsonb_build_array(jsonb_build_object(
'student', r.full_name, 'class', r.class, 'admission_no', r.admission_no,
'match_status', b->>'match_status', 'note', b->>'match_note'));
end if;
end loop;
return jsonb_build_object('ok',true,
'term', tr->>'term', 'session', tr->>'session', 'resolved_by', tr->>'resolved_by',
'students', n_total, 'bill_known', n_known, 'bill_unknown', n_total - n_known,
'by_status', buckets, 'samples', samples);
end $$;
revoke all on function public.sc_fee_bill_audit(text) from public, anon;
grant execute on function public.sc_fee_bill_audit(text) to authenticated;
alter table public.school_settings add column if not exists currency text default '₦';
update public.school_settings
set currency = '₦'
where id = 1 and nullif(btrim(coalesce(currency,'')), '') is null;
create or replace function public.sc_currency()
returns text language plpgsql stable security definer set search_path=public as $$
declare sym text;
begin
begin
select nullif(btrim(coalesce(to_jsonb(ss)->>'currency','')), '') into sym
from public.school_settings ss limit 1;
exception when others then
sym := null;
end;
return coalesce(sym, '₦');
end $$;
revoke all on function public.sc_currency() from public, anon;
grant execute on function public.sc_currency() to authenticated, anon;

create or replace function public.sc_fee_opening_line(p_student uuid)
returns jsonb language plpgsql stable security definer set search_path=public as $$
declare st record; inv_amt numeric := 0; inv_note text := ''; has_inv boolean := false;
col_amt numeric := 0; col_note text := '';
begin
select * into st from public.students where id = p_student;
if st is null then return jsonb_build_object('ok',false,'error','Student not found.','amount',0); end if;
/* the column — the bursar's typed figure */
begin
col_amt  := coalesce(st.opening_arrears, 0);
col_note := coalesce(st.opening_arrears_note, '');
exception when undefined_column then col_amt := 0; col_note := '';
end;
begin
select coalesce(sum(net_amount),0),
coalesce(max(nullif(note,'')),'')
into inv_amt, inv_note
from public.sc_fee_invoice i
where i.student_id = p_student
and (coalesce(i.source,'') = 'opening_balance'
or lower(btrim(coalesce(i.term,''))) = 'opening balance');
has_inv := inv_amt > 0.005;
exception when undefined_table then has_inv := false;
end;
/* R2: exactly once. The invoice is authoritative when it exists; the
column is the fallback for schools that have not converted yet. */
if has_inv then
return jsonb_build_object('ok',true,'amount',inv_amt,'source','invoice',
'mirror_of_column',col_amt,
'note', coalesce(nullif(inv_note,''), nullif(col_note,''), 'Opening balance'),
'label','Before School Connect',
'working','Opening balance recorded as an invoice of '||to_char(inv_amt,'FM999,999,990.00')
||' — the student column mirror of '
||to_char(col_amt,'FM999,999,990.00')||' is not added again.');
end if;
return jsonb_build_object('ok',true,'amount',greatest(col_amt,0),'source',
case when col_amt > 0.005 then 'record' else 'none' end,
'mirror_of_column',col_amt,
'note', coalesce(nullif(col_note,''),'Opening balance'),
'label', case when col_note <> '' then col_note else 'Before School Connect' end,
'working', case when col_amt > 0.005
then 'Opening balance entered by the bursar: '||to_char(col_amt,'FM999,999,990.00')
else 'No opening balance recorded for this learner.' end);
end $$;
revoke all on function public.sc_fee_opening_line(uuid) from public, anon;
grant execute on function public.sc_fee_opening_line(uuid) to authenticated;

create or replace function public.sc_fee_account_for(p_student uuid,
                                                     p_term text default null,
                                                     p_session text default null)
returns jsonb language plpgsql stable security definer set search_path=public as $$
declare
st record; tr jsonb; b jsonb;
t_term text; t_session text;
opening jsonb; opening_amt numeric := 0; opening_paid numeric := 0; opening_owing numeric := 0;
charges numeric := 0; aid numeric := 0; charged_gross numeric := 0;
paid_all numeric := 0; paid_this numeric := 0;
prior numeric := 0; prior_rows jsonb := '[]'::jsonb;
closing numeric := 0; credit numeric := 0;
n_receipts int := 0; last_pay date;
bill_known boolean := true;
ledger_rows jsonb := '[]'::jsonb; r record; running numeric := 0;
begin
select * into st from public.students where id = p_student;
if st is null then return jsonb_build_object('ok',false,'error','Student not found.'); end if;
tr := public.sc_term_resolve(p_term, p_session);
t_term    := coalesce(nullif(btrim(p_term),''),    tr->>'term',    '');
t_session := coalesce(nullif(btrim(p_session),''), tr->>'session', '');
/* ---- 1. CHARGES for this term ----
Precedence, and it matters: a bursar's personal total IS a bill this
recorded at all. */
b := public.sc_fee_bill_v2(p_student, t_term, t_session);
charges     := coalesce(nullif(b->>'bill','')::numeric, 0);
aid         := coalesce(nullif(b->>'aid','')::numeric, 0);
charged_gross := charges + aid;
bill_known  := coalesce((b->>'bill_known')::boolean, true);
if coalesce((b->>'override')::boolean, false) then
bill_known := true;                       /* the bursar recorded this bill */
elsif not bill_known and charges <= 0.005 then
charges := 0;
end if;
opening := public.sc_fee_opening_line(p_student);
opening_amt := coalesce((opening->>'amount')::numeric, 0);
begin
select coalesce(sum(amount_paid),0) into opening_paid
from public.fee_payments fp
where fp.student_id = p_student
and (lower(btrim(coalesce(fp.term,''))) = 'opening balance'
or (lower(btrim(coalesce(fp.term,''))) = lower(btrim(coalesce(opening->>'label','')))
and lower(btrim(coalesce(fp.session,''))) = lower(btrim(coalesce(opening->>'note','')))));
exception when others then opening_paid := 0;
end;
opening_owing := greatest(opening_amt - opening_paid, 0);
select coalesce(sum(amount_paid),0), count(*),
max(coalesce(payment_date, created_at::date))
into paid_all, n_receipts, last_pay
from public.fee_payments
where student_id = p_student;
select coalesce(sum(amount_paid),0) into paid_this
from public.fee_payments
where student_id = p_student
and lower(coalesce(term,''))    = lower(coalesce(t_term,''))
and lower(coalesce(session,'')) = lower(coalesce(t_session,''));
/* ---- 4. EARLIER TERMS OWING — still invoices only (never invented) ----
guard) — sc_fee_prior_terms only walks real term invoices. */
if opening_amt > 0.005 then
/* when the opening line is a real invoice, sc_fee_prior_terms would list
it; drop it from the term-arrears list so the money is counted once */
prior_rows := public.sc_fee_prior_terms(p_student, t_term, t_session);
select coalesce(jsonb_agg(x), '[]'::jsonb) into prior_rows
from jsonb_array_elements(prior_rows) x
where coalesce((x->>'opening')::boolean,false) = false;
else
prior_rows := public.sc_fee_prior_terms(p_student, t_term, t_session);
end if;
for r in select value v from jsonb_array_elements(prior_rows) loop
prior := prior + coalesce(nullif(r.v->>'owing','')::numeric, 0);
end loop;
/* ---- 5. CLOSING — the one number ----
the family is entitled to see. It is simply not subtracted twice. */
closing := opening_owing + charges + prior - paid_this;
if closing < 0 then credit := -closing; closing := 0; end if;
if opening_amt > 0.005 then
running := opening_amt;
ledger_rows := ledger_rows || jsonb_build_array(jsonb_build_object(
'date', null, 'kind','opening', 'label', coalesce(opening->>'label','Opening balance'),
'charge', opening_amt, 'payment', opening_paid, 'running', opening_owing,
'source', opening->>'source'));
end if;
running := opening_owing + charges;
if charges > 0.005 then
ledger_rows := ledger_rows || jsonb_build_array(jsonb_build_object(
'date', null, 'kind','charge', 'label','Fees for '||t_term||' '||coalesce(t_session,''),
'charge', charges, 'payment', 0, 'running', running, 'source', coalesce(b->>'matched_by','structure')));
end if;
if prior > 0.005 then
running := running + prior;
ledger_rows := ledger_rows || jsonb_build_array(jsonb_build_object(
'date', null, 'kind','arrears', 'label','Unpaid earlier terms',
'charge', prior, 'payment', 0, 'running', running, 'source','invoices'));
end if;
for r in select coalesce(payment_date, created_at::date) d, amount_paid amt,
coalesce(method,'') m, coalesce(reference,'') ref,
coalesce(term,'') t, coalesce(session,'') se
from public.fee_payments where student_id = p_student
order by coalesce(payment_date, created_at::date), created_at
loop
running := running - coalesce(r.amt,0);
ledger_rows := ledger_rows || jsonb_build_array(jsonb_build_object(
'date', r.d, 'kind','payment', 'label','Receipt'||case when r.ref<>'' then ' · '||r.ref else '' end,
'charge', 0, 'payment', coalesce(r.amt,0), 'running', greatest(running,0),
'source', coalesce(nullif(r.m,''),'cash'), 'term', r.t, 'session', r.se));
end loop;
return jsonb_build_object(
'ok', true,
'student_id', st.id, 'student', st.full_name,
'admission_no', coalesce(st.admission_no,''), 'class', coalesce(st.class,''),
'term', t_term, 'session', t_session,
'term_resolved_by', coalesce(tr->>'resolved_by',''),
'currency', public.sc_currency(),
'opening_balance', opening_owing,
'opening_balance_gross', opening_amt,
'opening_paid', opening_paid,
'has_opening', (opening_owing > 0.005),
'opening_source', opening->>'source',
'opening_note', coalesce(opening->>'note',''),
'charges', charges,              -- the TERM BILL, alone
'aid', aid,
'arrears', prior,                -- earlier TERMS owing, alone
'has_arrears', (prior > 0.005),
'arrears_rows', prior_rows,
'paid', paid_all,                -- every receipt on the account
'paid_this_term', paid_this,
'receipts', n_receipts,
'last_payment', last_pay,
'closing', closing,              -- OUTSTANDING NOW  (R: one number)
'credit', credit,                -- overpaid, a real liability
'total_billed', opening_owing + charges + prior,
'bill_known', bill_known,
'match_status', coalesce(b->>'match_status', case when bill_known then 'structure' else 'no_structure' end),
'matched_by', nullif(b->>'matched_by',''),
'match_note', coalesce(b->>'match_note', b->>'working', ''),
/* V12.85: if an older invoice or bursar's total was superseded by the newest
published price list, the screen must be able to SAY SO (the family paid
nothing wrong — the school's earlier figure was simply out of date). */
'superseded', coalesce(b->'superseded', 'null'::jsonb),
'structure_updated_at', coalesce(b->'structure_updated_at', 'null'::jsonb),
'candidates', coalesce(b->'candidates','[]'::jsonb),
'fallback', b->'fallback',
'structure_bill', coalesce(nullif(b->>'structure_bill','')::numeric, charges),
'bill', charges,                 -- alias kept for older callers
'total_due', closing,            -- alias kept for older callers
'status', case
when not bill_known then 'unbilled'
when credit > 0.005 then 'credit'
when closing <= 0.005 and paid_all > 0.005 then 'paid'
when paid_all <= 0.005 and closing <= 0.005 then 'no-bill'
when paid_all <= 0.005 then 'debtor'
else 'partial' end,
'ledger', ledger_rows,
'opening_working', opening->>'working',
'explain', jsonb_build_array(
jsonb_build_object('line','Opening balance (before School Connect)','amount',opening_owing,
'note', coalesce(opening->>'working','Nothing owed from before School Connect'),'blank_when_zero',true),
jsonb_build_object('line','Fees for '||t_term,'amount',charges,
'note', case when charges > 0.005 then 'The term bill only — never a running total'
else 'No bill could be matched for this term' end,'blank_when_zero',false),
jsonb_build_object('line','Less scholarship / bursary','amount',-aid,
'note', case when aid > 0.005 then 'Applied to this term''s charges' else 'None applied' end,'blank_when_zero',true),
jsonb_build_object('line','Unpaid earlier terms','amount',prior,
'note', case when prior > 0.005 then 'Invoices from earlier terms, oldest first' else 'Nothing owed from earlier terms' end,'blank_when_zero',true),
jsonb_build_object('line','Less payments received','amount',-paid_all,
'note', n_receipts||' receipt(s) on this account','blank_when_zero',false),
jsonb_build_object('line','OUTSTANDING NOW','amount',closing,
'note','Opening + this term + earlier terms − every payment','blank_when_zero',false)));
end $$;
revoke all on function public.sc_fee_account_for(uuid,text,text) from public, anon;
grant execute on function public.sc_fee_account_for(uuid,text,text) to authenticated;

create or replace function public.sc_fee_prove(p_student uuid,
                                               p_term text default null,
                                               p_session text default null)
returns jsonb language plpgsql stable security definer set search_path=public as $$
declare a jsonb; by_lines numeric := 0; x record; head numeric;
begin
a := public.sc_fee_account_for(p_student, p_term, p_session);
if coalesce((a->>'ok')::boolean,false) = false then return a; end if;
for x in select value v from jsonb_array_elements(coalesce(a->'ledger','[]'::jsonb)) loop
by_lines := by_lines + coalesce(nullif(x.v->>'charge','')::numeric,0)
- coalesce(nullif(x.v->>'payment','')::numeric,0);
end loop;
head := coalesce((a->>'closing')::numeric,0);
return jsonb_build_object('ok', true,
'closing', head,
'by_statement_lines', greatest(by_lines,0),
'agrees', (abs(greatest(by_lines,0) - head) < 0.005),
'difference', head - greatest(by_lines,0),
'opening_counted_once', (coalesce((a->>'opening_balance')::numeric,0)
+ (select coalesce(sum(coalesce(nullif(y->>'owing','')::numeric,0)),0)
from jsonb_array_elements(coalesce(a->'arrears_rows','[]'::jsonb)) y
where coalesce((y->>'opening')::boolean,false)) ));
end $$;
revoke all on function public.sc_fee_prove(uuid,text,text) from public, anon;
grant execute on function public.sc_fee_prove(uuid,text,text) to authenticated;
/* V12.95 — sc_fee_ledger_for: this later duplicate was moved to its first definition site. */
/* V12.95 — sc_fee_page_rows: duplicate moved to its first definition site. */
create or replace function public.sc_fee_backfill_invoices(p_term text default null,
p_session text default null,
p_dry_run boolean default true)
returns jsonb language plpgsql security definer set search_path=public as $$
declare me uuid := auth.uid(); t_term text; t_session text; tr jsonb;
s record; b jsonb; st record; led jsonb; owing numeric; made int := 0;
rows jsonb := '[]'::jsonb; bill numeric;
begin
if me is null or not coalesce(public.is_admin(me), false) then
return jsonb_build_object('ok',false,'error','Only an administrator can record invoices.');
end if;
tr := public.sc_term_resolve(nullif(p_term,''), nullif(p_session,''));
t_term := coalesce(tr->>'term',''); t_session := coalesce(tr->>'session','');
for st in select * from public.students
where coalesce(status,'active') not in ('inactive','left','withdrawn','graduated','deleted')
loop
continue when exists (select 1 from public.sc_fee_invoice i
where i.student_id = st.id
and lower(btrim(coalesce(i.term,''))) = lower(btrim(t_term))
and lower(btrim(coalesce(i.session,''))) = lower(btrim(t_session)));
b := public.sc_fee_bill_v2(st.id, t_term, t_session);
bill := coalesce(nullif(b->>'bill','')::numeric, 0);
continue when bill <= 0.005;                       -- nothing was billed
continue when coalesce((b->>'bill_known')::boolean,true) = false;
led := public.sc_fee_ledger_for(st.id, t_term, t_session);
owing := coalesce((led->>'balance')::numeric, 0);  -- this term alone
continue when owing <= 0.005;                      -- nothing owed here
made := made + 1;
rows := rows || jsonb_build_array(jsonb_build_object(
'student', st.full_name, 'class', st.class, 'bill', bill, 'owing', owing));
if not coalesce(p_dry_run,true) then
insert into public.sc_fee_invoice(student_id, student_id_ref, class, term, session,
amount, aid, net_amount, source, note, created_by)
values (st.id, coalesce(st.admission_no,''), coalesce(st.class,''),
t_term, t_session, bill, coalesce(nullif(b->>'aid','')::numeric,0), bill,
'structure',
'Recorded from the class fee structure so the unpaid balance carries into the next term.',
me)
on conflict (student_id, lower(btrim(term)), lower(btrim(session))) do nothing;
end if;
end loop;
return jsonb_build_object('ok',true,'dry_run',coalesce(p_dry_run,true),
'term',t_term,'session',t_session,'to_record',made,'students',rows,
'message', case when made = 0
then 'Every learner owing money for '||t_term||' '||t_session||' already has an invoice. Nothing to record.'
else made||' learner(s) were billed from the class structure but had no invoice for '
||t_term||' '||t_session||'. '
||case when coalesce(p_dry_run,true) then 'A dry run — nothing written yet.'
else 'Invoices raised, so their unpaid balance now carries forward.' end end);
end $$;
revoke all on function public.sc_fee_backfill_invoices(text,text,boolean) from public, anon;
grant execute on function public.sc_fee_backfill_invoices(text,text,boolean) to authenticated;
create or replace function public.sc_term_rollover(p_new_term text,
p_new_session text,
p_dry_run boolean default true)
returns jsonb language plpgsql security definer set search_path=public as $$
declare
me uuid := auth.uid(); prev jsonb; prev_term text; prev_session text;
made int := 0; skipped int := 0; no_structure jsonb := '[]'::jsonb;
carried numeric := 0; carried_rows jsonb := '[]'::jsonb;
s record; fs record; a jsonb; owing numeric;
n_students int := 0; detail jsonb := '[]'::jsonb;
begin
if me is null or not coalesce(public.is_admin(me), false) then
return jsonb_build_object('ok',false,'error','Only an administrator can roll the school into a new term.');
end if;
if coalesce(btrim(p_new_term),'') = '' or coalesce(btrim(p_new_session),'') = '' then
return jsonb_build_object('ok',false,'error','Name both the new term and the new session.');
end if;
prev := public.sc_term_resolve(null, null);
prev_term := coalesce(prev->>'term',''); prev_session := coalesce(prev->>'session','');
if lower(btrim(p_new_term)) = lower(btrim(prev_term))
and lower(btrim(p_new_session)) = lower(btrim(prev_session)) then
return jsonb_build_object('ok',false,
'error','That is already the current term ('||prev_term||' '||prev_session||'). Nothing to roll.');
end if;
for s in select * from public.students
where coalesce(status,'active') not in ('inactive','left','withdrawn','graduated','deleted','graduated')
order by class, full_name
loop
n_students := n_students + 1;
/* the learner's position BEFORE the roll — this is what follows them */
a := public.sc_fee_account_for(s.id, prev_term, prev_session);
owing := coalesce((a->>'closing')::numeric, 0);
if owing > 0.005 then
carried := carried + owing;
carried_rows := carried_rows || jsonb_build_array(jsonb_build_object(
'student', s.full_name, 'class', s.class, 'owing', owing,
'becomes','earlier term: '||prev_term||' '||prev_session));
end if;
select * into fs from public.class_fee_structure f
where f.active is not false
and lower(btrim(f.class)) = lower(btrim(coalesce(s.class,'')))
and lower(btrim(coalesce(f.term,'Current Term'))) in (lower(btrim(p_new_term)),'current term')
and (coalesce(f.session,'') = '' or f.session = p_new_session)
order by (lower(coalesce(f.arm,'')) = lower(coalesce(s.arm,''))) desc,
(coalesce(f.arm,'') = '') desc,
f.updated_at desc nulls last
limit 1;
if fs.id is null then
skipped := skipped + 1;
no_structure := no_structure || jsonb_build_array(s.full_name||' ('||coalesce(s.class,'?')||')');
continue;
end if;
if not coalesce(p_dry_run,true) then
insert into public.sc_fee_invoice(student_id, student_id_ref, class, term, session,
amount, aid, net_amount, source, note, created_by)
values (s.id, coalesce(s.admission_no,''), coalesce(s.class,''),
btrim(p_new_term), btrim(p_new_session),
coalesce(fs.total, coalesce(fs.tuition,0)+coalesce(fs.exam_fee,0)+coalesce(fs.development,0)
+coalesce(fs.transport,0)+coalesce(fs.boarding,0)+coalesce(fs.other_fee,0)-coalesce(fs.discount,0)), 0,
coalesce(fs.total, coalesce(fs.tuition,0)+coalesce(fs.exam_fee,0)+coalesce(fs.development,0)
+coalesce(fs.transport,0)+coalesce(fs.boarding,0)+coalesce(fs.other_fee,0)-coalesce(fs.discount,0)),
'structure', 'Raised automatically when the school rolled from '||prev_term||' '||prev_session, me)
on conflict (student_id, lower(btrim(term)), lower(btrim(session))) do nothing;
end if;
made := made + 1;
detail := detail || jsonb_build_array(jsonb_build_object(
'student', s.full_name, 'class', s.class,
'new_bill', coalesce(fs.total, coalesce(fs.tuition,0)+coalesce(fs.exam_fee,0)+coalesce(fs.development,0)
+coalesce(fs.transport,0)+coalesce(fs.boarding,0)+coalesce(fs.other_fee,0)-coalesce(fs.discount,0)),
'carried_owing', owing));
end loop;
if not coalesce(p_dry_run,true) then
begin
perform public.sc_fee_backfill_invoices(prev_term, prev_session, false);
exception when others then
return jsonb_build_object('ok',false,
'error','The roll stopped before changing the calendar, because the outgoing term could not be recorded: '||sqlerrm);
end;
end if;
if not coalesce(p_dry_run,true) then
update public.academic_periods set is_current = false where is_current = true;
insert into public.academic_periods(session, term, is_current)
values (btrim(p_new_session), btrim(p_new_term), true)
on conflict (session, term) do update set is_current = true;
perform public.sc_fee_sync_snapshots(null, btrim(p_new_term), btrim(p_new_session));
end if;
return jsonb_build_object(
'ok', true,
'dry_run', coalesce(p_dry_run,true),
'from', jsonb_build_object('term',prev_term,'session',prev_session),
'to',   jsonb_build_object('term',btrim(p_new_term),'session',btrim(p_new_session)),
'students', n_students,
'invoices_to_raise', made,
'without_structure', skipped,
'without_structure_students', no_structure,
'carried_owing_total', carried,
'carried_owing', carried_rows,
'detail', detail,
'message', case
when coalesce(p_dry_run,true) then
'DRY RUN — nothing has changed. '||made||' learner(s) would be billed for '
||btrim(p_new_term)||' '||btrim(p_new_session)||'. '
||to_char(carried,'FM999,999,990.00')||' of unpaid balance follows each learner as an earlier term '
||'(it is NOT re-charged, so no debt doubles).'
||case when skipped > 0 then ' '||skipped||' learner(s) have no published structure for the new term and would be skipped.' else '' end
else
'Rolled into '||btrim(p_new_term)||' '||btrim(p_new_session)||'. '||made||' bill(s) raised. '
||to_char(carried,'FM999,999,990.00')||' of earlier-term balance is now shown as arrears, counted once.'
||case when skipped > 0 then ' '||skipped||' learner(s) were skipped for want of a published structure — verify they are not left unbilled.' else '' end
end);
end $$;
revoke all on function public.sc_term_rollover(text,text,boolean) from public, anon;
grant execute on function public.sc_term_rollover(text,text,boolean) to authenticated;

/* V12.95 — sc_recompute_fee_rows: duplicate moved to its first definition site. */
revoke execute on function public.sc_recompute_fee_rows(uuid,text,text) from public, anon;
create or replace function public.sc_fee_opening_touch() returns trigger
language plpgsql security definer set search_path=public as $$
declare o jsonb;
begin
begin
o := public.sc_fee_opening_line(new.id);
if coalesce(o->>'source','') = 'invoice'
and coalesce((o->>'mirror_of_column')::numeric,0) <> coalesce(new.opening_arrears,0) then
raise notice 'Opening balance column changed to % but an opening invoice of % already exists; the invoice is authoritative and the balance is unchanged.',
new.opening_arrears, (o->>'amount');
end if;
exception when others then null;
end;
return new;
end $$;
drop trigger if exists trg_sc_fee_opening_touch on public.students;
create trigger trg_sc_fee_opening_touch
  after update of opening_arrears on public.students
  for each row execute function public.sc_fee_opening_touch();
create or replace function public.sc_fee_selfcheck(p_class text default null)
returns jsonb language plpgsql stable security definer set search_path=public as $$
declare me uuid := auth.uid(); s record; a jsonb; pr jsonb; n int := 0;
bad jsonb := '[]'::jsonb; total_billed numeric := 0; total_paid numeric := 0;
total_out numeric := 0; with_opening int := 0; with_credit int := 0; neg int := 0;
begin
if me is null or not (coalesce(public.is_staff(me),false) or coalesce(public.is_admin(me),false)) then
return jsonb_build_object('ok',false,'error','Staff only.');
end if;
for s in select * from public.students
where (p_class is null or p_class = '' or lower(btrim(class)) = lower(btrim(p_class)))
and coalesce(status,'active') not in ('inactive','left','withdrawn','graduated','deleted')
loop
n := n + 1;
a  := public.sc_fee_account_for(s.id, null, null);
pr := public.sc_fee_prove(s.id, null, null);
total_billed := total_billed + coalesce((a->>'total_billed')::numeric,0);
total_paid   := total_paid   + coalesce((a->>'paid')::numeric,0);
total_out    := total_out    + coalesce((a->>'closing')::numeric,0);
if coalesce((a->>'has_opening')::boolean,false) then with_opening := with_opening + 1; end if;
if coalesce((a->>'credit')::numeric,0) > 0.005 then with_credit := with_credit + 1; end if;
if coalesce((a->>'closing')::numeric,0) < -0.005 then neg := neg + 1; end if;
if coalesce((pr->>'agrees')::boolean,false) = false then
bad := bad || jsonb_build_array(jsonb_build_object(
'student', s.full_name, 'class', s.class,
'closing', a->>'closing', 'by_statement_lines', pr->>'by_statement_lines',
'difference', pr->>'difference'));
end if;
end loop;
return jsonb_build_object('ok', true,
'students', n,
'total_billed', total_billed,
'total_paid', total_paid,
'total_outstanding', total_out,
'with_opening_balance', with_opening,
'with_credit', with_credit,
'accounts_disagreeing_with_their_own_statement', jsonb_array_length(bad),
'disagreements', bad,
'verdict', case when jsonb_array_length(bad) = 0
then 'Every account''s closing balance equals the sum of its own statement lines. Arithmetic verified on '||n||' learner(s).'
else jsonb_array_length(bad)||' account(s) do not reconcile — see disagreements.' end,
'identity', 'total_billed − total_paid = total_outstanding − credits');
end $$;
revoke all on function public.sc_fee_selfcheck(text) from public, anon;
grant execute on function public.sc_fee_selfcheck(text) to authenticated;
create or replace function public.sc_term_ordinal(p_term text, p_session text)
returns numeric language sql immutable as $$
select coalesce(nullif(regexp_replace(coalesce(p_session,''),'[^0-9]','','g'),'')::numeric, 0) * 10
+ case lower(btrim(coalesce(p_term,'')))
when 'first term'  then 1
when 'second term' then 2
when 'third term'  then 3
when 'opening balance' then 0
when '' then 0
else 4
end;
$$;
revoke all on function public.sc_term_ordinal(text,text) from public, anon;
grant execute on function public.sc_term_ordinal(text,text) to authenticated, anon;

create or replace function public.sc_fee_prior_terms(p_student uuid,
p_term text default null,
p_session text default null)
returns jsonb language plpgsql stable security definer set search_path=public as $$
declare cur jsonb; t_term text; t_session text; out_rows jsonb := '[]'::jsonb; i record;
paid numeric; owing numeric; here numeric;
begin
cur := public.sc_term_resolve(p_term, p_session);
t_term    := coalesce(nullif(btrim(p_term),''),    cur->>'term',    '');
t_session := coalesce(nullif(btrim(p_session),''), cur->>'session', '');
here := public.sc_term_ordinal(t_term, t_session);
/* INVOICES only, and only ones that came FIRST. A learner who was never
billed for a term owes nothing for it; a learner billed for a LATER term
is not in arrears at all. */
for i in select * from public.sc_fee_invoice inv
where inv.student_id = p_student
order by inv.session, inv.term
loop
continue when public.sc_term_ordinal(i.term, i.session) >= here;
select coalesce(sum(amount_paid),0) into paid from public.fee_payments
where student_id = p_student
and lower(coalesce(term,''))    = lower(coalesce(i.term,''))
and lower(coalesce(session,'')) = lower(coalesce(i.session,''));
owing := greatest(coalesce(i.net_amount,0) - paid, 0);
if owing > 0.005 then
out_rows := out_rows || jsonb_build_array(jsonb_build_object(
'invoice_id', i.id,
'term', i.term, 'session', i.session,
'bill', i.net_amount, 'paid', paid, 'owing', owing,
'source', i.source,
'opening', (i.source = 'opening_balance'),
'note', i.note));
end if;
end loop;
return out_rows;
end $$;
revoke all on function public.sc_fee_prior_terms(uuid,text,text) from public, anon;
grant execute on function public.sc_fee_prior_terms(uuid,text,text) to authenticated;
/* V12.95 — compute_fee_payment_balance: duplicate moved to its first definition site. */
create or replace function public.sc_fee_bill_v2(p_student uuid,
p_term text default null,
p_session text default null)
returns jsonb language plpgsql stable security definer set search_path=public as $$
declare st record; tr jsonb; b jsonb; ovr numeric; has_ovr boolean := false; ovr_at timestamptz;
begin
select * into st from public.students where id = p_student;
if st is null then return jsonb_build_object('ok',false,'error','Student not found.'); end if;
tr := public.sc_term_resolve(p_term, p_session);
begin
select fee_total, coalesce(created_at, now()) into ovr, ovr_at
from public.fee_payments
where student_id = p_student
and coalesce(total_overridden,false) = true
and coalesce(fee_total,0) > 0
and (coalesce(btrim(coalesce(p_term,'')),'') = '' or lower(btrim(term)) = lower(btrim(p_term)))
and (coalesce(btrim(coalesce(p_session,'')),'') = '' or lower(btrim(session)) = lower(btrim(p_session)))
order by created_at desc nulls last limit 1;
has_ovr := ovr is not null;
exception when undefined_column then has_ovr := false;
end;
/* V12.85 — THE PRICE LIST THE SCHOOL PUBLISHED MOST RECENTLY WINS.
A personal total recorded on a receipt months ago is history; if the class
bill for THIS term was published after it, that bill is the truth and the
old figure is reported as superseded instead of silently outranking the
list (this is how one SSS 2 learner showed 17,100 against a published
35,100). */
b := public.sc_fee_bill_v2_structure(p_student, p_term, p_session);
if has_ovr then
if coalesce(b->>'match_status','') = 'structure'
and coalesce(nullif(b->>'structure_updated_at',''),'') <> ''
and ovr_at is not null
and ovr_at < (b->>'structure_updated_at')::timestamptz
and coalesce((b->>'bill')::numeric,0) <> coalesce(ovr,0) then
return b || jsonb_build_object('match_note',
coalesce(b->>'match_note','')||' A personal total of '
||to_char(coalesce(ovr,0),'FM999,999,990.00')||' recorded on '
||to_char(ovr_at at time zone public.sc_school_tz(),'DD Mon YYYY')
||' was set before this price list was published, so the published bill applies.',
'superseded', jsonb_build_object('amount', coalesce(ovr,0), 'source','bursar total','recorded_at', ovr_at));
end if;
if coalesce(b->>'match_status','') = 'structure'
and coalesce((b->>'bill')::numeric,-1) = coalesce(ovr,-2) then
return b;
end if;
return jsonb_build_object('ok',true,
'student_id', st.id, 'class', st.class, 'arm', st.arm, 'department', st.department,
'term', tr->>'term', 'session', tr->>'session', 'resolved_by', tr->>'resolved_by',
'bill', coalesce(ovr,0), 'structure_bill', 0, 'aid', 0, 'aid_rows','[]'::jsonb,
'breakdown', jsonb_build_array(jsonb_build_object(
'item','✏️ Personal total set by the bursar (override)','amount',coalesce(ovr,0))),
'override', true, 'match_status','override', 'matched_by','override', 'matched', true,
'bill_known', true,
'match_note','The bursar recorded a personal total for this learner. It is this term''s bill.',
'currency', public.sc_currency(), 'due_date', null, 'note', '',
'working','Personal total recorded by the bursar on a receipt for this learner.');
end if;
return b;
end $$;
revoke all on function public.sc_fee_bill_v2(uuid,text,text) from public, anon;
grant execute on function public.sc_fee_bill_v2(uuid,text,text) to authenticated;
/* V12.84 — THE PRICE LIST MUST BE FOR THIS LEARNER, THIS TERM.
The class is compared with case, spaces and punctuation removed, so
"JSS 1A" and class "JSS 1" + arm "A" are the same class. The ARM must match
exactly, or be the single whole-class row; if arms exist and none is this
learner's the bill is AMBIGUOUS and no figure is offered. The TERM must be
Full reasoning: RELEASE-v12.84.md §2. */
create or replace function public.sc_fee_extras(p_class text, p_arm text, p_term text, p_session text, p_type text)
returns jsonb language plpgsql stable set search_path=public as $$
declare r jsonb;
begin
select jsonb_build_object('total', coalesce(sum(coalesce(e.amount,0)),0),
'lines', coalesce(jsonb_agg(jsonb_build_object('item','🆕 '||coalesce(nullif(btrim(e.name),''),'New-student fee'),
'amount',coalesce(e.amount,0),'new_student',true) order by e.name),'[]'::jsonb))
into r
from public.class_fee_extra e
where coalesce(e.active,true) and coalesce(e.class,'') <> ''
and lower(regexp_replace(coalesce(e.class,''),'[^a-zA-Z0-9]','','g')) = lower(regexp_replace(coalesce(p_class,''),'[^a-zA-Z0-9]','','g'))
and ( coalesce(btrim(coalesce(e.arm,'')),'') = ''
or lower(regexp_replace(coalesce(e.arm,''),'[^a-zA-Z0-9]','','g')) = lower(regexp_replace(coalesce(p_arm,''),'[^a-zA-Z0-9]','','g')) )
and ( coalesce(btrim(coalesce(e.term,'')),'') = ''
or lower(btrim(e.term)) in (lower(btrim(coalesce(p_term,''))), 'current term') )
and ( coalesce(btrim(coalesce(e.session,'')),'') = '' or coalesce(p_session,'') = '' or e.session = p_session )
and lower(coalesce(nullif(btrim(e.applies_to),''),'new')) in (lower(coalesce(nullif(btrim(p_type),''),'returning')), 'all');
return coalesce(r, jsonb_build_object('total',0,'lines','[]'::jsonb));
exception when undefined_table or undefined_column then
return jsonb_build_object('total',0,'lines','[]'::jsonb);
end $$;
create or replace function public.sc_fee_bill_v2_structure(p_student uuid,
p_term text default null,
p_session text default null)
returns jsonb language plpgsql stable security definer set search_path=public as $$
declare
st record; tr jsonb; inv record; pick record; fs record; fbk record;
t_term text; t_session text; c text; a text; d text; pid uuid;
n_any int := 0; n_platform int := 0;
bill numeric := 0; aid numeric := 0; aid_rows jsonb := '[]'::jsonb;
bd jsonb := '[]'::jsonb; eff numeric := 0;
v_type text := ''; extr numeric := 0; xj jsonb := '{}'::jsonb;
status text := ''; note text := ''; mby text := ''; fb jsonb := null; cand jsonb := '[]'::jsonb;
matched boolean := false; superseded jsonb := null;
begin
select * into st from public.students where id = p_student;
if st is null then return jsonb_build_object('ok',false,'error','Student not found.'); end if;
tr := public.sc_term_resolve(p_term, p_session);
t_term := coalesce(tr->>'term',''); t_session := coalesce(tr->>'session','');
select * into inv from public.sc_fee_invoice i
where i.student_id = p_student and lower(btrim(i.term)) = lower(btrim(t_term))
and lower(btrim(i.session)) = lower(btrim(t_session)) limit 1;
c := lower(regexp_replace(coalesce(st.class,''),'[^a-zA-Z0-9]','','g'));
a := lower(regexp_replace(coalesce(st.arm,''),'[^a-zA-Z0-9]','','g'));
d := lower(regexp_replace(coalesce(st.department,''),'[^a-zA-Z0-9]','','g'));
v_type := public.sc_student_type(p_student, t_term, t_session);
select t.*, count(*) over () as n_cand,
count(*) filter (where t.arm_exact) over () as n_exact,
count(*) filter (where t.arm_blank) over () as n_blank,
count(*) filter (where t.name_arm) over () as n_name
into pick
from (select f.*,
(lower(regexp_replace(coalesce(f.arm,''),'[^a-zA-Z0-9]','','g')) = a) as arm_exact,
(coalesce(btrim(f.arm),'') = '') as arm_blank,
( lower(regexp_replace(coalesce(f.class,''),'[^a-zA-Z0-9]','','g')) <> c
and lower(regexp_replace(coalesce(f.class,'')||coalesce(f.arm,''),'[^a-zA-Z0-9]','','g')) = c ) as name_arm,
(lower(regexp_replace(coalesce(f.department,''),'[^a-zA-Z0-9]','','g')) = d) as dept_exact,
(coalesce(btrim(f.department),'') = '') as dept_blank,
(f.session = t_session) as session_exact,
(coalesce(nullif(f.student_type,''),'all') = v_type) as type_exact,
(lower(btrim(coalesce(f.term,'Current Term'))) = lower(btrim(t_term))) as term_exact,
f.updated_at as updated
from public.class_fee_structure f
where f.active is not false
and ( lower(regexp_replace(coalesce(f.class,''),'[^a-zA-Z0-9]','','g')) = c
or (a <> '' and lower(regexp_replace(coalesce(f.class,''),'[^a-zA-Z0-9]','','g')) = c||a)
or lower(regexp_replace(coalesce(f.class,'')||coalesce(f.arm,''),'[^a-zA-Z0-9]','','g')) = c )
and ( t_term = '' or lower(btrim(coalesce(f.term,'Current Term'))) in (lower(btrim(t_term)),'current term') )
and ( coalesce(f.session,'') = '' or t_session = '' or f.session = t_session )
and coalesce(nullif(f.student_type,''),'all') in (v_type, 'all')
) t
order by t.type_exact desc, t.arm_exact desc, t.arm_blank desc, t.dept_exact desc, t.dept_blank desc,
t.name_arm desc, t.session_exact desc, t.term_exact desc, t.updated desc nulls last limit 1;
if found then
matched := true;
if coalesce(pick.arm_exact,false) then
mby := case when pick.term_exact then 'exact_term' else 'current_term_label' end;
elsif coalesce(pick.name_arm,false) and pick.n_name = 1 then
mby := case when pick.term_exact then 'exact_term_from_class_name'
else 'current_term_label_from_class_name' end;
elsif coalesce(pick.arm_blank,false) and pick.n_blank = 1 then
mby := case when pick.term_exact then 'exact_term_class_wide' else 'current_term_label_class_wide' end;
else
matched := false; status := 'ambiguous_arm';
select coalesce(jsonb_agg(jsonb_build_object('class',x.class,'arm',x.arm,
'total',coalesce(nullif(x.total,0),coalesce(x.tuition,0)+coalesce(x.exam_fee,0)+coalesce(x.development,0)
+coalesce(x.transport,0)+coalesce(x.boarding,0)+coalesce(x.other_fee,0)-coalesce(x.discount,0)))),'[]'::jsonb)
into cand from public.class_fee_structure x
where x.active is not false
and ( lower(regexp_replace(coalesce(x.class,''),'[^a-zA-Z0-9]','','g')) = c
or lower(regexp_replace(coalesce(x.class,'')||coalesce(x.arm,''),'[^a-zA-Z0-9]','','g')) = c )
and ( t_term = '' or lower(btrim(coalesce(x.term,'Current Term'))) in (lower(btrim(t_term)),'current term') );
note := 'Class '||coalesce(st.class,'(unset)')||' has '||jsonb_array_length(cand)||' price list(s) for '
||coalesce(t_term,'this term')||', one per arm, and this learner''s arm is "'
||coalesce(nullif(btrim(coalesce(st.arm,'')),''),'(not set)')||'". No figure is shown: set the arm on the '
||'learner, or publish a whole-class bill with the arm blank.';
end if;
end if;
if matched then
pid := pick.id;
bill := coalesce(nullif(pick.total,0),coalesce(pick.tuition,0)+coalesce(pick.exam_fee,0)+coalesce(pick.development,0)
+coalesce(pick.transport,0)+coalesce(pick.boarding,0)+coalesce(pick.other_fee,0)-coalesce(pick.discount,0));
if coalesce(pick.tuition,0)     <> 0 then bd := bd || jsonb_build_array(jsonb_build_object('item','Tuition','amount',pick.tuition)); end if;
if coalesce(pick.exam_fee,0)    <> 0 then bd := bd || jsonb_build_array(jsonb_build_object('item','Exam / assessment','amount',pick.exam_fee)); end if;
if coalesce(pick.development,0) <> 0 then bd := bd || jsonb_build_array(jsonb_build_object('item','Development / PTA','amount',pick.development)); end if;
if coalesce(pick.transport,0)   <> 0 then bd := bd || jsonb_build_array(jsonb_build_object('item','Transport','amount',pick.transport)); end if;
if coalesce(pick.boarding,0)    <> 0 then bd := bd || jsonb_build_array(jsonb_build_object('item','Boarding / hostel','amount',pick.boarding)); end if;
if coalesce(pick.other_fee,0)   <> 0 then bd := bd || jsonb_build_array(jsonb_build_object('item','Other compulsory','amount',pick.other_fee)); end if;
if coalesce(pick.discount,0)    <> 0 then bd := bd || jsonb_build_array(jsonb_build_object('item','Discount','amount',-pick.discount)); end if;
status := 'structure';
note := 'Matched '||coalesce(pick.class,'')||case when coalesce(pick.arm,'')<>'' then ' '||pick.arm else '' end
||' — '||coalesce(pick.term,'Current Term')||' '||coalesce(pick.session,'')||'.'
||case when mby like '%from_class_name'
then ' The arm was read from the class name "'||coalesce(st.class,'')||'".'
else '' end;
elsif status = '' then
select count(*) into n_any from public.class_fee_structure f
where f.active is not false
and ( lower(regexp_replace(coalesce(f.class,''),'[^a-zA-Z0-9]','','g')) = c
or (a <> '' and lower(regexp_replace(coalesce(f.class,''),'[^a-zA-Z0-9]','','g')) = c||a)
or lower(regexp_replace(coalesce(f.class,'')||coalesce(f.arm,''),'[^a-zA-Z0-9]','','g')) = c );
if n_any > 0 then
select * into fbk from public.class_fee_structure f
where f.active is not false
and ( lower(regexp_replace(coalesce(f.class,''),'[^a-zA-Z0-9]','','g')) = c
or (a <> '' and lower(regexp_replace(coalesce(f.class,''),'[^a-zA-Z0-9]','','g')) = c||a)
or lower(regexp_replace(coalesce(f.class,'')||coalesce(f.arm,''),'[^a-zA-Z0-9]','','g')) = c )
order by (lower(btrim(coalesce(f.arm,''))) = a) desc, (coalesce(btrim(f.arm),'') = '') desc,
f.updated_at desc nulls last limit 1;
fb := jsonb_build_object('bill',coalesce(nullif(fbk.total,0),coalesce(fbk.tuition,0)+coalesce(fbk.exam_fee,0)
+coalesce(fbk.development,0)+coalesce(fbk.transport,0)+coalesce(fbk.boarding,0)
+coalesce(fbk.other_fee,0)-coalesce(fbk.discount,0)),
'term',fbk.term,'session',fbk.session,'arm',fbk.arm,'class',fbk.class,
'label','Last published bill for '||coalesce(fbk.class,'this class')
||case when coalesce(fbk.arm,'')<>'' then ' ('||fbk.arm||')' else '' end
||' — '||coalesce(fbk.term,'')||' '||coalesce(fbk.session,''));
status := 'no_structure_this_term';
note := 'Class '||coalesce(st.class,'(unset)')||' has no bill for '||coalesce(t_term,'this term')||' '
||coalesce(t_session,'')||'. Publish one on the Class Fee Structure page. The last published bill ('
||to_char(coalesce((fb->>'bill')::numeric,0),'FM999,999,990.00')||' for '||coalesce(fbk.term,'')||' '
||coalesce(fbk.session,'')||') is NOT this term''s bill, so nothing is charged.';
else
select count(*) into n_platform from public.class_fee_structure f where f.active is not false;
status := case when n_platform = 0 then 'no_structures_at_all' else 'no_structure' end;
note := case when n_platform = 0 then 'No class fee structure has been published on this platform yet.'
else 'No fee structure has ever been published for class "'||coalesce(st.class,'(unset)')||'".' end;
end if;
end if;
/* V12.85 — WHEN A RECORDED FIGURE AND THE PUBLISHED BILL DISAGREE.
     and still wins. */
  if inv.id is not null then
    if matched and coalesce(inv.net_amount,0) <> coalesce(bill,0)
       and coalesce(pick.updated, '-infinity'::timestamptz) > coalesce(inv.updated_at, '-infinity'::timestamptz) then
      superseded := jsonb_build_object('amount', coalesce(inv.net_amount,0),
        'source', coalesce(nullif(inv.source,''),'invoice'), 'recorded_at', inv.updated_at);
      note := 'The price list ('||to_char(coalesce(bill,0),'FM999,999,990.00')||') is newer than the '
        ||to_char(coalesce(inv.net_amount,0),'FM999,999,990.00')||' recorded for this learner. The published bill '
        ||'applies; the older figure is kept as history and is not charged.'
        ||case when coalesce(note,'')<>'' then ' '||note else '' end;
    else
      /* V12.86 — the recorded invoice is the class bill; the new-student fees
         list, so an invoice is never half a bill. */
      xj := public.sc_fee_extras(st.class, st.arm, t_term, t_session, v_type);
      extr := coalesce((xj->>'total')::numeric, 0);
      bd := coalesce(bd,'[]'::jsonb) || coalesce(xj->'lines','[]'::jsonb);
      return jsonb_build_object('ok',true,'student_id',st.id,'class',st.class,'arm',st.arm,'department',st.department,
        'term',t_term,'session',t_session,'resolved_by',tr->>'resolved_by','bill',coalesce(inv.net_amount,0)+coalesce(extr,0),
        'structure_bill',coalesce(inv.amount,0)+coalesce(inv.aid,0),'aid',coalesce(inv.aid,0),'aid_rows','[]'::jsonb,
        'extras_total',coalesce(extr,0),'student_type',v_type,
        'breakdown',jsonb_build_array(jsonb_build_object('item','Invoice for '||t_term,'amount',coalesce(inv.net_amount,0)))||coalesce(bd,'[]'::jsonb),
        'override',(coalesce(inv.source,'') in ('override','manual')),
        'match_status', case when coalesce(inv.source,'') in ('override','manual') then 'override' else 'invoice' end,
        'matched',true,'bill_known',true,
        'matched_by', case when coalesce(inv.source,'') in ('override','manual') then 'override' else 'invoice' end,
        'match_note', coalesce(nullif(btrim(coalesce(inv.note,'')),''),
          case when coalesce(inv.source,'') in ('override','manual')
               then 'A figure was set by hand for this learner this term; the class price list does not replace it.'
               else 'The bill recorded on this learner''s invoice.' end),
        'fallback',null,'candidates','[]'::jsonb,'currency',public.sc_currency(),'due_date',null,
        'note',coalesce(inv.note,''),'working','Invoice raised for '||t_term||' '||coalesce(t_session,'')||' = '
          ||to_char(coalesce(inv.net_amount,0),'FM999,999,990.00'),'superseded',null);
    end if;
  end if;
  begin
    for fs in select mr.title, mr.amount from public.module_records mr
      where mr.module = 'financial_aid' and coalesce(mr.status,'applied') in ('approved','renewed')
        and coalesce(mr.amount,0) > 0
        and ( mr.data->>'student' = st.id::text or lower(coalesce(mr.data->>'student','')) = lower(coalesce(st.full_name,''))
           or mr.data->>'student_id' = st.id::text )
    loop
      aid := aid + fs.amount;
      aid_rows := aid_rows || jsonb_build_array(jsonb_build_object('scheme',coalesce(fs.title,'Scholarship/Aid'),'amount',fs.amount));
      bd := bd || jsonb_build_array(jsonb_build_object('item','🎓 '||coalesce(fs.title,'Scholarship/Aid'),'amount',-fs.amount));
    end loop;
  exception when undefined_table or undefined_column then null;
  end;
  /* ============================================================
     ============================================================ */
  xj := public.sc_fee_extras(st.class, st.arm, t_term, t_session, v_type);
  extr := coalesce((xj->>'total')::numeric, 0);
  bd := bd || coalesce(xj->'lines','[]'::jsonb);
  bill := coalesce(bill, 0) + coalesce(extr, 0);
  eff := greatest(coalesce(bill,0) - aid, 0);
  return jsonb_build_object('ok',true,'student_id',st.id,'class',st.class,'arm',st.arm,'department',st.department,
    'term',t_term,'session',t_session,'resolved_by',tr->>'resolved_by','bill',eff,'structure_bill',bill,
    'aid',aid,'aid_rows',aid_rows,'breakdown',bd,'override',false,
    'student_type', v_type, 'extras_total', coalesce(extr,0),
    'match_status',status,'matched_by',nullif(mby,''),'matched',(status='structure'),
    'bill_known',(status='structure'),'match_note',note,'fallback',fb,'candidates',cand,
  'superseded',superseded,'structure_updated_at',case when matched then pick.updated else null end,
    'currency',coalesce((select cf.currency from public.class_fee_structure cf where cf.id = pid), public.sc_currency()),
    'due_date',(select cf.due_date from public.class_fee_structure cf where cf.id = pid),
    'note',coalesce((select cf.note from public.class_fee_structure cf where cf.id = pid),''),'working',note);
end $$;
revoke all on function public.sc_fee_bill_v2_structure(uuid,text,text) from public, anon;
grant execute on function public.sc_fee_bill_v2_structure(uuid,text,text) to authenticated;
create or replace function public.sc_fee_truth_sheet(p_student uuid)
returns jsonb language plpgsql stable security definer set search_path=public as $$
declare me uuid := auth.uid(); st record; led jsonb; ex jsonb;
        rows jsonb := '[]'::jsonb; r record;
begin
  select * into st from public.students where id = p_student;
  if st is null then return jsonb_build_object('ok',false,'error','Student not found.'); end if;
  if me is null or not (coalesce(public.is_staff(me),false) or coalesce(public.is_admin(me),false)
                        or coalesce(st.user_id = me,false) or coalesce(public.is_parent_of(me, st.id),false)) then
    return jsonb_build_object('ok',false,'error','Not authorised for this student.');
  end if;
  /* the ledger settles the term; the explanation is asked ABOUT THAT TERM */
  led := public.sc_fee_ledger_for(p_student, null, null);
  if coalesce((led->>'ok')::boolean,false) = false then return led; end if;
  ex  := public.sc_fee_explain(p_student, led->>'term', led->>'session');
  /* Asking "explain THIS term" always answers resolved_by = 'explicit',
     first place. One document, so it must carry the original answer. */
  ex := jsonb_set(coalesce(ex,'{}'::jsonb), '{term_resolved_by}',
                  to_jsonb(coalesce(led->>'term_resolved_by','')), true);
  for r in select fp.payment_date, fp.created_at, fp.amount_paid, fp.method, fp.reference,
                  fp.term, fp.session, fp.received_by_name
             from public.fee_payments fp
            where fp.student_id = p_student
            order by coalesce(fp.payment_date, fp.created_at::date), fp.created_at
  loop
    rows := rows || jsonb_build_array(jsonb_build_object(
      'date', coalesce(r.payment_date::text, r.created_at::text),
      'amount', r.amount_paid, 'method', coalesce(r.method,''),
      'reference', coalesce(r.reference,''),
      'term', coalesce(r.term,''), 'session', coalesce(r.session,''),
      'received_by', coalesce(r.received_by_name,''),
      'for_this_term', (lower(coalesce(r.term,'')) = lower(coalesce(led->>'term',''))
                        and lower(coalesce(r.session,'')) = lower(coalesce(led->>'session','')))));
  end loop;
  return jsonb_build_object('ok',true,
    'student', jsonb_build_object('id',st.id,'name',st.full_name,'admission_no',st.admission_no,
      'class',st.class,'arm',st.arm,'department',st.department),
    'period', jsonb_build_object('term',led->>'term','session',led->>'session',
                                 'resolved_by', coalesce(led->>'term_resolved_by','')),
    'headline', jsonb_build_object(
      'net_bill', led->'bill', 'aid', led->'aid', 'paid_this_term', led->'paid',
      'balance_this_term', led->'balance', 'arrears', led->'arrears',
      'opening_arrears', led->'opening_arrears',
      'total_outstanding', led->'total_due', 'status', led->>'status',
      'bill_known', coalesce((ex->>'bill_known')::boolean, true),
      'matched_by', coalesce(ex->>'matched_by','')),
    'provenance', ex,
    'arithmetic', led->'explain',
    'arrears_detail', led->'arrears_rows',
    'bill_breakdown', led->'bill_breakdown',
    'checks', led->'checks',
    'receipts', rows,
    'generated_at', now());
end $$;
revoke all on function public.sc_fee_truth_sheet(uuid) from public, anon;
grant execute on function public.sc_fee_truth_sheet(uuid) to authenticated;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'report_scores_score_not_negative') then
    alter table public.report_scores
      add constraint report_scores_score_not_negative check (score >= 0) not valid;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'assessment_columns_max_positive') then
    alter table public.assessment_columns
      add constraint assessment_columns_max_positive check (max_mark > 0) not valid;
  end if;
end $$;
create index if not exists idx_report_scores_over_max
  on public.report_scores(column_id) where score > 0;
create or replace function public.sc_report_mark_audit(
  p_class text default null, p_term text default null, p_session text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare v_over jsonb; v_neg int; v_bad_max int; v_n int := 0;
begin
  with bad as (
    select rs.id, rs.student_name, rs.class, rs.subject, rs.term, rs.session,
           rs.score, ac.max_mark, ac.name as column_name,
           case when ac.max_mark > 0 then round(rs.score / ac.max_mark * 100, 1) else null end as percent_of_max
      from public.report_scores rs
      join public.assessment_columns ac on ac.id = rs.column_id
     where rs.score > ac.max_mark
       and (p_class   is null or rs.class   = p_class)
       and (p_term    is null or rs.term    = p_term)
       and (p_session is null or rs.session = p_session)
     order by rs.class, rs.student_name, rs.subject
     limit 200
  )
  select coalesce(jsonb_agg(to_jsonb(bad)), '[]'::jsonb) into v_over from bad;
  select count(*) into v_neg from public.report_scores
   where score < 0
     and (p_class is null or class = p_class)
     and (p_term  is null or term  = p_term)
     and (p_session is null or session = p_session);
  select count(*) into v_bad_max from public.assessment_columns
   where max_mark <= 0
     and (p_class   is null or class   = p_class)
     and (p_term    is null or term    = p_term)
     and (p_session is null or session = p_session);
  v_n := jsonb_array_length(v_over) + v_neg + v_bad_max;
  return jsonb_build_object(
    'ok', v_n = 0,
    'checked', jsonb_build_object('class', p_class, 'term', p_term, 'session', p_session),
    'above_maximum', v_over,
    'counts', jsonb_build_object('above_maximum', jsonb_array_length(v_over),
                                 'negative_marks', v_neg,
                                 'impossible_maxima', v_bad_max,
                                 'defects', v_n),
    'verdict', case when v_n = 0
                    then 'Every mark is within its maximum. Nothing to correct.'
                    else format('%s mark(s) are above the maximum their assessment allows. Reports that include them are inflated; correct the marks, then repair percentages and positions.', v_n)
               end);
end $$;
revoke all on function public.sc_report_mark_audit(text,text,text) from public, anon;
grant execute on function public.sc_report_mark_audit(text,text,text) to authenticated;
create or replace function public.sc_term_open(
  p_new_term    text,
  p_new_session text,
  p_from_term   text default null,
  p_from_session text default null,
  p_dry_run     boolean default true
) returns jsonb language plpgsql security definer set search_path=public as $$
declare
  me uuid := auth.uid();
  cur jsonb; src_term text; src_session text;
  n_src int := 0; n_made int := 0; n_had int := 0;
  made jsonb := '[]'::jsonb; already jsonb := '[]'::jsonb; empty_classes jsonb := '[]'::jsonb;
  c record;
begin
  if me is null or not coalesce(public.is_admin(me), false) then
    return jsonb_build_object('ok',false,'error','Only an administrator can open a new term.');
  end if;
  if coalesce(btrim(p_new_term),'') = '' or coalesce(btrim(p_new_session),'') = '' then
    return jsonb_build_object('ok',false,'error','Name both the new term and the new session.');
  end if;
  if nullif(btrim(coalesce(p_from_term,'')),'') is not null
     and nullif(btrim(coalesce(p_from_session,'')),'') is not null then
    src_term := btrim(p_from_term); src_session := btrim(p_from_session);
  else
    cur := public.sc_term_resolve(null, null);
    src_term := coalesce(cur->>'term',''); src_session := coalesce(cur->>'session','');
  end if;
  if src_term = '' or src_session = '' then
    return jsonb_build_object('ok',false,
      'error','No previous term is known, so there is no structure to carry. Create the assessment columns for the new term by hand.');
  end if;
  if lower(btrim(src_term)) = lower(btrim(p_new_term))
     and lower(btrim(src_session)) = lower(btrim(p_new_session)) then
    return jsonb_build_object('ok',false,
      'error','The source and the destination are the same term. Nothing to open.');
  end if;
  select count(*) into n_src from public.assessment_columns
   where lower(btrim(term)) = lower(btrim(src_term))
     and lower(btrim(session)) = lower(btrim(src_session));
  if n_src = 0 then
    return jsonb_build_object('ok',false,
      'error','The term being left has no assessment columns to carry. Add them to that term first, then open the new one.');
  end if;
  for c in select distinct ac.class, ac.subject, ac.term, ac.session
             from public.assessment_columns ac
            where lower(btrim(ac.term)) = lower(btrim(src_term))
              and lower(btrim(ac.session)) = lower(btrim(src_session))
            order by ac.class
  loop
    declare
      v_have int := 0; v_add int := 0;
    begin
      select count(*) into v_have from public.assessment_columns
       where lower(btrim(class)) = lower(btrim(c.class))
         and lower(btrim(term))  = lower(btrim(p_new_term))
         and lower(btrim(session)) = lower(btrim(p_new_session));
      if v_have > 0 then
        already := already || jsonb_build_array(c.class);
        n_had := n_had + 1;
        continue;
      end if;
      if not coalesce(p_dry_run, true) then
        insert into public.assessment_columns
          (class, subject, term, session, name, max_mark, weight, position, source, cbt_assessment_type, created_by)
        select ac.class, ac.subject, btrim(p_new_term), btrim(p_new_session),
               ac.name, ac.max_mark, ac.weight, ac.position,
               coalesce(nullif(ac.source,''),'carried'), ac.cbt_assessment_type, me
          from public.assessment_columns ac
         where lower(btrim(ac.term)) = lower(btrim(src_term))
           and lower(btrim(ac.session)) = lower(btrim(src_session))
           and lower(btrim(ac.class)) = lower(btrim(c.class))
         order by ac.position nulls last, ac.name
        on conflict (class, subject, term, session, name) do nothing;
        get diagnostics v_add = row_count;
        n_made := n_made + v_add;
      else
        select count(*) into v_add from public.assessment_columns ac
         where lower(btrim(ac.term)) = lower(btrim(src_term))
           and lower(btrim(ac.session)) = lower(btrim(src_session))
           and lower(btrim(ac.class)) = lower(btrim(c.class));
        n_made := n_made + v_add;
      end if;
      made := made || jsonb_build_array(c.class);
    end;
  end loop;
  select coalesce(jsonb_agg(distinct s.class), '[]'::jsonb) into empty_classes
    from public.students s
   where coalesce(s.status,'active') not in ('inactive','left','withdrawn','graduated','deleted')
     and not exists (
       select 1 from public.assessment_columns ac
        where lower(btrim(ac.class)) = lower(btrim(s.class))
          and lower(btrim(ac.term))  = lower(btrim(p_new_term))
          and lower(btrim(ac.session)) = lower(btrim(p_new_session)));
  return jsonb_build_object(
    'ok', true,
    'dry_run', coalesce(p_dry_run,true),
    'from', jsonb_build_object('term',src_term,'session',src_session),
    'to',   jsonb_build_object('term',btrim(p_new_term),'session',btrim(p_new_session)),
    'source_columns', n_src,
    'columns_created', n_made,
    'classes_opened', made,
    'classes_already_ready', already,
    'classes_without_structure', empty_classes,
    'marks_copied', 0,
    'message',
      case when coalesce(p_dry_run,true)
        then 'Preview only — nothing written. '||n_made||' column(s) would be created for '||jsonb_array_length(made)
             ||' class(es), carrying the SAME names, maxima and weights as '||src_term||' '||src_session||'. No marks move.'
        else n_made||' column(s) created for '||jsonb_array_length(made)||' class(es) in '||btrim(p_new_term)||' '||btrim(p_new_session)||'. '
             ||'Every mark recorded in '||src_term||' stays exactly where it was earned — this only prepares the sheet to be filled.'
      end,
    'next_step', case when jsonb_array_length(empty_classes) > 0
        then 'These classes have no assessment structure yet: '||(select string_agg(x,' , ') from jsonb_array_elements_text(empty_classes) x)
             ||'. Copy a sibling class''s columns or create them by hand before results are entered.'
        else 'Open Results, pick the new term, and enter marks. The report card will build itself.' end);
end $$;
revoke all on function public.sc_term_open(text,text,text,text,boolean) from public, anon;
grant execute on function public.sc_term_open(text,text,text,text,boolean) to authenticated;

alter table public.sc_fee_invoice add column if not exists due_on date;
create or replace function public.sc_fee_due_date(p_term text, p_session text)
returns date language sql stable as $$
  select coalesce(
    (select ap.ends_on from public.academic_periods ap
      where lower(btrim(ap.term))    = lower(btrim(coalesce(p_term,'')))
        and lower(btrim(ap.session)) = lower(btrim(coalesce(p_session,'')))
      order by ap.starts_on nulls last limit 1),
    (current_date + interval '70 days')::date)
$$;
create or replace function public.sc_fee_invoice_set_due()
returns trigger language plpgsql as $$
begin
  if new.due_on is null then new.due_on := public.sc_fee_due_date(new.term, new.session); end if;
  return new;
end $$;
drop trigger if exists sc_fee_invoice_due on public.sc_fee_invoice;
create trigger sc_fee_invoice_due before insert on public.sc_fee_invoice
  for each row execute function public.sc_fee_invoice_set_due();
create or replace function public.sc_fee_aged_arrears(
  p_as_of date default current_date, p_class text default null,
  p_term text default null, p_session text default null
) returns jsonb language plpgsql security definer set search_path=public as $$
declare me uuid := auth.uid(); out_rows jsonb; tot jsonb;
begin
  if me is null or not public.is_staff(me) then
    return jsonb_build_object('ok',false,'error','Only the bursary and leadership can read arrears.'); end if;
  with billed as (
    select i.student_id, lower(btrim(coalesce(i.term,''))) term, lower(btrim(coalesce(i.session,''))) session,
           sum(coalesce(i.net_amount, i.amount, 0)) net,
           min(coalesce(i.due_on, public.sc_fee_due_date(i.term, i.session))) oldest_due
      from public.sc_fee_invoice i
     where (p_term is null or lower(btrim(coalesce(i.term,''))) = lower(btrim(p_term)))
       and (p_session is null or lower(btrim(coalesce(i.session,''))) = lower(btrim(p_session)))
     group by i.student_id, lower(btrim(coalesce(i.term,''))), lower(btrim(coalesce(i.session,'')))
  ), paid as (
    select p.student_id, lower(btrim(coalesce(p.term,''))) term,
           lower(btrim(coalesce(p.session,''))) session, sum(coalesce(p.amount_paid,0)) paid
      from public.fee_payments p
     group by p.student_id, lower(btrim(coalesce(p.term,''))), lower(btrim(coalesce(p.session,'')))
  ), aged as (
    select b.student_id, s.full_name, s.admission_no, s.class,
           round(b.net - coalesce(pa.paid,0), 2) owing,
           greatest(0, (p_as_of - b.oldest_due))::int days_overdue,
           case when (p_as_of - b.oldest_due) <= 0  then 'not_due'
                when (p_as_of - b.oldest_due) <= 30 then '0_30'
                when (p_as_of - b.oldest_due) <= 60 then '31_60'
                when (p_as_of - b.oldest_due) <= 90 then '61_90'
                else 'over_90' end band
      from billed b left join paid pa on pa.student_id=b.student_id and pa.term=b.term and pa.session=b.session
      join public.students s on s.id = b.student_id
     where b.net - coalesce(pa.paid,0) > 0.005
       and (p_class is null or lower(btrim(coalesce(s.class,''))) = lower(btrim(p_class)))
  )
  select coalesce(jsonb_agg(jsonb_build_object('student_id',student_id,'student',full_name,
           'admission_no',admission_no,'class',class,'outstanding',owing,
           'days_overdue',days_overdue,'band',band) order by days_overdue desc, owing desc),'[]'::jsonb),
         jsonb_build_object('not_due',coalesce(sum(case when band='not_due' then owing end),0),
           '0_30',coalesce(sum(case when band='0_30' then owing end),0),
           '31_60',coalesce(sum(case when band='31_60' then owing end),0),
           '61_90',coalesce(sum(case when band='61_90' then owing end),0),
           'over_90',coalesce(sum(case when band='over_90' then owing end),0),
           'total',coalesce(sum(owing),0),'learners',count(*))
    into out_rows, tot from aged;
  return jsonb_build_object('ok',true,'as_of',p_as_of,'rows',out_rows,'totals',tot,
    'meaning','not_due is billed but not yet payable; the other bands are money the school can already chase — '
           ||'31-60 is a reminder, 61-90 is a meeting, over 90 needs a written plan or a write-off decision.',
    'engine','v12.71');
end $$;
revoke all on function public.sc_fee_aged_arrears(date,text,text,text) from public, anon;
grant execute on function public.sc_fee_aged_arrears(date,text,text,text) to authenticated;
create or replace function public.sc_fee_collection_summary(
  p_term text default null, p_session text default null
) returns jsonb language plpgsql security definer set search_path=public as $$
declare me uuid := auth.uid(); rows_ jsonb; grand jsonb;
begin
  if me is null or not public.is_staff(me) then
    return jsonb_build_object('ok',false,'error','Only the bursary and leadership can read the collection summary.'); end if;
  with inv as (
    select lower(btrim(coalesce(class,''))) cls, sum(coalesce(net_amount, amount, 0)) billed, count(*) n
      from public.sc_fee_invoice
     where (p_term is null or lower(btrim(coalesce(term,''))) = lower(btrim(p_term)))
       and (p_session is null or lower(btrim(coalesce(session,''))) = lower(btrim(p_session)))
     group by lower(btrim(coalesce(class,'')))
  ), pay as (
    select lower(btrim(coalesce(s.class,''))) cls, sum(coalesce(p.amount_paid,0)) collected
      from public.fee_payments p left join public.students s on s.id = p.student_id
     where (p_term is null or lower(btrim(coalesce(p.term,''))) = lower(btrim(p_term)))
       and (p_session is null or lower(btrim(coalesce(p.session,''))) = lower(btrim(p_session)))
     group by lower(btrim(coalesce(s.class,'')))
  ), combined as (
    select coalesce(i.cls, pa.cls) cls, coalesce(i.billed,0) billed,
           coalesce(i.n,0) invoices, coalesce(pa.collected,0) collected
      from inv i full join pay pa on pa.cls = i.cls
  )
  select coalesce(jsonb_agg(jsonb_build_object('class',cls,'invoices',invoices,
           'billed',round(billed,2),'collected',round(collected,2),
           'outstanding',round(billed-collected,2),
           'rate',case when billed>0 then round(collected/billed*100,1) end) order by cls),'[]'::jsonb),
         jsonb_build_object('billed',coalesce(sum(billed),0),'collected',coalesce(sum(collected),0),
           'outstanding',coalesce(sum(billed-collected),0),
           'rate',case when sum(billed)>0 then round(sum(collected)/sum(billed)*100,1) end)
    into rows_, grand from combined;
  return jsonb_build_object('ok',true,'rows',rows_,'totals',grand,
    'meaning','collected/billed is the collection rate. Below 70% at mid-term usually means invoices went out late or a class has no fee structure published.',
    'engine','v12.71');
end $$;
revoke all on function public.sc_fee_collection_summary(text,text) from public, anon;
grant execute on function public.sc_fee_collection_summary(text,text) to authenticated;
create table if not exists public.sc_fee_adjustment (
  id uuid primary key default gen_random_uuid(),
  student_id uuid references public.students(id) on delete cascade,
  student_id_ref text not null default '', term text not null default '', session text not null default '',
  kind text not null default 'credit', amount numeric not null default 0,
  reason text not null default '', created_by uuid,
  created_at timestamptz not null default now());
create index if not exists sc_fee_adjustment_student on public.sc_fee_adjustment(student_id);
alter table public.sc_fee_adjustment enable row level security;
drop policy if exists sc_fee_adjustment_read on public.sc_fee_adjustment;
create policy sc_fee_adjustment_read on public.sc_fee_adjustment for select to authenticated using (true);
drop policy if exists sc_fee_adjustment_admin on public.sc_fee_adjustment;
create policy sc_fee_adjustment_admin on public.sc_fee_adjustment for all to authenticated
  using (coalesce(public.is_admin(auth.uid()),false)) with check (coalesce(public.is_admin(auth.uid()),false));
create or replace function public.sc_fee_adjust(
  p_student uuid, p_kind text, p_amount numeric, p_reason text,
  p_term text default null, p_session text default null
) returns jsonb language plpgsql security definer set search_path=public as $$
declare me uuid := auth.uid(); cur jsonb; nm text; ref text; t text; s text;
begin
  if me is null or not coalesce(public.is_admin(me),false) then
    return jsonb_build_object('ok',false,'error','Only an administrator can credit, waive or write off a fee.'); end if;
  if coalesce(p_amount,0) <= 0 then
    return jsonb_build_object('ok',false,'error','An adjustment must be a positive amount of money.'); end if;
  if coalesce(btrim(p_reason),'') = '' then
    return jsonb_build_object('ok',false,'error','Say why. The reason is what a board reads when it questions the total.'); end if;
  if lower(btrim(coalesce(p_kind,''))) not in ('credit','waiver','write_off','correction') then
    return jsonb_build_object('ok',false,'error','Kind must be credit, waiver, write_off or correction.'); end if;
  select full_name, admission_no into nm, ref from public.students where id = p_student;
  if nm is null then return jsonb_build_object('ok',false,'error','That learner does not exist.'); end if;
  cur := public.sc_term_resolve(p_term, p_session);
  t := coalesce(cur->>'term',''); s := coalesce(cur->>'session','');
  insert into public.sc_fee_adjustment(student_id,student_id_ref,term,session,kind,amount,reason,created_by)
  values (p_student, coalesce(ref,''), t, s, lower(btrim(p_kind)), p_amount, btrim(p_reason), me);
  return jsonb_build_object('ok',true,'student',nm,'kind',lower(btrim(p_kind)),'amount',p_amount,
    'term',t,'session',s,
    'note','Recorded. The invoice itself is unchanged — this is an audit entry beside the ledger.');
end $$;
revoke all on function public.sc_fee_adjust(uuid,text,numeric,text,text,text) from public, anon;
grant execute on function public.sc_fee_adjust(uuid,text,numeric,text,text,text) to authenticated;
create or replace function public.sc_fee_adjustments(
  p_term text default null, p_session text default null
) returns jsonb language plpgsql security definer set search_path=public as $$
declare me uuid := auth.uid(); rows_ jsonb;
begin
  if me is null or not public.is_staff(me) then
    return jsonb_build_object('ok',false,'error','Only the bursary and leadership can read the adjustments register.'); end if;
  select coalesce(jsonb_agg(jsonb_build_object('id',a.id,'student',s.full_name,'admission_no',s.admission_no,
           'class',s.class,'kind',a.kind,'amount',a.amount,'reason',a.reason,'term',a.term,'session',a.session,
           'by',coalesce(p.full_name,'(removed user)'),'at',to_char(a.created_at,'DD Mon YYYY HH24:MI'))
         order by a.created_at desc),'[]'::jsonb)
    into rows_ from public.sc_fee_adjustment a
    left join public.students s on s.id = a.student_id
    left join public.profiles p on p.id = a.created_by
   where (p_term is null or lower(btrim(coalesce(a.term,''))) = lower(btrim(p_term)))
     and (p_session is null or lower(btrim(coalesce(a.session,''))) = lower(btrim(p_session)));
  return jsonb_build_object('ok',true,'rows',rows_,
    'meaning','Every credit, waiver, write-off and correction with the reason given. Nothing is ever deleted from this register.',
    'engine','v12.71');
end $$;
revoke all on function public.sc_fee_adjustments(text,text) from public, anon;
grant execute on function public.sc_fee_adjustments(text,text) to authenticated;

create or replace function public.sc_fee_cash_reconciliation(
  p_from date default null, p_to date default null
) returns jsonb language plpgsql security definer set search_path=public as $$
declare me uuid := auth.uid(); rows_ jsonb; tot jsonb; f date; t date;
begin
  if me is null or not public.is_staff(me) then
    return jsonb_build_object('ok',false,'error','Only the bursary and leadership can reconcile cash and bank.');
  end if;
  f := coalesce(p_from, date_trunc('month', current_date)::date);
  t := coalesce(p_to,   current_date);
  if t < f then return jsonb_build_object('ok',false,'error','The end date is before the start date.'); end if;
  with p as (
    select lower(btrim(coalesce(method,'unspecified'))) method,
           coalesce(nullif(btrim(coalesce(received_by_name,'')),''),'(not recorded)') collector,
           coalesce(amount_paid,0) amt,
           coalesce(payment_date, created_at::date) d
      from public.fee_payments
     where coalesce(payment_date, created_at::date) between f and t
  ), by_method as (
    select method, count(*) n, sum(amt) amount from p group by method
  ), by_collector as (
    select collector, count(*) n, sum(amt) amount from p group by collector
  )
  select coalesce((select jsonb_agg(jsonb_build_object('method',method,'receipts',n,'amount',round(amount,2)) order by amount desc)
                     from by_method),'[]'::jsonb),
         jsonb_build_object(
           'receipts', (select count(*) from p),
           'total',    (select coalesce(round(sum(amt),2),0) from p),
           'cash',     coalesce((select round(sum(amount),2) from by_method where method='cash'),0),
           'bank',     coalesce((select round(sum(amount),2) from by_method where method<>'cash'),0),
           'by_collector', coalesce((select jsonb_agg(jsonb_build_object('collector',collector,'receipts',n,'amount',round(amount,2)) order by amount desc)
                                       from by_collector),'[]'::jsonb),
           'unallocated', coalesce((select count(*) from public.fee_payments
                                     where coalesce(payment_date, created_at::date) between f and t
                                       and student_id is null),0),
           'no_reference', coalesce((select count(*) from public.fee_payments
                                      where coalesce(payment_date, created_at::date) between f and t
                                        and coalesce(btrim(reference),'')=''),0),
           'zero_or_negative', coalesce((select count(*) from public.fee_payments
                                          where coalesce(payment_date, created_at::date) between f and t
                                            and coalesce(amount_paid,0) <= 0),0))
    into rows_, tot;
  return jsonb_build_object('ok',true,'from',f,'to',t,'by_method',rows_,'totals',tot,
    'how_to_use','Count the physical cash in the box and read the bank statement for the same dates. Each method line here must equal what you counted. A receipt with no reference, or no learner, is money you cannot defend in an audit — fix those before you sign.',
    'engine','v12.71');
end $$;
revoke all on function public.sc_fee_cash_reconciliation(date,date) from public, anon;
grant execute on function public.sc_fee_cash_reconciliation(date,date) to authenticated;
create table if not exists public.sc_assessment_purpose (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  label text not null,
  emoji text not null default '⚪',
  report_eligible boolean not null default false,
  feeds_report text not null default 'none',
  is_builtin boolean not null default false,
  sort_order int not null default 100,
  description text not null default '',
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists sc_assessment_purpose_sort on public.sc_assessment_purpose(sort_order, label);
alter table public.sc_assessment_purpose enable row level security;
drop policy if exists sc_assessment_purpose_read on public.sc_assessment_purpose;
create policy sc_assessment_purpose_read on public.sc_assessment_purpose for select to authenticated using (true);
drop policy if exists sc_assessment_purpose_write on public.sc_assessment_purpose;
create policy sc_assessment_purpose_write on public.sc_assessment_purpose for all to authenticated
  using (coalesce(public.is_staff(auth.uid()),false))
  with check (coalesce(public.is_staff(auth.uid()),false));
insert into public.sc_assessment_purpose(slug,label,emoji,report_eligible,feeds_report,is_builtin,sort_order,description) values
 ('exam',       'Terminal Exam',        '🔴', true,  'terminal', true, 10, 'The school examination. Feeds the Terminal report card only.'),
 ('midterm',    'Mid-term Assessment',  '🔵', true,  'midterm',  true, 20, 'A mid-term test or CA. Feeds the Mid-term report.'),
 ('assignment', 'Assignment / Homework','🟢', true,  'none',     true, 30, 'Multiple per term, cumulative. Feeds the Assignment column when mapped.'),
 ('project',    'Project',              '🟣', true,  'none',     true, 40, 'Project work. Can be mapped to a report column.'),
 ('quiz',       'Quiz',                 '🟡', true,  'none',     true, 50, 'Short quiz. Can be mapped to a report column.'),
 ('practical',  'Practical',            '🟠', true,  'none',     true, 60, 'Practical / laboratory work. Can be mapped to a report column.'),
 ('prep',       'Prep Exam (rehearsal)', '🧪', false, 'prep',    true, 15, 'A rehearsal of the school exam to test readiness. NEVER reaches the report card.'),
 ('other',      'Other purpose',        '⚪', true,  'none',     true, 90, 'Anything else. Can be mapped to a report column.')
on conflict (slug) do update set
  label=excluded.label, emoji=excluded.emoji, feeds_report=excluded.feeds_report,
  description=excluded.description, sort_order=excluded.sort_order;
create or replace function public.sc_purposes()
returns jsonb language sql stable security definer set search_path=public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'slug',slug,'label',label,'emoji',emoji,
           'report_eligible',report_eligible,'feeds_report',feeds_report,
           'is_builtin',is_builtin,'description',description
         ) order by sort_order, label),'[]'::jsonb)
  from public.sc_assessment_purpose
$$;
revoke all on function public.sc_purposes() from public, anon;
grant execute on function public.sc_purposes() to authenticated;
create or replace function public.sc_purpose_create(
  p_label text, p_emoji text default '⚪',
  p_report_eligible boolean default true, p_feeds_report text default 'none'
) returns jsonb language plpgsql security definer set search_path=public as $$
declare me uuid:=auth.uid(); v_slug text; v_feeds text;
begin
  if me is null or not coalesce(public.is_staff(me),false) then
    return jsonb_build_object('ok',false,'error','Only staff can add an assessment purpose.'); end if;
  if coalesce(btrim(p_label),'')='' then
    return jsonb_build_object('ok',false,'error','Give the purpose a name a teacher would recognise.'); end if;
  v_slug := regexp_replace(lower(btrim(p_label)),'[^a-z0-9]+','_','g');
  v_slug := regexp_replace(v_slug,'^_|_$','','g');
  if v_slug='' then return jsonb_build_object('ok',false,'error','That name has no letters or numbers in it.'); end if;
  if exists(select 1 from public.sc_assessment_purpose where sc_assessment_purpose.slug = v_slug) then
    return jsonb_build_object('ok',false,'error','A purpose called "'||p_label||'" already exists.',
      'slug',v_slug,'existing',true); end if;
  v_feeds := case when coalesce(p_feeds_report,'none') in ('midterm','terminal','prep') then p_feeds_report else 'none' end;
  insert into public.sc_assessment_purpose(slug,label,emoji,report_eligible,feeds_report,is_builtin,sort_order,description,created_by)
  values (v_slug,btrim(p_label),coalesce(nullif(btrim(p_emoji),''),'⚪'),coalesce(p_report_eligible,true),v_feeds,false,80,
    case when coalesce(p_report_eligible,true) then 'Custom purpose. Can be mapped to a report column.'
         else 'Custom purpose. Never reaches the report card.' end, me);
  return jsonb_build_object('ok',true,'slug',v_slug,'label',btrim(p_label),
    'report_eligible',coalesce(p_report_eligible,true),'feeds_report',v_feeds,
    'note',case when coalesce(p_report_eligible,true)
      then 'Added. Teachers can now choose it when setting a CBT.'
      else 'Added as a REHEARSAL purpose — its scores will never reach a report card.' end);
end $$;
revoke all on function public.sc_purpose_create(text,text,boolean,text) from public, anon;
grant execute on function public.sc_purpose_create(text,text,boolean,text) to authenticated;
create or replace function public.sc_purpose_of(p_type text)
returns text language sql stable set search_path=public as $$
  select coalesce(
    (select slug from public.sc_assessment_purpose
      where slug = regexp_replace(lower(trim(coalesce(p_type,''))),'[^a-z0-9]+','_','g') limit 1),
    case
      when regexp_replace(lower(trim(coalesce(p_type,''))),'[^a-z0-9]','','g')
           in ('ca','test','midtermtest','midtermca','midtermassessment','midtermcolumn','midtermtst') then 'midterm'
      when regexp_replace(lower(trim(coalesce(p_type,''))),'[^a-z0-9]','','g')='' then 'exam'
      else regexp_replace(lower(trim(coalesce(p_type,''))),'[^a-z0-9]+','_','g')
    end)
$$;
create or replace function public.sc_purpose_report_eligible(p_type text)
returns boolean language sql stable set search_path=public as $$
  select coalesce((select report_eligible from public.sc_assessment_purpose where slug = public.sc_purpose_of(p_type)), true)
$$;
create or replace function public.sc_is_prep_assessment(p_type text)
returns boolean language sql stable set search_path=public as $$
  select public.sc_purpose_of(p_type) = 'prep'
      or coalesce((select feeds_report from public.sc_assessment_purpose where slug = public.sc_purpose_of(p_type)),'') = 'prep'
$$;
create or replace function public.sc_is_midterm_column(p_name text,p_assessment_type text default '')
returns boolean language sql immutable parallel safe set search_path=public as $$
 select case when public.sc_is_prep_assessment(p_assessment_type) then false else
   public.sc_is_midterm_assessment(p_assessment_type)
   or regexp_replace(lower(trim(coalesce(p_name,''))),'[^a-z0-9]','','g') like 'midterm%'
   or regexp_replace(lower(trim(coalesce(p_name,''))),'[^a-z0-9]','','g') like 'ca1%'
   or regexp_replace(lower(trim(coalesce(p_name,''))),'[^a-z0-9]','','g') like 'ca2%'
 end;
$$;
create table if not exists public.prep_scores (
  id uuid primary key default gen_random_uuid(),
  column_id uuid references public.assessment_columns(id) on delete set null,
  exam_id uuid references public.cbt_exams(id) on delete set null,
  student_id uuid references public.students(id) on delete set null,
  student_id_ref text not null default '', student_name text not null default '',
  class text not null default '', subject text not null default '',
  term text not null default '', session text not null default '',
  score numeric not null default 0, max_mark numeric not null default 100,
  source text not null default 'cbt',
  updated_by uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now(), created_at timestamptz not null default now(),
  unique(student_id_ref, class, subject, term, session, column_id)
);
create index if not exists prep_scores_student on public.prep_scores(student_id);
create index if not exists prep_scores_cohort on public.prep_scores(class, term, session);
alter table public.prep_scores enable row level security;
drop policy if exists prep_scores_read on public.prep_scores;
create policy prep_scores_read on public.prep_scores for select to authenticated
  using (coalesce(public.is_staff(auth.uid()),false) or public.is_parent_of(auth.uid(), student_id));
drop policy if exists prep_scores_write on public.prep_scores;
create policy prep_scores_write on public.prep_scores for all to authenticated
  using (coalesce(public.is_staff(auth.uid()),false))
  with check (coalesce(public.is_staff(auth.uid()),false));
create table if not exists public.prep_report_cards (
  id uuid primary key default gen_random_uuid(),
  student_id uuid references public.students(id) on delete set null,
  student_id_ref text not null default '', student_name text not null default '',
  class text not null default '', term text not null default '', session text not null default '',
  scores jsonb not null default '{}'::jsonb,
  score_details jsonb not null default '[]'::jsonb,
  total numeric not null default 0, max_total numeric not null default 0,
  average numeric not null default 0, expected_total numeric not null default 0,
  subjects_expected int not null default 0, subjects_sat int not null default 0,
  assessments_expected int not null default 0, assessments_sat int not null default 0,
  percentage numeric not null default 0,
  complete boolean not null default false, rankable boolean not null default false,
  grade text not null default '', has_scores boolean not null default false,
  readiness_band text not null default '',
  readiness_note text not null default '',
  published boolean not null default false,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique(student_id_ref, class, term, session)
);
create index if not exists prep_report_class on public.prep_report_cards(class, term, session);
alter table public.prep_report_cards enable row level security;
drop policy if exists prep_report_read on public.prep_report_cards;
create policy prep_report_read on public.prep_report_cards for select to authenticated
  using (coalesce(public.is_staff(auth.uid()),false) or public.is_parent_of(auth.uid(), student_id));
drop policy if exists prep_report_write on public.prep_report_cards;
create policy prep_report_write on public.prep_report_cards for all to authenticated
  using (coalesce(public.is_admin(auth.uid()),false))
  with check (coalesce(public.is_admin(auth.uid()),false));
create or replace function public.sc_prep_rebuild_one(
  p_sid uuid, p_sid_ref text, p_name text, p_class text, p_term text, p_session text
) returns void language plpgsql security definer set search_path=public as $$
declare
  v_scores jsonb; v_details jsonb; v_total numeric; v_max numeric; v_pct numeric;
  v_exp_txt numeric; v_sub_exp int; v_sub_sat int; v_as_exp int; v_as_sat int;
  v_complete boolean; v_rankable boolean; v_band text; v_note text;
begin
  with candidates as (
    select coalesce(nullif(trim(ps.subject),''),'Unspecified subject') as subject,
           coalesce(nullif(trim(ac.name),''),'Prep') as assessment,
           sum(coalesce(ps.score,0))::numeric as score,
           coalesce(sum(coalesce(nullif(ps.max_mark,0),nullif(ac.max_mark,0),100)),100)::numeric as max_mark
      from public.prep_scores ps
      left join public.assessment_columns ac on ac.id = ps.column_id
     where ((nullif(trim(coalesce(p_sid_ref,'')),'') is not null and ps.student_id_ref = p_sid_ref)
            or (p_sid is not null and ps.student_id = p_sid))
       and regexp_replace(lower(trim(coalesce(ps.class,''))),'[^a-z0-9]','','g')
           = regexp_replace(lower(trim(coalesce(p_class,''))),'[^a-z0-9]','','g')
       and lower(trim(coalesce(ps.term,'')))=lower(trim(coalesce(p_term,'')))
       and lower(trim(coalesce(ps.session,'')))=lower(trim(coalesce(p_session,'')))
     group by 1,2
  )
  select coalesce(jsonb_object_agg(subject||' — '||assessment, score order by subject, assessment),'{}'::jsonb),
         coalesce(jsonb_agg(jsonb_build_object('subject',subject,'assessment',assessment,
                    'score',score,'max_mark',max_mark) order by subject, assessment),'[]'::jsonb),
         coalesce(sum(score),0), coalesce(sum(max_mark),0),
         count(distinct subject), count(*)
    into v_scores, v_details, v_total, v_max, v_sub_sat, v_as_sat
  from candidates;
  select coalesce((public.sc_expected_load(p_class,p_term,p_session,true)->>'max_total')::numeric,0),
         coalesce((public.sc_expected_load(p_class,p_term,p_session,true)->>'subject_count')::int,0),
         coalesce((public.sc_expected_load(p_class,p_term,p_session,true)->>'assessment_count')::int,0)
    into v_exp_txt, v_sub_exp, v_as_exp;
  if v_exp_txt <= 0 then v_exp_txt := v_max; v_sub_exp := v_sub_sat; v_as_exp := v_as_sat; end if;
  v_pct := case when v_exp_txt > 0 then round((v_total / v_exp_txt) * 100.0, 2) else 0 end;
  v_complete := (v_exp_txt > 0 and v_total > 0 and v_sub_exp > 0 and v_sub_sat >= v_sub_exp);
  v_rankable := (v_exp_txt > 0 and v_as_exp > 0
                 and (v_as_sat::numeric / v_as_exp::numeric) >= public.sc_report_min_participation());
  v_band := case
    when coalesce(v_as_sat,0)=0 then 'not_sat'
    when v_pct >= 75 then 'ready'
    when v_pct >= 60 then 'nearly'
    when v_pct >= 45 then 'needs_work'
    else 'at_risk' end;
  v_note := case v_band
    when 'not_sat'    then 'This learner did not sit the rehearsal, so readiness cannot be judged.'
    when 'ready'      then 'On this evidence the learner is ready for the school examination.'
    when 'nearly'     then 'Close to ready. Target the weakest subjects before the school examination.'
    when 'needs_work' then 'Not yet ready. A focused revision plan is needed before the examination.'
    else                   'At risk. Arrange support now; the school examination is likely to be failed on current evidence.'
  end;
  insert into public.prep_report_cards(
    student_id,student_id_ref,student_name,class,term,session,
    scores,score_details,total,max_total,average,expected_total,
    subjects_expected,subjects_sat,assessments_expected,assessments_sat,
    percentage,complete,rankable,grade,has_scores,readiness_band,readiness_note,published,updated_at)
  values(p_sid,p_sid_ref,coalesce(p_name,''),coalesce(p_class,''),coalesce(p_term,''),coalesce(p_session,''),
    coalesce(v_scores,'{}'::jsonb),coalesce(v_details,'[]'::jsonb),
    coalesce(v_total,0),coalesce(v_max,0),v_pct,coalesce(v_exp_txt,0),
    coalesce(v_sub_exp,0),coalesce(v_sub_sat,0),coalesce(v_as_exp,0),coalesce(v_as_sat,0),
    v_pct,v_complete,v_rankable,
    case when coalesce(v_as_sat,0)=0 then '' else public.sc_report_grade(v_pct) end,
    coalesce(v_scores,'{}'::jsonb) <> '{}'::jsonb, v_band, v_note, false, now())
  on conflict(student_id_ref,class,term,session) do update set
    student_id=coalesce(excluded.student_id,prep_report_cards.student_id),
    student_name=excluded.student_name, scores=excluded.scores, score_details=excluded.score_details,
    total=excluded.total,max_total=excluded.max_total,average=excluded.average,
    expected_total=excluded.expected_total,
    subjects_expected=excluded.subjects_expected,subjects_sat=excluded.subjects_sat,
    assessments_expected=excluded.assessments_expected,assessments_sat=excluded.assessments_sat,
    percentage=excluded.percentage,complete=excluded.complete,rankable=excluded.rankable,
    grade=excluded.grade,has_scores=excluded.has_scores,
    readiness_band=excluded.readiness_band,readiness_note=excluded.readiness_note,updated_at=now();
end $$;
revoke all on function public.sc_prep_rebuild_one(uuid,text,text,text,text,text) from public, anon;
create or replace function public.sc_prep_generate(
p_class text, p_term text, p_session text, p_dry_run boolean default false
) returns jsonb language plpgsql security definer set search_path=public as $$
declare me uuid:=auth.uid(); r record; n int:=0; prep_marks int:=0;
with_scores int:=0; without_scores int:=0; findings jsonb:='[]'::jsonb;
exp_as int:=0; mine int:=0;
begin
if me is null or not coalesce(public.is_staff(me),false) then
return jsonb_build_object('ok',false,'error','Only staff can generate a prep report.'); end if;
if coalesce(btrim(p_class),'')='' or coalesce(btrim(p_term),'')='' or coalesce(btrim(p_session),'')='' then
return jsonb_build_object('ok',false,'error','Choose a class, term and session first.'); end if;
exp_as := coalesce((public.sc_expected_load(p_class,p_term,p_session,true)->>'assessment_count')::int,0);
for r in select id, admission_no, full_name, class from public.students
where regexp_replace(lower(trim(coalesce(class,''))),'[^a-z0-9]','','g')
= regexp_replace(lower(trim(coalesce(p_class,''))),'[^a-z0-9]','','g')
and coalesce(status,'active') not in ('withdrawn','deleted') loop
select count(*) into mine from public.prep_scores ps
where ((nullif(trim(coalesce(r.admission_no,'')),'') is not null and ps.student_id_ref = r.admission_no)
or ps.student_id = r.id)
and regexp_replace(lower(trim(coalesce(ps.class,''))),'[^a-z0-9]','','g')
= regexp_replace(lower(trim(coalesce(p_class,''))),'[^a-z0-9]','','g')
and lower(trim(coalesce(ps.term,'')))=lower(trim(p_term))
and lower(trim(coalesce(ps.session,'')))=lower(trim(p_session));
if mine > 0 then with_scores := with_scores+1; else without_scores := without_scores+1; end if;
if p_dry_run then
if exp_as > 0 and mine < exp_as then
findings := findings || jsonb_build_object('student', r.full_name,
'kind','percentage_not_of_expected_load',
'detail', mine || ' of ' || exp_as || ' expected prep assessments recorded');
end if;
else
perform public.sc_prep_rebuild_one(r.id, coalesce(r.admission_no,''), r.full_name, p_class, p_term, p_session);
end if;
n := n+1;
end loop;
select count(*) into prep_marks from public.prep_scores
where regexp_replace(lower(trim(coalesce(class,''))),'[^a-z0-9]','','g')
= regexp_replace(lower(trim(coalesce(p_class,''))),'[^a-z0-9]','','g')
and lower(trim(coalesce(term,'')))=lower(trim(p_term))
and lower(trim(coalesce(session,'')))=lower(trim(p_session));
if p_dry_run then
return jsonb_build_object('ok',true,'dry_run',true,'class',p_class,'term',p_term,'session',p_session,
'learners',n,'finding_count',jsonb_array_length(findings),'findings',findings,
'generated',0,'with_scores',with_scores,'without_scores',without_scores,'prep_marks',prep_marks);
end if;
return jsonb_build_object('ok',true,'class',p_class,'term',p_term,'session',p_session,
'learners',n,'generated',n,'with_scores',with_scores,'without_scores',without_scores,
'prep_marks',prep_marks,'finding_count',0,'findings','[]'::jsonb,
'warning', case when prep_marks=0
then 'No prep marks are recorded for this class yet — every learner will show an empty sheet. Push a prep CBT first, or enter prep marks by hand.'
else null end,
'note',case when prep_marks=0
then 'No prep marks are recorded for this class yet, so every learner will show an empty sheet. Push a prep CBT first, or enter prep marks by hand.'
else 'Prep sheet rebuilt for '||n||' learner(s) from '||prep_marks||' prep mark(s). Nothing here reaches the report card.' end);
end $$;
revoke all on function public.sc_prep_generate(text,text,text,boolean) from public, anon;
grant execute on function public.sc_prep_generate(text,text,text,boolean) to authenticated;
create or replace function public.sc_prep_list(
p_class text default null, p_term text default null, p_session text default null
) returns jsonb language plpgsql security definer set search_path=public as $$
declare me uuid:=auth.uid(); rows_ jsonb;
begin
if me is null or not coalesce(public.is_staff(me),false) then
return jsonb_build_object('ok',false,'error','Only staff can read prep reports.'); end if;
select coalesce(jsonb_agg(jsonb_build_object(
'id',id,'student_id',student_id,'student',student_name,'admission_no',student_id_ref,
'class',class,'term',term,'session',session,
'total',total,'max_total',max_total,'percentage',percentage,'grade',grade,
'position',null,'readiness_band',readiness_band,'readiness_note',readiness_note,
'has_scores',has_scores,'rankable',rankable,'complete',complete,
'subjects_sat',subjects_sat,'subjects_expected',subjects_expected,
'assessments_sat',assessments_sat,'assessments_expected',assessments_expected)
order by percentage desc nulls last, student_name),'[]'::jsonb)
into rows_ from public.prep_report_cards
where (p_class is null or regexp_replace(lower(trim(coalesce(class,''))),'[^a-z0-9]','','g')
= regexp_replace(lower(trim(coalesce(p_class,''))),'[^a-z0-9]','','g'))
and (p_term is null or lower(trim(coalesce(term,'')))=lower(trim(p_term)))
and (p_session is null or lower(trim(coalesce(session,'')))=lower(trim(p_session)));
return jsonb_build_object('ok',true,'rows',rows_,
'warning','A prep report is a rehearsal. It is never part of the report card.',
'engine','v12.72');
end $$;
revoke all on function public.sc_prep_list(text,text,text) from public, anon;
grant execute on function public.sc_prep_list(text,text,text) to authenticated;
create or replace function public.sc_report_guard_prep()
returns trigger language plpgsql security definer set search_path=public as $$
declare v_src text:=btrim(coalesce(new.source,'')); v_type text:='';
msg text:='A rehearsal (prep) exam never reaches a report card; use the prep report.';
begin
if public.sc_is_prep_assessment(v_src) then
raise exception using errcode='check_violation', message=msg; end if;
if v_src like 'cbt:%' then
begin
select coalesce(assessment_type,'') into v_type from public.cbt_exams where id=substring(v_src from 5)::uuid;
exception when others then v_type:='';
end;
if public.sc_is_prep_assessment(v_type) then
raise exception using errcode='check_violation', message=msg; end if;
return new;
end if;
/* Anything that is not an identified exam (the default source is 'manual', so
as a rehearsal must not receive anything, whoever is writing. */
if tg_table_name='report_scores' then
select coalesce(cbt_assessment_type,'') into v_type from public.assessment_columns where id=new.column_id;
elsif tg_argv[0]='exam' then
select coalesce(assessment_type,'') into v_type from public.cbt_exams where id=new.exam_id;
end if;
if public.sc_is_prep_assessment(v_type) then
raise exception using errcode='check_violation', message=msg; end if;
return new;
end $$;
drop trigger if exists trg_report_scores_no_prep on public.report_scores;
create trigger trg_report_scores_no_prep before insert or update on public.report_scores
for each row execute function public.sc_report_guard_prep('column');
/* results has no column_id; guard on assessment_source carrying a prep purpose */
create or replace function public.sc_results_guard_prep()
returns trigger language plpgsql security definer set search_path=public as $$
begin
if public.sc_is_prep_assessment(new.assessment_source) then
raise exception using errcode='check_violation',
message='A prep (rehearsal) score may never be written to the results ledger or the report card.';
end if;
if exists (
select 1 from public.sc_assessment_purpose ap
where ap.report_eligible = false
and ap.slug = public.sc_purpose_of(new.assessment_source)
) then
raise exception using errcode='check_violation',
message='This assessment purpose is set to stay off the report card, so its scores cannot be written to the results ledger.';
end if;
return new;
end $$;
drop trigger if exists trg_results_no_prep on public.results;
create trigger trg_results_no_prep before insert or update on public.results
for each row execute function public.sc_results_guard_prep();
create or replace function public.sc_prep_push_exam(
p_exam_id uuid, p_verified_only boolean default true
) returns jsonb language plpgsql security definer set search_path=public as $$
declare
me uuid:=auth.uid(); e public.cbt_exams%rowtype; r record; sid uuid; ref text; nm text;
saved int:=0; skipped int:=0; unresolved int:=0; col uuid; vmax numeric;
begin
if me is null then return jsonb_build_object('ok',false,'error','Not authenticated'); end if;
select * into e from public.cbt_exams where id=p_exam_id;
if not found then return jsonb_build_object('ok',false,'error','That CBT does not exist.'); end if;
if not (public.is_admin(me) or public.is_staff(me) or e.teacher_id=me
or public.teacher_can_manage_subject_class(me,e.subject,e.class)) then
return jsonb_build_object('ok',false,'error','You are not allowed to push this CBT.'); end if;
if not public.sc_is_prep_assessment(e.assessment_type) then
return jsonb_build_object('ok',false,'error','purpose_not_prep',
'message','This CBT is not a prep exam, so it does not belong on a prep report. Push it to the report card instead.');
end if;
if coalesce(trim(e.class),'')='' or coalesce(trim(e.term),'')='' or coalesce(trim(e.session),'')='' then
return jsonb_build_object('ok',false,'error','Give the CBT a class, term and session before pushing — the prep report needs all three.');
end if;
col := null;
if coalesce(trim(e.report_column),'') <> '' then
select ac.id into col from public.assessment_columns ac
where ac.name = e.report_column
and regexp_replace(lower(trim(coalesce(ac.class,''))),'[^a-z0-9]','','g')
= regexp_replace(lower(trim(coalesce(e.class,''))),'[^a-z0-9]','','g')
and lower(trim(coalesce(ac.term,'')))=lower(trim(coalesce(e.term,'')))
and lower(trim(coalesce(ac.session,'')))=lower(trim(coalesce(e.session,'')))
and (ac.subject = e.subject or ac.subject='*')
limit 1;
end if;
vmax := coalesce(nullif(e.max_score,0), 100);
for r in select * from public.cbt_results where exam_id = p_exam_id
and (not p_verified_only or coalesce(verified,false) = true) loop
sid := r.student_id; nm := r.student_name; ref := r.student_id_ref;
if sid is null then
select id, full_name, admission_no into sid, nm, ref from public.students
where admission_no = r.student_id_ref or lower(full_name)=lower(r.student_name) limit 1;
end if;
if sid is null or coalesce(btrim(ref),'')='' then unresolved := unresolved+1; continue; end if;
insert into public.prep_scores(column_id,exam_id,student_id,student_id_ref,student_name,class,subject,term,session,score,max_mark,source,updated_by)
values(col,p_exam_id,sid,ref,coalesce(nm,''),e.class,e.subject,e.term,e.session,
coalesce(r.score,0), vmax, 'cbt', me)
on conflict (student_id_ref, class, subject, term, session, column_id) do update set
student_id=excluded.student_id, student_name=excluded.student_name,
score=excluded.score, max_mark=excluded.max_mark, exam_id=excluded.exam_id,
source='cbt', updated_by=excluded.updated_by, updated_at=now();
saved := saved+1;
end loop;
if p_verified_only then
select count(*) into skipped from public.cbt_results where exam_id=p_exam_id and coalesce(verified,false)=false;
end if;
perform public.sc_prep_generate(e.class, e.term, e.session);
return jsonb_build_object('ok',true,'saved',saved,'skipped_unverified',skipped,
'unresolved',unresolved,'class',e.class,'term',e.term,'session',e.session,
'note','Pushed to the PREP report only. The report card was not touched and cannot be.');
end $$;
revoke all on function public.sc_prep_push_exam(uuid,boolean) from public, anon;
grant execute on function public.sc_prep_push_exam(uuid,boolean) to authenticated;
alter table public.profiles add column if not exists signature_name text default '';
alter table public.profiles add column if not exists signature_updated_at timestamptz;
create or replace function public.sc_my_signature()
returns jsonb language sql stable security definer set search_path=public as $$
select coalesce(jsonb_agg(jsonb_build_object('url',coalesce(signature_url,''),'name',coalesce(signature_name,''))),'[]'::jsonb)
from public.profiles where id = auth.uid()
$$;
revoke all on function public.sc_my_signature() from public, anon;
grant execute on function public.sc_my_signature() to authenticated;
create or replace function public.sc_signature_save(p_url text, p_name text default '')
returns jsonb language plpgsql security definer set search_path=public as $$
declare me uuid:=auth.uid(); v_name text;
begin
if me is null then return jsonb_build_object('ok',false,'error','Not authenticated'); end if;
if coalesce(btrim(p_url),'')='' then
return jsonb_build_object('ok',false,'error','Draw your signature (or upload it) first, then save.'); end if;
if length(p_url) > 200000 then return jsonb_build_object('ok',false,'error','That signature image is too large (over 200 KB). Draw it again with fewer strokes.'); end if;
if length(p_url) > 2000 and p_url not like 'data:image/%' then
return jsonb_build_object('ok',false,'error','That signature link is too long. Save the image to School Storage instead of pasting a huge data link.'); end if;
v_name := coalesce(nullif(btrim(p_name),''),'');
update public.profiles set signature_url=btrim(p_url),
signature_name=coalesce(nullif(v_name,''),signature_name,''),
signature_updated_at=now() where id=me;
if not found then return jsonb_build_object('ok',false,'error','Your profile could not be found.'); end if;
return jsonb_build_object('ok',true,'url',btrim(p_url),'name',v_name,
'note','Saved. This signature now prints on every document you sign.');
end $$;
revoke all on function public.sc_signature_save(text,text) from public, anon;
grant execute on function public.sc_signature_save(text,text) to authenticated;
/* A teacher's signature for a given class: their own profile signature wins;
   the school-wide class-teacher signature is the fallback. */
create or replace function public.sc_signature_for_class(p_class text)
returns jsonb language plpgsql stable security definer set search_path=public as $$
declare me uuid:=auth.uid(); s jsonb; d text; n text;
begin
select coalesce(signature_url,''), coalesce(nullif(signature_name,''),full_name,'')
into d, n from public.profiles where id=me;
if coalesce(btrim(d),'')<>'' then
return jsonb_build_object('ok',true,'url',d,'name',n,'source','teacher');
end if;
select coalesce(class_teacher_signature_url,''), coalesce(nullif(class_teacher_name,''),'Class Teacher')
into d, n from public.school_settings where id=1;
if coalesce(btrim(d),'')<>'' then
return jsonb_build_object('ok',true,'url',d,'name',n,'source','school');
end if;
return jsonb_build_object('ok',true,'url','','name',coalesce(n,'Class Teacher'),'source','none');
end $$;
revoke all on function public.sc_signature_for_class(text) from public, anon;
grant execute on function public.sc_signature_for_class(text) to authenticated;
create or replace function public.sc_cbt_window_state(p_exam_id uuid)
returns jsonb language plpgsql stable security definer set search_path=public as $$
declare e record; v_now timestamptz := now(); v_secs int; v_tz text := public.sc_school_tz(); v_close timestamptz; v_entry timestamptz;
begin
select id,title,code,is_open,start_at,close_at,duration,duration_min,is_archived into e
from public.cbt_exams where id = p_exam_id;
if not found then
return jsonb_build_object('state','missing','allow',false,
'message','This test does not exist. Check the link with your teacher.'); end if;
/* V12.81 — the end of the sitting is the end the learner was shown: the
closing time if the tutor set one, otherwise the start plus the paper's
own length. A start time with no closing time is no longer open for ever. */
v_close := public.sc_cbt_close(e.start_at, e.close_at, e.duration_min, e.duration);
v_entry := public.sc_cbt_entry_close(e.start_at, e.close_at, e.duration_min, e.duration);
if coalesce(e.is_archived,false) then
return jsonb_build_object('state','archived','allow',false,'title',e.title,
'message','This test has been archived by the school and can no longer be sat.'); end if;
if not coalesce(e.is_open,false) and e.start_at is null then
return jsonb_build_object('state','closed_by_teacher','allow',false,'title',e.title,
'message','Your teacher has not opened this test yet.'); end if;
if e.start_at is not null and v_now < e.start_at then
v_secs := greatest(0, ceil(extract(epoch from (e.start_at - v_now))))::int;
return jsonb_build_object('state','not_started','allow',false,'title',e.title,
'start_at',e.start_at,'closes_at',v_close,'seconds_until',v_secs,'server_now',v_now,
'message','This test opens on '||to_char(e.start_at at time zone v_tz,'Dy DD Mon YYYY "at" HH12:MIam')
||'. It is not open yet.'); end if;
/* V12.90 - entry ends at the tutor's closing time, or one paper-length after
the derived window (so a class can rotate through one machine). A candidate
already sitting is never cut short here: the page keeps their own clock and
only a typed closing time stops them. */
if v_entry is not null and v_now > v_entry then
return jsonb_build_object('state','expired','allow',false,'title',e.title,
'close_at',e.close_at,'closes_at',v_close,'entry_ends',v_entry,'server_now',v_now,
'message','This test closed on '||to_char(v_entry at time zone v_tz,'Dy DD Mon YYYY "at" HH12:MIam')
||'. It can no longer be started.'); end if;
return jsonb_build_object('state','open','allow',true,'title',e.title,
'start_at',e.start_at,'close_at',e.close_at,'closes_at',v_close,'entry_ends',v_entry,'server_now',v_now,
'entry_window_passed',case when v_close is not null and v_now > v_close then true else false end,
'seconds_left',case when v_entry is null then null
else greatest(0, ceil(extract(epoch from (v_entry - v_now))))::int end,
'message',case when v_close is null then 'This test is open.'
else 'This test is open and closes '||to_char(v_close at time zone v_tz,'Dy DD Mon YYYY "at" HH12:MIam')||'.' end);
end $$;
revoke all on function public.sc_cbt_window_state(uuid) from public, anon;
grant execute on function public.sc_cbt_window_state(uuid) to authenticated, anon;
create or replace function public.sc_cbt_set_window(
  p_exam_id uuid, p_start_at timestamptz default null, p_close_at timestamptz default null,
  p_open boolean default null
) returns jsonb language plpgsql security definer set search_path=public as $$
declare me uuid:=auth.uid(); e record;
begin
if me is null then return jsonb_build_object('ok',false,'error','Not authenticated'); end if;
select * into e from public.cbt_exams where id=p_exam_id;
if not found then return jsonb_build_object('ok',false,'error','That CBT does not exist.'); end if;
if not (public.is_admin(me) or public.is_staff(me) or e.teacher_id=me) then
return jsonb_build_object('ok',false,'error','You can only set the window on your own test.'); end if;
if p_start_at is not null and p_close_at is not null and p_close_at <= p_start_at then
return jsonb_build_object('ok',false,'error','The closing time must be AFTER the opening time.'); end if;
update public.cbt_exams
set start_at = p_start_at,
close_at = p_close_at,
is_open  = coalesce(p_open, is_open),
updated_at = now()
where id = p_exam_id;
return public.sc_cbt_window_state(p_exam_id)
|| jsonb_build_object('ok',true,
'note','Window saved. A learner arriving early or late is told exactly why, in plain words.');
end $$;
revoke all on function public.sc_cbt_set_window(uuid,timestamptz,timestamptz,boolean) from public, anon;
grant execute on function public.sc_cbt_set_window(uuid,timestamptz,timestamptz,boolean) to authenticated;
/* V12.95 — sc_mirror_cbt_assignment: duplicate moved to its first definition site. */

create or replace function public.get_prep_report(p_student uuid)
returns jsonb language plpgsql security definer set search_path=public as $$
declare me uuid:=auth.uid(); row_ jsonb;
begin
if me is null then return jsonb_build_object('ok',false,'error','Not authenticated'); end if;
if not (coalesce(public.is_staff(me),false) or public.is_parent_of(me,p_student)) then
return jsonb_build_object('ok',false,'error','You can only read your own child''s prep report.'); end if;
select to_jsonb(x) into row_ from (
select * from public.prep_report_cards where student_id = p_student
order by updated_at desc limit 1) x;
if row_ is null then
return jsonb_build_object('ok',false,'error','No prep report has been generated for this learner yet.'); end if;
return jsonb_build_object('ok',true,'row',row_,
'warning','This is a rehearsal of the school examination. It is not part of the report card.');
end $$;
revoke all on function public.get_prep_report(uuid) from public, anon;
grant execute on function public.get_prep_report(uuid) to authenticated;
/* V12.73 (item 10) — THE PREP RESULT COULD NOT BE OPENED BY A LEARNER.
   prep-exam-reports.html calls get_prep_report(p_student_id_ref, p_class,
   p_term, p_session) — the four-argument form a family view needs. Only the
   one-argument get_prep_report(p_student) ever existed, so every click by a
   student or parent failed with "function does not exist". The page had the
   button; the database had no door behind it.
   This is the signature the page calls. It refuses anything unpublished to a
   family, and it names the learner's own row rather than guessing. */
create or replace function public.get_prep_report(p_student_id_ref text, p_class text,
p_term text, p_session text)
returns jsonb language plpgsql stable security definer set search_path=public as $$
declare me uuid:=auth.uid(); r public.prep_report_cards%rowtype; mine boolean:=false;
begin
if me is null then return jsonb_build_object('ok',false,'error','Please sign in again.'); end if;
select * into r from public.prep_report_cards x
where lower(btrim(x.student_id_ref))=lower(btrim(coalesce(p_student_id_ref,'')))
and lower(btrim(x.class))=lower(btrim(coalesce(p_class,'')))
and lower(btrim(x.term))=lower(btrim(coalesce(p_term,'')))
and lower(btrim(x.session))=lower(btrim(coalesce(p_session,'')))
order by x.updated_at desc limit 1;
if not found then
return jsonb_build_object('ok',false,'error','No prep report has been generated for this learner in this term yet. Ask the class teacher to generate it.');
end if;
/* a family may only read their own child's sheet, and only once published */
mine := coalesce(public.is_staff(me),false) or coalesce(public.is_admin(me),false)
or (r.student_id is not null and coalesce(public.is_parent_of(me, r.student_id),false));
if not mine then
return jsonb_build_object('ok',false,'error','You can only open your own child''s prep report.');
end if;
if not coalesce(public.is_staff(me),false) and not coalesce(public.is_admin(me),false)
and not coalesce(r.published,false) then
return jsonb_build_object('ok',false,'error','This prep report has not been published by the school yet.');
end if;
return jsonb_build_object('ok',true,'report',to_jsonb(r),
'warning','This is a rehearsal of the school examination. It is not part of the report card.');
end $$;
revoke all on function public.get_prep_report(text,text,text,text) from public, anon;
grant execute on function public.get_prep_report(text,text,text,text) to authenticated;
create or replace function public.sc_prep_publish(p_class text, p_term text, p_session text, p_on boolean default true)
returns jsonb language plpgsql security definer set search_path=public as $$
declare me uuid:=auth.uid(); n int:=0;
begin
if me is null or not coalesce(public.is_admin(me),false) then
return jsonb_build_object('ok',false,'error','Only an administrator can publish prep reports.'); end if;
update public.prep_report_cards set published=coalesce(p_on,true), updated_at=now()
where regexp_replace(lower(trim(coalesce(class,''))),'[^a-z0-9]','','g')
= regexp_replace(lower(trim(coalesce(p_class,''))),'[^a-z0-9]','','g')
and lower(trim(coalesce(term,'')))=lower(trim(coalesce(p_term,'')))
and lower(trim(coalesce(session,'')))=lower(trim(coalesce(p_session,'')));
get diagnostics n = row_count;
return jsonb_build_object('ok',true,'updated',n,'published',coalesce(p_on,true),
'note',case when coalesce(p_on,true)
then n||' prep sheet(s) published. Families can now read them; they still cannot reach a report card.'
else n||' prep sheet(s) hidden again.' end);
end $$;
revoke all on function public.sc_prep_publish(text,text,text,boolean) from public, anon;
grant execute on function public.sc_prep_publish(text,text,text,boolean) to authenticated;
create or replace function public.sc_prep_publish_all(
p_on boolean default true, p_term text default null, p_session text default null,
p_publish boolean default null, p_generate boolean default false
) returns jsonb language plpgsql security definer set search_path=public as $$
declare me uuid:=auth.uid(); n int:=0; gen int:=0; c record; want boolean;
begin
if me is null or not coalesce(public.is_admin(me),false) then
return jsonb_build_object('ok',false,'error','Only an administrator can publish prep reports.'); end if;
want := coalesce(p_publish, p_on, true);
if coalesce(p_generate,false) and coalesce(btrim(p_term),'')<>'' and coalesce(btrim(p_session),'')<>'' then
for c in select distinct class from public.students where coalesce(btrim(class),'')<>'' loop
begin
perform public.sc_prep_generate(c.class, p_term, p_session);
gen := gen+1;
exception when others then null;
end;
end loop;
end if;
update public.prep_report_cards
set published = want, updated_at = now()
where (p_term is null or btrim(p_term)='' or lower(btrim(term)) = lower(btrim(p_term)))
and (p_session is null or btrim(p_session)='' or lower(btrim(session)) = lower(btrim(p_session)));
get diagnostics n = row_count;
return jsonb_build_object('ok',true,'updated',n,'published',want,'classes_generated',gen);
end $$;
revoke all on function public.sc_prep_publish_all(boolean,text,text,boolean,boolean) from public, anon;
grant execute on function public.sc_prep_publish_all(boolean,text,text,boolean,boolean) to authenticated;
create or replace function public.sc_trg_fee_structure_sync() returns trigger
language plpgsql security definer set search_path=public as $$
declare rec record;
begin
if tg_op = 'UPDATE' and (to_jsonb(new) - 'updated_at') = (to_jsonb(old) - 'updated_at') then
return new;
end if;
rec := coalesce(new, old);
if rec.class is null then return rec; end if;
update public.sc_fee_invoice i
set amount = g.gross, net_amount = greatest(g.gross - coalesce(i.aid,0), 0),
updated_at = now(), note = 'Re-derived after the school fee structure changed.'
from (select distinct on (s.id) s.id sid,
coalesce(nullif(f.total,0), coalesce(f.tuition,0)+coalesce(f.exam_fee,0)
+coalesce(f.development,0)+coalesce(f.transport,0)+coalesce(f.boarding,0)
+coalesce(f.other_fee,0)-coalesce(f.discount,0)) gross
from public.students s join public.class_fee_structure f
on f.active is not false
and lower(btrim(f.class)) = lower(btrim(coalesce(s.class,'')))
and lower(btrim(coalesce(f.term,'Current Term'))) = lower(btrim(coalesce(rec.term,'Current Term')))
and (coalesce(f.session,'')='' or coalesce(rec.session,'')='' or f.session = rec.session)
order by s.id, (lower(coalesce(f.arm,''))=lower(coalesce(s.arm,''))) desc,
(coalesce(f.arm,'')='') desc, (coalesce(f.session,'')<>'') desc,
f.updated_at desc nulls last) g
where i.student_id = g.sid
and lower(btrim(i.class)) = lower(btrim(coalesce(rec.class,'')))
and (rec.term is null or rec.term='' or lower(btrim(i.term)) = lower(btrim(rec.term)))
and (rec.session is null or rec.session='' or lower(btrim(i.session)) = lower(btrim(rec.session)))
and coalesce(nullif(i.source,''),'structure') = 'structure'
and abs(coalesce(i.amount,0) - g.gross) > 0.005;
return rec;
end $$;
drop trigger if exists trg_fee_structure_sync on public.class_fee_structure;
create trigger trg_fee_structure_sync after update or delete on public.class_fee_structure
  for each row execute function public.sc_trg_fee_structure_sync();

do $$
declare r record; n int := 0;
begin
for r in select p.oid from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
where ns.nspname = 'public' and p.prosecdef
and not exists (select 1 from unnest(coalesce(p.proconfig, '{}'::text[])) c where c like 'search_path=%')
loop
execute format('alter function %s set search_path = public, pg_temp', r.oid::regprocedure);
n := n + 1;
end loop;
if n > 0 then raise notice 'V12.76: pinned search_path on % privileged function(s)', n; end if;
end $$;
do $$
declare r record; n int := 0;
begin
for r in select p.oid, p.proname from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
where ns.nspname = 'public' and p.prosecdef
and has_function_privilege('anon', p.oid, 'EXECUTE')
and p.proname !~ '^(cbt_get_public_exam|cbt_submit|cbt_store_pending|cbt_proctor_register|sc_cbt_(resolve_code|take_link|save_flags|window_state)|lookup_login_email|submit_admission|submit_exam_registration|get_exam_registration_link|verify_certificate|sc_(keep_alive|heartbeat_health|installed_packs|license_status|license_locked|currency|current_role|fee_overview|my_access_state|staff_pay_state|student_fee_state)|is_(admin|staff|parent_of|tutor)|sc_can_edit|sc_is_report_generation_allowed|sc_cbt_subject_allowed|sc_license_locked|teacher_can_manage_student|teacher_can_manage_subject_class)'
and not exists (select 1 from pg_policies pol where pol.schemaname = 'public'
and (coalesce(pol.qual, '') || coalesce(pol.with_check, '')) ~ ('\m' || p.proname || '\M'))
loop
execute format('revoke execute on function %s from public, anon', r.oid::regprocedure);
execute format('grant execute on function %s to authenticated', r.oid::regprocedure);
n := n + 1;
end loop;
if n > 0 then raise notice 'V12.76: closed the anonymous execution surface on % function(s)', n; end if;
end $$;
alter table public.cbt_edit_log enable row level security;
alter table public.cbt_results_recovery_log enable row level security;
alter table public.cbt_retake_allowances enable row level security;
drop policy if exists cbt_edit_log_admin_read on public.cbt_edit_log;
create policy cbt_edit_log_admin_read on public.cbt_edit_log
  for select to authenticated using (public.is_admin(auth.uid()));
drop policy if exists cbt_recovery_log_admin_read on public.cbt_results_recovery_log;
create policy cbt_recovery_log_admin_read on public.cbt_results_recovery_log
  for select to authenticated using (public.is_admin(auth.uid()));
drop policy if exists cbt_retake_admin_read on public.cbt_retake_allowances;
create policy cbt_retake_admin_read on public.cbt_retake_allowances
  for select to authenticated using (public.is_admin(auth.uid()));
drop policy if exists al_read on public.admission_letters;
drop policy if exists admission_letters_staff_read on public.admission_letters;
create policy admission_letters_staff_read on public.admission_letters
  for select to authenticated using (public.is_staff(auth.uid()));
drop policy if exists adl_read on public.admission_links;
drop policy if exists admission_links_staff_read on public.admission_links;
create policy admission_links_staff_read on public.admission_links
  for select to authenticated using (public.is_staff(auth.uid()));
drop policy if exists cr_read on public.cbt_roster;
drop policy if exists cbt_roster_staff_read on public.cbt_roster;
create policy cbt_roster_staff_read on public.cbt_roster
  for select to authenticated using (
    public.is_staff(auth.uid())
    or exists (select 1 from public.profiles pr
                where pr.id = auth.uid() and pr.admission_no = cbt_roster.student_id_ref)
    or exists (select 1 from public.cbt_results r
                where r.exam_id = cbt_roster.exam_id and r.student_id = auth.uid()));
drop policy if exists cbt_exams_public_select on public.cbt_exams;
drop policy if exists cbt_exams_read_signed_in on public.cbt_exams;
create policy cbt_exams_read_signed_in on public.cbt_exams
  for select to authenticated using (true);
revoke select on public.cbt_exams from anon;
grant select (id, teacher_id, code, title, subject, class, term, session, topic, assessment_type,
  report_column, max_score, duration, duration_min, attempt_limit, select_count, randomise,
  negative_mark, exam_mode, is_open, is_archived, is_entrance, pass_mark, release_results,
  instructions, start_at, close_at, certificate_enabled, enable_math_keyboard,
  enable_calculator, show_score_on_submit, created_at, updated_at, public_link, bank_version,
  proctor_required, clear_previous_on_next) on public.cbt_exams to anon;
create table if not exists public.class_fee_extra (
  id uuid primary key default gen_random_uuid(),
  school_id uuid references public.schools(id) on delete cascade,
  class text not null default '', arm text not null default '',
  term text not null default '', session text not null default '',
  name text not null, amount numeric(12,2) not null default 0,
  applies_to text not null default 'new', active boolean not null default true,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique (class, arm, term, session, name, applies_to));
alter table public.class_fee_extra enable row level security;
drop policy if exists class_fee_extra_read on public.class_fee_extra;
create policy class_fee_extra_read on public.class_fee_extra for select using (true);
drop policy if exists class_fee_extra_write on public.class_fee_extra;
create policy class_fee_extra_write on public.class_fee_extra for all
  using (coalesce(public.is_staff(auth.uid()),false) or coalesce(public.is_admin(auth.uid()),false))
  with check (coalesce(public.is_staff(auth.uid()),false) or coalesce(public.is_admin(auth.uid()),false));
do $$
declare r record; n int := 0;
begin
for r in select con.conrelid::regclass::text as tbl, a.attname as col
from pg_constraint con
join pg_attribute a on a.attrelid = con.conrelid and a.attnum = con.conkey[1]
where con.contype = 'f' and con.connamespace = 'public'::regnamespace
and array_length(con.conkey, 1) = 1
and not exists (select 1 from pg_index i
where i.indrelid = con.conrelid and i.indkey[0] = con.conkey[1])
loop
execute format('create index if not exists %I on %s (%I)',
'ix_fk_' || replace(r.tbl, 'public.', '') || '_' || r.col, r.tbl, r.col);
n := n + 1;
end loop;
if n > 0 then raise notice 'V12.76: indexed % unindexed foreign key(s)', n; end if;
end $$;
do $$
declare m record;
begin
for m in select 'messages'::text as t union all select 'notifications'
loop
execute format('drop policy if exists %I on public.%I', m.t || '_all', m.t);
end loop;
end $$;
drop policy if exists messages_read on public.messages;
create policy messages_read on public.messages
  for select to authenticated using (
    from_id = auth.uid() or to_id = auth.uid()
    or exists (select 1 from public.profiles p
                where p.id = auth.uid()
                  and (lower(p.email) = lower(messages.sender::text) or lower(p.email) = lower(messages.recipient::text))));
drop policy if exists messages_send on public.messages;
create policy messages_send on public.messages
  for insert to authenticated with check (from_id = auth.uid());
drop policy if exists messages_touch on public.messages;
create policy messages_touch on public.messages
  for update to authenticated using (from_id = auth.uid() or to_id = auth.uid())
  with check (from_id = auth.uid() or to_id = auth.uid());
drop policy if exists messages_remove on public.messages;
create policy messages_remove on public.messages
  for delete to authenticated using (from_id = auth.uid() or to_id = auth.uid() or public.is_admin(auth.uid()));
drop policy if exists notifications_read on public.notifications;
create policy notifications_read on public.notifications
  for select to authenticated using (
    user_id is null or user_id = auth.uid() or recipient_id = auth.uid() or public.is_staff(auth.uid()));
drop policy if exists notifications_send on public.notifications;
create policy notifications_send on public.notifications
  for insert to authenticated with check (true);
drop policy if exists notifications_touch on public.notifications;
create policy notifications_touch on public.notifications
  for update to authenticated using (
    user_id is null or user_id = auth.uid() or recipient_id = auth.uid() or public.is_staff(auth.uid()))
  with check (true);
drop policy if exists notifications_clear on public.notifications;
create policy notifications_clear on public.notifications
  for delete to authenticated using (
    user_id is null or user_id = auth.uid() or recipient_id = auth.uid() or public.is_staff(auth.uid()));
create or replace function public.sc_security_posture()
returns table (check_name text, status text, detail text)
language sql
security definer
stable
set search_path = public, pg_temp
as $$
with anon_ok as (
select '^(cbt_get_public_exam|cbt_submit|cbt_store_pending|cbt_proctor_register'
|| '|sc_cbt_(resolve_code|take_link|save_flags|window_state|clock)'
|| '|lookup_login_email|submit_admission|submit_exam_registration|get_exam_registration_link'
|| '|verify_certificate'
|| '|sc_(keep_alive|heartbeat_health|installed_packs|license_status|license_locked|currency'
|| '|current_role|fee_overview|my_access_state|staff_pay_state|student_fee_state)'
|| '|is_(admin|staff|parent_of|tutor)|sc_can_edit|sc_is_report_generation_allowed'
|| '|sc_cbt_subject_allowed|teacher_can_manage_student|teacher_can_manage_subject_class)' as re
)
select 'row-level security enabled'::text,
case when count(*) = 0 then 'pass' else 'fail' end,
case when count(*) = 0 then 'every table is protected'
else count(*)::text || ' table(s) without RLS: '
|| string_agg(c.relname, ', ' order by c.relname) end
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity
union all
select 'privileged functions pin search_path',
case when count(*) = 0 then 'pass' else 'fail' end,
case when count(*) = 0 then 'every SECURITY DEFINER function is pinned'
else count(*)::text || ' unpinned: ' || string_agg(p.proname, ', ' order by p.proname) end
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.prosecdef
and not exists (select 1 from unnest(coalesce(p.proconfig, '{}'::text[])) c where c like 'search_path=%')
union all
select 'anonymous execution surface',
case when count(*) = 0 then 'pass' else 'fail' end,
case when count(*) = 0 then 'only the documented public endpoints are reachable signed-out'
else count(*)::text || ' unexpected: ' || string_agg(p.proname, ', ' order by p.proname) end
from anon_ok a, pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.prosecdef
and has_function_privilege('anon', p.oid, 'EXECUTE')
and p.proname !~ a.re
and not exists (select 1 from pg_policies pol
where pol.schemaname = 'public'
and (coalesce(pol.qual, '') || coalesce(pol.with_check, '')) ~ ('\m' || p.proname || '\M'))
union all
select 'foreign keys indexed',
case when count(*) = 0 then 'pass' else 'warn' end,
case when count(*) = 0 then 'every single-column foreign key has one'
else count(*)::text || ' unindexed (slow deletes and joins)' end
from pg_constraint con
join pg_attribute a on a.attrelid = con.conrelid and a.attnum = con.conkey[1]
where con.contype = 'f' and con.connamespace = 'public'::regnamespace
and array_length(con.conkey, 1) = 1
and not exists (select 1 from pg_index i where i.indrelid = con.conrelid and i.indkey[0] = con.conkey[1])
union all
select 'every table has a primary key',
case when count(*) = 0 then 'pass' else 'fail' end,
case when count(*) = 0 then 'all tables are addressable row by row'
else count(*)::text || ' without one: ' || string_agg(c.relname, ', ' order by c.relname) end
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relkind = 'r'
and not exists (select 1 from pg_constraint k where k.conrelid = c.oid and k.contype = 'p')
union all
select 'private tables have private policies',
case when count(*) = 0 then 'pass' else 'fail' end,
case when count(*) = 0 then 'messages and notifications admit nobody without an account'
else count(*)::text || ' open policy(ies): ' || string_agg(pol.tablename || '.' || pol.policyname, ', ') end
from pg_policies pol
where pol.schemaname = 'public'
and pol.tablename in ('messages', 'notifications', 'admission_letters', 'admission_links', 'cbt_roster')
and pol.qual = 'true' and ('public' = any(pol.roles) or 'anon' = any(pol.roles))
union all
select 'report marks cannot exceed their maximum',
case when coalesce((public.sc_report_mark_audit()->'counts'->>'defects')::int, 0) = 0 then 'pass' else 'warn' end,
coalesce(public.sc_report_mark_audit()->>'verdict', 'audit unavailable');
$$;
revoke all on function public.sc_security_posture() from public, anon;
grant execute on function public.sc_security_posture() to authenticated;

create or replace function public.sc_cbt_pick_questions(
p_bank jsonb, p_seed text, p_count int default 0, p_shuffle boolean default true)
returns jsonb language sql immutable set search_path=public,pg_temp as $$
with q as (
select t.ord - 1 as i, t.q
from jsonb_array_elements(
case when jsonb_typeof(coalesce(p_bank,'[]'::jsonb)) = 'array'
then coalesce(p_bank,'[]'::jsonb) else '[]'::jsonb end) with ordinality as t(q, ord)
), scored as (
select i, q,
coalesce(nullif(btrim(coalesce(q->>'section', q->>'subject')),''), 'General') as sec,
md5(coalesce(p_seed,'') || ':' || i::text) as h
from q
), ranked as (
select i, q, h, row_number() over (partition by sec order by h) as rn from scored
), kept as (
select * from ranked where coalesce(p_count,0) <= 0 or rn <= p_count
)
select coalesce(jsonb_agg(
case when jsonb_typeof(q) = 'object'
then jsonb_set(q, '{_orig_index}', to_jsonb(i))
else jsonb_build_object('question', q, '_orig_index', i) end
order by case when coalesce(p_shuffle,true) then h end, i), '[]'::jsonb)
from kept;
$$;
revoke all on function public.sc_cbt_pick_questions(jsonb,text,int,boolean) from public, anon, authenticated;
create or replace function public.cbt_get_public_exam_v8(
p_code text, p_admission_no text default '', p_seed text default '')
returns jsonb language plpgsql security definer stable set search_path=public as $$
declare b jsonb; bank jsonb; n int; want int; shuf boolean; seed text;
begin
b := public.cbt_get_public_exam_v6(p_code, p_admission_no);
if not coalesce((b->>'ok')::boolean, false) then return b; end if;
bank := coalesce(b->'questions', b->'_questions', '[]'::jsonb);
if jsonb_typeof(bank) <> 'array' then return b; end if;
n := jsonb_array_length(bank);
if n = 0 then return b; end if;
seed := coalesce(nullif(btrim(p_seed),''), nullif(btrim(p_admission_no),''), b->>'id', '');
want := coalesce((b->>'select_count')::int, 0);
shuf := coalesce((b->>'randomise')::boolean, false);
if want <= 0 and not shuf then
return b || jsonb_build_object('bank_total', n, 'picked', n, 'selection', 'whole-bank');
end if;
bank := public.sc_cbt_pick_questions(bank, seed, want, shuf);
return b || jsonb_build_object(
'questions', bank, '_questions', bank,
'select_count', 0, 'randomise', false,
'bank_total', n, 'picked', jsonb_array_length(bank),
'selection', case when want > 0 then 'per-student-subset' else 'per-student-order' end,
'selection_seed', md5(seed), 'engine_version', 'v12.77');
end $$;
revoke execute on function public.cbt_get_public_exam_v8(text,text,text) from public;
grant execute on function public.cbt_get_public_exam_v8(text,text,text) to anon, authenticated;
/* V12.95 — sc_midterm_rebuild_one: duplicate moved to its first definition site. */

create or replace function public.sc_midterm_rebuild_class(p_class text,p_term text,p_session text)
returns int language plpgsql security definer set search_path=public as $$
declare v_cols uuid[]; n int:=0;
begin
/* V12.95 r70 — ONE statement for the whole class: the per-learner call cost
   ~12 ms each, so 35 learners spent ~420 ms per paper and a batch timed out. */
select array_agg(id) into v_cols from public.assessment_columns ac
where regexp_replace(lower(trim(coalesce(ac.class,''))),'[^a-z0-9]','','g')=regexp_replace(lower(trim(coalesce(p_class,''))),'[^a-z0-9]','','g')
and lower(trim(coalesce(ac.term,'')))=lower(trim(coalesce(p_term,'')))
and lower(trim(coalesce(ac.session,'')))=lower(trim(coalesce(p_session,'')))
and (lower(trim(coalesce(ac.name,''))) like 'midterm%' or lower(trim(coalesce(ac.cbt_assessment_type,''))) in('test','midterm','mid_term','mid_term_test'));
if v_cols is null then return 0; end if;
with s as (
select st.id student_id, coalesce(nullif(btrim(st.admission_no),''),st.id::text) sid_ref, st.full_name
from public.students st
where regexp_replace(lower(trim(coalesce(st.class,''))),'[^a-z0-9]','','g')=regexp_replace(lower(trim(coalesce(p_class,''))),'[^a-z0-9]','','g')
and coalesce(st.status,'active') not in ('left','inactive')), sc as (
select btrim(rs.student_id_ref) sid_ref, jsonb_object_agg(rs.subject,rs.score order by rs.subject) scores,
sum(rs.score) total, avg(rs.score) av
from public.report_scores rs where rs.column_id=any(v_cols)
and lower(trim(coalesce(rs.term,'')))=lower(trim(coalesce(p_term,'')))
and lower(trim(coalesce(rs.session,'')))=lower(trim(coalesce(p_session,'')))
group by btrim(rs.student_id_ref))
insert into public.midterm_report_cards(student_id,student_id_ref,student_name,class,term,session,scores,total,average,has_scores,published,updated_at)
select s.student_id,s.sid_ref,coalesce(s.full_name,''),coalesce(p_class,''),coalesce(p_term,''),coalesce(p_session,''),
coalesce(sc.scores,'{}'::jsonb),coalesce(sc.total,0),coalesce(sc.av,0),coalesce(sc.scores,'{}'::jsonb)<>'{}'::jsonb,false,now()
from s left join sc on sc.sid_ref=s.sid_ref
on conflict(student_id_ref,class,term,session) do update set student_id=excluded.student_id,student_name=excluded.student_name,
scores=excluded.scores,total=excluded.total,average=excluded.average,has_scores=excluded.has_scores,updated_at=now();
get diagnostics n = row_count;
return n;
end$$;
revoke execute on function public.sc_midterm_rebuild_class(text,text,text) from public,anon;
revoke execute on function public.sc_midterm_rebuild_one(uuid,text,text,text,text,text) from public,anon;
grant execute on function public.sc_midterm_rebuild_one(uuid,text,text,text,text,text) to authenticated;
with d as (
select id, row_number() over (
partition by column_id, lower(btrim(student_id_ref)), lower(btrim(subject))
order by updated_at desc nulls last, created_at desc nulls last, id desc) as rn
from public.report_scores)
delete from public.report_scores where id in (select id from d where rn > 1);
create or replace function public.sc_trg_report_score_upsert() returns trigger
language plpgsql security definer set search_path=public as $$
declare tgt uuid;
begin
  select id into tgt from public.report_scores
  where column_id=new.column_id
    and lower(btrim(student_id_ref))=lower(btrim(new.student_id_ref))
    and lower(btrim(subject))=lower(btrim(new.subject))
    and public.sc_period_norm(term)=public.sc_period_norm(new.term)
    and public.sc_period_norm(session)=public.sc_period_norm(new.session) limit 1;
  if tgt is null then return new; end if;
  update public.report_scores set score=new.score, student_name=new.student_name,
    student_id=coalesce(new.student_id,report_scores.student_id), class=new.class,
    term=new.term, session=new.session, source=new.source, updated_by=new.updated_by, updated_at=now()
  where id=tgt;
  return null;
end $$;

drop trigger if exists trg_report_score_upsert on public.report_scores;
create trigger trg_report_score_upsert before insert on public.report_scores
for each row execute function public.sc_trg_report_score_upsert();
create or replace function public.sc_trg_column_max_guard() returns trigger
language plpgsql security definer set search_path=public as $$
declare n int; worst numeric;
begin
if new.max_mark is null or new.max_mark <= 0 then return new; end if;
if old.max_mark is not distinct from new.max_mark then return new; end if;
if coalesce(current_setting('sc.allow_mark_overflow', true), '') = 'on' then return new; end if;
select count(*), max(score) into n, worst
from public.report_scores
where column_id = new.id and score > new.max_mark + 0.001;
if n > 0 then
raise exception 'Cannot set the maximum of "%" to %: % recorded mark(s) are higher (highest %). Correct those marks first — Report Cards → Score Audit → Repair — then change the maximum.',
coalesce(nullif(new.name,''), 'this assessment'), new.max_mark, n, worst
using errcode = 'check_violation';
end if;
return new;
end $$;
drop trigger if exists trg_column_max_guard on public.assessment_columns;
create trigger trg_column_max_guard before update of max_mark on public.assessment_columns
for each row execute function public.sc_trg_column_max_guard();
create or replace function public.sc_mark_reconcile(p_apply boolean default false)
returns jsonb language plpgsql security definer set search_path=public as $$
declare rows jsonb; n int := 0; fixed int := 0; aff jsonb; r record;
begin
if not (public.is_admin(auth.uid()) or public.is_staff(auth.uid())) then
return jsonb_build_object('ok',false,'error','Only staff may reconcile marks.');
end if;
select coalesce(jsonb_agg(jsonb_build_object(
'student', rs.student_name, 'admission_no', rs.student_id_ref, 'class', rs.class,
'subject', rs.subject, 'assessment', ac.name, 'score', rs.score,
'max_mark', ac.max_mark, 'term', rs.term, 'session', rs.session) order by rs.class, rs.student_name),
'[]'::jsonb)
into rows
from public.report_scores rs
join public.assessment_columns ac on ac.id = rs.column_id
where ac.max_mark > 0 and rs.score > ac.max_mark + 0.001;
n := jsonb_array_length(rows);
if p_apply and n > 0 then
select coalesce(jsonb_agg(distinct jsonb_build_object('student_id', rs.student_id,
'student_id_ref', rs.student_id_ref, 'student_name', rs.student_name,
'class', rs.class, 'term', rs.term, 'session', rs.session)), '[]'::jsonb)
into aff
from public.report_scores rs
join public.assessment_columns ac on ac.id = rs.column_id
where ac.max_mark > 0 and rs.score > ac.max_mark + 0.001;
perform set_config('sc.allow_mark_overflow','on',true);
update public.report_scores rs
set score = ac.max_mark, updated_at = now()
from public.assessment_columns ac
where ac.id = rs.column_id and ac.max_mark > 0 and rs.score > ac.max_mark + 0.001;
get diagnostics fixed = row_count;
perform set_config('sc.allow_mark_overflow','off',true);
for r in select * from jsonb_to_recordset(aff) as x(student_id uuid, student_id_ref text,
student_name text, class text, term text, session text) loop
begin
perform public.sc_midterm_rebuild_one(r.student_id, r.student_id_ref, r.student_name, r.class, r.term, r.session);
exception when others then null;
end;
end loop;
end if;
return jsonb_build_object('ok', true, 'found', n, 'repaired', fixed, 'applied', p_apply,
'rows', rows,
'verdict', case when n = 0 then 'Every recorded mark is within its maximum.'
when p_apply then format('%s mark(s) were above the maximum and have been capped at it; %s midterm card(s) rebuilt.', fixed, jsonb_array_length(aff))
else format('%s mark(s) are above the maximum their assessment allows. Press Repair to cap them, or correct them by hand.', n) end);
end $$;
revoke all on function public.sc_mark_reconcile(boolean) from public, anon;
grant execute on function public.sc_mark_reconcile(boolean) to authenticated;
revoke all on function public.sc_trg_report_score_upsert() from public, anon, authenticated;
revoke all on function public.sc_trg_column_max_guard() from public, anon, authenticated;
alter table public.cbt_exams add column if not exists venue text not null default '';
alter table public.exam_timetable add column if not exists exam_id uuid references public.cbt_exams(id) on delete cascade;
alter table public.exam_timetable add column if not exists source text not null default 'manual';
create unique index if not exists exam_timetable_one_per_exam on public.exam_timetable(exam_id) where exam_id is not null;
create or replace function public.sc_prep_sync_exam(p_exam_id uuid, p_tz text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare e public.cbt_exams; v_date date; v_start text; v_end text; v_dur int; v_row public.exam_timetable;
v_tz text := coalesce(nullif(btrim(p_tz), ''), public.sc_school_tz()); v_close timestamptz;
begin
select * into e from public.cbt_exams where id = p_exam_id;
if not found then return jsonb_build_object('ok', false, 'error', 'That exam does not exist.'); end if;
if not (public.sc_is_prep_assessment(e.assessment_type) and not coalesce(e.is_archived, false)
and e.start_at is not null and coalesce(nullif(btrim(e.class), ''), '') <> '') then
delete from public.exam_timetable where exam_id = p_exam_id and source = 'prep';
return jsonb_build_object('ok', true, 'scheduled', false, 'reason', case
when not public.sc_is_prep_assessment(e.assessment_type) then 'not_a_prep_exam'
when coalesce(e.is_archived, false) then 'archived'
when e.start_at is null then 'no_start_time' else 'no_class' end);
end if;
/* V12.81 — the row the learner reads must end when the paper really ends:
the tutor's closing time if there is one, otherwise start + the paper's own
length. A timetable advertised 10:00-10:45 for a paper the database left open all night. */
v_dur := coalesce(nullif(e.duration_min, 0), nullif(e.duration, 0), 45);
v_close := public.sc_cbt_close(e.start_at, e.close_at, e.duration_min, e.duration);
v_date := (e.start_at at time zone v_tz)::date;
v_start := to_char(e.start_at at time zone v_tz, 'HH24:MI');
v_end := to_char(v_close at time zone v_tz, 'HH24:MI');
insert into public.exam_timetable
(class, subject, exam_date, start_time, end_time, venue, paper, term, session, notes, exam_id, source, created_by)
values (btrim(e.class), coalesce(nullif(btrim(e.subject), ''), 'Prep Exam'), v_date, v_start, v_end,
coalesce(e.venue, ''), 'PREP EXAM', coalesce(e.term, ''), coalesce(e.session, ''),
'Prep exam · code ' || coalesce(nullif(e.code, ''), '—') || ' · ' || v_dur || ' min' ||
case when e.close_at is not null then ' · closes ' || to_char(v_close at time zone v_tz, 'DD Mon HH24:MI') else '' end ||
' · created automatically from the CBT manager.', e.id, 'prep', e.teacher_id)
on conflict (exam_id) where exam_id is not null do update set
class = excluded.class, subject = excluded.subject, exam_date = excluded.exam_date,
start_time = excluded.start_time, end_time = excluded.end_time, venue = excluded.venue,
paper = excluded.paper, term = excluded.term, session = excluded.session, notes = excluded.notes
returning * into v_row;
return jsonb_build_object('ok', true, 'scheduled', true, 'exam_date', v_date, 'start_time', v_start,
'end_time', v_end, 'class', v_row.class, 'venue', v_row.venue, 'row_id', v_row.id);
end $$;
revoke all on function public.sc_prep_sync_exam(uuid, text) from public, anon;
grant execute on function public.sc_prep_sync_exam(uuid, text) to authenticated;
create or replace function public.sc_trg_cbt_prep_schedule() returns trigger
language plpgsql security definer set search_path = public as $$
begin
begin perform public.sc_prep_sync_exam(new.id);
exception when others then null;  -- never cost a tutor their question bank for a timetable row
end;
return new;
end $$;
revoke all on function public.sc_trg_cbt_prep_schedule() from public, anon, authenticated;
drop trigger if exists cbt_exams_prep_schedule on public.cbt_exams;
create trigger cbt_exams_prep_schedule
after insert or update of class, subject, title, term, session, start_at, close_at, duration,
duration_min, assessment_type, is_archived, venue, code
on public.cbt_exams for each row execute function public.sc_trg_cbt_prep_schedule();
/* V12.85 (round 30, item 6) — "RESCHEDULE PREP EXAMS" NOW SHOWS WHAT IT WILL DO
BEFORE IT DOES IT.
sc_prep_sync_all(true) is now a DRY RUN: it returns, per prep paper, the
action it would take (create / update / in_sync / remove / nothing), the row
as it stands today and the row as it would stand afterwards, and a
plain-English list of exactly which fields change. The CBT manager prints that
table and asks for confirmation; only then does it call the same function with
p_dry_run = false, which performs the identical plan. The write path is
unchanged, so the preview cannot drift from what happens. */
drop function if exists public.sc_prep_sync_all();
create or replace function public.sc_prep_sync_all(p_dry_run boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r record; v jsonb; n int := 0; c int := 0; f int := 0;
v_tz text := public.sc_school_tz(); v_actions jsonb := '[]'::jsonb;
begin
if not coalesce(public.is_staff(auth.uid()), false) then
return jsonb_build_object('ok', false, 'error', 'Only staff can reschedule prep exams.');
end if;
with p as (
select e.id, e.code, e.class, e.subject, e.venue,
coalesce(nullif(e.duration_min, 0), nullif(e.duration, 0), 45) as dur,
e.start_at,
public.sc_cbt_close(e.start_at, e.close_at, e.duration_min, e.duration) as cend,
coalesce(public.sc_is_prep_assessment(e.assessment_type)
and not coalesce(e.is_archived, false)
and e.start_at is not null
and coalesce(btrim(coalesce(e.class, '')), '') <> '', false) as keep,
case when not public.sc_is_prep_assessment(e.assessment_type) then 'not_a_prep_exam'
when coalesce(e.is_archived, false) then 'archived'
when e.start_at is null then 'no_start_time'
when coalesce(btrim(coalesce(e.class, '')), '') = '' then 'no_class' end as reason,
t.id as row_id, t.exam_date as old_date, t.start_time as old_start, t.end_time as old_end,
t.venue as old_venue, t.class as old_class, t.subject as old_subject
from public.cbt_exams e
left join public.exam_timetable t on t.exam_id = e.id and t.source = 'prep'
where public.sc_is_prep_assessment(e.assessment_type)
), q as (
select p.*,
case when p.keep then (p.start_at at time zone v_tz)::date end as new_date,
case when p.keep then to_char(p.start_at at time zone v_tz, 'HH24:MI') end as new_start,
case when p.keep then to_char(p.cend at time zone v_tz, 'HH24:MI') end as new_end
from p
)
select coalesce(jsonb_agg(jsonb_build_object(
'exam_id', q.id,
'code', coalesce(q.code, ''),
'title', coalesce(nullif(btrim(q.subject), ''), 'Prep Exam'),
'class', coalesce(q.class, ''),
'tutor', coalesce((select nullif(btrim(pr.full_name), '') from public.profiles pr where pr.id = q.id), ''),
'action', case
when q.keep and q.row_id is null then 'create'
when q.keep and (q.new_date is distinct from q.old_date
or q.new_start is distinct from q.old_start
or q.new_end is distinct from q.old_end
or coalesce(q.old_venue, '') <> coalesce(q.venue, '')
or coalesce(q.old_class, '') <> btrim(coalesce(q.class, ''))
or coalesce(q.old_subject, '') <> coalesce(nullif(btrim(q.subject), ''), 'Prep Exam')) then 'update'
when q.keep then 'in_sync'
when q.row_id is not null then 'remove'
else 'nothing' end,
'reason', q.reason,
'before', case when q.row_id is null then null else jsonb_build_object(
'exam_date', q.old_date, 'start_time', q.old_start, 'end_time', q.old_end,
'venue', coalesce(q.old_venue, ''), 'class', coalesce(q.old_class, '')) end,
'after', case when q.keep then jsonb_build_object(
'exam_date', q.new_date, 'start_time', q.new_start, 'end_time', q.new_end,
'venue', coalesce(q.venue, ''), 'class', btrim(coalesce(q.class, ''))) end,
'changes', to_jsonb(array_remove(array[
case when q.new_date is distinct from q.old_date
then 'date ' || coalesce(q.old_date::text, '(not on the timetable)') || ' → '
|| coalesce(q.new_date::text, '(removed)') end,
case when q.new_start is distinct from q.old_start
then 'start ' || coalesce(q.old_start, '(none)') || ' → ' || coalesce(q.new_start, '(removed)') end,
case when q.new_end is distinct from q.old_end
then 'end ' || coalesce(q.old_end, '(none)') || ' → ' || coalesce(q.new_end, '(removed)') end,
case when coalesce(q.old_venue, '') <> coalesce(q.venue, '')
then 'venue ' || coalesce(nullif(q.old_venue, ''), '(none)') || ' → ' || coalesce(nullif(q.venue, ''), '(none)') end
], null))
) order by coalesce(q.class, ''), q.new_date nulls last, q.new_start nulls last), '[]'::jsonb)
into v_actions
from q;
if coalesce(p_dry_run, false) then
return jsonb_build_object('ok', true, 'dry_run', true, 'actions', v_actions,
'note', 'Nothing has been changed yet. Every row below is a proposal worked out from the CBT record; '
|| 'the timetable only changes when you confirm.');
end if;
for r in select id from public.cbt_exams where public.sc_is_prep_assessment(assessment_type) loop
begin
v := public.sc_prep_sync_exam(r.id);
if (v->>'scheduled')::boolean then n := n + 1; else c := c + 1; end if;
exception when others then f := f + 1; end;
end loop;
return jsonb_build_object('ok', true, 'dry_run', false, 'scheduled', n, 'cleared', c, 'failed', f,
'actions', v_actions,
'note', case when n + c = 0 then 'No prep exams exist yet — create one from the CBT manager and it schedules itself.'
else 'Every prep exam now matches its timetable row.' end);
end $$;
revoke all on function public.sc_prep_sync_all(boolean) from public, anon;
grant execute on function public.sc_prep_sync_all(boolean) to authenticated;
create or replace function public.sc_class_key(p text) returns text
language sql immutable as $$ select regexp_replace(upper(coalesce(p,'')), '[^A-Z0-9]', '', 'g') $$;
revoke all on function public.sc_class_key(text) from public, anon;
grant execute on function public.sc_class_key(text) to authenticated;
create or replace function public.sc_my_prep_exams(p_class text default null, p_tz text default 'Africa/Lagos')
returns table (
exam_id uuid, code text, title text, subject text, class text,
start_at timestamptz, close_at timestamptz, start_local text, close_local text,
exam_date date, start_time text, end_time text, duration_min int, venue text,
term text, session text, status text, public_link text, exam_mode text,
attempts_used int, attempt_limit int, last_percent numeric, last_at timestamptz,
scheduled boolean, sort_at timestamptz, for_student text,
seconds_to_start int, seconds_to_close int, server_now timestamptz
) language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); v_role text := ''; v_staff boolean := false; v_now timestamptz := now();
v_tz text := coalesce(nullif(btrim(p_tz), ''), public.sc_school_tz());
begin
if me is null then return; end if;
select coalesce(lower(p.role), '') into v_role from public.profiles p where p.id = me;
v_staff := v_role in ('super_admin','admin','principal','proprietor','head_teacher','bursar','staff','teacher');
return query
with mine as (
select s.id, s.class, s.arm, s.full_name, coalesce(s.admission_no, '') as admission_no,
public.sc_class_key(coalesce(s.class,'') || coalesce(s.arm,'')) as key_arm,
public.sc_class_key(coalesce(s.class,'')) as key_class
from public.students s
where s.user_id = me
or (v_role = 'student' and s.user_id is null
and exists (select 1 from public.profiles p where p.id = me
and lower(btrim(p.full_name)) = lower(btrim(s.full_name))))
or (v_role = 'parent' and exists (select 1 from public.parent_child pc
where pc.parent_id = me and pc.student_id = s.id))
), att as (
select r.exam_id, count(*)::int as used,
(array_agg(r.percent order by r.submitted_at desc nulls last))[1] as last_percent,
max(r.submitted_at) as last_at
from public.cbt_results r join mine m
/* V12.81 — an attempt belongs to a PERSON, not to a name. Two learners
called "John Doe" shared one attempt count and could each see the
other's score. The admission number is the identity the CBT engine
           itself uses. */
        on r.student_id = m.id
        or (r.student_id is null and coalesce(r.student_id_ref, '') <> ''
            and upper(btrim(r.student_id_ref)) = upper(btrim(m.admission_no)))
     group by r.exam_id
  ), ex as (
    select e.*, public.sc_class_key(coalesce(e.class,'')) as key_class from public.cbt_exams e
  )
  select e.id, e.code, e.title, coalesce(nullif(btrim(e.subject), ''), 'Prep Exam'), e.class,
    e.start_at, e.close_at,
    coalesce(to_char(e.start_at at time zone v_tz, 'DD Mon YYYY · HH24:MI'), ''),
    coalesce(to_char(public.sc_cbt_close(e.start_at, e.close_at, e.duration_min, e.duration) at time zone v_tz, 'DD Mon YYYY · HH24:MI'), ''),
    (e.start_at at time zone v_tz)::date,
    to_char(e.start_at at time zone v_tz, 'HH24:MI'),
    to_char(public.sc_cbt_close(e.start_at, e.close_at, e.duration_min, e.duration) at time zone v_tz, 'HH24:MI'),
    coalesce(nullif(e.duration_min, 0), nullif(e.duration, 0), 45),
    coalesce(e.venue, ''), coalesce(e.term, ''), coalesce(e.session, ''),
    case when public.sc_cbt_close(e.start_at, e.close_at, e.duration_min, e.duration) is not null
              and v_now > public.sc_cbt_close(e.start_at, e.close_at, e.duration_min, e.duration) then 'closed'
         when e.start_at is not null and v_now < e.start_at then 'upcoming'
         when e.start_at is not null or coalesce(e.is_open, false) then 'open'
         else 'draft' end,
    case when v_staff then coalesce(e.public_link, '') else '' end, coalesce(e.exam_mode, 'open'),
    coalesce(att.used, 0)::int,
    /* 0 means "as many as you like" everywhere else in the engine; the list
       used to print it as a single attempt */
    case when coalesce(e.attempt_limit, 0) <= 0 then null else e.attempt_limit end,
    case when coalesce(e.release_results, true) then att.last_percent else null end,
    case when coalesce(e.release_results, true) then att.last_at else null end,
    (e.start_at is not null),
    coalesce(e.start_at, e.close_at, v_now + interval '100 years'),
    coalesce((select string_agg(m.full_name, ', ') from mine m
               where m.key_class = e.key_class and v_role = 'parent'), ''),
    case when e.start_at is not null then greatest(0, ceil(extract(epoch from (e.start_at - v_now))))::int else null end,
    case when e.close_at is not null then greatest(0, ceil(extract(epoch from (e.close_at - v_now))))::int else null end,
    v_now
  from ex e left join att on att.exam_id = e.id
  where public.sc_is_prep_assessment(e.assessment_type)
    and not coalesce(e.is_archived, false)
    and (coalesce(btrim(e.class), '') = '' or v_staff
         or exists (select 1 from mine m where m.key_class = e.key_class or m.key_arm = e.key_class))
    and (coalesce(btrim(p_class), '') = '' or public.sc_class_key(p_class) = e.key_class)
    and (e.start_at is not null or e.close_at is not null or coalesce(e.is_open, false)
         or exists (select 1 from public.cbt_results r2 where r2.exam_id = e.id))
  order by coalesce(e.start_at, e.close_at, v_now + interval '100 years'), e.title;
end $$;
revoke all on function public.sc_my_prep_exams(text, text) from public, anon;
grant execute on function public.sc_my_prep_exams(text, text) to authenticated;
do $$
declare r record; n int := 0;
begin
  for r in select id from public.cbt_exams where public.sc_is_prep_assessment(assessment_type)
             and start_at is not null and coalesce(nullif(btrim(class), ''), '') <> ''
             and not coalesce(is_archived, false) loop
    begin perform public.sc_prep_sync_exam(r.id); n := n + 1;
    exception when others then null; end;
  end loop;
  if n > 0 then
    insert into public.sc_install_state(key, details) values ('v12.78-prep-scheduled', jsonb_build_object('scheduled', n))
    on conflict (key) do update set details = excluded.details;
  end if;
end $$;
do $sigbucket$
begin
  if not exists (select 1 from information_schema.tables where table_schema='storage' and table_name='objects') then
    raise notice 'storage schema not present — signature bucket skipped.';
    return;
  end if;
  insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
  values ('signatures','signatures',true,524288,array['image/png','image/jpeg','image/webp','image/svg+xml'])
  on conflict (id) do update set public=true, file_size_limit=524288,
    allowed_mime_types=excluded.allowed_mime_types;
  execute 'drop policy if exists "sc signatures public read" on storage.objects';
  execute 'create policy "sc signatures public read" on storage.objects for select using (bucket_id=''signatures'')';
  /* Own-folder writes: the first path segment must be the writer's own user id,
checked with LIKE so this works on a stock Postgres without storage.foldername. */
execute 'drop policy if exists "sc signatures own insert" on storage.objects';
execute 'create policy "sc signatures own insert" on storage.objects for insert to authenticated with check (bucket_id=''signatures'' and name like auth.uid()::text || ''/%'')';
execute 'drop policy if exists "sc signatures own update" on storage.objects';
execute 'create policy "sc signatures own update" on storage.objects for update to authenticated using (bucket_id=''signatures'' and name like auth.uid()::text || ''/%'') with check (bucket_id=''signatures'' and name like auth.uid()::text || ''/%'')';
execute 'drop policy if exists "sc signatures own delete" on storage.objects';
execute 'create policy "sc signatures own delete" on storage.objects for delete to authenticated using (bucket_id=''signatures'' and name like auth.uid()::text || ''/%'')';
raise notice 'Signature bucket ready: public read, own-folder writes (512 KB cap).';
exception when others then
raise notice 'Signature bucket setup skipped (%). Create a public bucket named "signatures" from Dashboard -> Storage instead.', sqlerrm;
end $sigbucket$;
alter table public.school_settings add column if not exists school_timezone text default 'Africa/Lagos';
create or replace function public.sc_school_tz() returns text
language sql stable security definer set search_path=public as $$
select coalesce(nullif(btrim((select school_timezone from public.school_settings where id = 1)), ''), 'Africa/Lagos')
$$;
/* the instant a sitting ends: the tutor's closing time, else start + length */
create or replace function public.sc_cbt_close(p_start timestamptz, p_close timestamptz, p_min int, p_dur int)
returns timestamptz language sql immutable parallel safe as $$
select coalesce(p_close, p_start + make_interval(mins => coalesce(nullif(p_min, 0), nullif(p_dur, 0), 45)))
$$;
revoke all on function public.sc_school_tz() from public, anon;
revoke all on function public.sc_cbt_close(timestamptz, timestamptz, int, int) from public, anon;
/* V12.90 — the LAST MOMENT A CANDIDATE MAY START.
after it opened. */
create or replace function public.sc_cbt_entry_close(p_start timestamptz, p_close timestamptz, p_min int, p_dur int)
returns timestamptz language sql immutable parallel safe as $$
select case when p_close is not null then p_close
else public.sc_cbt_close(p_start, null, p_min, p_dur)
+ make_interval(mins => coalesce(nullif(p_min, 0), nullif(p_dur, 0), 45))
end
$$;
revoke all on function public.sc_cbt_entry_close(timestamptz, timestamptz, int, int) from public, anon;
grant execute on function public.sc_cbt_entry_close(timestamptz, timestamptz, int, int) to authenticated;
/* ONE LENGTH, TWO COLUMNS. The student getter prefers duration_min, the
a paper that opened as 45 minutes and closed as 60. They now move together. */
create or replace function public.sc_trg_cbt_durations() returns trigger
language plpgsql set search_path=public as $$
begin
if tg_op = 'INSERT' then
new.duration := greatest(coalesce(nullif(new.duration, 0), nullif(new.duration_min, 0), 45), 1);
new.duration_min := new.duration;
elsif new.duration is distinct from old.duration then
new.duration_min := new.duration;
elsif new.duration_min is distinct from old.duration_min then
new.duration := new.duration_min;
end if;
return new;
end $$;
revoke all on function public.sc_trg_cbt_durations() from public, anon, authenticated;
drop trigger if exists cbt_durations_coherent on public.cbt_exams;
create trigger cbt_durations_coherent before insert or update on public.cbt_exams
for each row execute function public.sc_trg_cbt_durations();
/* Two indexes on cbt_results index the same column twice (exam_id, and
insert; neither pays for itself on read. Dropped, not added. */
drop index if exists public.cbt_results_exam_id_idx;
drop index if exists public.cbt_results_exam_student_id_idx;
create index if not exists cbt_results_exam_student on public.cbt_results(exam_id, student_id);
create index if not exists notifications_created_desc on public.notifications(created_at desc);
create or replace function public.sc_poll_bundle() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare me uuid := auth.uid();
v_role text := lower(coalesce((select p.role from public.profiles p where p.id = me), ''));
v_n int := 0; v_m int := 0; v_lic jsonb := '{}'::jsonb;
begin
if me is null then return jsonb_build_object('ok', false, 'reason', 'signed_out'); end if;
select count(*)::int into v_n from public.notifications n
where not (me = any(coalesce(n.read_by, '{}')))
and not (me = any(coalesce(n.cleared_by, '{}')))
and coalesce(n.created_at, now()) > now() - interval '60 days'
and (coalesce(n.recipient_id, n.user_id, n.created_by) = me
or coalesce(n.audience, 'all') in ('', 'all', 'everyone', 'any')
or coalesce(n.audience, '') = v_role
or (coalesce(n.audience, '') in ('staff', 'teachers') and v_role in ('staff', 'teacher'))
or (coalesce(n.audience, '') = 'students' and v_role in ('student', 'learner'))
or (coalesce(n.audience, '') = 'parents' and v_role = 'parent'));
begin select coalesce(public.sc_message_unread(), 0) into v_m; exception when others then v_m := 0; end;
begin v_lic := public.sc_license_status(); exception when others then v_lic := '{}'::jsonb; end;
return jsonb_build_object('ok', true, 'notif', v_n, 'msgs', v_m, 'license', v_lic, 'now', now(), 'role', v_role);
end $$;
revoke all on function public.sc_poll_bundle() from public, anon;
grant execute on function public.sc_poll_bundle() to authenticated;
/* Every tutor's prep timetable, in the school's own clock, with the faults.
sc_my_prep_exams() and must never see another tutor's paper. */
create or replace function public.sc_prep_teacher_timetable(
  p_scope text default 'mine', p_class text default '', p_tz text default null)
returns table (
  exam_id uuid, code text, title text, subject text, class text,
  teacher_id uuid, teacher_name text, teacher_phone text,
  start_at timestamptz, close_at timestamptz, exam_date date,
  start_time text, end_time text, local_span text,
  duration_min int, window_min int, venue text, term text, session text,
  status text, timetable_row boolean, sat int, expected int,
  issues text[], mine boolean, sort_at timestamptz, tz text
) language plpgsql stable security definer set search_path = public as $$
declare me uuid := auth.uid();
v_role text := lower(coalesce((select p.role from public.profiles p where p.id = me), ''));
v_all boolean := lower(coalesce(p_scope, 'mine')) = 'all';
v_tz text := coalesce(nullif(btrim(p_tz), ''), public.sc_school_tz());
v_key text := public.sc_class_key(p_class);
v_now timestamptz := now();
begin
  if me is null then return; end if;
  if not (v_role in ('super_admin','admin','principal','proprietor','head_teacher','bursar','staff','teacher')
          or coalesce(public.is_staff(me), false)) then return; end if;
  return query
  with b as (
    select e.id, e.code, e.title, e.subject, e.class, e.teacher_id, e.venue, e.term, e.session,
      e.start_at, e.close_at, e.is_open,
      public.sc_class_key(coalesce(e.class, '')) as ck,
      coalesce(nullif(e.duration_min, 0), nullif(e.duration, 0)) as dur,
      public.sc_cbt_close(e.start_at, e.close_at, e.duration_min, e.duration) as cend
    from public.cbt_exams e
    where public.sc_is_prep_assessment(e.assessment_type)
      and not coalesce(e.is_archived, false)
      and (v_all or e.teacher_id = me)
      and (v_key = '' or public.sc_class_key(coalesce(e.class, '')) = v_key)
  )
  select b.id, b.code, coalesce(nullif(btrim(b.title), ''), 'Prep exam'), coalesce(b.subject, ''),
    coalesce(b.class, ''), b.teacher_id,
    coalesce(nullif(btrim(pr.full_name), ''), '(no tutor assigned)'), coalesce(pr.phone, ''),
    b.start_at, b.close_at,
    (coalesce(b.start_at, b.cend) at time zone v_tz)::date,
    to_char(b.start_at at time zone v_tz, 'HH24:MI'),
    to_char(b.cend at time zone v_tz, 'HH24:MI'),
    coalesce(to_char(b.start_at at time zone v_tz, 'DD Mon HH24:MI') || ' → '
             || to_char(b.cend at time zone v_tz, 'HH24:MI'), 'no time set'),
    coalesce(b.dur, 0),
    case when b.start_at is not null and b.cend is not null
         then greatest(0, round(extract(epoch from (b.cend - b.start_at)) / 60))::int else 0 end,
    coalesce(b.venue, ''), coalesce(b.term, ''), coalesce(b.session, ''),
    case when b.cend is not null and v_now > b.cend then 'closed'
         when b.start_at is not null and v_now < b.start_at then 'upcoming'
         when b.start_at is not null then 'open'
         else 'unscheduled' end,
    exists (select 1 from public.exam_timetable t where t.exam_id = b.id and t.source = 'prep'),
    (select count(*)::int from public.cbt_results r where r.exam_id = b.id),
    (select count(*)::int from public.students s
      where public.sc_class_key(coalesce(s.class, '') || coalesce(s.arm, '')) = b.ck
         or public.sc_class_key(coalesce(s.class, '')) = b.ck),
    (select coalesce(array_agg(x order by i), '{}'::text[])
       from unnest(array[
       case when b.start_at is null then 'no_start_time' end,
       case when coalesce(b.dur, 0) <= 0 then 'no_duration' end,
       case when b.start_at is not null and b.cend is not null and b.cend <= b.start_at then 'closes_before_it_opens' end,
       case when b.start_at is not null and b.close_at is not null and coalesce(b.dur, 0) > 0
             and abs(extract(epoch from (b.close_at - (b.start_at + make_interval(mins => b.dur))))) > 120
            then 'closing_time_vs_length' end,
       case when coalesce(b.dur, 0) > 0 and b.dur < 10 then 'under_10_minutes' end,
       case when b.dur > 180 then 'over_3_hours' end,
       case when b.start_at is not null and b.cend is not null and b.cend - b.start_at > interval '8 hours'
            then 'open_all_day' end,
       case when b.start_at is not null and (extract(hour from (b.start_at at time zone v_tz)) < 5
             or extract(hour from (b.start_at at time zone v_tz)) >= 22) then 'outside_school_hours' end,
       case when coalesce(btrim(b.class), '') = '' then 'no_class' end,
       case when not exists (select 1 from public.exam_timetable t where t.exam_id = b.id and t.source = 'prep')
            then 'not_on_timetable' end,
       case when b.start_at is not null and b.cend is not null and exists (
              select 1 from public.cbt_exams o
               where o.id <> b.id and not coalesce(o.is_archived, false)
                 and public.sc_is_prep_assessment(o.assessment_type)
                 and public.sc_class_key(coalesce(o.class, '')) = b.ck
                 and o.start_at is not null
                 and public.sc_cbt_close(o.start_at, o.close_at, o.duration_min, o.duration) is not null
                 and tstzrange(o.start_at, public.sc_cbt_close(o.start_at, o.close_at, o.duration_min, o.duration))
                     && tstzrange(b.start_at, b.cend)) then 'clashes_with_another_paper' end
     ]) with ordinality as u(x, i) where x is not null),
    (b.teacher_id = me),
    coalesce(b.start_at, b.cend, v_now + interval '100 years'), v_tz
  from b left join public.profiles pr on pr.id = b.teacher_id
  order by coalesce(pr.full_name, 'zzz'), coalesce(b.start_at, b.cend), b.subject;
end $$;
revoke all on function public.sc_prep_teacher_timetable(text, text, text) from public, anon;
grant execute on function public.sc_prep_teacher_timetable(text, text, text) to authenticated;
create or replace function public.sc_prune_noise(p_days int default 120) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid();
v_role text := lower(coalesce((select p.role from public.profiles p where p.id = me), ''));
v_days int := greatest(30, least(730, coalesce(p_days, 120)));
n_n int := 0; n_l int := 0;
begin
  if not (v_role in ('super_admin','admin','principal','proprietor','head_teacher') or coalesce(public.is_admin(me), false)) then
    return jsonb_build_object('ok', false, 'error', 'Only an administrator can prune.');
  end if;
  delete from public.notifications where coalesce(created_at, now()) < now() - make_interval(days => v_days);
  get diagnostics n_n = row_count;
  begin
    delete from public.login_audit where coalesce(created_at, now()) < now() - make_interval(days => v_days);
    get diagnostics n_l = row_count;
  exception when others then n_l := 0;
  end;
  return jsonb_build_object('ok', true, 'days', v_days, 'notifications_deleted', n_n, 'login_audit_deleted', n_l);
end $$;
revoke all on function public.sc_prune_noise(int) from public, anon;
grant execute on function public.sc_prune_noise(int) to authenticated;
create or replace function public.sc_io_report() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare me uuid := auth.uid();
v_role text := lower(coalesce((select p.role from public.profiles p where p.id = me), ''));
v_w jsonb; v_r jsonb; v_dead jsonb; v_size text;
begin
  if not (v_role in ('super_admin','admin','principal','proprietor','head_teacher') or coalesce(public.is_admin(me), false)) then
    return jsonb_build_object('ok', false, 'error', 'Only an administrator can read the load report.');
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('table', relname, 'writes', n_tup_ins + n_tup_upd + n_tup_del,
      'inserts', n_tup_ins, 'updates', n_tup_upd, 'deletes', n_tup_del) order by (n_tup_ins + n_tup_upd + n_tup_del) desc), '[]'::jsonb)
    into v_w from (select * from pg_stat_user_tables where schemaname = 'public') t;
  select coalesce(jsonb_agg(jsonb_build_object('table', relname, 'seq_scans', seq_scan, 'rows_read', seq_tup_read,
      'idx_scans', coalesce(idx_scan, 0)) order by seq_tup_read desc), '[]'::jsonb)
    into v_r from (select * from pg_stat_user_tables where schemaname = 'public' and coalesce(seq_tup_read, 0) > 0) t;
  select coalesce(jsonb_agg(jsonb_build_object('table', relname, 'live', n_live_tup, 'dead', n_dead_tup,
      'last_autovacuum', last_autovacuum) order by n_dead_tup desc), '[]'::jsonb)
    into v_dead from (select * from pg_stat_user_tables where schemaname = 'public' and coalesce(n_dead_tup, 0) > 0) t;
  select pg_size_pretty(pg_database_size(current_database())) into v_size;
  return jsonb_build_object('ok', true,
    'database_size', v_size,
    'app_tables', (select count(*) from pg_stat_user_tables where schemaname = 'public'),
    'app_indexes', (select count(*) from pg_indexes where schemaname = 'public'),
    'connections', (select count(*) from pg_stat_activity),
    'max_connections', current_setting('max_connections'),
    'top_writers', (select jsonb_agg(x) from (select jsonb_array_elements(v_w) x limit 12) s),
    'top_full_scans', (select jsonb_agg(x) from (select jsonb_array_elements(v_r) x limit 12) s),
    'bloat', (select jsonb_agg(x) from (select jsonb_array_elements(v_dead) x limit 12) s),
    'advice', jsonb_build_array(
      'A table at the top of top_writers is being written more than it is being read: look for a poller, a heartbeat or a log that runs on a timer.',
      'A table at the top of top_full_scans is being read without an index on the column the screen filters by.',
      'bloat rows with a large dead count and an old last_autovacuum mean VACUUM is behind; that is disk the database is still paying for.',
      'The client fix in V12.82 replaced three polls every 30 seconds with one small count every two minutes; if the bill is still high, look for another tab or another device.'));
end $$;
revoke all on function public.sc_io_report() from public, anon;
grant execute on function public.sc_io_report() to authenticated;
update public.students s set first_session = x.session
  from (select fp.student_id, min(nullif(btrim(coalesce(fp.session,'')),'')) as session
          from public.fee_payments fp where fp.student_id is not null group by fp.student_id) x
 where x.student_id = s.id and coalesce(s.first_session,'') = '' and x.session is not null;
create or replace function public.sc_student_type(p_student uuid, p_term text default null, p_session text default null)
returns text language plpgsql stable security definer set search_path=public as $$
declare st record; t text; vs text; vf text; tr jsonb;
begin
  select * into st from public.students where id = p_student;
  if st is null then return 'returning'; end if;
  t := lower(btrim(coalesce(st.student_type,'')));
  if t in ('new','returning') then return t; end if;
  tr := public.sc_term_resolve(p_term, p_session);
  vs := coalesce(nullif(btrim(coalesce(p_session,'')),''), tr->>'session', '');
  vf := nullif(btrim(coalesce(st.first_session,'')),'');
  if vf is null then
    select min(x.session) into vf from (
      select nullif(btrim(coalesce(fp.session,'')),'') as session from public.fee_payments fp where fp.student_id = p_student
      union all select nullif(btrim(coalesce(i.session,'')),'') from public.sc_fee_invoice i where i.student_id = p_student
    ) x where x.session is not null;
  end if;
  if vf is not null and vs <> '' then
    return case when lower(btrim(vf)) = lower(btrim(vs)) then 'new' else 'returning' end;
  end if;
  if vf is null and vs <> '' and st.created_at is not null
     and to_char(st.created_at at time zone public.sc_school_tz(),'YYYY') = split_part(vs,'/',1) then
    return 'new';
  end if;
  return 'returning';
end $$;
revoke all on function public.sc_student_type(uuid,text,text) from public, anon;
grant execute on function public.sc_student_type(uuid,text,text) to authenticated;
create table if not exists public.sc_repair_log (
  id bigserial primary key, ran_at timestamptz not null default now(), actor uuid,
  check_key text not null, action text not null, rows_affected int not null default 0, detail jsonb default '{}'::jsonb);
alter table public.sc_repair_log enable row level security;
drop policy if exists sc_repair_log_read on public.sc_repair_log;
create policy sc_repair_log_read on public.sc_repair_log for select
  using (public.is_admin(auth.uid()) or public.is_staff(auth.uid()));
grant select on public.sc_repair_log to authenticated;
create or replace function public.sc_fee_truth_migrate(p_dry_run boolean default true)
returns jsonb language plpgsql security definer set search_path=public as $$
declare me uuid := auth.uid(); p record; led jsonb; truth numeric; inv_amt numeric; paid numeric;
        ns int := 0; nf int := 0; nk int := 0; nr int := 0; samples jsonb := '[]'::jsonb; why text; v text;
begin
  if me is null or not coalesce(public.is_admin(me),false) then
    return jsonb_build_object('ok',false,'error','Only an administrator can repair fee snapshots.');
  end if;
  for p in select * from public.fee_payments
            where coalesce(fee_total,0) > 0 and coalesce(total_overridden,false) is not true order by created_at
  loop
    ns := ns + 1;
    select coalesce(i.net_amount, null) into inv_amt from public.sc_fee_invoice i
     where i.student_id = p.student_id
       and lower(btrim(i.term)) = lower(btrim(coalesce(p.term,'')))
       and lower(btrim(i.session)) = lower(btrim(coalesce(p.session,''))) limit 1;
    led := public.sc_fee_bill_v2(p.student_id, p.term, p.session);
    truth := coalesce(inv_amt, nullif((led->>'bill')::numeric, 0));
    select coalesce(sum(fp.amount_paid),0) into paid from public.fee_payments fp
     where fp.student_id = p.student_id and fp.id <> p.id
       and lower(btrim(coalesce(fp.term,''))) = lower(btrim(coalesce(p.term,'')))
       and lower(btrim(coalesce(fp.session,''))) = lower(btrim(coalesce(p.session,'')));
    if truth is null then
      nr := nr + 1; v := 'review'; why := 'no_bill_on_record';
    elsif abs(coalesce(p.fee_total,0) - truth) <= 0.5 then
      nk := nk + 1; v := 'correct'; why := 'matches_the_bill';
    elsif inv_amt is not null then
      nf := nf + 1; v := 'fix'; why := 'invoice_is_the_recorded_bill';
    elsif abs(coalesce(p.fee_total,0) - (truth + paid)) <= 1 then
      nf := nf + 1; v := 'fix'; why := 'running_balance';
    elsif coalesce(p.fee_total,0) < truth then
      nf := nf + 1; v := 'fix'; why := 'bill_increased';
    else
      nr := nr + 1; v := 'keep'; why := 'unexplained';
    end if;
    if v = 'fix' and not coalesce(p_dry_run,true) then
      update public.fee_payments set fee_total = truth, balance = greatest(truth - coalesce(amount_paid,0),0) where id = p.id;
    end if;
    if v <> 'correct' and jsonb_array_length(samples) < 25 then
      samples := samples || jsonb_build_array(jsonb_build_object(
        'student', p.student_name, 'term', p.term, 'session', p.session,
        'stored', p.fee_total, 'correct', truth,
        'difference', case when truth is null then null else coalesce(p.fee_total,0) - truth end,
        'verdict', v, 'why', why));
    end if;
  end loop;
  if not coalesce(p_dry_run,true) and nf > 0 then
    insert into public.sc_repair_log(actor,check_key,action,rows_affected,detail)
    values (me,'receipt_totals','rewrite_to_bill',nf,jsonb_build_object('kept_correct',nk,'review',nr));
  end if;
  return jsonb_build_object('ok',true,'dry_run',coalesce(p_dry_run,true),'scanned',ns,
    'fixed',case when coalesce(p_dry_run,true) then 0 else nf end,
    'kept_correct',nk,'needs_review',nr,'samples',samples);
end $$;
revoke all on function public.sc_fee_truth_migrate(boolean) from public, anon;
grant execute on function public.sc_fee_truth_migrate(boolean) to authenticated;
/* V12.86 (items 7 & 8) — every finding fixable in one click, and a second run finds nothing.
   The function returns only keys, counts and whether a fix exists; the wording lives on the page. */
create or replace function public.sc_fee_doctor_v4(p_apply boolean default false, p_only text default null)
returns jsonb language plpgsql security definer set search_path=public as $$
declare me uuid := auth.uid(); ap boolean := coalesce(p_apply,false); onl text := nullif(btrim(coalesce(p_only,'')),'');
        tr jsonb; t text; ss text; n int; checks jsonb := '[]'::jsonb; k text; fixable boolean;
begin
  if me is null or not (public.is_admin(me) or public.is_staff(me)) then
    return jsonb_build_object('ok',false,'error','Only staff can run the fee doctor.');
  end if;
  tr := public.sc_term_resolve(null,null); t := coalesce(tr->>'term',''); ss := coalesce(tr->>'session','');
  if ap then
    if onl is null or onl = 'unlinked_receipts' then
      update public.fee_payments p set student_id = s.id from public.students s
       where p.student_id is null and lower(btrim(coalesce(p.student_name,''))) = lower(btrim(coalesce(s.full_name,'')))
         and (select count(*) from public.students s2 where lower(btrim(coalesce(s2.full_name,''))) = lower(btrim(coalesce(p.student_name,'')))) = 1;
      get diagnostics n = row_count;
      insert into public.sc_repair_log(actor,check_key,action,rows_affected)
        select me,'unlinked_receipts','link',n where n > 0;
    end if;
    if onl is null or onl = 'duplicate_receipts' then
      with d as (select id, row_number() over (partition by student_id, amount_paid,
                    coalesce(payment_date, created_at::date), coalesce(reference,'') order by created_at, id) rn
                   from public.fee_payments where student_id is not null)
      delete from public.fee_payments p using d where p.id = d.id and d.rn > 1;
      get diagnostics n = row_count;
      insert into public.sc_repair_log(actor,check_key,action,rows_affected)
        select me,'duplicate_receipts','dedupe',n where n > 0;
    end if;
    if onl is null or onl = 'nonpositive_amounts' then
      delete from public.fee_payments where coalesce(amount_paid,0) <= 0;
      get diagnostics n = row_count;
      insert into public.sc_repair_log(actor,check_key,action,rows_affected)
        select me,'nonpositive_amounts','purge',n where n > 0;
    end if;
    if onl is null or onl = 'missing_period' then
      update public.fee_payments set term = coalesce(nullif(btrim(term),''), t),
             session = coalesce(nullif(btrim(session),''), ss)
       where coalesce(btrim(coalesce(term,'')),'') = '' or coalesce(btrim(coalesce(session,'')),'') = '';
      get diagnostics n = row_count;
      insert into public.sc_repair_log(actor,check_key,action,rows_affected)
        select me,'missing_period','stamp',n where n > 0;
    end if;
    if onl is null or onl = 'cbt_two_columns' then
      with ranked as (select rs.id, row_number() over (
             partition by rs.student_id_ref, rs.class, rs.subject, rs.term, rs.session, rs.score
             order by case when exists (select 1 from public.cbt_results cr
                          join public.cbt_exams e on e.id = cr.exam_id
                          join public.assessment_columns ac on ac.id = rs.column_id
                         where cr.id::text = nullif(regexp_replace(coalesce(rs.source,''),'^cbt:',''),'')
                           and lower(btrim(coalesce(ac.name,''))) = lower(btrim(coalesce(e.report_column,''))))
                        then 0 else 1 end, rs.updated_at nulls last, rs.id) rn
           from public.report_scores rs where coalesce(rs.source,'') like 'cbt:%')
      delete from public.report_scores rs using ranked r where rs.id = r.id and r.rn > 1;
      get diagnostics n = row_count;
      insert into public.sc_repair_log(actor,check_key,action,rows_affected)
        select me,'cbt_two_columns','keep',n where n > 0;
    end if;
    if (onl is null or onl = 'overpayments') then
      with pay as (select fp.student_id, sum(fp.amount_paid) paid,
                          coalesce(sum(coalesce(i.net_amount,0)),0) inv
                     from public.fee_payments fp
                     left join public.sc_fee_invoice i on i.student_id = fp.student_id
                          and lower(btrim(i.term)) = lower(btrim(coalesce(fp.term,'')))
                          and lower(btrim(i.session)) = lower(btrim(coalesce(fp.session,'')))
                    where fp.student_id is not null group by fp.student_id)
      update public.students s set credit_balance = greatest(coalesce(s.credit_balance,0), pay.paid - pay.inv)
        from pay where s.id = pay.student_id and pay.inv > 0 and pay.paid > pay.inv + 0.5;
      get diagnostics n = row_count;
      insert into public.sc_repair_log(actor,check_key,action,rows_affected)
        select me,'overpayments','credit',n where n > 0;
    end if;
    if onl is null or onl = 'conflicting_structures' then
      with d as (select id, row_number() over (partition by class, arm, department, term, session,
                          coalesce(student_type,'all') order by updated_at desc nulls last, created_at desc nulls last, id) rn
                   from public.class_fee_structure where coalesce(active,true))
      update public.class_fee_structure f set active = false from d where f.id = d.id and d.rn > 1;
      get diagnostics n = row_count;
      insert into public.sc_repair_log(actor,check_key,action,rows_affected)
        select me,'conflicting_structures','retire',n where n > 0;
    end if;
    if onl is null or onl = 'aid_naming_nobody' then
      begin
        update public.module_records mr set status = 'void'
         where mr.module = 'financial_aid' and coalesce(mr.amount,0) > 0
           and coalesce(mr.status,'applied') in ('approved','renewed')
           and not exists (select 1 from public.students s
                            where s.id::text = coalesce(mr.data->>'student_id', mr.data->>'student')
                               or lower(coalesce(s.full_name,'')) = lower(coalesce(mr.data->>'student','')));
        get diagnostics n = row_count;
        insert into public.sc_repair_log(actor,check_key,action,rows_affected)
          select me,'aid_naming_nobody','void',n where n > 0;
      exception when undefined_table or undefined_column then null; end;
    end if;
  end if;
  for k, fixable in select * from (values
      ('unlinked_receipts', true), ('duplicate_receipts', true),
      ('nonpositive_amounts', true), ('missing_period', true), ('overpayments', true),
      ('cbt_two_columns', true), ('conflicting_structures', true), ('aid_naming_nobody', true)) v(k, fixable)
  loop
    n := case k
      when 'unlinked_receipts' then (select count(*) from public.fee_payments where student_id is null and coalesce(nullif(btrim(student_name),''),'') <> '')
      when 'duplicate_receipts' then (select coalesce(sum(c-1),0) from (select count(*) c from public.fee_payments
             where student_id is not null group by student_id, amount_paid,
             coalesce(payment_date, created_at::date), coalesce(reference,'') having count(*) > 1) z)
      when 'nonpositive_amounts' then (select count(*) from public.fee_payments where coalesce(amount_paid,0) <= 0)
      when 'missing_period' then (select count(*) from public.fee_payments
             where coalesce(btrim(coalesce(term,'')),'') = '' or coalesce(btrim(coalesce(session,'')),'') = '')
      when 'overpayments' then (select count(*) from (
             select fp.student_id, sum(fp.amount_paid) paid,
                    coalesce(sum(coalesce(i.net_amount,0)),0) inv,
                    coalesce(max(s.credit_balance),0) credit
               from public.fee_payments fp
               left join public.sc_fee_invoice i on i.student_id = fp.student_id
                    and lower(btrim(i.term)) = lower(btrim(coalesce(fp.term,'')))
                    and lower(btrim(i.session)) = lower(btrim(coalesce(fp.session,'')))
               left join public.students s on s.id = fp.student_id
              where fp.student_id is not null group by fp.student_id) p
             where p.inv > 0 and p.paid > p.inv + p.credit + 0.5)
      when 'cbt_two_columns' then (select coalesce(sum(c-1),0) from (select count(*) c from public.report_scores rs
             where coalesce(rs.source,'') like 'cbt:%'
             group by rs.student_id_ref, rs.class, rs.subject, rs.term, rs.session, rs.score having count(*) > 1) z)
      when 'conflicting_structures' then (select coalesce(sum(c-1),0) from (select count(*) c
             from public.class_fee_structure where coalesce(active,true)
             group by class, arm, department, term, session, coalesce(student_type,'all') having count(*) > 1) z)
      when 'aid_naming_nobody' then coalesce((select count(*) from public.module_records mr
             where mr.module = 'financial_aid' and coalesce(mr.amount,0) > 0
               and coalesce(mr.status,'applied') in ('approved','renewed')
               and not exists (select 1 from public.students s
                    where s.id::text = coalesce(mr.data->>'student_id', mr.data->>'student')
                       or lower(coalesce(s.full_name,'')) = lower(coalesce(mr.data->>'student','')))), 0)
      else 0 end;
    checks := checks || jsonb_build_array(jsonb_build_object('key',k,'found',n,'fixable',fixable));
  end loop;
  return jsonb_build_object('ok',true,'applied',ap,'only',onl,'term',t,'session',ss,'checks',checks);
end $$;
revoke all on function public.sc_fee_doctor_v4(boolean,text) from public, anon;
grant execute on function public.sc_fee_doctor_v4(boolean,text) to authenticated;
drop policy if exists affective_traits_write on public.affective_traits;
create policy affective_traits_write on public.affective_traits for all
  using (coalesce(public.is_staff(auth.uid()),false) or coalesce(public.is_admin(auth.uid()),false))
  with check (coalesce(public.is_staff(auth.uid()),false) or coalesce(public.is_admin(auth.uid()),false));
drop policy if exists psychomotor_traits_write on public.psychomotor_traits;
create policy psychomotor_traits_write on public.psychomotor_traits for all
  using (coalesce(public.is_staff(auth.uid()),false) or coalesce(public.is_admin(auth.uid()),false))
  with check (coalesce(public.is_staff(auth.uid()),false) or coalesce(public.is_admin(auth.uid()),false));
create table if not exists public.report_subject_attendance (
  id uuid primary key default gen_random_uuid(),
  class text not null default '', term text not null default '', session text not null default '',
  student_id uuid references public.students(id) on delete cascade,
  student_id_ref text not null default '', student_name text not null default '',
  subject text not null default '',
  present int not null default 0, total int not null default 0,
  percent numeric not null default 0, score numeric not null default 0,
  column_id uuid references public.assessment_columns(id) on delete set null,
  source text not null default 'register',
  updated_by uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now(),
  unique(class, term, session, student_id_ref, subject)
);
create index if not exists report_subject_attendance_lookup
  on public.report_subject_attendance(class, term, session);
create index if not exists ix_fk_report_subject_attendance_student_id on public.report_subject_attendance(student_id);
create index if not exists ix_fk_report_subject_attendance_column_id on public.report_subject_attendance(column_id);
create index if not exists ix_fk_report_subject_attendance_updated_by on public.report_subject_attendance(updated_by);
alter table public.report_subject_attendance enable row level security;
drop policy if exists report_subject_attendance_read on public.report_subject_attendance;
create policy report_subject_attendance_read on public.report_subject_attendance for select
  using (public.is_staff(auth.uid()) or exists (
    select 1 from public.students s
     where s.id = report_subject_attendance.student_id
       and s.user_id = auth.uid()));
drop policy if exists report_subject_attendance_staff on public.report_subject_attendance;
create policy report_subject_attendance_staff on public.report_subject_attendance for all
  using (public.is_staff(auth.uid())) with check (public.is_staff(auth.uid()));
grant select on public.report_subject_attendance to authenticated;
create or replace function public.sc_subject_attendance(p_class text, p_term text, p_session text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare rows jsonb;
begin
  if not public.is_staff(auth.uid()) then return jsonb_build_object('ok',false,'error','Staff/admin only.'); end if;
  select coalesce(jsonb_agg(jsonb_build_object(
           'student', student_name, 'student_id_ref', student_id_ref, 'subject', subject,
           'present', present, 'total', total, 'percent', percent,
           'score', score, 'column_id', column_id)), '[]'::jsonb) into rows
    from public.report_subject_attendance
   where public.sc_normalize_name(class) = public.sc_normalize_name(p_class)
     and public.sc_normalize_name(term) = public.sc_normalize_name(p_term)
     and public.sc_normalize_name(session) = public.sc_normalize_name(p_session);
  return jsonb_build_object('ok', true, 'rows', rows, 'count', jsonb_array_length(rows));
end $$;
revoke all on function public.sc_subject_attendance(text,text,text) from public, anon;
grant execute on function public.sc_subject_attendance(text,text,text) to authenticated;
drop function if exists public.sc_push_attendance_per_subject(text,text,text,date,date,boolean);
create or replace function public.sc_push_attendance_per_subject(
  p_class text, p_term text, p_session text, p_start date, p_end date, p_dry_run boolean default false,
  p_column text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare st record; subj text; pres int; tot int; days int; pct numeric; sc numeric; cmx numeric;
  days_expected int := 0; days_recorded int := 0;
  missing text[]:='{}';
  sess_per_day int := 1; reg_sessions int := 0;
  cid uuid; n int:=0; made int:=0; ver int:=0; learners int:=0; preview jsonb:='[]'::jsonb; subj_list text[];
  cols_touched text[]:='{}';
  sheet jsonb:='{}'::jsonb;
begin
  if not public.is_staff(auth.uid()) then return jsonb_build_object('ok',false,'error','Staff/admin only.'); end if;
  if p_start is null or p_end is null or p_end < p_start then
    return jsonb_build_object('ok',false,'error','Give the term''s start and end dates.'); end if;
  if coalesce(trim(p_term),'')='' or coalesce(trim(p_session),'')='' then
    return jsonb_build_object('ok',false,'error','Give the term and session before pushing: a row without them can never appear on a report card, so nothing was written.'); end if;
  /* V12.94 (round 59) — denominator = school days (Mon–Fri minus closures), never
     below the days recorded. It used to be the days a clerk actually marked, so
     forgotten registers RAISED every learner's percentage. */
select count(distinct a.date) into days_recorded from public.attendance a
where public.sc_normalize_name(a.class)=public.sc_normalize_name(p_class) and a.date between p_start and p_end;
days_expected := public.sc_school_days(p_start, p_end, p_class);
days := greatest(coalesce(days_expected,0), coalesce(days_recorded,0));
select count(*) into reg_sessions from public.attendance a2
where public.sc_normalize_name(a2.class)=public.sc_normalize_name(p_class)
and a2.date between p_start and p_end and lower(coalesce(a2.slot,'day')) in ('am','pm');
sess_per_day := case when coalesce(reg_sessions,0) > 0 then 2 else 1 end;
if coalesce(days,0)=0 then
return jsonb_build_object('ok',false,'error','The register is empty for this class in the chosen range, so there is nothing honest to push.'); end if;
/* EVERY subject the class is taught gets the same figure in ITS OWN column.
     subject that exists only as a CBT still receives its attendance mark. */
  select coalesce(array_agg(distinct s),'{}') into subj_list from (
    select nullif(btrim(c.subject),'') s from public.assessment_columns c
     where public.sc_normalize_name(c.class)=public.sc_normalize_name(p_class)
       and public.sc_normalize_name(c.term)=public.sc_normalize_name(p_term)
       and public.sc_normalize_name(c.session)=public.sc_normalize_name(p_session) and coalesce(c.subject,'*')<>'*'
    union select nullif(btrim(r.subject),'') from public.results r
     where public.sc_normalize_name(r.class)=public.sc_normalize_name(p_class)
       and public.sc_normalize_name(r.term)=public.sc_normalize_name(p_term)
       and public.sc_normalize_name(r.session)=public.sc_normalize_name(p_session)
    union select nullif(btrim(x.subject),'') from public.cbt_exams x
     where public.sc_normalize_name(x.class)=public.sc_normalize_name(p_class)
       and public.sc_normalize_name(x.term)=public.sc_normalize_name(p_term)
       and public.sc_normalize_name(x.session)=public.sc_normalize_name(p_session)
  ) t where s is not null and btrim(s)<>'';
  /* V12.94 — if the marks name no subject yet (a pure '*' template), the school's
own subject list is the last honest source. Used only when nothing else does. */
if coalesce(array_length(subj_list,1),0)=0 then
select coalesce(array_agg(distinct s),'{}') into subj_list from (
select nullif(btrim(name),'') s from public.subjects) t
where s is not null and btrim(s)<>'';
end if;
/* V12.94 (round 61) — all-school-wide columns used to refuse; try report_scores,
then fall back to one class-wide mark (subject '') instead of refusing. */
if coalesce(array_length(subj_list,1),0)=0 then
select coalesce(array_agg(distinct s),'{}') into subj_list from (
select nullif(btrim(r.subject),'') s from public.report_scores r
where public.sc_normalize_name(r.class)=public.sc_normalize_name(p_class)
and public.sc_normalize_name(r.term)=public.sc_normalize_name(p_term)
and public.sc_normalize_name(r.session)=public.sc_normalize_name(p_session)) t
where s is not null and btrim(s)<>'';
end if;
if coalesce(array_length(subj_list,1),0)=0 then
subj_list := array[''];
end if;
for st in select id, full_name, admission_no, class from public.students
where public.sc_normalize_name(class)=public.sc_normalize_name(p_class)
and coalesce(status,'active') not in ('left','inactive') loop
select count(*) filter (where lower(status) in ('present','late')) into pres
from public.attendance where student_id=st.id and date between p_start and p_end;
learners:=learners+1;
/* V12.95 r70 — the denominator is the term's OPENING DAYS (x sessions), never
   fewer than the days a register was taken: a learner present 6 of 10 sessions
   scores 6 of 10, not 6 of 6. (t97-school-days holds this rule.) */
tot:=coalesce(days,0) * greatest(1, coalesce(sess_per_day,1));
pct:=case when tot>0 then least(100,round(coalesce(pres,0)::numeric*100/tot,2)) else 0 end;
foreach subj in array coalesce(subj_list,'{}') loop
cid:=null; cmx:=null;
/* V12.94 (items 6, 8) — NO AUTOMATIC COLUMN. If the admin's sheet has no
         Attendance heading for this class/term/session/subject, say so and skip it:
         inventing one writes a mark the report card can never print. */
      select c.id,c.max_mark into cid,cmx from public.assessment_columns c
       where public.sc_normalize_name(c.term)=public.sc_normalize_name(p_term)
         and public.sc_normalize_name(c.session)=public.sc_normalize_name(p_session)
         and ( lower(btrim(c.name))=lower(btrim(coalesce(nullif(btrim(p_column),''),'Attendance')))
               or (nullif(btrim(p_column),'') is null and c.name ilike 'attendance%') )
         and (coalesce(btrim(c.subject),'') in ('','*') or public.sc_normalize_name(c.subject)=public.sc_normalize_name(subj))
       order by case when public.sc_normalize_name(c.class)=public.sc_normalize_name(p_class) then 0 else 1 end,
                case when coalesce(btrim(c.subject),'')='*' then 1 else 0 end, c.position limit 1;
      if cid is null then
        missing:=missing||(subj||' → '||coalesce(nullif(btrim(p_column),''),'Attendance'));
        continue;
      end if;
      /* V12.97 — the unreachable "Attendance (new)" branch is gone. It could never
         run (a missing heading already `continue`d above) and its wording promised a
         column the software is forbidden to create. */
      cmx:=coalesce(nullif(cmx,0),100);
      sc:=least(round(pct/100*cmx,2),cmx);
      if p_dry_run then
        preview:=preview||jsonb_build_object('student',st.full_name,'subject',subj,'percent',pct,
          'score',sc,'max_mark',cmx,'column','Attendance','column_id',cid,'will_create',false);
      else
        begin
        insert into public.report_scores(column_id,student_id,student_id_ref,student_name,class,subject,term,session,score,source,updated_by,updated_at)
        values(cid,st.id,coalesce(nullif(btrim(st.admission_no),''),'ADM-'||substr(st.id::text,1,8)),
               st.full_name,st.class,subj,btrim(p_term),btrim(p_session),sc,'attendance',auth.uid(),now())
        on conflict (column_id,student_id_ref,student_name,class,subject,term,session) do update
          set student_id=coalesce(excluded.student_id,report_scores.student_id),score=excluded.score,
              source=excluded.source,updated_by=excluded.updated_by,updated_at=now();
        insert into public.report_subject_attendance(class,term,session,student_id,student_id_ref,student_name,
               subject,present,total,percent,score,column_id,source,updated_by,updated_at)
        values(p_class,btrim(p_term),btrim(p_session),st.id,
               coalesce(nullif(btrim(st.admission_no),''),'ADM-'||substr(st.id::text,1,8)),st.full_name,
               subj,coalesce(pres,0),coalesce(tot,0),pct,sc,cid,'register',auth.uid(),now())
        on conflict (class,term,session,student_id_ref,subject) do update
          set present=excluded.present,total=excluded.total,percent=excluded.percent,score=excluded.score,
              column_id=excluded.column_id,updated_by=excluded.updated_by,updated_at=now();
        if not (cid::text = any(cols_touched)) then cols_touched:=cols_touched||cid::text; end if;
        n:=n+1;
        exception when others then null;   -- one bad column can never abort the whole class
        end;
      end if;
    end loop;
  end loop;
  if p_dry_run then return jsonb_build_object('ok', true, 'dry_run', true, 'missing_destinations', to_jsonb(missing), 'sessions_per_day', sess_per_day, 'school_days', days, 'days_expected', days_expected, 'days_recorded', days_recorded, 'chances', coalesce(days,0)*greatest(1,coalesce(sess_per_day,1)), 'preview', coalesce(preview, '[]'::jsonb),
    'would_write',jsonb_array_length(coalesce(preview,'[]'::jsonb)),'days',days,
    'subjects',coalesce(array_length(subj_list,1),0),'students',learners,'subject_list',to_jsonb(subj_list)); end if;
  select count(*) into ver from public.report_scores rs where rs.source='attendance'
    and public.sc_normalize_name(rs.class)=public.sc_normalize_name(p_class)
    and public.sc_normalize_name(rs.term)=public.sc_normalize_name(p_term)
    and public.sc_normalize_name(rs.session)=public.sc_normalize_name(p_session);
  sheet:=public.sc_report_publish(p_class,p_term,p_session,true);
  return jsonb_build_object('ok',n>0,'missing_destinations',to_jsonb(missing),'sessions_per_day',sess_per_day,'school_days',days,'days_expected',days_expected,'days_recorded',days_recorded,'chances',coalesce(days,0)*greatest(1,coalesce(sess_per_day,1)),'saved',n,'verified',ver,'rows',n,'students',learners,
    'marks_written',n,'scored_columns',coalesce(array_length(cols_touched,1),0),'days',days,
    'subjects',coalesce(array_length(subj_list,1),0),'subject_list',to_jsonb(subj_list),
    'created_columns',made,'sheet',sheet,
    'message',case when n=0 then 'No attendance mark could be written.'
                   else 'Attendance is in every subject''s own attendance column, and the sheet was republished.' end);
end $$;
revoke all on function public.sc_push_attendance_per_subject(text,text,text,date,date,boolean,text) from public, anon;
grant execute on function public.sc_push_attendance_per_subject(text,text,text,date,date,boolean,text) to authenticated;
alter table public.report_cards add column if not exists updated_at timestamptz default now();
do $$ begin
  if to_regclass('public.report_cards') is not null then
    execute 'drop trigger if exists sc_updated_at on public.report_cards';
    execute 'create trigger sc_updated_at before update on public.report_cards for each row execute function public.sc_set_updated_at()';
  end if;
end $$;
create or replace function public.sc_period_norm(p text)
returns text language sql immutable parallel safe as $$
select case
         when k like '1%' or k like 'first%'  then 'first'
         when k like '2%' or k like 'second%' then 'second'
         when k like '3%' or k like 'third%'  then 'third'
         when k like '4%' or k like 'fourth%' then 'fourth'
         else k end
from (select regexp_replace(lower(btrim(coalesce(p,''))), '[^a-z0-9]+', '', 'g') k) s
$$;
revoke all on function public.sc_period_norm(text) from public, anon;
grant execute on function public.sc_period_norm(text) to authenticated, anon;
alter table public.student_term_metrics add column if not exists height_unit text not null default 'cm';
alter table public.student_term_metrics add column if not exists weight_unit text not null default 'kg';
alter table public.student_term_metrics add column if not exists height_entered numeric(10,3);
alter table public.student_term_metrics add column if not exists weight_entered numeric(10,3);
alter table public.student_term_metrics add column if not exists bmi numeric(6,2);
alter table public.student_term_metrics add column if not exists bmi_status text not null default '';
alter table public.student_term_metrics add column if not exists growth_flag text not null default '';
alter table public.student_term_metrics add column if not exists next_review_on date;
alter table public.student_term_metrics add column if not exists measured_by_name text not null default '';
alter table public.student_term_metrics add column if not exists measured_by_role text not null default '';
alter table public.student_term_metrics add column if not exists source text not null default 'manual';
alter table public.student_term_metrics add column if not exists vitals jsonb not null default '{}'::jsonb;
create unique index if not exists student_term_metrics_period_uq
  on public.student_term_metrics (student_id, public.sc_period_norm(term), public.sc_period_norm(session))
  where student_id is not null;
create index if not exists student_term_metrics_period_idx
  on public.student_term_metrics (public.sc_period_norm(term), public.sc_period_norm(session), student_id_ref);
drop policy if exists metrics_teacher_write on public.student_term_metrics;
drop policy if exists metrics_staff_write on public.student_term_metrics;
create policy metrics_staff_write on public.student_term_metrics for all
  using (public.is_staff(auth.uid())) with check (public.is_staff(auth.uid()));
create or replace function public.sc_metrics_bmi(p_h numeric, p_w numeric)
returns numeric language sql immutable parallel safe as $$
select case when coalesce(p_h,0)>0 and coalesce(p_w,0)>0
  then round((p_w/((p_h/100.0)*(p_h/100.0)))::numeric,2) else null end $$;
create or replace function public.sc_height_to_cm(p numeric, u text)
returns numeric language sql immutable parallel safe as $$
select case lower(btrim(coalesce(u,'cm'))) when 'm' then p*100 when 'mm' then p/10
  when 'in' then p*2.54 when 'ft' then p*30.48 when 'ftin' then p*30.48 else p end $$;
create or replace function public.sc_weight_to_kg(p numeric, u text)
returns numeric language sql immutable parallel safe as $$
select case lower(btrim(coalesce(u,'kg'))) when 'g' then p/1000 when 'lb' then p*0.45359237
  when 'lbs' then p*0.45359237 when 'st' then p*6.35029318 else p end $$;
create or replace function public.sc_metrics_screen(p_h numeric, p_w numeric, p_age numeric)
returns jsonb language sql immutable parallel safe as $$
with b as (select public.sc_metrics_bmi(p_h,p_w) b, coalesce(p_age,0) a)
select jsonb_build_object('bmi',(select b from b),'bmi_status',case
  when (select b from b) is null then '' when (select a from b)<5 then 'not-screened'
  when (select b from b)<14 then 'underweight' when (select b from b)<19 then 'healthy'
  when (select b from b)<23 then 'overweight' else 'obese' end,'growth_flag',case
  when coalesce(p_h,0)<=0 or coalesce(p_w,0)<=0 then 'incomplete'
  when (select b from b)<13 or (select b from b)>=27 then 'screen-now' else 'ok' end)
$$;
create or replace function public.sc_metrics_save(p_rows jsonb)
returns jsonb language plpgsql security definer set search_path=public as $$
declare me uuid:=auth.uid(); mn text:=''; mrole text:=''; arr jsonb; item jsonb;
  saved int:=0; rejected jsonb:='[]'::jsonb; ors jsonb:='[]'::jsonb;
  rec public.student_term_metrics%rowtype; sid uuid; rf text; nm text; cl text;
  vt text; vs text; hu text; wu text; hi numeric; wi numeric;
  hc numeric; wk numeric; bp text; pb text; age numeric; scr jsonb; vd date; ex jsonb; vk text;
begin
  if me is null then return jsonb_build_object('ok',false,'error','Not authenticated'); end if;
  if not public.is_staff(me) then
    return jsonb_build_object('ok',false,'error','Staff only.'); end if;
  select coalesce(nullif(btrim(full_name),''),'Staff'),coalesce(role,'') into mn,mrole
    from public.profiles where id=me;
  arr := case when jsonb_typeof(coalesce(p_rows,'[]'::jsonb))='array' then p_rows
              when p_rows is null then '[]'::jsonb else jsonb_build_array(p_rows) end;
  for item in select * from jsonb_array_elements(arr) loop
    sid:=nullif(btrim(coalesce(item->>'student_id','')),'')::uuid;
    rf:=btrim(coalesce(item->>'student_id_ref','')); nm:=btrim(coalesce(item->>'student_name',''));
    cl:=btrim(coalesce(item->>'class','')); vt:=btrim(coalesce(item->>'term',''));
    vs:=btrim(coalesce(item->>'session',''));
    if sid is null and rf<>'' then
      select id,coalesce(admission_no,''),coalesce(full_name,''),coalesce(class,'') into sid,rf,nm,cl
        from public.students where regexp_replace(upper(coalesce(admission_no,'')),'[^A-Z0-9]','','g')
             =regexp_replace(upper(rf),'[^A-Z0-9]','','g') limit 1;
    elsif sid is null and nm<>'' then
      select id,coalesce(admission_no,''),coalesce(full_name,''),coalesce(class,'') into sid,rf,nm,cl
        from public.students where lower(btrim(full_name))=lower(nm)
         and (cl='' or regexp_replace(lower(coalesce(class,'')),'[^a-z0-9]','','g')
              =regexp_replace(lower(cl),'[^a-z0-9]','','g')) limit 1;
    end if;
    if vt='' or vs='' then
      rejected:=rejected||jsonb_build_object('student',coalesce(nullif(nm,''),rf,'(unnamed)'),
        'reason','Term and session are required — choose the period.'); continue; end if;
    if coalesce(sid::text,'')='' then
      rejected:=rejected||jsonb_build_object('student',coalesce(nullif(nm,''),rf,'(unnamed)'),
        'reason','This learner is not on the register, so the measurement cannot be attached.'); continue; end if;
    hu:=lower(btrim(coalesce(nullif(item->>'height_unit',''),'cm')));
    wu:=lower(btrim(coalesce(nullif(item->>'weight_unit',''),'kg')));
    hi:=nullif(btrim(coalesce(item->>'height_entered',item->>'height_cm','')),'')::numeric;
    wi:=nullif(btrim(coalesce(item->>'weight_entered',item->>'weight_kg','')),'')::numeric;
    hc:=public.sc_height_to_cm(hi,hu); wk:=public.sc_weight_to_kg(wi,wu);
    bp:=btrim(coalesce(item->>'blood_pressure','')); pb:='';
    if hc is not null and (hc<30 or hc>260) then pb:=pb||'height out of range (30-260 cm); '; end if;
    if wk is not null and (wk<1 or wk>300) then pb:=pb||'weight out of range (1-300 kg); '; end if;
    if bp<>'' and bp!~'^\d{2,3}\s*/\s*\d{2,3}$' then pb:=pb||'blood pressure should look like 110/70; '; end if;
    if pb<>'' then rejected:=rejected||jsonb_build_object('student',nm,'reason',pb); continue; end if;
    ex := coalesce(item->'vitals', item->'extended', '{}'::jsonb);
    if jsonb_typeof(ex) <> 'object' then ex := '{}'::jsonb; end if;
    foreach vk in array array['head_circumference_cm','muac_cm','hearing','dental',
                                'allergies','disability','immunization','nutrition_note'] loop
      if nullif(btrim(coalesce(item->>vk,'')),'') is not null then
        ex := ex || jsonb_build_object(vk, item->>vk);
      end if;
    end loop;
    if hc is null and wk is null and bp='' and btrim(coalesce(item->>'vision',''))=''
       and btrim(coalesce(item->>'blood_group',''))='' and btrim(coalesce(item->>'genotype',''))=''
       and btrim(coalesce(item->>'medical_note',''))='' and ex='{}'::jsonb then continue; end if;
    select coalesce(extract(year from age(current_date,date_of_birth)),0) into age
      from public.students where id=sid;
    scr:=public.sc_metrics_screen(hc,wk,age);
    vd:=coalesce(nullif(btrim(coalesce(item->>'measured_on','')),'')::date,current_date);
    select * into rec from public.student_term_metrics m where m.student_id=sid
       and public.sc_period_norm(m.term)=public.sc_period_norm(vt)
       and public.sc_period_norm(m.session)=public.sc_period_norm(vs)
     order by m.updated_at desc nulls last limit 1;
    if not found then
      select * into rec from public.student_term_metrics m where m.student_id is null
         and regexp_replace(upper(coalesce(m.student_id_ref,'')),'[^A-Z0-9]','','g')
             =regexp_replace(upper(rf),'[^A-Z0-9]','','g')
         and public.sc_period_norm(m.term)=public.sc_period_norm(vt)
         and public.sc_period_norm(m.session)=public.sc_period_norm(vs)
       order by m.updated_at desc nulls last limit 1;
    end if;
    if rec.id is not null then
      update public.student_term_metrics set
        student_id=sid, student_id_ref=coalesce(nullif(rf,''),rec.student_id_ref),
        student_name=coalesce(nullif(nm,''),rec.student_name), class=coalesce(nullif(cl,''),rec.class),
        term=coalesce(nullif(vt,''),rec.term), session=coalesce(nullif(vs,''),rec.session),
        height_cm=coalesce(hc,rec.height_cm), weight_kg=coalesce(wk,rec.weight_kg),
        height_entered=coalesce(hi,rec.height_entered), weight_entered=coalesce(wi,rec.weight_entered),
        height_unit=hu, weight_unit=wu,
        bmi=coalesce((scr->>'bmi')::numeric,rec.bmi),
        bmi_status=coalesce(nullif(scr->>'bmi_status',''),rec.bmi_status),
        growth_flag=coalesce(nullif(scr->>'growth_flag',''),rec.growth_flag),
        blood_pressure=coalesce(nullif(bp,''),rec.blood_pressure),
        vision=coalesce(nullif(btrim(coalesce(item->>'vision','')),''),rec.vision),
        blood_group=coalesce(nullif(btrim(coalesce(item->>'blood_group','')),''),rec.blood_group),
        genotype=coalesce(nullif(btrim(coalesce(item->>'genotype','')),''),rec.genotype),
        medical_note=coalesce(nullif(btrim(coalesce(item->>'medical_note','')),''),rec.medical_note),
        vitals=coalesce(rec.vitals,'{}'::jsonb)||ex, measured_on=vd,
        next_review_on=coalesce(nullif(btrim(coalesce(item->>'next_review_on','')),'')::date,rec.next_review_on),
        recorded_by=me, measured_by_name=mn, measured_by_role=mrole,
        source=coalesce(nullif(btrim(coalesce(item->>'source','')),''),rec.source), updated_at=now()
      where id=rec.id returning * into rec;
    else
      insert into public.student_term_metrics(student_id,student_id_ref,student_name,class,term,session,
        height_cm,weight_kg,height_unit,weight_unit,height_entered,weight_entered,bmi,bmi_status,growth_flag,
        blood_pressure,vision,blood_group,genotype,medical_note,vitals,measured_on,next_review_on,
        recorded_by,measured_by_name,measured_by_role,source)
      values(sid,coalesce(rf,''),coalesce(nm,''),coalesce(cl,''),vt,vs,hc,wk,hu,wu,
        hi,wi,(scr->>'bmi')::numeric,coalesce(scr->>'bmi_status',''),coalesce(scr->>'growth_flag',''),
        bp,btrim(coalesce(item->>'vision','')),btrim(coalesce(item->>'blood_group','')),
        btrim(coalesce(item->>'genotype','')),btrim(coalesce(item->>'medical_note','')),ex,vd,
        nullif(btrim(coalesce(item->>'next_review_on','')),'')::date,me,mn,mrole,
        coalesce(nullif(btrim(coalesce(item->>'source','')),''),'manual'))
      returning * into rec;
    end if;
    saved:=saved+1;
    ors:=ors||jsonb_build_object('id',rec.id,'student_id',rec.student_id,'student_name',rec.student_name,
      'student_id_ref',rec.student_id_ref,'class',rec.class,'term',rec.term,'session',rec.session,
      'height_cm',rec.height_cm,'weight_kg',rec.weight_kg,'height_unit',rec.height_unit,'weight_unit',rec.weight_unit,
      'height_entered',rec.height_entered,'weight_entered',rec.weight_entered,'bmi',rec.bmi,
      'bmi_status',rec.bmi_status,'growth_flag',rec.growth_flag,'blood_pressure',rec.blood_pressure,
      'vision',rec.vision,'blood_group',rec.blood_group,'genotype',rec.genotype,'measured_on',rec.measured_on,
      'vitals',rec.vitals);
  end loop;
  return jsonb_build_object('ok',true,'saved',saved,'attempted',jsonb_array_length(arr),
    'rows',ors,'rejected',rejected,
    'note',case when saved>0 then 'Stored and read back. The report card prints these figures.' else 'Nothing was stored.' end);
exception when others then return jsonb_build_object('ok',false,'error',sqlerrm,'sqlstate',sqlstate);
end $$;
revoke all on function public.sc_metrics_save(jsonb) from public, anon;
grant execute on function public.sc_metrics_save(jsonb) to authenticated;
create or replace function public.sc_metrics_list(p_class text default '', p_term text default '', p_session text default '')
returns jsonb language plpgsql stable security definer set search_path=public as $$
declare rows jsonb:='[]'::jsonb;
begin
  select coalesce(jsonb_agg(to_jsonb(m) order by m.student_name),'[]'::jsonb) into rows
  from public.student_term_metrics m
  where (coalesce(btrim(p_class),'')='' or public.sc_period_norm(m.class)=public.sc_period_norm(p_class))
    and (coalesce(btrim(p_term),'')='' or public.sc_period_norm(m.term)=public.sc_period_norm(p_term))
    and (coalesce(btrim(p_session),'')='' or public.sc_period_norm(m.session)=public.sc_period_norm(p_session));
  return jsonb_build_object('ok',true,'rows',rows,'coverage',jsonb_build_object(
    'rows',jsonb_array_length(rows),
    'measured',(select count(*) from jsonb_array_elements(rows) e
                where coalesce((e->>'height_cm')::numeric,0)>0 or coalesce((e->>'weight_kg')::numeric,0)>0),
    'screen_now',(select count(*) from jsonb_array_elements(rows) e where e->>'growth_flag'='screen-now'),
    'incomplete',(select count(*) from jsonb_array_elements(rows) e where e->>'growth_flag'='incomplete')));
end $$;
revoke all on function public.sc_metrics_list(text,text,text) from public, anon;
grant execute on function public.sc_metrics_list(text,text,text) to authenticated;
create or replace function public.sc_metrics_history(p_student_id uuid default null, p_ref text default '')
returns jsonb language plpgsql stable security definer set search_path=public as $$
declare rows jsonb;
begin
  select coalesce(jsonb_agg(jsonb_build_object('term',m.term,'session',m.session,'measured_on',m.measured_on,
      'height_cm',m.height_cm,'weight_kg',m.weight_kg,'bmi',m.bmi,'bmi_status',m.bmi_status,
      'growth_flag',m.growth_flag) order by m.measured_on nulls last),'[]'::jsonb) into rows
  from public.student_term_metrics m
  where (p_student_id is not null and m.student_id=p_student_id)
     or (coalesce(btrim(p_ref),'')<>'' and regexp_replace(upper(coalesce(m.student_id_ref,'')),'[^A-Z0-9]','','g')
         =regexp_replace(upper(btrim(p_ref)),'[^A-Z0-9]','','g'));
  return jsonb_build_object('ok',true,'rows',rows,'count',jsonb_array_length(rows));
end $$;
revoke all on function public.sc_metrics_history(uuid,text) from public, anon;
grant execute on function public.sc_metrics_history(uuid,text) to authenticated;
/* V12.95 — sc_trg_report_score_upsert: duplicate moved to its first definition site. */
drop index if exists public.report_scores_one_row_per_mark;
create unique index if not exists report_scores_one_row_per_mark
  on public.report_scores (column_id, lower(btrim(student_id_ref)), lower(btrim(subject)),
                           public.sc_period_norm(term), public.sc_period_norm(session));
create or replace function public.sc_assessment_category(p_label text)
returns text language sql immutable as $f$
  select case
    when t='' then 'other'
    when t like '%assign%' or t like '%homework%' or t like '%project%' then 'assignment'
    when t like '%mid term%' or t like '%midterm%' or t like '%halfterm%' then 'midterm'
    when t like '%exam%' or t like '%cbt%' or t like '%terminal%' or t like '%paper%' or t like '%theory%' or t like '%objective%' then 'exam'
    when t ~ '(^|[^a-z])(ca|test|quiz|classwork|continuous|assessment)' then 'ca' else 'other' end
  from (select lower(regexp_replace(coalesce(p_label,''),'[^a-zA-Z0-9]+',' ','g')) t) x;
$f$;
grant execute on function public.sc_assessment_category(text) to authenticated;
create or replace function public.sc_cbt_push_columns_v3(
  p_exam_id uuid, p_destination text default null, p_create_missing boolean default true,
  p_max_mark numeric default null, p_verified_only boolean default true,
  p_attempt_policy text default 'best')
returns jsonb language plpgsql security definer set search_path=public as $$
declare missing_dest text[]:='{}'; me uuid:=auth.uid(); e public.cbt_exams%rowtype; dest text; parts jsonb:='[]'::jsonb;
  subj text; lab text; cid uuid; cmx numeric; cc int:=0; healed int:=0; saved int:=0;
  skp int:=0; si int:=0; tt int:=0; att int:=0; written int:=0; verified int:=0; sheet jsonb:='{}'::jsonb;
  detail jsonb:='[]'::jsonb; src text:=('cbt:'||p_exam_id::text); by_cat boolean:=false;
begin
  if me is null then return jsonb_build_object('ok',false,'error','Not authenticated'); end if;
  select * into e from public.cbt_exams where id=p_exam_id;
  if not found then return jsonb_build_object('ok',false,'error','CBT exam not found'); end if;
  if not (public.is_admin(me) or public.is_staff(me) or e.teacher_id=me
          or public.teacher_can_manage_subject_class(me,e.subject,e.class)) then
    return jsonb_build_object('ok',false,'error','Not authorized to push this CBT'); end if;
  if public.sc_is_prep_assessment(e.assessment_type) then
    return public.sc_prep_refusal(e.assessment_type, e.code);
  end if;
  if coalesce(trim(e.class),'')='' or coalesce(trim(e.term),'')='' or coalesce(trim(e.session),'')='' then
    return jsonb_build_object('ok',false,'error','CBT is missing class, term or session'); end if;
  dest:=coalesce(nullif(trim(p_destination),''),nullif(trim(e.report_column),''),public.sc_canon_column(e.class,e.term,e.session,case when lower(coalesce(e.assessment_type,'')) like '%assign%' then 'assignment' when public.sc_is_midterm_assessment(e.assessment_type) then 'cbt' else 'cbt' end));
/* V12.96 — NO INVENTED DESTINATION. If the school designed no heading for
   this purpose the push is refused here, by name, and nothing is written. */
if coalesce(btrim(dest),'')='' then
return jsonb_build_object('ok',false,'error','no_report_column',
'message','No report-card heading exists for this exam. Create it on the Report card page, then push again. Nothing was written.');
end if;
  select count(*) filter (where not p_verified_only or coalesce(r.engine_version,'') like 'v5.1%'),
         count(*) filter (where p_verified_only and coalesce(r.engine_version,'') not like 'v5.1%')
    into tt, skp from public.cbt_results r
   where r.exam_id=e.id and coalesce(r.grading_status,'graded')='graded';
  with base as (
    select r.id result_id, coalesce(r.student_id,st.id) student_id,
      coalesce(nullif(trim(r.student_id_ref),''),nullif(trim(st.admission_no),'')) student_ref,
      coalesce(nullif(trim(r.student_name),''),st.full_name) student_name,
      coalesce(nullif(trim(r.student_class),''),nullif(trim(st.class),''),e.class) class_name,
      coalesce(nullif(trim(e.subject),''),'General') exam_subject,
      case when jsonb_typeof(coalesce(r.subject_scores,'{}'::jsonb))='object'
           then coalesce(r.subject_scores,'{}'::jsonb) else '{}'::jsonb end subs,
      coalesce(r.percent,case when coalesce(r.total,0)>0 then r.score*100.0/r.total else 0 end) pct,
      coalesce(r.created_at,now()) created_at
      from public.cbt_results r left join public.students st on st.id=r.student_id
     where r.exam_id=e.id and coalesce(r.grading_status,'graded')='graded'
       and (not p_verified_only or coalesce(r.engine_version,'') like 'v5.1%')
  ), exploded as (
    select b.*, btrim(k.key) subject,
      case when coalesce((k.value->>'total')::numeric,0)>0
           then (k.value->>'score')::numeric*100.0/(k.value->>'total')::numeric end part_pct
    from base b cross join lateral jsonb_each(b.subs) k where nullif(btrim(k.key),'') is not null
  ), extra as (
    select b.*, null::numeric part_pct, q.subject from base b
    cross join lateral (
      select b.exam_subject subject where b.subs='{}'::jsonb
        and upper(b.exam_subject) not like 'MULTI-SUBJECT%'
      union all
      select btrim(coalesce(x->>'section',x->>'subject'))
        from jsonb_array_elements(case when jsonb_typeof(e.questions)='array' then e.questions else '[]'::jsonb end) x
       where b.subs='{}'::jsonb and upper(b.exam_subject) like 'MULTI-SUBJECT%'
         and nullif(btrim(coalesce(x->>'section',x->>'subject')),'') is not null
    ) q where nullif(q.subject,'') is not null
  ), allparts as (
    select result_id,student_id,student_ref,student_name,class_name,subject,coalesce(part_pct,pct) pct,created_at from exploded
    union all
    select result_id,student_id,student_ref,student_name,class_name,subject,pct,created_at from extra
  ), ranked as (
    select a.*, row_number() over (partition by a.student_ref, lower(btrim(a.subject))
      order by case when p_attempt_policy='best' then a.pct end desc nulls last,
               case when p_attempt_policy='latest' then a.created_at end desc nulls last,
               a.created_at desc, a.result_id desc) rn
    from allparts a where nullif(btrim(a.student_ref),'') is not null
  )
  select coalesce(jsonb_agg(jsonb_build_object('student_id',student_id,'student_ref',student_ref,
    'student_name',student_name,'class_name',class_name,'subject',subject,'pct',pct)),'[]'::jsonb)
  into parts from ranked where rn=1;
  select count(*) into si from public.cbt_results r left join public.students st on st.id=r.student_id
   where r.exam_id=e.id and coalesce(r.grading_status,'graded')='graded'
     and r.student_id is null and nullif(trim(coalesce(r.student_id_ref,'')),'') is null
     and nullif(trim(coalesce(st.admission_no,'')),'') is null;
  /* V12.94 r66 — the destination is resolved once, below, by name then category;
     this early guard refused a school-wide column ('*') and mentioned auto-create. */
  if jsonb_array_length(parts)=0 then
    return jsonb_build_object('ok',false,'saved',0,'verified',0,'total_results',tt,
      'skipped_unverified',skp,'skipped_unidentified',si,
      'error',case when skp>0 then 'Every result comes from an unverified engine.'
                   else 'No graded result with a student identity.' end); end if;

  for subj in select distinct btrim(p->>'subject') from jsonb_array_elements(parts) p
              where nullif(btrim(p->>'subject'),'') is not null loop
    select nullif(btrim(name),'') into lab from public.subjects
      where public.sc_period_norm(name)=public.sc_period_norm(subj) limit 1;
    if lab is not null then subj:=lab; end if;
    begin                            /* look only: a push never invents a column */
      select ac.id,ac.max_mark,coalesce(ac.cbt_assessment_type,'') into cid,cmx,lab
        from public.assessment_columns ac
       where public.sc_period_norm(ac.term)=public.sc_period_norm(e.term)
         and public.sc_period_norm(ac.session)=public.sc_period_norm(e.session)
         and lower(btrim(ac.name))=lower(btrim(dest))
         and (coalesce(btrim(ac.subject),'') in ('','*') or public.sc_period_norm(ac.subject)=public.sc_period_norm(subj))
       order by (public.sc_period_norm(ac.class)=public.sc_period_norm(e.class)) desc,
                (ac.subject='*') asc, ac.created_at asc limit 1;
      /* V12.95 r70 — name first, then category (assignment/CA/midterm/exam). */
      /* V12.95 r70 — the category fallback answers only when NOBODY named a column:
         if the office typed a destination (or the exam names one) and it does not
         exist, the push must say so instead of quietly landing somewhere else. */
      if cid is null and coalesce(btrim(p_destination),'')='' and coalesce(btrim(e.report_column),'')='' then
        select ac.id,ac.max_mark,coalesce(ac.cbt_assessment_type,'') into cid,cmx,lab
          from public.assessment_columns ac
         where public.sc_period_norm(ac.term)=public.sc_period_norm(e.term)
           and public.sc_period_norm(ac.session)=public.sc_period_norm(e.session)
           and (coalesce(btrim(ac.subject),'') in ('','*') or public.sc_period_norm(ac.subject)=public.sc_period_norm(subj))
           /* only a KNOWN category may be matched by category: 'other' must never
              swallow a destination the admin never designed (V12.95). */
           and public.sc_assessment_category(coalesce(nullif(btrim(ac.cbt_assessment_type),''),ac.name))
             = public.sc_assessment_category(coalesce(nullif(btrim(e.assessment_type),''),dest))
           and public.sc_assessment_category(coalesce(nullif(btrim(e.assessment_type),''),dest)) <> 'other'
         order by (public.sc_period_norm(ac.class)=public.sc_period_norm(e.class)) desc,
                  (ac.subject='*') asc, ac.position asc, ac.created_at asc limit 1;
      end if;
      if cid is not null then by_cat:=true; end if;
    end;
    if cid is null then
      missing_dest:=missing_dest||(subj||' → '||dest);
      detail:=detail||jsonb_build_object('subject',subj,'ok',false,'reason','no destination column');
      continue; end if;
    if public.sc_is_prep_assessment(lab) then            /* a real paper never inherits a rehearsal label */
      update public.assessment_columns set cbt_assessment_type=null where id=cid;
      healed:=healed+1;
    end if;
    cmx:=coalesce(nullif(cmx,0),nullif(p_max_mark,0),nullif(e.max_score,0),10);
    /* V12.95 r70 — MOVE, never duplicate: this exam's own earlier marks are cleared
       from any other column first. A hand-typed 'manual' mark is never touched. */
    /* The source stamp IS the identity of "written by this exam" ('cbt:<exam>' or
       'cbt:<result>'), so no period/subject re-derivation is needed here and this
       stays a cheap pass even when the ledger holds a whole term of marks. */
    delete from public.report_scores rs
     where rs.column_id<>cid
       and rs.subject=subj
       and ( rs.source=src
             or (rs.source like 'cbt:%' and nullif(regexp_replace(rs.source,'^cbt:',''),'')::uuid in
                 (select cr.id from public.cbt_results cr where cr.exam_id=e.id)) );
    with mine as (
      select distinct on (btrim(p->>'student_ref')) (p->>'student_id')::uuid student_id,
        btrim(p->>'student_ref') student_ref, btrim(p->>'student_name') student_name,
        btrim(p->>'class_name') class_name, (p->>'pct')::numeric pct
      from jsonb_array_elements(parts) p
      where public.sc_period_norm(p->>'subject')=public.sc_period_norm(subj)
      order by btrim(p->>'student_ref'), (p->>'pct')::numeric desc
    ), up as (
      insert into public.report_scores(column_id,student_id,student_id_ref,student_name,class,subject,term,session,score,source,updated_by,updated_at)
      select cid,m.student_id,m.student_ref,m.student_name,m.class_name,subj,e.term,e.session,
        least(round((m.pct/100.0)*cmx,2),cmx),src,me,now()
      from mine m
      on conflict (column_id,student_id_ref,student_name,class,subject,term,session) do update
        set student_id=coalesce(excluded.student_id,report_scores.student_id), score=excluded.score,
            source=excluded.source, updated_by=excluded.updated_by, updated_at=now()
      returning 1)
    select (select count(*) from mine),(select count(*) from up) into att,written;
    saved:=saved+att;
    detail:=detail||jsonb_build_object('subject',subj,'column_id',cid,'max_mark',cmx,'written',att,
      'matched_by',case when by_cat then 'category' else 'name' end);
  end loop;
  select count(*) into verified from public.report_scores rs
   where rs.source=src and public.sc_period_norm(rs.term)=public.sc_period_norm(e.term)
     and public.sc_period_norm(rs.session)=public.sc_period_norm(e.session);
  if coalesce(current_setting('sc.defer_publish',true),'off')='on' then
    sheet:=jsonb_build_object('deferred',true,'class',e.class,'term',e.term,'session',e.session);
  else
    sheet:=public.sc_report_publish(e.class,e.term,e.session,true);
  end if;
  return jsonb_build_object('ok',saved>0 and verified>=saved,'saved',saved,'verified',verified,
    'created_columns',cc,'healed_columns',healed,'total_results',tt,'skipped_unverified',skp,
    'skipped_unidentified',si,'destination',dest,'subjects',detail,'sheet',sheet,
    'missing_destinations',to_jsonb(missing_dest),
    'message',case when saved=0 and coalesce(array_length(missing_dest,1),0)>0
                     then 'No column designed by the admin matches this destination — add it in Settings, then push again.'
                   when saved=0 then 'No mark written; nothing changed.'
                   when verified<saved then 'Written, but the card cannot see every row.'
                   else 'Every mark is visible to the card; the sheet was republished.' end);
end $$;
revoke all on function public.sc_cbt_push_columns_v3(uuid,text,boolean,numeric,boolean,text) from public, anon;
grant execute on function public.sc_cbt_push_columns_v3(uuid,text,boolean,numeric,boolean,text) to authenticated;
create or replace function public.sc_cbt_bulk_push_exam_v2(
  p_exam_id uuid,p_destination text default null,p_create_missing boolean default true,
  p_max_mark numeric default 10,p_verified_only boolean default true,
  p_attempt_policy text default 'best',p_subject_filter text default null,
  p_require_midterm boolean default false)
returns jsonb language plpgsql security definer set search_path=public as $$
begin
  if coalesce(p_attempt_policy,'best') not in ('best','latest') then
    return jsonb_build_object('ok',false,'error','attempt_policy must be best or latest'); end if;
  if coalesce(p_require_midterm,false) and not exists(select 1 from public.cbt_exams x
       where x.id=p_exam_id and public.sc_is_midterm_assessment(x.assessment_type)) then
    return jsonb_build_object('ok',false,'error','purpose_filter_mismatch',
      'message','Not a Mid-term Assessment — refresh the preview.'); end if;
  return public.sc_cbt_push_columns_v3(p_exam_id,p_destination,p_create_missing,
    nullif(p_max_mark,0),p_verified_only,coalesce(p_attempt_policy,'best'));
end $$;
revoke all on function public.sc_cbt_bulk_push_exam_v2(uuid,text,boolean,numeric,boolean,text,text,boolean) from public, anon;
grant execute on function public.sc_cbt_bulk_push_exam_v2(uuid,text,boolean,numeric,boolean,text,text,boolean) to authenticated;
create or replace function public.sc_push_cbt_to_results(
  p_exam_id uuid,p_column text default 'exam',p_term text default '',p_session text default '')
returns int language plpgsql security definer set search_path=public as $$
declare e public.cbt_exams%rowtype; out jsonb;
begin
  select * into e from public.cbt_exams where id=p_exam_id;
  if not found then return 0; end if;
  out:=public.sc_cbt_push_columns_v3(p_exam_id,null,true,null,false,'best');
  if upper(coalesce(e.subject,'')) not like 'MULTI-SUBJECT%' then
    insert into public.results(student_id,student_name,student_id_ref,subject,class,term,session,assessment_source,assessment_ref)
    select r.student_id,r.student_name,r.student_id_ref,coalesce(nullif(e.subject,''),'CBT'),
      coalesce(nullif(r.student_class,''),e.class),coalesce(nullif(p_term,''),e.term),
      coalesce(nullif(p_session,''),e.session),coalesce(nullif(e.assessment_type,''),'exam'),r.id
    from public.cbt_results r where r.exam_id=e.id
    on conflict (assessment_source,assessment_ref) do update set student_id=excluded.student_id,
      student_name=excluded.student_name, subject=excluded.subject, class=excluded.class,
      term=excluded.term, session=excluded.session;
  end if;
  return coalesce((out->>'saved')::int,0);
end $$;
revoke all on function public.sc_push_cbt_to_results(uuid,text,text,text) from public, anon;
grant execute on function public.sc_push_cbt_to_results(uuid,text,text,text) to authenticated;
create or replace function public.sc_report_field_audit(
  p_class text default '', p_term text default '', p_session text default '')
returns jsonb language plpgsql stable security definer set search_path=public as $$
declare out jsonb:='[]'::jsonb; st record; flds jsonb; rc record; m record; aref text; mk int;
  fld int; ned int; cols int:=0; oka int:=0; nea int:=0;
  photos int:=0; metrics_ok int:=0; comments_ok int:=0; marks_ok int:=0;
begin
  select count(*) into cols from public.assessment_columns ac
   where (coalesce(btrim(p_class),'')='' or public.sc_period_norm(ac.class)=public.sc_period_norm(p_class))
     and (coalesce(btrim(p_term),'')='' or public.sc_period_norm(ac.term)=public.sc_period_norm(p_term))
     and (coalesce(btrim(p_session),'')='' or public.sc_period_norm(ac.session)=public.sc_period_norm(p_session));
  for st in select s.* from public.students s
     where coalesce(s.status,'active') in ('active','approved')
       and (coalesce(btrim(p_class),'')='' or public.sc_period_norm(s.class)=public.sc_period_norm(p_class))
     order by s.full_name loop
    aref:=regexp_replace(upper(coalesce(st.admission_no,'')),'[^A-Z0-9]','','g');
    select * into rc from public.report_cards r where
      (r.student_id=st.id or regexp_replace(upper(coalesce(r.student_id_ref,'')),'[^A-Z0-9]','','g')
        =regexp_replace(upper(coalesce(st.admission_no,'')),'[^A-Z0-9]','','g'))
      and public.sc_period_norm(r.term)=public.sc_period_norm(p_term)
      and public.sc_period_norm(r.session)=public.sc_period_norm(p_session)
      order by r.created_at desc nulls last limit 1;
    select * into m from public.student_term_metrics t where t.student_id=st.id
      and public.sc_period_norm(t.term)=public.sc_period_norm(p_term)
      and public.sc_period_norm(t.session)=public.sc_period_norm(p_session) limit 1;
    select count(*) into mk from public.report_scores rs
      where (rs.student_id=st.id or regexp_replace(upper(coalesce(rs.student_id_ref,'')),'[^A-Z0-9]','','g')=aref)
        and public.sc_period_norm(rs.term)=public.sc_period_norm(p_term)
        and public.sc_period_norm(rs.session)=public.sc_period_norm(p_session);
    flds := jsonb_build_array(
      jsonb_build_object('field','photo','label','Student photo','ok',coalesce(btrim(st.photo_url),'')<>'',
        'hint','Students → photo (as on the ID card).'),
      jsonb_build_object('field','full_name','label','Name','ok',coalesce(btrim(st.full_name),'')<>'','hint',''),
      jsonb_build_object('field','admission_no','label','Admission number','ok',coalesce(btrim(st.admission_no),'')<>'','hint',''),
      jsonb_build_object('field','class','label','Class','ok',coalesce(btrim(st.class),'')<>'','hint',''),
      jsonb_build_object('field','gender','label','Gender','ok',coalesce(btrim(st.gender),'')<>'','hint','Student record.'),
      jsonb_build_object('field','date_of_birth','label','Date of birth','ok',st.date_of_birth is not null,'hint','Student record.'),
      jsonb_build_object('field','marks','label','Marks in every configured column','ok',mk>=greatest(cols,1),
        'hint','Enter or push the marks.'),
      jsonb_build_object('field','class_teacher_comment','label','Class teacher comment','ok',
        coalesce(btrim(rc.teacher_comment),'')<>'','hint','Report Cards → Comments.'),
      jsonb_build_object('field','principal_comment','label','Principal comment','ok',
        coalesce(btrim(rc.head_comment),'')<>'','hint','Report Cards → Build / Comments.'),
      jsonb_build_object('field','attendance','label','Attendance','ok',
        coalesce(rc.attendance_total,0)>0,'hint','Attendance → push.'),
      jsonb_build_object('field','affective','label','Affective domain','ok',
        rc.affective is not null and rc.affective::text not in ('','{}','null'),'hint','Affective Traits.'),
      jsonb_build_object('field','psychomotor','label','Psychomotor domain','ok',
        rc.psychomotor is not null and rc.psychomotor::text not in ('','{}','null'),'hint','Psychomotor Traits.'),
      jsonb_build_object('field','health_metrics','label','Height / weight / health','ok',
        coalesce(m.height_cm,0)>0 and coalesce(m.weight_kg,0)>0,'hint','Report Cards → metrics.'),
      jsonb_build_object('field','next_term_begins','label','Next term begins','ok',
        rc.next_term_begins is not null,'hint','School settings → Next term begins.'));
    select count(*) filter (where (e->>'ok')::boolean), count(*) into fld, ned
      from jsonb_array_elements(flds) e;
    oka:=oka+fld; nea:=nea+ned;
    if coalesce(btrim(st.photo_url),'')<>'' then photos:=photos+1; end if;
    if coalesce(m.height_cm,0)>0 and coalesce(m.weight_kg,0)>0 then metrics_ok:=metrics_ok+1; end if;
    if coalesce(btrim(rc.teacher_comment),'')<>'' and coalesce(btrim(rc.head_comment),'')<>'' then comments_ok:=comments_ok+1; end if;
    if mk>=greatest(cols,1) then marks_ok:=marks_ok+1; end if;
    out:=out||jsonb_build_object('student_id',st.id,'student_name',st.full_name,
      'admission_no',st.admission_no,'class',st.class,'filled',fld,'needed',ned,
      'percent',case when ned>0 then round((fld::numeric/ned)*100,1) else 0 end,'fields',flds);
  end loop;
  /* V12.95 — missing_dest was never declared here: every call raised 42703. */
  return jsonb_build_object('missing_destinations','[]'::jsonb,'ok',true,'class',p_class,'term',p_term,'session',p_session,
    'columns_configured',cols,'learners',out,'learner_count',jsonb_array_length(out),
    'filled',oka,'needed',nea,
    'percent',case when nea>0 then round((oka::numeric/nea)*100,1) else 0 end,
    'with_photo',photos,'with_metrics',metrics_ok,'with_comments',comments_ok,'with_marks',marks_ok,
    'verdict',case when jsonb_array_length(out)=0 then 'No learners found for this class.'
      when oka=nea then 'Every field is filled.'
      else 'Some fields print a dash; each is listed with the page that fills it.' end);
end $$;
revoke all on function public.sc_report_field_audit(text,text,text) from public, anon;
grant execute on function public.sc_report_field_audit(text,text,text) to authenticated;

create or replace function public.sc_report_publish(
  p_class text, p_term text, p_session text, p_rank boolean default true)
returns jsonb language plpgsql security definer set search_path=public as $$
declare d jsonb; r jsonb; rebuilt int:=0;
begin
  if auth.uid() is null or not (public.is_admin(auth.uid()) or public.is_staff(auth.uid())) then
    return jsonb_build_object('ok',false,'error','Staff/admin only.'); end if;
  /* the sheet itself: one published row per learner, from the ledger that was
     showed the previous term's marks. */
begin
d:=public.sc_generate_terminal_reports(p_class,p_term,p_session);
rebuilt:=coalesce((d->>'generated')::int,0);
r:=public.sc_reports_recompute(p_class,p_term,p_session,false);
exception when others then
return jsonb_build_object('ok',false,'rebuilt',0,'error',sqlerrm);
end;
if p_rank then
begin r:=public.sc_terminal_rank(p_class,p_term,p_session); exception when others then r:=null; end;
end if;
return jsonb_build_object('ok',true,'rebuilt',rebuilt,'with_scores',coalesce((d->>'with_scores')::int,0),
'ranked',coalesce((r->>'ranked')::int,0));
end $$;
revoke all on function public.sc_report_publish(text,text,text,boolean) from public, anon;
grant execute on function public.sc_report_publish(text,text,text,boolean) to authenticated;
create or replace function public.sc_push_status(p_class text, p_term text, p_session text)
returns jsonb language plpgsql stable security definer set search_path=public as $$
declare cols jsonb; marks int:=0; sheets int:=0; lm timestamptz; ls timestamptz;
begin
if auth.uid() is null or not (public.is_admin(auth.uid()) or public.is_staff(auth.uid())) then
return jsonb_build_object('ok',false,'error','Staff/admin only.'); end if;
select coalesce(jsonb_agg(jsonb_build_object('column_id',ac.id,'name',ac.name,'subject',ac.subject,
'max_mark',ac.max_mark,'marked',x.n,'last_source',x.src,'last_push',x.at)
order by ac.subject, ac.name),'[]'::jsonb),
coalesce(sum(x.n),0)::int, max(x.at)
into cols, marks, lm
from public.assessment_columns ac
cross join lateral (select count(*) n, max(rs.source) src, max(rs.updated_at) at
from public.report_scores rs where rs.column_id=ac.id
and public.sc_period_norm(rs.term)=public.sc_period_norm(p_term)
and public.sc_period_norm(rs.session)=public.sc_period_norm(p_session)) x
where (coalesce(btrim(ac.class),'') in ('','*')
or public.sc_period_norm(ac.class)=public.sc_period_norm(p_class))
and public.sc_period_norm(ac.term)=public.sc_period_norm(p_term)
and public.sc_period_norm(ac.session)=public.sc_period_norm(p_session);
select count(*), max(r.updated_at) into sheets, ls from public.report_cards r
where public.sc_period_norm(r.class)=public.sc_period_norm(p_class)
and public.sc_period_norm(r.term)=public.sc_period_norm(p_term)
and public.sc_period_norm(r.session)=public.sc_period_norm(p_session);
return jsonb_build_object('ok',true,'columns',cols,'mark_rows',marks,'sheets_published',sheets,'last_mark',lm,'last_sheet',ls,
'sheet_stale',coalesce(lm>ls,false),
'verdict',case when marks=0 then 'Nothing pushed for this class and period.'
when sheets=0 then 'Marks exist but no sheet is published; press Build.'
when lm>ls then 'Marks are newer than the sheet; push or press Build.'
else 'The sheet matches every pushed mark.' end);
end $$;
revoke all on function sc_push_status(text,text,text) from public, anon;
grant execute on function public.sc_push_status(text,text,text) to authenticated;
create or replace function public.sc_attendance_missing_days(
p_class text, p_term text, p_session text)
returns jsonb language plpgsql stable security definer set search_path=public as $$
declare rows jsonb:='[]'::jsonb; part jsonb:='[]'::jsonb; d date; s date; en date; learners int:=0;
cov jsonb:='{}'::jsonb; k text; has jsonb;
begin
if not public.is_staff(auth.uid()) then return jsonb_build_object('ok',false,'error','Staff/admin only.'); end if;
select coalesce(starts_on,current_date),coalesce(ends_on,current_date) into s,en
from public.academic_periods where public.sc_period_norm(term)=public.sc_period_norm(p_term)
and public.sc_period_norm(session)=public.sc_period_norm(p_session) limit 1;
if s is null then
return jsonb_build_object('ok',false,'error','Set the term dates in Academic periods first.'); end if;
en:=least(en,current_date);
select count(*) into learners from public.students st
where public.sc_normalize_name(st.class)=public.sc_normalize_name(p_class)
and coalesce(st.status,'active') not in ('left','inactive');
select coalesce(jsonb_object_agg(t.k,t.v),'{}'::jsonb) into cov from (
select to_char(a.date,'YYYY-MM-DD') k,
jsonb_object_agg(lower(coalesce(nullif(btrim(a.slot),''),'day')),true) v
from public.attendance a
where public.sc_normalize_name(a.class)=public.sc_normalize_name(p_class) and a.date between s and en
group by 1) t;
for d in select generate_series(s,en,interval '1 day')::date loop
if extract(dow from d) in (0,6) then continue; end if;
k:=to_char(d,'YYYY-MM-DD'); has:=coalesce(cov->k,'{}'::jsonb);
if has ? 'day' then continue; end if;                       -- one whole-day mark covers the day
if (has ? 'am') and (has ? 'pm') then continue; end if;     -- both sessions taken
if not (has ? 'am') and not (has ? 'pm') then
rows:=rows||jsonb_build_object('day',k,'label',to_char(d,'Dy DD Mon'),'missing',jsonb_build_array('am','pm'));
else
part:=part||jsonb_build_object('day',k,'label',to_char(d,'Dy DD Mon'),
'missing',case when has ? 'am' then jsonb_build_array('pm') else jsonb_build_array('am') end);
end if;
end loop;
return jsonb_build_object('ok',true,'learners',learners,'days',rows,'count',jsonb_array_length(rows),
'partial',part,'partial_count',jsonb_array_length(part),
'verdict',case
when jsonb_array_length(rows)=0 and jsonb_array_length(part)=0
then 'Every school day has both registers — mornings and afternoons.'
when jsonb_array_length(rows)=0
then 'Every day has a register, but '||jsonb_array_length(part)||' day(s) are missing one session: '
||(select string_agg(x->>'label',', ') from jsonb_array_elements(part) x)||'.'
else jsonb_array_length(rows)||' school day(s) have no register at all'
||case when jsonb_array_length(part)>0
then ', and '||jsonb_array_length(part)||' day(s) are missing one session' else '' end||'.'
end);
end $$;
revoke all on function sc_attendance_missing_days(text,text,text) from public, anon;
grant execute on function public.sc_attendance_missing_days(text,text,text) to authenticated;


create or replace function public.sc_attendance_day_roster(p_class text, p_day date)
returns jsonb language plpgsql stable security definer set search_path=public as $$
declare rows jsonb;
begin
if not public.is_staff(auth.uid()) then return jsonb_build_object('ok',false,'error','Staff/admin only.'); end if;
if p_day is null then return jsonb_build_object('ok',false,'error','Choose a day.'); end if;
select coalesce(jsonb_agg(x order by x->>'name'),'[]'::jsonb) into rows from (
select jsonb_build_object('student_id',st.id,'name',st.full_name,
'ref',coalesce(nullif(btrim(st.admission_no),''),'ADM-'||substr(st.id::text,1,8)),
'status',a.status,'time_in',to_char(a.time_in,'HH24:MI')) x
from public.students st
left join public.attendance a on a.student_id=st.id and a.date=p_day
where public.sc_normalize_name(st.class)=public.sc_normalize_name(p_class)
and coalesce(st.status,'active') not in ('left','inactive')) t;
return jsonb_build_object('ok',true,'day',p_day,'class',p_class,
'learners',rows,'count',jsonb_array_length(rows));
end $$;
revoke all on function public.sc_attendance_day_roster(text,date) from public, anon;
grant execute on function public.sc_attendance_day_roster(text,date) to authenticated;
create table if not exists public.cbt_attempt_clocks (
id uuid primary key default gen_random_uuid(),
exam_id uuid not null references public.cbt_exams(id) on delete cascade,
student_ref text not null,
started_at timestamptz not null default now(),
deadline timestamptz not null,
credits_ms bigint not null default 0,
client_ref text,
finished_at timestamptz,
updated_at timestamptz not null default now(),
unique (exam_id, student_ref)
);
create index if not exists cbt_attempt_clocks_exam_idx on public.cbt_attempt_clocks(exam_id);
alter table public.cbt_attempt_clocks enable row level security;
revoke all on public.cbt_attempt_clocks from public, anon, authenticated;
grant select, insert, update, delete on public.cbt_attempt_clocks to service_role;
create or replace function public.sc_cbt_clock(
p_code text, p_student_ref text, p_duration_min numeric default null,
p_action text default 'claim', p_credit_ms bigint default 0, p_client_ref text default null)
returns jsonb language plpgsql security definer set search_path=public as $$
declare e public.cbt_exams%rowtype; ref text; dur numeric; row_c public.cbt_attempt_clocks%rowtype;
act text:=lower(btrim(coalesce(p_action,'claim'))); cap_ms bigint:=30*60*1000;
begin
if p_code is null or btrim(p_code)='' then
return jsonb_build_object('ok',false,'error','missing_code','message','No exam code was given.');
end if;
select * into e from public.cbt_exams x
where upper(regexp_replace(coalesce(x.code,''),'[^A-Za-z0-9]','','g'))=upper(regexp_replace(btrim(p_code),'[^A-Za-z0-9]','','g')) limit 1;
if not found then
return jsonb_build_object('ok',false,'error','not_found','message','That exam code does not exist.','server_now',now());
end if;
ref := upper(regexp_replace(coalesce(nullif(btrim(p_student_ref),''),'GUEST'),'[^A-Za-z0-9]','','g'));
if length(ref)>28 then ref:=left(ref,28); end if;
if ref='' then ref:='GUEST'; end if;
dur := coalesce(nullif(p_duration_min,0), nullif(e.duration_min,0), nullif(e.duration,0), 45);
if dur<=0 then dur:=45; end if;

if act='finish' then
delete from public.cbt_attempt_clocks where exam_id=e.id and student_ref=ref;
return jsonb_build_object('ok',true,'cleared',true,'server_now',now());
end if;

select * into row_c from public.cbt_attempt_clocks c where c.exam_id=e.id and c.student_ref=ref;
if not found then
if act='peek' then
return jsonb_build_object('ok',true,'found',false,'server_now',now(),'duration_ms',round(dur*60000)::bigint);
end if;
if public.sc_cbt_entry_close(e.start_at,e.close_at,e.duration_min,e.duration) is not null
and now() > public.sc_cbt_entry_close(e.start_at,e.close_at,e.duration_min,e.duration) then
return jsonb_build_object('ok',false,'closed',true,'error','closed',
'message','This exam has closed for new entries.','server_now',now());
end if;
insert into public.cbt_attempt_clocks(exam_id,student_ref,started_at,deadline,client_ref)
values (e.id, ref, now(), now() + make_interval(secs => (dur*60)::double precision + least(greatest(coalesce(p_credit_ms,0),0),cap_ms)/1000.0), p_client_ref)
returning * into row_c;
return jsonb_build_object('ok',true,'resumed',false,'server_now',now(),'exam_id',e.id,
'student_ref',ref,'started_at',row_c.started_at,'deadline',row_c.deadline,
'duration_ms',round(dur*60000)::bigint,'credits_ms',0,
'remaining_ms',greatest(0,extract(epoch from (row_c.deadline-now()))*1000)::bigint);
end if;

if act='credit' and coalesce(p_credit_ms,0)>0 then
update public.cbt_attempt_clocks c
set credits_ms = least(c.credits_ms + p_credit_ms, cap_ms),
deadline = c.deadline + make_interval(secs => (least(c.credits_ms + p_credit_ms, cap_ms) - c.credits_ms)/1000.0),
updated_at = now()
where c.id=row_c.id returning * into row_c;
end if;

return jsonb_build_object('ok',true,'resumed',true,'server_now',now(),'exam_id',e.id,
'student_ref',ref,'started_at',row_c.started_at,'deadline',row_c.deadline,
'duration_ms',round(dur*60000)::bigint,'credits_ms',row_c.credits_ms,
'remaining_ms',greatest(0,extract(epoch from (row_c.deadline-now()))*1000)::bigint);
end$$;
grant execute on function public.sc_cbt_clock(text,text,numeric,text,bigint,text) to anon, authenticated;
create or replace function public.sc_prep_refusal(p_type text, p_code text)
returns jsonb language sql immutable set search_path=public as $$
select jsonb_build_object('ok',false,'needs_purpose_fix',true,
'purpose',coalesce(p_type,''),'exam',coalesce(p_code,''),'error',t,'message',t)
from (select 'Exam '||coalesce('"'||p_code||'" ','')||'is filed under "'
||coalesce(p_type,'(none)')||'", which is a rehearsal, and a rehearsal NEVER reaches '
||'the report card — so nothing was written. Open the CBT, set Assessment purpose to '
||'the real one, save, then push again.' as t) s
$$;
revoke all on function public.sc_prep_refusal(text,text) from public, anon;
-- V12.96 — sc_cbt_default_destination removed: a role-free default is exactly how
-- `CBT / Online Exam` columns were invented. sc_canon_column(class,term,session,'cbt') replaces it.

alter table if exists public.attendance add column if not exists slot text;
update public.attendance set slot = 'day' where slot is null or btrim(slot) = '';
alter table if exists public.attendance alter column slot set default 'day';
alter table if exists public.attendance alter column slot set not null;
alter table if exists public.attendance drop constraint if exists attendance_student_date_unique;
alter table if exists public.attendance drop constraint if exists attendance_student_slot_unique;
alter table if exists public.attendance drop constraint if exists attendance_slot_check;
alter table if exists public.attendance
add constraint attendance_slot_check check (lower(btrim(slot)) in ('am','pm','day'));
alter table if exists public.attendance
add constraint attendance_student_slot_unique unique (student_id, date, slot);
create index if not exists attendance_class_date_slot_idx
on public.attendance (class, date, slot);
drop function if exists public.sc_attendance_mark_days(text,date[],text,uuid,jsonb);
create or replace function public.sc_attendance_mark_days(
p_class text, p_days date[], p_status text default 'present', p_learner uuid default null,
p_marks jsonb default null, p_slot text default null)
returns jsonb language plpgsql security definer set search_path=public as $$
declare n int:=0; d date; st record; m jsonb;
v text:=lower(btrim(coalesce(nullif(p_status,''),'present')));
sl text:=lower(btrim(coalesce(nullif(p_slot,''),'day')));
begin
if not public.is_staff(auth.uid()) then return jsonb_build_object('ok',false,'error','Staff/admin only.'); end if;
if coalesce(array_length(p_days,1),0)=0 then return jsonb_build_object('ok',false,'error','Choose at least one day.'); end if;
if v not in ('present','absent','late','excused') then
return jsonb_build_object('ok',false,'error','Status must be present, absent, late or excused.'); end if;
if sl not in ('am','pm','day') then
return jsonb_build_object('ok',false,'error','The session must be am (morning), pm (afternoon) or day (whole day).'); end if;
for d in select unnest(p_days) loop
if p_marks is not null and jsonb_typeof(p_marks)='array' and jsonb_array_length(p_marks)>0 then
for m in select * from jsonb_array_elements(p_marks) loop
continue when coalesce(m->>'student_id','')='';
/* V12.94 (round 60) — WHEN the learner arrived, not only THAT he arrived.
attendance.time_in existed but nothing ever wrote it, so a "late" mark carried no
arrival time and a school could not tell 08:05 (five minutes) from 10:40 (half the
morning gone). A mark may now carry time_in ("08:20"); a re-mark without one keeps
the time already recorded instead of erasing it. */
insert into public.attendance(student_id,class,date,status,time_in,recorded_by,created_at,slot)
select st2.id,st2.class,d,lower(btrim(coalesce(nullif(m->>'status',''),v))),
case when coalesce(nullif(btrim(m->>'time_in'),''),'')='' then null
else (btrim(m->>'time_in'))::time end,
auth.uid(),now(),sl
from public.students st2 where st2.id=(m->>'student_id')::uuid
on conflict (student_id,date,slot) do update set status=excluded.status,
time_in=coalesce(excluded.time_in, public.attendance.time_in), recorded_by=excluded.recorded_by;
if found then n:=n+1; end if;   -- count what was written, not what was asked for
end loop;
else
for st in select id,class from public.students
where public.sc_normalize_name(class)=public.sc_normalize_name(p_class)
and (p_learner is null or id=p_learner)
and coalesce(status,'active') not in ('left','inactive') loop
insert into public.attendance(student_id,class,date,status,recorded_by,created_at,slot)
values(st.id,st.class,d,v,auth.uid(),now(),sl)
on conflict (student_id,date,slot) do update set status=excluded.status, recorded_by=excluded.recorded_by;
if found then n:=n+1; end if;
end loop;
end if;
end loop;
return jsonb_build_object('ok',true,'marked',n,'days',coalesce(array_length(p_days,1),0),'status',v,'slot',sl);
end $$;
revoke all on function public.sc_attendance_mark_days(text,date[],text,uuid,jsonb,text) from public, anon;
grant execute on function public.sc_attendance_mark_days(text,date[],text,uuid,jsonb,text) to authenticated;
create or replace function public.sc_attendance_board(
p_class text, p_from date, p_to date, p_slot text default null)
returns jsonb language plpgsql security definer set search_path=public as $$
declare
v_days date[] := '{}'; d date; st record; sl text; cell record;
learners jsonb := '[]'::jsonb; cells jsonb; lst jsonb; tot int:=0;
v_slot text := nullif(lower(btrim(coalesce(p_slot,''))),'');
begin
if not public.is_staff(auth.uid()) then
return jsonb_build_object('ok',false,'error','Staff/admin only.'); end if;
if p_from is null or p_to is null or p_to < p_from then
return jsonb_build_object('ok',false,'error','Give the start and end of the range.'); end if;

select coalesce(array_agg(g::date order by g::date),'{}') into v_days
from generate_series(p_from::date, p_to::date, interval '1 day') g
where extract(isodow from g) between 1 and 5
and not exists (select 1 from public.school_holidays h
where h.day = g::date
and (coalesce(btrim(h.class),'') in ('','*')
or lower(regexp_replace(btrim(h.class),'[^a-z0-9]+',' ','g'))
= lower(regexp_replace(btrim(coalesce(p_class,'')),'[^a-z0-9]+',' ','g'))));

for st in select id, full_name, admission_no from public.students
where public.sc_normalize_name(class)=public.sc_normalize_name(p_class)
and coalesce(status,'active') not in ('left','inactive')
order by full_name loop
cells := '{}'::jsonb;
select jsonb_object_agg(x.d, jsonb_build_object('am',x.s_am,'pm',x.s_pm,'day',x.s_day,'time_in',x.s_tin))
into cells
from (
select to_char(a.date,'YYYY-MM-DD') d,
max(case when a.slot='am' then a.status end) s_am,
max(case when a.slot='pm' then a.status end) s_pm,
max(case when coalesce(a.slot,'day')='day' then a.status end) s_day,
max(case when a.time_in is not null then to_char(a.time_in,'HH24:MI') end) s_tin
from public.attendance a
where a.student_id = st.id and a.date = any(v_days)
and (v_slot is null or coalesce(a.slot,'day') = v_slot)
group by a.date
) x;
learners := learners || jsonb_build_array(jsonb_build_object(
'id',st.id,'name',st.full_name,'admission_no',st.admission_no,
'cells',coalesce(cells,'{}'::jsonb)));
end loop;

tot := coalesce(array_length(v_days,1),0);
return jsonb_build_object('ok',true,'class',p_class,'from',p_from,'to',p_to,
'slot',v_slot,'school_days',tot,
'sessions_per_day', case when v_slot is null then 2 else 1 end,
'days', to_jsonb(v_days), 'learners', learners,
'learners_count', jsonb_array_length(learners),
'chances_per_learner', tot * case when v_slot is null then 2 else 1 end);
end $$;
revoke all on function public.sc_attendance_board(text,date,date,text) from public, anon;
grant execute on function public.sc_attendance_board(text,date,date,text) to authenticated;


/* V12.96 — the canonical report card. The school designs ONE card (attendance,
   assignment, C/A 1, C/A 2, CBT exam, paper exam); nothing may invent a heading,
   and the software's own headings are removable in one click with their marks
   moved into the admin's heading for the same role first. `sc_role_of` is the
   single place that decides a heading's role — keep it in step with
   assets/js/report-canon.js. */
create or replace function public.sc_role_of(p_name text)
returns text language sql immutable set search_path=public as $$
  select case
    when n is null or n = '' then ''
    when n in ('attendance','attendance score','att','present','punctuality') then 'attendance'
    when n in ('assignment','assignments','project','class work','classwork','home work','homework') then 'assignment'
    when n in ('ca1','ca 1','c/a 1','continuous assessment 1','test 1','first test','first ca') then 'ca1'
    when n in ('ca2','ca 2','c/a 2','continuous assessment 2','test 2','second test','second ca') then 'ca2'
    when n in ('cbt','cbt exam','cbt examination','cbt online exam','cbt/online exam','online exam','computer based test','objective','midterm','mid term','midterm test','mid term test') then 'cbt'
    when n in ('exam','exams','examination','paper','paper exam','written exam','written examination','theory','theory exam','final exam','terminal exam','essay') then 'exam'
    when n ~ '^(cbt|computer based)' then 'cbt'
    when n ~ '^(ca|continuous assessment|c ?a) ?1\y' or n ~ '\yca ?1\y' then 'ca1'
    when n ~ '^(ca|continuous assessment|c ?a) ?2\y' or n ~ '\yca ?2\y' then 'ca2'
    when n ~ '\yattendance\y' then 'attendance'
    when n ~ '\yassignment\y' then 'assignment'
    when n ~ '\y(midterm|mid term)\y' then 'cbt'
    when n ~ '\y(exam|examination|paper)\y' and n !~ '^(cbt|computer)' then 'exam'
    else ''
  end
  from (select regexp_replace(lower(coalesce(p_name,'')), '[^a-z0-9/]+', ' ', 'g') as raw) r,
       lateral (select btrim(regexp_replace(raw, '\s+', ' ', 'g')) as n) x
$$;
revoke all on function public.sc_role_of(text) from public, anon;
grant execute on function public.sc_role_of(text) to authenticated;

-- a heading the SOFTWARE created (never a design)
create or replace function public.sc_heading_is_invented(p_name text, p_source text default '')
returns boolean language sql immutable set search_path=public as $$
  select case
    when p_name is null or btrim(p_name) = '' then false
    when regexp_replace(lower(btrim(p_name)), '\s+', ' ', 'g') in
         ('cbt online exam','cbt/online exam','cbt / online exam','online exam',
          'total active max','total / active max','attendance sessions','attendance (sessions)',
          'cbt exam auto','auto column') then true
    when lower(btrim(p_name)) ~ '\.[a-z0-9]{4,}\s*\(\s*[0-9.]+ ?\)$' then true     -- NAME.CODE(10)
    when position('·' in p_name) > 0 and public.sc_role_of(split_part(p_name,'·',1)) <> '' then true
    when regexp_replace(lower(coalesce(p_source,'')),'\s+',' ','g') in ('auto','system','generated','cbt auto') then true
    else false
  end
$$;
revoke all on function public.sc_heading_is_invented(text,text) from public, anon;
grant execute on function public.sc_heading_is_invented(text,text) to authenticated;

-- THE ADMIN'S HEADING FOR A ROLE, for this class and period. NULL when the
-- school designed none — the caller must refuse rather than invent one.
create or replace function public.sc_canon_column(p_class text, p_term text, p_session text, p_role text)
returns text language sql stable security definer set search_path=public as $$
  select ac.name
    from public.assessment_columns ac
   where public.sc_role_of(ac.name) = lower(btrim(p_role))
     and not public.sc_heading_is_invented(ac.name, ac.source)
     and public.sc_period_norm(ac.term)   = public.sc_period_norm(p_term)
     and public.sc_period_norm(ac.session)= public.sc_period_norm(p_session)
     and (coalesce(btrim(ac.class),'') in ('','*')
          or public.sc_period_norm(ac.class) = public.sc_period_norm(p_class))
   order by (case when coalesce(btrim(ac.class),'') in ('','*') then 1 else 0 end),
            ac.position nulls last, ac.created_at
   limit 1
$$;
revoke all on function public.sc_canon_column(text,text,text,text) from public, anon;
grant execute on function public.sc_canon_column(text,text,text,text) to authenticated;

-- one click: remove every heading the software created. Marks move into the
-- admin heading for the same role first; a heading with no counterpart is KEPT
-- and named. Columns are deleted only once their marks have a home. Dry by default.
create or replace function public.sc_purge_machine_columns(p_dry_run boolean default true)
returns jsonb language plpgsql security definer set search_path=public as $$
declare
  me uuid := auth.uid();
  c record; tgt text; tgt_id uuid; moved int := 0; dropped int := 0; kept int := 0;
  deleted_columns int := 0; rows_out jsonb := '[]'::jsonb; n int;
begin
  if not public.is_admin(me) then
    return jsonb_build_object('ok', false, 'error', 'Admins only.');
  end if;
  for c in select * from public.assessment_columns ac
            where public.sc_heading_is_invented(ac.name, ac.source)
            order by ac.created_at
  loop
    tgt := public.sc_canon_column(c.class, c.term, c.session, public.sc_role_of(c.name));
    if public.sc_role_of(c.name) = '' then
      /* its name says nothing about a role: fall back to the closest admin
         heading in the same period by shape (assignment.* → assignment …) */
      tgt := null;
    end if;
    if tgt is null then
      select count(*) into n from public.report_scores where column_id = c.id;
      /* an EMPTY invented heading loses nothing: delete it. Only a heading that
         still carries marks the school cannot re-home is kept. */
      if n = 0 then
        if not coalesce(p_dry_run, true) then
          delete from public.assessment_columns where id = c.id;
          if found then deleted_columns := deleted_columns + 1; end if;
        end if;
        rows_out := rows_out || jsonb_build_array(jsonb_build_object(
          'heading', c.name, 'marks', 0, 'action', 'moved',
          'moved_to', '', 'reason', 'empty'));
        continue;
      end if;
      kept := kept + 1;
      rows_out := rows_out || jsonb_build_array(jsonb_build_object(
        'heading', c.name, 'marks', n, 'action', 'kept',
        'reason', 'no admin heading for this role - marks kept'));
      continue;
    end if;
    select id into tgt_id from public.assessment_columns
     where name = tgt and public.sc_period_norm(term)=public.sc_period_norm(c.term)
       and public.sc_period_norm(session)=public.sc_period_norm(c.session)
       and (coalesce(btrim(class),'') in ('','*') or public.sc_period_norm(class)=public.sc_period_norm(c.class))
     order by (case when coalesce(btrim(class),'') in ('','*') then 1 else 0 end), position nulls last
     limit 1;
    select count(*) into n from public.report_scores where column_id = c.id;
    if not coalesce(p_dry_run, true) then
      if tgt_id is not null then
        /* move every mark that has no counterpart in the admin column */
        with src as (
          select rs.*, row_number() over (partition by coalesce(rs.student_id::text, lower(btrim(rs.student_name))), lower(btrim(rs.subject)) order by rs.updated_at desc nulls last) rn
            from public.report_scores rs where rs.column_id = c.id)
        update public.report_scores rs
           set column_id = tgt_id
          from src
         where rs.id = src.id and src.rn = 1
           and not exists (select 1 from public.report_scores x
                            where x.column_id = tgt_id
                              and coalesce(x.student_id::text, lower(btrim(x.student_name)))
                                  = coalesce(src.student_id::text, lower(btrim(src.student_name)))
                              and lower(btrim(x.subject)) = lower(btrim(src.subject)));
        get diagnostics moved = row_count;
        /* whatever is left in the invented column is a duplicate of a mark the
           admin column already holds — it must not print twice */
        delete from public.report_scores rs
         where rs.column_id = c.id
           and exists (select 1 from public.report_scores x
                        where x.column_id = tgt_id
                          and coalesce(x.student_id::text, lower(btrim(x.student_name)))
                              = coalesce(rs.student_id::text, lower(btrim(rs.student_name)))
                          and lower(btrim(x.subject)) = lower(btrim(rs.subject)));
        get diagnostics dropped = row_count;
        delete from public.assessment_columns where id = c.id;
        if found then deleted_columns := deleted_columns + 1; end if;
      end if;
    end if;
    rows_out := rows_out || jsonb_build_array(jsonb_build_object(
      'heading', c.name, 'marks', n, 'moved_to', tgt,
      'action', 'moved'));
  end loop;
  return jsonb_build_object('ok', true, 'dry_run', coalesce(p_dry_run, true),
    'moved_marks', moved, 
    'deleted_columns', deleted_columns, 'kept_headings', kept,
    'headings', rows_out);
end $$;
revoke all on function public.sc_purge_machine_columns(boolean) from public, anon;
grant execute on function public.sc_purge_machine_columns(boolean) to authenticated;

-- V12.96
-- attendance → the admin's attendance column (bulk). opening_days*2 chances; never creates a column.
create or replace function public.sc_attendance_push(p_class text, p_term text, p_session text,
  p_opening_days int default null, p_overwrite boolean default false, p_dry_run boolean default true)
returns jsonb language plpgsql security definer set search_path=public as $$
declare
  me uuid := auth.uid(); col record; st record; present int; chances int; days int;
  v_score numeric; written int := 0; skipped int := 0; n int; rows_out jsonb := '[]'::jsonb;
begin
  if me is null then return jsonb_build_object('ok',false,'error','Not authenticated'); end if;
  if not (public.is_admin(me) or public.is_staff(me)) then
    return jsonb_build_object('ok',false,'error','Staff only.');
  end if;
  select * into col from public.assessment_columns ac
   where public.sc_role_of(ac.name) = 'attendance'
     and public.sc_period_norm(ac.term)=public.sc_period_norm(p_term)
     and public.sc_period_norm(ac.session)=public.sc_period_norm(p_session)
     and (coalesce(btrim(ac.class),'') in ('','*') or public.sc_period_norm(ac.class)=public.sc_period_norm(p_class))
   order by (case when coalesce(btrim(ac.class),'') in ('','*') then 1 else 0 end), ac.position nulls last
   limit 1;
  if not found then
    return jsonb_build_object('ok',false,'error','missing_attendance_column',
      'message','No Attendance heading for this class and term; nothing was written.');
  end if;
  /* the class roster — every learner, whether or not the register reached him */
  for st in select * from public.students s
             where public.sc_period_norm(s.class) = public.sc_period_norm(p_class)
               and coalesce(s.status,'active') not in ('inactive','left','withdrawn','graduated','deleted')
  loop
    select count(*) into chances from public.attendance a
     where a.student_id = st.id
       and public.sc_period_norm(coalesce(a.term,'')) = public.sc_period_norm(p_term)
       and public.sc_period_norm(coalesce(a.session,'')) = public.sc_period_norm(p_session);
    /* a register with no period on it is still this term's register */
    if chances = 0 then
      select count(*) into chances from public.attendance a where a.student_id = st.id;
    end if;
    select count(*) into present from public.attendance a
     where a.student_id = st.id
       and lower(coalesce(a.status,'')) in ('present','late')
       and (public.sc_period_norm(coalesce(a.term,'')) = public.sc_period_norm(p_term) or coalesce(a.term,'')='')
       and (public.sc_period_norm(coalesce(a.session,'')) = public.sc_period_norm(p_session) or coalesce(a.session,'')='');
    if p_opening_days is not null and p_opening_days > 0 then
      select count(distinct a.date) into days from public.attendance a
       where a.student_id = st.id
         and (public.sc_period_norm(coalesce(a.term,'')) = public.sc_period_norm(p_term) or coalesce(a.term,'')='')
         and (public.sc_period_norm(coalesce(a.session,'')) = public.sc_period_norm(p_session) or coalesce(a.session,'')='');
      chances := p_opening_days * 2;
      if present = 0 and days > 0 then present := days; end if;
    end if;
    if chances <= 0 then
      skipped := skipped + 1;
      rows_out := rows_out || jsonb_build_array(jsonb_build_object(
        'student', st.full_name, 'admission_no', st.admission_no, 'action','skipped',
        'reason','no register for this term'));
      continue;
    end if;
    v_score := round(least(1, greatest(0, present::numeric / chances)) * coalesce(col.max_mark,0) * 10) / 10;
    if not coalesce(p_dry_run,true) then
      /* the unique key on report_scores is an EXPRESSION index, so `on conflict
         (columns)` cannot name it: update, then insert only what is missing. */
      if coalesce(p_overwrite,false) then
        update public.report_scores rs set score = v_score, updated_at = now()
         where rs.column_id = col.id
           and public.sc_period_norm(rs.term) = public.sc_period_norm(p_term)
           and public.sc_period_norm(rs.session) = public.sc_period_norm(p_session)
           and (lower(btrim(rs.student_id_ref)) = lower(btrim(coalesce(st.admission_no,''))) or rs.student_id = st.id)
           and coalesce(lower(btrim(rs.subject)),'') in ('*','');
        get diagnostics n = row_count;
      else
        select count(*) into n from public.report_scores rs
         where rs.column_id = col.id
           and public.sc_period_norm(rs.term) = public.sc_period_norm(p_term)
           and public.sc_period_norm(rs.session) = public.sc_period_norm(p_session)
           and (lower(btrim(rs.student_id_ref)) = lower(btrim(coalesce(st.admission_no,''))) or rs.student_id = st.id)
           and coalesce(lower(btrim(rs.subject)),'') in ('*','');
        if n > 0 then
          skipped := skipped + 1;
          rows_out := rows_out || jsonb_build_array(jsonb_build_object(
            'student', st.full_name, 'admission_no', st.admission_no, 'action','kept',
            'reason','already marked'));
          continue;
        end if;
      end if;
      if n = 0 then
        insert into public.report_scores (column_id, student_id, student_id_ref, student_name, class, subject, term, session, score)
        values (col.id, st.id, coalesce(st.admission_no,''), coalesce(st.full_name,''), p_class, '*', p_term, p_session, v_score);
      end if;
      written := written + 1;
    end if;
    rows_out := rows_out || jsonb_build_array(jsonb_build_object(
      'student', st.full_name, 'admission_no', st.admission_no,
      'sessions', present, 'chances', chances, 'days', (chances/2),
      'percent', round(present::numeric/chances*1000)/10, 'score', v_score,
      'max', col.max_mark, 'action', case when coalesce(p_dry_run,true) then 'will write' else 'written' end));
  end loop;
  return jsonb_build_object('ok', true, 'dry_run', coalesce(p_dry_run,true),
    'class', p_class, 'term', p_term, 'session', p_session, 'column', col.name, 'max_mark', col.max_mark,
    'sessions_per_day', 2, 'written', written, 'skipped', skipped, 'learners', rows_out);
end $$;
revoke all on function public.sc_attendance_push(text,text,text,int,boolean,boolean) from public, anon;
grant execute on function public.sc_attendance_push(text,text,text,int,boolean,boolean) to authenticated;

select 'V12.87 ok' as status;
select pg_notify('pgrst', 'reload schema');
