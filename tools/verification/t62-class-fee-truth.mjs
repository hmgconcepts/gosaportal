/* V12.84 (round 29) — THE PRICE LIST MUST BE FOR THIS LEARNER, THIS TERM.
   ---------------------------------------------------------------------------
   The bursar publishes the term's price list per class (and sometimes per arm)
   on the Class Fee Structure page. The Fees page then charges a learner. Those
   two pages must agree to the naira, and "I could not find this learner's bill"
   must never be printed as "0.00" as if it were a bill.

   The old matcher compared the class as ONE lowercase string and then, when
   nothing matched, walked sideways through arms and terms while still
   reporting match_status = 'structure'. Consequences, all of them money:

     • a learner in "JSS 1 A" (arm stored in the class name) was charged 0 —
       while the page said the structure had been found;
     • a learner whose arm was blank was charged ANOTHER ARM'S bill (JSS 1 B,
       60,000 instead of A's 50,000) with no warning at all;
     • a term with no published list was charged the *previous* term's figure.

   The new contract, proved here, against the real schema and the real
   resolver chain (sc_fee_bill_v2 → override | invoice | structure):

     1. exact (class, arm) wins and says matched_by = exact_term;
     2. an arm written into the class name ("JSS 1A") is understood, and the
        note tells the bursar where the arm came from;
     3. a blank arm with two priced arms is ambiguous_arm: bill 0, bill_known
        false, both candidates listed, NO invoice, nothing charged;
     4. a different class is billed from ITS own row;
     5. a term that was never published is no_structure_this_term: bill 0,
        bill_known false, the last published bill offered as `fallback` only,
        and sc_fee_invoice_sync refuses to raise a phantom invoice;
     6. a raised invoice outranks the structure, and a bursar's override
        outranks both;
     7. through all of 3 and 5 the learner's account and ledger say "unbilled",
        never a debt.

   Run: node tools/verification/t62-class-fee-truth.mjs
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
const schema = fs.readFileSync(path.join(ROOT, 'database/complete-schema.sql'), 'utf8')
  .replace(/create extension if not exists "uuid-ossp";/ig, '')
  .replace(/create extension if not exists "pgcrypto";/ig, '');
await db.exec(schema);
console.log('  · schema applied');

const CUR = { term: 'First Term', session: '2026/2027' };
const PREV = { term: 'Third Term', session: '2025/2026' };
await db.query(`insert into public.academic_periods(term, session, is_current, starts_on)
  values ($1,$2,true,current_date) on conflict do nothing`, [CUR.term, CUR.session]);

/* the published price list: JSS 1 is priced PER ARM, SSS 2 is class-wide */
const STRUCTS = [
  ['JSS 1', 'A', CUR.term, CUR.session, 50000],
  ['JSS 1', 'B', CUR.term, CUR.session, 60000],
  ['JSS 1', 'A', PREV.term, PREV.session, 40000],
  ['SSS 2', '', CUR.term, CUR.session, 80000],
];
for (const [c, a, t, se, tot] of STRUCTS) {
  await db.query(`insert into public.class_fee_structure(class,arm,term,session,total,tuition,active)
    values ($1,$2,$3,$4,$5,$5,true)`, [c, a, t, se, tot]);
}
const ID = {
  exact: '10000000-0000-4000-8000-000000000001',
  inName: '10000000-0000-4000-8000-000000000002',
  noArm: '10000000-0000-4000-8000-000000000003',
  other: '10000000-0000-4000-8000-000000000004',
  classWide: '10000000-0000-4000-8000-000000000005',
};
const STUDENTS = [
  [ID.exact, 'Exact Arm', 'JSS 1', 'A'],
  [ID.inName, 'Arm In Name', 'JSS 1A', ''],
  [ID.noArm, 'No Arm', 'JSS 1', ''],
  [ID.other, 'Other Class', 'SSS 2', ''],
  [ID.classWide, 'Class Wide', 'SSS 2', 'Silver'],
];
for (const [id, n, c, a] of STUDENTS) {
  await db.query(`insert into public.students(id,full_name,admission_no,class,arm,status)
    values ($1,$2,$3,$4,$5,'active')`, [id, n, 'ADM-' + id.slice(-3), c, a]);
}
const bill = async (id, term = null, session = null) =>
  (await q(`select public.sc_fee_bill_v2($1,$2,$3) b`, [id, term, session]))[0].b;
const acct = async (id, term = null, session = null) =>
  (await q(`select public.sc_fee_account_for($1,$2,$3) a`, [id, term, session]))[0].a;
const ledg = async (id, term = null, session = null) =>
  (await q(`select public.sc_fee_ledger_for($1,$2,$3) l`, [id, term, session]))[0].l;

/* ---------------------------------------------------------------- 1. exact */
console.log('\n1. the learner whose (class, arm) is exactly on the price list');
{
  const b = await bill(ID.exact);
  ok(near(b.bill, 50000), 'charged the JSS 1 A bill (50,000), not B\'s 60,000', b.bill);
  ok(b.match_status === 'structure' && b.bill_known === true, 'match_status=structure, bill_known=true', b);
  ok(b.matched_by === 'exact_term', 'matched_by=exact_term', b.matched_by);
  ok(b.term === CUR.term && b.session === CUR.session, 'reported for the current term', [b.term, b.session]);
  const a = await acct(ID.exact);
  ok(near(a.charges, 50000), 'the account charges the same 50,000 (pages agree)', a.charges);
}

/* -------------------------------------------------- 2. arm inside the name */
console.log('\n2. the learner whose arm is written into the class name ("JSS 1A")');
{
  const b = await bill(ID.inName);
  ok(near(b.bill, 50000), 'understood the class name and charged 50,000', b.bill);
  ok(b.match_status === 'structure' && b.bill_known === true, 'still a real match, bill_known=true', b.match_status);
  ok(['exact_term_from_class_name', 'current_term_label_from_class_name'].includes(b.matched_by),
     'matched_by names the trick used', b.matched_by);
  ok(/read from the class name/i.test(String(b.match_note)), 'the note tells the bursar where the arm came from',
     b.match_note);
}

/* ------------------------------------------------------ 3. the blank arm */
console.log('\n3. the learner with no arm set, two priced arms published');
{
  const b = await bill(ID.noArm);
  ok(near(b.bill, 0), 'charges nothing rather than guessing an arm', b.bill);
  ok(b.match_status === 'ambiguous_arm', 'match_status=ambiguous_arm', b.match_status);
  ok(b.bill_known === false, 'bill_known=false — no figure is being claimed', b.bill_known);
  ok(Array.isArray(b.candidates) && b.candidates.length === 2, 'both priced arms are listed for the bursar',
     b.candidates);
  const totals = (b.candidates || []).map(c => Number(c.total)).sort((x, y) => x - y);
  ok(totals.length === 2 && totals[0] === 50000 && totals[1] === 60000,
     'the candidates carry the real figures (50,000 and 60,000)', totals);
  const inv = (await q(`select public.sc_fee_invoice_sync($1) r`, [ID.noArm]))[0].r;
  ok(inv.action === 'unbilled', 'no invoice is raised for an ambiguous arm', inv);
  const n = (await q(`select count(*) c from public.sc_fee_invoice where student_id=$1`, [ID.noArm]))[0].c;
  ok(Number(n) === 0, 'and the invoice table really is empty for that learner', n);
  const a = await acct(ID.noArm);
  ok(near(a.charges, 0) && a.bill_known === false, 'the account says unbilled, not zero-bill',
     [a.charges, a.bill_known]);
  ok(a.match_status === 'ambiguous_arm' && Array.isArray(a.candidates) && a.candidates.length === 2,
     'the account carries the reason and both priced arms to the screen',
     { status: a.match_status, n: (a.candidates || []).length });
  ok(/arm/i.test(String(a.match_note)), 'and a sentence the bursar can act on', a.match_note);
  const fam = (await q(`select public.sc_student_fee_state($1) s`, [ID.noArm]))[0].s;
  ok(fam.match_status === 'ambiguous_arm' && (fam.candidates || []).length === 2,
     'the family card is told the same thing, so the two screens cannot disagree',
     { status: fam.match_status, n: (fam.candidates || []).length });
  ok(fam.bill_known === false, 'and it does not print 0.00 as a bill either', fam.bill_known);
}

/* -------------------------------------------------------- 4. another class */
console.log('\n4. a learner in a different class');
{
  const b = await bill(ID.other);
  ok(near(b.bill, 80000), 'billed from SSS 2\'s own row (80,000)', b.bill);
  ok(b.matched_by === 'exact_term_class_wide' || b.matched_by === 'exact_term',
     'matched by its own class/term', b.matched_by);
  const b2 = await bill(ID.classWide);
  ok(near(b2.bill, 80000), 'a learner with an arm the school never priced still uses the class-wide bill', b2.bill);
}

/* --------------------------------------------- 5. a term nobody published */
console.log('\n5. a term with no published price list');
{
  const b = await bill(ID.exact, 'Second Term', '2026/2027');
  ok(near(b.bill, 0), 'nothing is charged for an unpublished term', b.bill);
  ok(b.match_status === 'no_structure_this_term', 'match_status=no_structure_this_term', b.match_status);
  ok(b.bill_known === false, 'bill_known=false', b.bill_known);
  ok(b.fallback && Number(b.fallback.bill) > 0 && b.fallback.term,
     'the last published bill is offered as fallback only — never charged', b.fallback);
  ok(/NOT this term/i.test(String(b.match_note)), 'and the note says plainly it is not this term\'s bill',
     b.match_note);
  const inv = (await q(`select public.sc_fee_invoice_sync($1,'Second Term','2026/2027') r`, [ID.exact]))[0].r;
  ok(inv.action === 'unbilled', 'no phantom invoice for the unpublished term', inv);
  const a5 = await acct(ID.exact, 'Second Term', '2026/2027');
  ok(a5.match_status === 'no_structure_this_term', 'the account names the reason for the blank bill', a5.match_status);
  ok(a5.fallback && Number(a5.fallback.bill) > 0,
     'and hands the screen the last published figure as an OPTION, not as a bill', a5.fallback);
  ok(near(a5.charges, 0) && a5.bill_known === false, 'nothing is charged while it is only an option',
     [a5.charges, a5.bill_known]);
  const l = await ledg(ID.exact, 'Second Term', '2026/2027');
  if (process.env.SC_DEBUG) console.log('    ledger:', JSON.stringify(l).slice(0, 300));
  ok(!(Number(l.bill) > 0), 'the ledger for that term invents no charge', l.bill);
  ok(l.bill_known === false || l.status === 'unbilled' || l.status_txt === 'unbilled',
     'and it says unbilled rather than zero', { bill_known: l.bill_known, status: l.status || l.status_txt });
}

/* -------------------------------------------- 6. invoice then override */
console.log('\n6. precedence: invoice outranks structure, override outranks both');
{
  const ins = (await q(`insert into public.sc_fee_invoice(student_id,student_id_ref,class,term,session,
      amount,aid,net_amount,source,note,updated_at)
    values ($1,'ADM-001','JSS 1',$2,$3, 55000, 0, 55000, 'manual', 'Bursar raised it by hand', now())
    returning id`, [ID.exact, CUR.term, CUR.session]))[0];
  ok(!!ins.id, 'an invoice was raised for the exact-arm learner');
  const b = await bill(ID.exact);
  ok(near(b.bill, 55000), 'the invoice figure (55,000) wins over the structure (50,000)', b.bill);
  ok(b.match_status === 'override' && b.matched_by === 'override',
     'a hand-raised invoice is reported as a hand-set figure, not as the price list', b.match_status);
  ok(b.bill_known === true, 'and it is a known bill', b.bill_known);
  /* the older override path: a personal total recorded on a receipt */
  await db.query(`insert into public.fee_payments(student_id, term, session,
      fee_total, total_overridden, amount_paid, created_at)
    values ($1,$2,$3, 48000, true, 0, now())`, [ID.exact, CUR.term, CUR.session]);
  const b2 = await bill(ID.exact);
  ok(near(b2.bill, 48000), 'a bursar override recorded on a receipt (48,000) wins over everything', b2.bill);
  ok(b2.match_status === 'override' && b2.matched_by === 'override', 'match_status/matched_by = override',
     [b2.match_status, b2.matched_by]);
  ok(/personal total|by hand/i.test(String(b2.match_note)), 'and the note says who decided the figure', b2.match_note);
  const a = await acct(ID.exact);
  ok(near(a.charges, 48000), 'the account follows the override too', a.charges);
}

await db.close();
console.log('\n' + (fail ? 'CLASS-FEE-TRUTH FAILED' : 'CLASS-FEE-TRUTH OK') +
  ' — ' + pass + ' passed, ' + fail + ' failed · a learner is only ever charged the bill published for that learner, that term.');
process.exit(fail ? 1 : 0);
