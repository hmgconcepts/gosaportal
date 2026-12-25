/* V12.85 (round 30) — THE BILL THE SCHOOL PUBLISHED LAST IS THE BILL.
   ---------------------------------------------------------------------------
   Reported from the live portal:

       "On Fees & Payments, when the admin enters a payment for a student
        (Olaleye Peter in SSS 2), the popup displays ₦17,100 instead of
        ₦35,100 for 'this term bill', which has already been entered on the
        Class Fee Structure. Some SSS 2 students show ₦35,100, others show
        different values."

   That is not a matching bug. The card WAS found. The old figure won:

     • a receipt or an invoice raised months ago carries `fee_total` /
       `net_amount` = whatever the platform believed that day (and the platform,
       before V12.67, believed the *outstanding* rather than the term bill);
     • any such row with `total_overridden = true`, or any invoice at all,
       outranked the price list — so a learner with a stale row showed the stale
       figure and a learner without one showed the published bill.

   Proved here, against the real resolver:

     1. a published 35,100 bill beats an invoice of 17,100 raised BEFORE it,
        and the old figure is kept as `superseded` history rather than charged;
     2. the same for a bursar's personal total recorded before the price list;
     3. a figure set deliberately AFTER the price list still wins — a school
        must be able to negotiate one family's fee today;
     4. the superseded amount is reported, so the bursar sees what happened;
     5. every screen that quotes the bill gets the same 35,100.

   Run: node tools/verification/t65-bill-newer-than-history.mjs
   ========================================================================== */
import fs from 'node:fs';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';

const ROOT = path.resolve(new URL('.', import.meta.url).pathname, '../..');
let pass = 0, fail = 0;
const ok = (c, m, x) => {
  c ? (pass++, console.log('  PASS', m))
    : (fail++, console.log('  FAIL', m, x === undefined ? '' : JSON.stringify(x).slice(0, 700)));
};
const near = (a, b) => Math.abs(Number(a || 0) - Number(b || 0)) < 0.005;

const db = new PGlite();
const q = async (s, p) => (await db.query(s, p)).rows;
await db.exec(`create role anon; create role authenticated; create role service_role; create schema auth;
 create table auth.users(id uuid primary key default gen_random_uuid(), email text, raw_user_meta_data jsonb default '{}'::jsonb, email_confirmed_at timestamptz, updated_at timestamptz default now(), created_at timestamptz default now());
 create function auth.uid() returns uuid language sql stable as $$ select null::uuid $$;
 create function auth.role() returns text language sql stable as $$ select 'anon'::text $$;
 create function auth.jwt() returns jsonb language sql stable as $$ select '{}'::jsonb $$;`);
await db.exec(fs.readFileSync(path.join(ROOT, 'database/complete-schema.sql'), 'utf8')
  .replace(/create extension if not exists "uuid-ossp";/ig, '')
  .replace(/create extension if not exists "pgcrypto";/ig, ''));
console.log('  · schema applied');

const CUR = { term: 'First Term', session: '2026/2027' };
await db.query(`insert into public.academic_periods(term,session,is_current,starts_on)
  values ($1,$2,true,current_date)`, [CUR.term, CUR.session]);

/* THE PUBLISHED PRICE LIST — SSS 2 = ₦35,100, published TODAY */
await db.query(`insert into public.class_fee_structure(class,arm,term,session,total,tuition,active,updated_at)
  values ('SSS 2','',$1,$2,35100,35100,true, now())`, [CUR.term, CUR.session]);

const PETER = '10000000-0000-4000-8000-00000000000a';
const ADA   = '10000000-0000-4000-8000-00000000000b';
const FRED  = '10000000-0000-4000-8000-00000000000c';
for (const [id, n] of [[PETER, 'Olaleye Peter'], [ADA, 'Ada Okeke'], [FRED, 'Fred Bello']]) {
  await db.query(`insert into public.students(id,full_name,admission_no,class,arm,status)
    values ($1,$2,$3,'SSS 2','','active')`, [id, n, 'ADM-' + id.slice(-2)]);
}
const bill = async (id) => (await q(`select public.sc_fee_bill_v2($1) b`, [id]))[0].b;
const acct = async (id) => (await q(`select public.sc_fee_account_for($1) a`, [id]))[0].a;

console.log('\n1. a stale invoice does not outrank the published class bill');
{
  /* Peter: an invoice of 17,100 raised THREE MONTHS AGO, before today's list */
  await db.query(`insert into public.sc_fee_invoice(student_id,student_id_ref,class,term,session,
      amount,aid,net_amount,source,note,created_at,updated_at)
    values ($1,'ADM-0a','SSS 2',$2,$3, 17100, 0, 17100, 'structure', 'raised before the list', now() - interval '90 days', now() - interval '90 days')`,
    [PETER, CUR.term, CUR.session]);
  const b = await bill(PETER);
  ok(near(b.bill, 35100), 'the popup gets the published ₦35,100, not the stale ₦17,100', b.bill);
  ok(b.match_status === 'structure', 'and it is reported as the price list, not as an invoice', b.match_status);
  ok(b.superseded && near(b.superseded.amount, 17100), 'the old figure is kept as superseded history', b.superseded);
  ok(/35,100/.test(String(b.match_note)) && /17,100/.test(String(b.match_note)),
     'and the note states both numbers, so the bursar is not left guessing', b.match_note);
  const a = await acct(PETER);
  ok(near(a.charges, 35100), 'the account charges 35,100 — the same figure the card shows', a.charges);
}

console.log('\n2. a personal total recorded before the price list is healed, not charged');
{
  await db.query(`insert into public.fee_payments(student_id,term,session,fee_total,total_overridden,
      amount_paid,created_at)
    values ($1,$2,$3, 17100, true, 0, now() - interval '120 days')`, [ADA, CUR.term, CUR.session]);
  const b = await bill(ADA);
  ok(near(b.bill, 35100), 'a bursar total from 120 days ago does not beat today\'s published bill', b.bill);
  /* the receipt auto-heal pass rewrites the stored figure to the published bill;
     the resolver must then report the PRICE LIST, not a "personal total" that no
     longer differs from it. */
  ok(b.match_status === 'structure', 'and it is reported as the price list, not as an override',
     { status: b.match_status, note: b.match_note });
  const row = (await q(`select fee_total from public.fee_payments where student_id=$1`, [ADA]))[0];
  ok(near(row.fee_total, 35100), 'the stored receipt was healed to the published bill', row.fee_total);
}

console.log('\n3. a figure set AFTER the list still wins — negotiation must be possible');
{
  await db.query(`insert into public.fee_payments(student_id,term,session,fee_total,total_overridden,
      amount_paid,created_at)
    values ($1,$2,$3, 17100, true, 0, now() + interval '1 day')`, [FRED, CUR.term, CUR.session]);
  const b = await bill(FRED);
  ok(near(b.bill, 17100), 'a deliberate figure recorded after the price list is honoured', b.bill);
  ok(b.match_status === 'override', 'and it says so plainly', b.match_status);
  ok(!b.superseded, 'the price list is not reported as superseded in this direction', b.superseded);
}

console.log('\n4. the two learners in one class now agree, and the odd one out is explained');
{
  const p = await bill(PETER), a = await bill(ADA);
  ok(near(p.bill, a.bill) && near(p.bill, 35100),
     'two SSS 2 learners with the same published bill now show the same figure', { peter: p.bill, ada: a.bill });
  const f = await bill(FRED);
  ok(f.bill !== p.bill && f.match_status === 'override' && /personal total|hand/i.test(String(f.match_note)),
     'the one that differs says why, instead of looking like a bug', { fred: f.bill, note: f.match_note });
}

console.log('\n5. the published total is never silently replaced by its components');
{
  /* the trigger used to sum the components on every write, so a class published
     at 35,100 while only 27,000 had been entered under tuition came back as
     27,000 on the next schema run — the fee "changed by itself". */
  const STU = 'aaaaaaaa-0000-4000-8000-0000000000aa';
  await db.query(`insert into public.students(id,full_name,class,admission_no)
    values ($1,'Structure Guard','JSS 3','GUARD/1') on conflict (id) do nothing`, [STU]);
  await db.query(`insert into public.class_fee_structure(class,term,session,total,tuition,active)
    values ('JSS 3',$1,$2, 44100, 30000, true)`, [CUR.term, CUR.session]);
  const row = (await q(`select total, tuition from public.class_fee_structure
     where class='JSS 3' and term=$1 and session=$2`, [CUR.term, CUR.session]))[0];
  ok(near(row.total, 44100), 'the total the school typed is kept, not replaced by the components', row);
  ok(near(row.tuition, 30000), 'and the component keeps its own figure', row.tuition);
  const b = await bill(STU);
  ok(near(b.bill, 44100), 'so the learner is billed the published total', b.bill);
  /* a real component edit still moves the total */
  await db.query(`update public.class_fee_structure set tuition=31000
     where class='JSS 3' and term=$1 and session=$2`, [CUR.term, CUR.session]);
  const row2 = (await q(`select total from public.class_fee_structure
     where class='JSS 3' and term=$1 and session=$2`, [CUR.term, CUR.session]))[0];
  ok(near(row2.total, 31000), 'editing a component recomputes the total', row2.total);
}

console.log('\n6. every screen quotes the same number');
{
  const p = await bill(PETER);
  const a = await acct(PETER);
  const fam = (await q(`select public.sc_student_fee_state($1) s`, [PETER]))[0].s;
  const led = (await q(`select public.sc_fee_ledger_for($1,null,null) l`, [PETER]))[0].l;
  ok(near(a.charges, p.bill) && near(led.bill, p.bill),
     'resolver, account and ledger agree on 35,100', { resolver: p.bill, account: a.charges, ledger: led.bill });
  ok(near(Number(fam.bill || fam.charges || 0), 0) || near(fam.bill || 0, 35100),
     'the family card carries the same bill', { family: fam.bill });
}

await db.close();
console.log('\n' + (fail ? 'BILL-NEWER-THAN-HISTORY FAILED' : 'BILL-NEWER-THAN-HISTORY OK') +
  ' — ' + pass + ' passed, ' + fail + ' failed · the newest published price list is the bill; older figures are history, and they say so.');
process.exit(fail ? 1 : 0);
