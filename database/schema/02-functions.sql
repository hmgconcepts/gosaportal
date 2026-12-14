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
declare v_aid uuid;
begin
if pg_trigger_depth() > 1 then return new; end if;
if lower(coalesce(new.assessment_type,'')) <> 'assignment' then
if lower(coalesce(old.assessment_type,'')) = 'assignment' then
delete from public.assignments where cbt_exam_id = new.id;
end if;
return new;
end if;
insert into public.assignments (id, title, class, subject, due_date, posted_by, cbt_exam_id, is_cbt, source, description, created_at)
values (
coalesce((select id from public.assignments where cbt_exam_id = new.id limit 1), gen_random_uuid()),
new.title,
new.class,
new.subject,
coalesce(new.close_at::date, current_date + interval '7 days'),
new.teacher_id,
new.id,
true,
'cbt_assignment',
'CBT Assignment auto-mirrored from cbt_exams code='||new.code||' — scores auto-fill from CBT results. Multiple per term accumulate cumulatively → push to Assignment column.',
now()
)
on conflict (id) do update set
title = excluded.title,
class = excluded.class,
subject = excluded.subject,
due_date = excluded.due_date,
posted_by = excluded.posted_by,
cbt_exam_id = excluded.cbt_exam_id,
is_cbt = true,
source = 'cbt_assignment';
return new;
end$$;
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
on conflict (cbt_exam_id, student_id) where cbt_exam_id is not null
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
create or replace function public.is_staff(uid uuid)
returns boolean language sql security definer stable set search_path=public as $$
select exists (
select 1 from public.profiles
where id = uid
and coalesce(status,'') in ('approved','active')
and coalesce(lower(trim(role)),'') not in ('student','parent','alumni','pending','')
);
$$;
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
if jsonb_typeof(v)='string' then
begin
v:=replace(v#>>'{}', '''', '"')::jsonb;
if jsonb_typeof(v)='array' then return v; end if;
exception when others then null; end;
end if;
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
declare d record; e record; bank jsonb; old jsonb; new_ver int;
begin
select * into d from public.cbt_exams_drafts where id=p_draft_id;
if not found then return jsonb_build_object('ok',false,'error','Draft not found'); end if;
bank:=public.cbt_coerce_to_jsonb_array(d.draft);
if jsonb_array_length(bank)=0 then return jsonb_build_object('ok',false,'error','Draft empty'); end if;
select * into e from public.cbt_exams where id=d.exam_id;
if not found then return jsonb_build_object('ok',false,'error','Exam not found'); end if;
old:=public.cbt_coerce_to_jsonb_array(coalesce(e.csv_data,'[]'::jsonb));
new_ver:=coalesce(e.bank_version,1)+1;
update public.cbt_exams set csv_data=bank, questions=bank, bank_version=new_ver, updated_at=now() where id=d.exam_id returning * into e;
delete from public.cbt_exams_drafts where id=p_draft_id;
begin insert into public.cbt_edit_log (exam_id, editor_id, old_count, new_count, old_hash, new_hash) values (d.exam_id, d.editor_id, jsonb_array_length(old), jsonb_array_length(bank), md5(old::text), md5(bank::text)); exception when others then null; end;
perform pg_notify('cbt-bank-updated', e.code);
return jsonb_build_object('ok',true,'exam_id',e.id,'code',e.code,'version',new_ver,'old_count',jsonb_array_length(old),'new_count',jsonb_array_length(bank));
end$$;
grant execute on function public.cbt_publish_draft(uuid) to authenticated, anon;

drop policy if exists cbt_drafts_any_auth on public.cbt_exams_drafts;
create policy cbt_drafts_any_auth on public.cbt_exams_drafts for all using (auth.uid() is not null) with check (auth.uid() is not null);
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
declare
col_ids uuid[]; r record; total_count int:=0;
begin
if not (public.is_admin(auth.uid()) or public.is_staff(auth.uid())) then
return jsonb_build_object('ok',false,'error','Only staff can generate midterm reports');
end if;
if coalesce(trim(p_class),'')='' or coalesce(trim(p_term),'')='' or coalesce(trim(p_session),'')='' then
return jsonb_build_object('ok',false,'error','class, term, session required');
end if;
select array_agg(id) into col_ids from public.assessment_columns
where lower(trim(class))=lower(trim(p_class))
and lower(trim(term))=lower(trim(p_term))
and lower(trim(session))=lower(trim(p_session))
and (lower(trim(name)) like 'midterm%' or lower(trim(cbt_assessment_type)) in ('test','midterm','mid_term','mid_term_test'));
if col_ids is null or array_length(col_ids,1) is null then
return jsonb_build_object('ok',false,'error','No Midterm column found for class/term/session. Create a Midterm Test CBT and push its scores to a column named Midterm first.');
end if;
for r in
select
rs.student_id_ref as sid_ref,
max(rs.student_name) as sname,
max(rs.student_id) as sid,
jsonb_object_agg(rs.subject, rs.score order by rs.subject) as scores,
sum(rs.score)::numeric as total,
avg(rs.score)::numeric as avg_score
from public.report_scores rs
where rs.column_id = any(col_ids)
group by rs.student_id_ref
loop
insert into public.midterm_report_cards(student_id, student_id_ref, student_name, class, term, session, scores, total, average, updated_at)
values (r.sid, r.sid_ref, r.sname, p_class, p_term, p_session, coalesce(r.scores,'{}'::jsonb), coalesce(r.total,0), coalesce(r.avg_score,0), now())
on conflict (student_id_ref, class, term, session) do update
set scores=excluded.scores, total=excluded.total, average=excluded.average, student_name=excluded.student_name, student_id=excluded.student_id, updated_at=now();
total_count:=total_count+1;
end loop;
with ranked as (select id, rank() over (order by average desc) as pos from public.midterm_report_cards where class=p_class and term=p_term and session=p_session)
update public.midterm_report_cards m set position=r.pos from ranked r where m.id=r.id;
return jsonb_build_object('ok',true,'generated',total_count,'class',p_class,'term',p_term,'session',p_session);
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
continue when (v_parts[1]||'|'||v_parts[2]||'|'||v_parts[3]||'|'||v_parts[4]) = any(v_done);
v_done := v_done || (v_parts[1]||'|'||v_parts[2]||'|'||v_parts[3]||'|'||v_parts[4]);
begin
perform public.sc_midterm_rebuild_one(
(select st.id from public.students st where st.admission_no = v_parts[1] limit 1),
v_parts[1], '', v_parts[2], v_parts[3], v_parts[4]);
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
declare e record; bank jsonb; old_bank jsonb; old_hash text; new_hash text; ver int;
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
old_hash:=md5(old_bank::text); new_hash:=md5(bank::text);
if old_hash=new_hash then return jsonb_build_object('ok',true,'message','No changes (same canonical bank)','exam_id',p_exam_id,'version',ver,'hash',new_hash,'count',jsonb_array_length(bank)); end if;
update public.cbt_exams set csv_data=bank,questions=bank,bank_version=ver+1,bank_hash=new_hash,updated_at=now() where id=p_exam_id returning * into e;
begin insert into public.cbt_edit_log(exam_id,editor_id,old_count,new_count,old_hash,new_hash) values(p_exam_id,coalesce(auth.uid(),'00000000-0000-0000-0000-000000000000'::uuid),jsonb_array_length(old_bank),jsonb_array_length(bank),old_hash,new_hash); exception when others then null; end;
perform pg_notify('cbt-bank-updated',e.code);
return jsonb_build_object('ok',true,'exam_id',e.id,'code',e.code,'version',e.bank_version,'hash',new_hash,'count',jsonb_array_length(bank));
end$$;
revoke execute on function public.cbt_force_replace_bank_v3(uuid,jsonb,int) from public;
create or replace function public.cbt_force_append_bank_v2(p_exam_id uuid,p_new_questions jsonb)
returns jsonb language plpgsql security definer set search_path=public as $$
declare e record; old_bank jsonb; add_bank jsonb; new_bank jsonb; ver int; h text;
begin
if auth.uid() is null then return jsonb_build_object('ok',false,'error','Not authenticated'); end if;
add_bank:=public.cbt_coerce_to_jsonb_array(p_new_questions);
if jsonb_array_length(add_bank)=0 then return jsonb_build_object('ok',false,'error','No new questions'); end if;
select * into e from public.cbt_exams where id=p_exam_id for update;
if not found then return jsonb_build_object('ok',false,'error','Exam not found'); end if;
old_bank:=public.cbt_coerce_to_jsonb_array(coalesce(e.csv_data,'[]'::jsonb));
new_bank:=old_bank||add_bank; ver:=coalesce(e.bank_version,1)+1; h:=md5(new_bank::text);
update public.cbt_exams set csv_data=new_bank,questions=new_bank,bank_version=ver,bank_hash=h,updated_at=now() where id=p_exam_id returning * into e;
begin insert into public.cbt_edit_log(exam_id,editor_id,old_count,new_count,old_hash,new_hash) values(p_exam_id,coalesce(auth.uid(),'00000000-0000-0000-0000-000000000000'::uuid),jsonb_array_length(old_bank),jsonb_array_length(new_bank),md5(old_bank::text),h); exception when others then null; end;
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
create or replace function public.sc_midterm_rebuild_one(p_sid uuid,p_sid_ref text,p_name text,p_class text,p_term text,p_session text)
returns void language plpgsql security definer set search_path=public as $$
declare v_scores jsonb; v_total numeric; v_avg numeric; v_cols uuid[];
begin
select array_agg(id) into v_cols from public.assessment_columns ac
where regexp_replace(lower(trim(coalesce(ac.class,''))),'[^a-z0-9]','','g')=regexp_replace(lower(trim(coalesce(p_class,''))),'[^a-z0-9]','','g')
and lower(trim(coalesce(ac.term,'')))=lower(trim(coalesce(p_term,'')))
and lower(trim(coalesce(ac.session,'')))=lower(trim(coalesce(p_session,'')))
and (lower(trim(coalesce(ac.name,''))) like 'midterm%' or lower(trim(coalesce(ac.cbt_assessment_type,''))) in('test','midterm','mid_term','mid_term_test'));
select coalesce(jsonb_object_agg(rs.subject,rs.score order by rs.subject),'{}'::jsonb),coalesce(sum(rs.score),0),coalesce(avg(rs.score),0)
into v_scores,v_total,v_avg from public.report_scores rs where rs.student_id_ref=p_sid_ref and v_cols is not null and rs.column_id=any(v_cols);
insert into public.midterm_report_cards(student_id,student_id_ref,student_name,class,term,session,scores,total,average,has_scores,published,updated_at)
values(p_sid,p_sid_ref,coalesce(p_name,''),coalesce(p_class,''),coalesce(p_term,''),coalesce(p_session,''),coalesce(v_scores,'{}'::jsonb),coalesce(v_total,0),coalesce(v_avg,0),coalesce(v_scores,'{}'::jsonb)<>'{}'::jsonb,false,now())
on conflict(student_id_ref,class,term,session) do update set student_id=excluded.student_id,student_name=excluded.student_name,scores=excluded.scores,total=excluded.total,average=excluded.average,has_scores=excluded.has_scores,updated_at=now();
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
dest:=coalesce(nullif(trim(p_destination),''),nullif(trim(e.report_column),''),public.sc_cbt_default_destination(e.class,e.term,e.session),'CBT / Online Exam');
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
grant execute on function public.cbt_force_replace_bank_v3(uuid,jsonb,int) to authenticated;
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
declare
st record; cur record; b jsonb;
t_term text; t_session text;
bill numeric := 0; aid numeric := 0; paid numeric := 0;
arrears numeric := 0; arr_rows jsonb := '[]'::jsonb;
opening numeric := 0; t record; tbill numeric; tpaid numeric; tbill_row jsonb;
owing numeric; total_due numeric; status_txt text; grand numeric;
n_receipts int := 0; last_pay date; paid_pct numeric;
begin
select * into st from public.students where id = p_student;
if st is null then return jsonb_build_object('ok',false,'error','Student not found.'); end if;
select term, session into cur from public.academic_periods where is_current = true limit 1;
t_term    := coalesce(nullif(btrim(p_term),''),    cur.term);
t_session := coalesce(nullif(btrim(p_session),''), cur.session);
b := public.sc_fee_bill_for(p_student, t_term, t_session);
bill := coalesce(nullif(b->>'bill','')::numeric, 0);
aid  := coalesce(nullif(b->>'aid','')::numeric, 0);
select coalesce(sum(amount_paid),0), count(*), max(coalesce(payment_date, created_at::date))
into paid, n_receipts, last_pay
from public.fee_payments
where student_id = p_student
and (coalesce(t_term,'')    = '' or coalesce(term,'')    = t_term)
and (coalesce(t_session,'') = '' or coalesce(session,'') = t_session);
for t in
select coalesce(term,'') as term, coalesce(session,'') as session
from public.fee_payments
where student_id = p_student
and not (coalesce(term,'') = coalesce(t_term,'') and coalesce(session,'') = coalesce(t_session,''))
group by 1,2
loop
select coalesce(sum(amount_paid),0) into tpaid from public.fee_payments
where student_id = p_student
and coalesce(term,'') = t.term and coalesce(session,'') = t.session;
tbill_row := public.sc_fee_bill_for(p_student, t.term, t.session);
tbill := coalesce(nullif(tbill_row->>'bill','')::numeric, 0);
/* Only if no structure exists for that term may the student's own receipt
       snapshot stand in — and never once per receipt (the old multiplication). */
    if tbill <= 0 then
      select coalesce(max(nullif(fee_total,0)),0) into tbill from public.fee_payments
       where student_id = p_student
         and coalesce(term,'') = t.term and coalesce(session,'') = t.session;
    end if;
    if tbill > tpaid then
      arrears := arrears + (tbill - tpaid);
      arr_rows := arr_rows || jsonb_build_array(jsonb_build_object(
        'term',t.term,'session',t.session,'bill',tbill,'paid',tpaid,'owing',tbill - tpaid));
    end if;
  end loop;
  begin
    opening := coalesce(st.opening_arrears,0);
    if opening > 0 then
      arrears := arrears + opening;
      arr_rows := arr_rows || jsonb_build_array(jsonb_build_object(
        'term','Before School Connect',
        'session',coalesce(nullif(st.opening_arrears_note,''),'Opening balance'),
        'bill',opening,'paid',0,'owing',opening,'opening',true));
    end if;
  exception when undefined_column then opening := 0;
  end;
  owing     := greatest(bill - paid, 0);
  total_due := owing + arrears;
  grand     := greatest(bill,0) + arrears;
  paid_pct  := case when grand > 0 then round((grand - total_due) / grand * 100, 1) else 100 end;
  status_txt := case
                  when total_due <= 0.005 then 'paid'
                  when paid <= 0.005      then 'debtor'
                  else 'partial'
                end;
  if bill <= 0 and paid <= 0 and arrears <= 0 then status_txt := 'no-bill'; end if;
  return jsonb_build_object(
    'ok', true,
    'student_id', st.id, 'student_name', st.full_name, 'admission_no', st.admission_no,
    'class', st.class, 'arm', st.arm, 'department', st.department,
    'term', coalesce(t_term,''), 'session', coalesce(t_session,''),
    'bill', bill, 'aid', aid, 'paid', paid,
    'balance', owing, 'arrears', arrears, 'arrears_rows', arr_rows,
    'opening_arrears', opening,
    'total_due', total_due, 'grand_total', grand, 'paid_percent', paid_pct,
    'status', status_txt,
    'fully_paid', total_due <= 0.005, 'debtor', total_due > 0.005,
    'breakdown', coalesce(b->'breakdown','[]'::jsonb),
    'aid_rows', coalesce(b->'aid_rows','[]'::jsonb),
    'currency', coalesce(b->>'currency','₦'),
    'due_date', b->>'due_date',
    'override', coalesce((b->>'override')::boolean,false),
    'matched', coalesce((b->>'matched')::boolean,false),
    'receipts', n_receipts, 'last_payment', last_pay,
    'portal_locked', coalesce(st.portal_locked,false),
    'report_locked', coalesce(st.report_locked,false),
    'payments', n_receipts
  );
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
where (
(nullif(regexp_replace(rs.source,'^cbt:',''),'')::uuid in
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
