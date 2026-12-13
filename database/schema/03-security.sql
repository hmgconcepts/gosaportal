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
  /* V12.73 (item 2) — the statement timeout. This rebuilt the whole snapshot
     per row, on top of another trigger doing the same; a 1,680-row push meant
     ~3,360 rebuilds in one statement and Postgres cancelled it. It now only
     marks the learner dirty; sc_midterm_sync_flush rebuilds each one once. */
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
s record; led jsonb;
begin
cur := public.sc_term_resolve(p_term, p_session);
t_term    := coalesce(nullif(btrim(p_term),''),    cur->>'term',    '');
t_session := coalesce(nullif(btrim(p_session),''), cur->>'session', '');
for s in select * from public.students
where (p_class is null or p_class = '' or lower(btrim(class)) = lower(btrim(p_class)))
and coalesce(status,'active') not in ('inactive','left','withdrawn','graduated','deleted')
order by class, full_name
loop
led := public.sc_fee_ledger_for(s.id, t_term, t_session);
out_rows := out_rows || jsonb_build_array(jsonb_build_object(
'student_id',    s.id,
'student',       s.full_name,
'admission_no',  coalesce(s.admission_no,''),
'class',         coalesce(s.class,''),
'term',          t_term,
'session',       t_session,
'bill',          coalesce((led->>'bill')::numeric,0),
'aid',           coalesce((led->>'aid')::numeric,0),
'paid',          coalesce((led->>'paid')::numeric,0),
'balance',       coalesce((led->>'balance')::numeric,0),
'arrears',       coalesce((led->>'arrears')::numeric,0),
'total_due',     coalesce((led->>'total_due')::numeric,0),
'has_arrears',   coalesce((led->>'has_arrears')::boolean,false),
'invoiced',      coalesce((led->>'invoiced')::boolean,false),
'bill_known',    coalesce((led->>'bill_known')::boolean,true),
'status',        led->>'status',
'receipts',      coalesce((led->>'receipts')::int,0),
'last_payment',  led->>'last_payment'));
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
/* the arm was written into the class name ("JSS 1A"); the price list is per (class,arm) */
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
where column_id = new.column_id
and lower(btrim(student_id_ref)) = lower(btrim(new.student_id_ref))
and lower(btrim(subject)) = lower(btrim(new.subject))
limit 1;
if tgt is null then return new; end if;
update public.report_scores
set score = new.score, student_name = new.student_name,
student_id = coalesce(new.student_id, report_scores.student_id),
class = new.class, term = new.term, session = new.session,
source = new.source, updated_by = new.updated_by, updated_at = now()
where id = tgt;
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
  select count(distinct a.date) into days from public.attendance a
   where public.sc_normalize_name(a.class)=public.sc_normalize_name(p_class) and a.date between p_start and p_end;
  select count(*) into reg_sessions from public.attendance a2
   where public.sc_normalize_name(a2.class)=public.sc_normalize_name(p_class)
     and a2.date between p_start and p_end and lower(coalesce(a2.slot,'day')) in ('am','pm');
  sess_per_day := case when coalesce(reg_sessions,0) > 0 then 2 else 1 end;
  if coalesce(days,0)=0 then
    return jsonb_build_object('ok',false,'error','The register is empty for this class in the chosen range, so there is nothing honest to push.'); end if;
  /* EVERY subject the class is taught gets the same figure in ITS OWN column.
     The subjects come from the columns, the ledger and the class's CBTs, so a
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
  if coalesce(array_length(subj_list,1),0)=0 then
    /* last resort: the class's own CBT column headings and the students' class */
    return jsonb_build_object('ok',false,'error','No subject is registered for this class and period, so there is no attendance column to fill. Add the subjects in Settings → Subjects, then push again.'); end if;
  for st in select id, full_name, admission_no, class from public.students
             where public.sc_normalize_name(class)=public.sc_normalize_name(p_class)
               and coalesce(status,'active') not in ('left','inactive') loop
    select count(*) filter (where lower(status) in ('present','late')) into pres
      from public.attendance where student_id=st.id and date between p_start and p_end;
    learners:=learners+1;
    tot:=coalesce(days,0) * greatest(1, coalesce(sess_per_day,1));
    pct:=case when tot>0 then least(100,round(coalesce(pres,0)::numeric*100/tot,2)) else 0 end;
    foreach subj in array coalesce(subj_list,'{}') loop
      cid:=null; cmx:=null;
      /* V12.94 — a school-wide ('*') Attendance column is a first-class target
         (the normal template); the score is scaled to ITS maximum; p_column
         overrides the heading. */
      select c.id,c.max_mark into cid,cmx from public.assessment_columns c
       where public.sc_normalize_name(c.class)=public.sc_normalize_name(p_class)
         and public.sc_normalize_name(c.term)=public.sc_normalize_name(p_term)
         and public.sc_normalize_name(c.session)=public.sc_normalize_name(p_session)
         and ( lower(btrim(c.name))=lower(btrim(coalesce(nullif(btrim(p_column),''),'Attendance')))
               or (nullif(btrim(p_column),'') is null and c.name ilike 'attendance%') )
         and (public.sc_normalize_name(c.subject)=public.sc_normalize_name(subj) or c.subject='*')
       order by case when c.subject='*' then 1 else 0 end, c.position limit 1;
      if cid is null and not p_dry_run then
        insert into public.assessment_columns(class,subject,term,session,name,max_mark,weight,position,source,created_by)
        values(p_class,subj,p_term,p_session,'Attendance',100,1,
          coalesce((select max(position)+1 from public.assessment_columns
                     where public.sc_normalize_name(class)=public.sc_normalize_name(p_class)
                       and public.sc_normalize_name(term)=public.sc_normalize_name(p_term)
                       and public.sc_normalize_name(session)=public.sc_normalize_name(p_session)),0),'attendance',auth.uid())
        on conflict (class,subject,term,session,name) do nothing;
        /* V12.94 — a school-wide ('*') Attendance column is a first-class target
         (the normal template); the score is scaled to ITS maximum; p_column
         overrides the heading. */
      select c.id,c.max_mark into cid,cmx from public.assessment_columns c
       where public.sc_normalize_name(c.class)=public.sc_normalize_name(p_class)
         and public.sc_normalize_name(c.term)=public.sc_normalize_name(p_term)
         and public.sc_normalize_name(c.session)=public.sc_normalize_name(p_session)
         and ( lower(btrim(c.name))=lower(btrim(coalesce(nullif(btrim(p_column),''),'Attendance')))
               or (nullif(btrim(p_column),'') is null and c.name ilike 'attendance%') )
         and (public.sc_normalize_name(c.subject)=public.sc_normalize_name(subj) or c.subject='*')
       order by case when c.subject='*' then 1 else 0 end, c.position limit 1;
        if cid is not null then made:=made+1; end if;
      end if;
      if cid is null and p_dry_run then
        preview:=preview||jsonb_build_object('student',st.full_name,'subject',subj,'percent',pct,
          'score',least(round(pct/100*100,2),100),'max_mark',100,'column','Attendance (new)',
          'column_id',null,'will_create',true);
        continue;
      end if;
      continue when cid is null;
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
  if p_dry_run then return jsonb_build_object('ok', true, 'dry_run', true, 'sessions_per_day', sess_per_day, 'school_days', days, 'chances', coalesce(days,0)*greatest(1,coalesce(sess_per_day,1)), 'preview', coalesce(preview, '[]'::jsonb),
    'would_write',jsonb_array_length(coalesce(preview,'[]'::jsonb)),'days',days,
    'subjects',coalesce(array_length(subj_list,1),0),'students',learners,'subject_list',to_jsonb(subj_list)); end if;
  select count(*) into ver from public.report_scores rs where rs.source='attendance'
    and public.sc_normalize_name(rs.class)=public.sc_normalize_name(p_class)
    and public.sc_normalize_name(rs.term)=public.sc_normalize_name(p_term)
    and public.sc_normalize_name(rs.session)=public.sc_normalize_name(p_session);
  sheet:=public.sc_report_publish(p_class,p_term,p_session,true);
  return jsonb_build_object('ok',n>0,'sessions_per_day',sess_per_day,'school_days',days,'chances',coalesce(days,0)*greatest(1,coalesce(sess_per_day,1)),'saved',n,'verified',ver,'rows',n,'students',learners,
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
drop index if exists public.report_scores_one_row_per_mark;
create unique index if not exists report_scores_one_row_per_mark
  on public.report_scores (column_id, lower(btrim(student_id_ref)), lower(btrim(subject)),
                           public.sc_period_norm(term), public.sc_period_norm(session));
create or replace function public.sc_cbt_push_columns_v3(
  p_exam_id uuid, p_destination text default null, p_create_missing boolean default true,
  p_max_mark numeric default null, p_verified_only boolean default true,
  p_attempt_policy text default 'best')
returns jsonb language plpgsql security definer set search_path=public as $$
declare me uuid:=auth.uid(); e public.cbt_exams%rowtype; dest text; parts jsonb:='[]'::jsonb;
  subj text; lab text; cid uuid; cmx numeric; cc int:=0; healed int:=0; saved int:=0;
  skp int:=0; si int:=0; tt int:=0; att int:=0; written int:=0; verified int:=0; sheet jsonb:='{}'::jsonb;
  detail jsonb:='[]'::jsonb; src text:=('cbt:'||p_exam_id::text);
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
  dest:=coalesce(nullif(trim(p_destination),''),nullif(trim(e.report_column),''),public.sc_cbt_default_destination(e.class,e.term,e.session),'CBT / Online Exam');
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
  if not coalesce(p_create_missing,true) and not exists (
       select 1 from public.assessment_columns ac
        where public.sc_period_norm(ac.class)=public.sc_period_norm(e.class)
          and public.sc_period_norm(ac.term)=public.sc_period_norm(e.term)
          and public.sc_period_norm(ac.session)=public.sc_period_norm(e.session)
          and lower(btrim(ac.name))=lower(btrim(dest))) then
    return jsonb_build_object('ok',false,'saved',0,'verified',0,
      'error','Missing report destination: "'||dest||'" does not exist for '||e.class||' '||e.term
        ||'. Create the column, or enable auto-create, then push again.');
  end if;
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
    for i in 1..2 loop              /* 1 = look, 2 = create then look again */
      select ac.id,ac.max_mark,coalesce(ac.cbt_assessment_type,'') into cid,cmx,lab
        from public.assessment_columns ac
       where public.sc_period_norm(ac.class)=public.sc_period_norm(e.class)
         and public.sc_period_norm(ac.term)=public.sc_period_norm(e.term)
         and public.sc_period_norm(ac.session)=public.sc_period_norm(e.session)
         and lower(btrim(ac.name))=lower(btrim(dest))
         and (public.sc_period_norm(ac.subject)=public.sc_period_norm(subj) or ac.subject='*')
       order by (ac.subject='*') asc, ac.created_at asc limit 1;
      exit when cid is not null or i=2 or not coalesce(p_create_missing,true);
      insert into public.assessment_columns(class,subject,term,session,name,max_mark,weight,position,source,cbt_assessment_type,created_by)
      values(e.class,subj,e.term,e.session,dest,coalesce(nullif(p_max_mark,0),nullif(e.max_score,0),10),1,
        coalesce((select max(position)+1 from public.assessment_columns
           where public.sc_period_norm(class)=public.sc_period_norm(e.class)
             and public.sc_period_norm(term)=public.sc_period_norm(e.term)
             and public.sc_period_norm(session)=public.sc_period_norm(e.session)),0),
        'cbt',coalesce(nullif(e.assessment_type,''),'exam'),me)
      on conflict (class,subject,term,session,name) do nothing;
      get diagnostics att=row_count; cc:=cc+att;
    end loop;
    if cid is null then
      detail:=detail||jsonb_build_object('subject',subj,'ok',false,'reason','no destination column');
      continue; end if;
    if public.sc_is_prep_assessment(lab) then            /* a real paper never inherits a rehearsal label */
      update public.assessment_columns set cbt_assessment_type=null where id=cid;
      healed:=healed+1;
    end if;
    cmx:=coalesce(nullif(cmx,0),nullif(p_max_mark,0),nullif(e.max_score,0),10);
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
    detail:=detail||jsonb_build_object('subject',subj,'column_id',cid,'max_mark',cmx,'written',att);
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
    'message',case when saved=0 then 'No mark written; nothing changed.'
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
  return jsonb_build_object('ok',true,'class',p_class,'term',p_term,'session',p_session,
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
     just written. sc_reports_recompute only REPAIRS groups that already exist,
     which is why a push used to leave an empty report_cards and a page that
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
where public.sc_period_norm(ac.class)=public.sc_period_norm(p_class)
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
/* which sessions exist on each day — 'am', 'pm', or 'day' (a whole-day mark) */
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
'status',a.status) x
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
create or replace function public.sc_cbt_default_destination(p_class text, p_term text, p_session text)
returns text language sql stable security definer set search_path=public as $$
select ac.name from public.assessment_columns ac
where public.sc_period_norm(ac.class)=public.sc_period_norm(p_class)
and public.sc_period_norm(ac.term)=public.sc_period_norm(p_term)
and public.sc_period_norm(ac.session)=public.sc_period_norm(p_session)
and (coalesce(ac.source,'')='cbt' or ac.name ilike '%cbt%' or ac.name ilike '%computer%exam%')
order by (ac.subject='*') desc, ac.position, ac.created_at limit 1
$$;
revoke all on function public.sc_cbt_default_destination(text,text,text) from public, anon;
grant execute on function public.sc_cbt_default_destination(text,text,text) to authenticated;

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
insert into public.attendance(student_id,class,date,status,recorded_by,created_at,slot)
select st2.id,st2.class,d,lower(btrim(coalesce(nullif(m->>'status',''),v))),auth.uid(),now(),sl
from public.students st2 where st2.id=(m->>'student_id')::uuid
on conflict (student_id,date,slot) do update set status=excluded.status, recorded_by=excluded.recorded_by;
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

select 'V12.87 ok' as status;
select pg_notify('pgrst', 'reload schema');
