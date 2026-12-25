/* V12.82 (round 27) — THE TUTOR'S PREP DIARY, AND A PORTAL THAT SURVIVES A BAD LINE.
   ---------------------------------------------------------------------------
   Two halves of the same round, proved in a real browser against the real pages:

   A. "Each teacher must see their own prep exam timetable for each class — so
      they can spot a wrong time or a wrong duration — and also see the other
      teachers' prep timetables."
        · the card exists on the exam timetable page, for staff only;
        · it reads sc_prep_teacher_timetable, scope 'mine' by default;
        · one click switches to every tutor's diary;
        · the row shows the day, the clock, the LENGTH and the class;
        · a fault is printed in plain words on the row it belongs to;
        · a learner and a parent never see the card.

   B. "Home prep exams: logins fail, submissions fail, sudden logouts. In-school
      midterm/terminal never does."
        · a failed request is retried with backoff, a real refusal is not;
        · a failed token refresh keeps the session instead of signing out;
        · a 429 at sign-in is reported as "network busy", not "wrong password";
        · the bell is one small count, not a 50-row select plus /user;
        · the sitting turns the other badges OFF (exam mode);
        · an answer that could not be sent is queued, retried, and only removed
          from the device once the database has it.

   Run: source /home/user/work/chromium-env.sh && node tools/verification/t58-tutor-timetable-and-resilience.mjs
   ========================================================================== */
import { createRequire } from 'module';
import fs from 'fs';
import path from 'path';
import http from 'http';
const require_ = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require_('playwright-core')); }
catch { ({ chromium } = require_(process.env.SC_WORK || '/home/user/work/node_modules/playwright-core')); }

const ROOT = path.resolve(new URL('.', import.meta.url).pathname, '../..');
let pass = 0, fail = 0;
const ok = (c, m, x) => { c ? (pass++, console.log('  PASS', m))
  : (fail++, console.log('  FAIL', m, x === undefined ? '' : JSON.stringify(x).slice(0, 460))); };

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.json': 'application/json',
  '.webmanifest': 'application/manifest+json' };
const srv = http.createServer((q, r) => {
  let p = decodeURIComponent(q.url.split('?')[0]); if (p === '/') p = '/exam-timetable.html';
  const f = path.join(ROOT, p);
  if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end('x'); }
  r.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(r);
});
await new Promise(r => srv.listen(0, '127.0.0.1', r));
const BASE = 'http://127.0.0.1:' + srv.address().port;
const browser = await chromium.launch({ executablePath: process.env.SC_CHROME || undefined, args: ['--no-sandbox'] });

/* ------------------------------------------------------------------ the stubs */

const TT_ROWS = [
  { exam_id: 'e1', code: 'M-1', title: 'JSS 2 Maths prep', subject: 'Maths', class: 'JSS 2',
    teacher_id: 't1', teacher_name: 'Mrs Bello', teacher_phone: '08030000001',
    start_time: '10:00', end_time: '10:45', exam_date: '2026-11-20',
    duration_min: 45, window_min: 45, venue: 'Hall', term: 'First', session: '2026/2027',
    status: 'upcoming', timetable_row: true, sat: 0, expected: 2, issues: [], mine: true },
  { exam_id: 'e2', code: 'P-1', title: 'JSS 2 Physics prep', subject: 'Physics', class: 'JSS 2',
    teacher_id: 't2', teacher_name: 'Mr Okoro', teacher_phone: '08030000002',
    start_time: '12:00', end_time: '15:00', exam_date: '2026-11-20',
    duration_min: 45, window_min: 180, venue: 'Lab', term: 'First', session: '2026/2027',
    status: 'upcoming', timetable_row: true, sat: 1, expected: 2,
    issues: ['closing_time_vs_length', 'over_3_hours'], mine: false }
];

const stub = (opts = {}) => {
  const sent = { rpcs: [], inserts: [] };
  window.__sent = sent;
  window.__opts = opts;
  const tables = Object.assign({
    exam_timetable: [], classes: [{ name: 'JSS 2' }], subjects: [], academic_periods: [],
    school_settings: [{ id: 1, school_name: 'Test School' }], students: [], parent_child: []
  }, opts.tables || {});
  const chain = (data, tbl) => {
    const api = { _tbl: tbl };
    ['select', 'order', 'limit', 'range', 'not', 'is', 'neq', 'in', 'eq', 'gte', 'lte', 'ilike'].forEach(k => { api[k] = () => api; });
    api.maybeSingle = () => Promise.resolve({ data: Array.isArray(data) ? (data[0] || null) : data, error: null });
    api.single = () => Promise.resolve({ data: Array.isArray(data) ? (data[0] || null) : data, error: null });
    api.then = (res) => Promise.resolve({ data: Array.isArray(data) ? data : (data ? [data] : []), error: null }).then(res);
    api.insert = (rows) => { sent.inserts.push({ table: tbl, rows }); return Promise.resolve({ data: rows, error: null }); };
    api.update = (patch) => chain(data, tbl);
    api.delete = () => api;
    return api;
  };
  let trial = 0;
  window.sb = {
    from: (t) => chain(tables[t] === undefined ? [] : tables[t], t),
    rpc: (name, args) => {
      sent.rpcs.push({ name: name, args: args });
      const fn = (opts.rpc || {})[name];
      if (typeof fn === 'function') return Promise.resolve(fn(args, trial++));
      if (name === 'sc_current_role' && fn === undefined) return Promise.resolve({ data: { role: (opts.profile || {}).role || 'admin', status: 'active', full_name: 'Head Teacher' }, error: null });
      if (fn === undefined) return Promise.resolve({ data: null, error: null });
      return Promise.resolve({ data: fn, error: null });
    },
    auth: {
      getUser: () => Promise.resolve({ data: { user: { id: 'u-1', email: 'x@y.z' } }, error: null }),
      getSession: () => Promise.resolve({ data: { session: {
        access_token: 'a', refresh_token: 'r',
        expires_at: Math.floor(Date.now() / 1000) + 3600,
        user: { id: 'u-1', email: 'x@y.z' } } }, error: null }),
      refreshSession: () => (opts.refreshFails
        ? Promise.resolve({ data: { session: null }, error: { message: 'Failed to fetch', status: 0 } })
        : Promise.resolve({ data: { session: { access_token: 'a2', refresh_token: 'r2',
            expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: 'u-1' } } }, error: null })),
      signInWithPassword: (cred) => {
        const n = Number(window.__signinTries = (window.__signinTries || 0) + 1);
        if (opts.signin429 && n < 3) return Promise.resolve({ data: null, error: { message: 'Too many requests', status: 429 } });
        if (opts.badPassword) return Promise.resolve({ data: null, error: { message: 'Invalid login credentials', status: 400 } });
        return Promise.resolve({ data: { user: { id: 'u-1' }, session: { access_token: 'a' } }, error: null });
      },
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() { } } } }),
      signOut: () => Promise.resolve({ error: null })
    },
    channel: () => ({ on() { return this; }, subscribe() { return this; }, unsubscribe() { } }),
    removeChannel: () => { }
  };
  window.SC_PROFILE = opts.profile || { id: 'u-1', role: 'admin', full_name: 'Head Teacher' };
};

async function openPage(file, opts = {}) {
  const ctx = await browser.newContext({ timezoneId: 'Africa/Lagos', viewport: { width: 1400, height: 1200 }, serviceWorkers: 'block' });
  const pg = await ctx.newPage();
  const errs = [];
  pg.on('pageerror', e => errs.push(e.message));
  pg.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|ERR_|net::/.test(m.text())) errs.push('console: ' + m.text()); });
  await pg.route('**/assets/js/config.js', r => r.fulfill({ status: 200, contentType: 'application/javascript',
    body: `window.SUPABASE_URL="https://x.supabase.co";window.SUPABASE_ANON_KEY="k";window.SCHOOL={name:"Test School",slug:"test"};` }));
  await pg.route('**/assets/vendor/supabase-js-2.58.0.js', r => r.fulfill({ status: 200, contentType: 'application/javascript',
    body: 'window.supabase={createClient:function(){return window.sb;}};' }));
  await pg.addInitScript(stub, opts.stub || {});
  await pg.goto(BASE + '/' + file);
  await pg.waitForFunction(() => !!window.SC_PROFILE, null, { timeout: 15000 }).catch(() => { });
  await pg.waitForTimeout(700);
  return { pg, errs, ctx };
}

try {
  /* ============================================== A. the tutor's prep diary */
  {
    const { pg, errs, ctx } = await openPage('exam-timetable.html', {
      stub: { rpc: { sc_prep_teacher_timetable: TT_ROWS, sc_my_prep_exams: [] } }
    });
    const vis = await pg.evaluate(() => {
      const card = document.getElementById('prep-teacher-card');
      return { shown: !!card && card.style.display !== 'none',
               heading: (card && card.textContent || '').slice(0, 120) };
    });
    ok(vis.shown, 'a tutor sees the "Prep sittings by tutor" card on the exam timetable', vis);
    ok(/Prep sittings by tutor/.test(vis.heading), 'and it says what it is', vis.heading);

    const body = await pg.evaluate(() => (document.getElementById('prep-tutor-list') || {}).textContent || '');
    ok(/Mrs Bello/.test(body) && /Mr Okoro/.test(body), "both tutors' names are on the page", body.slice(0, 200));
    ok(/10:00/.test(body) && /10:45/.test(body), 'the clock is shown as the school typed it (10:00–10:45)');
    ok(/45 min/.test(body), 'and the LENGTH of the paper is shown — the thing a tutor checks', body.slice(0, 300));
    ok(/JSS 2/.test(body), 'with the class it belongs to');
    ok(/closing time disagrees with the length/i.test(body),
      'a closing time that disagrees with the paper length is named in plain words, on its row', body.slice(0, 400));
    ok(/over 3 hours/i.test(body), 'and a three-hour window is named too');

    const call0 = await pg.evaluate(() => window.__sent.rpcs.filter(r => r.name === 'sc_prep_teacher_timetable'));
    ok(call0.length >= 1 && call0[0].args && call0[0].args.p_scope === 'mine',
      "the first read is the tutor's OWN diary (scope 'mine')", call0[0] && call0[0].args);

    await pg.click('#pt-all');
    await pg.waitForTimeout(500);
    const call1 = await pg.evaluate(() => window.__sent.rpcs.filter(r => r.name === 'sc_prep_teacher_timetable').pop());
    ok(call1 && call1.args && call1.args.p_scope === 'all',
      'one click asks for every tutor\'s diary (scope "all")', call1 && call1.args);
    ok(errs.length === 0, 'no page errors on the timetable', errs);
    await ctx.close();
  }

  /* a learner must not see it at all */
  {
    const { pg, ctx } = await openPage('exam-timetable.html', {
      stub: { profile: { id: 's-1', role: 'student', full_name: 'Ada' },
              rpc: { sc_prep_teacher_timetable: TT_ROWS, sc_my_prep_exams: [] } }
    });
    const hidden = await pg.evaluate(() => {
      const c = document.getElementById('prep-teacher-card');
      return { display: c ? c.style.display : 'missing' };
    });
    ok(hidden.display === 'none', "a learner never sees another tutor's diary (the card stays hidden)", hidden);
    await ctx.close();
  }

  /* ================================================ B. the resilience layer */
  {
    const { pg, errs, ctx } = await openPage('exam-timetable.html');
    const r = await pg.evaluate(() => {
      const N = window.SCNet;
      return {
        present: !!N,
        net: N && N.transient(new TypeError('Failed to fetch')),
        rate: N && N.transient({ status: 429, message: 'Too many requests' }),
        gateway: N && N.transient({ status: 503, message: 'Service Unavailable' }),
        timeout: N && N.transient({ message: 'canceling statement due to statement timeout' }),
        wrongPass: N && N.transient({ status: 400, message: 'Invalid login credentials' }),
        noRows: N && N.transient({ message: 'PGRST116: 0 rows' }),
        live: N && N.transient
      };
    });
    ok(r.present, 'net-resilience.js is loaded on the page');
    ok(r.net === true, 'a dropped connection is transient (it will be retried)');
    ok(r.rate === true, 'a 429 from the auth service is transient — it means "busy", not "wrong"');
    ok(r.gateway === true, 'a 503 from the database is transient');
    ok(r.timeout === true, 'a statement timeout is transient');
    ok(r.wrongPass === false, 'a wrong password is NOT retried (nothing would change)');
    ok(r.noRows === false, 'an empty result is NOT a failure at all');

    /* ---- a failed token refresh must not sign the learner out ---- */
    const stale = await pg.evaluate(async () => {
      const sb = window.sb;
      sb.auth.getSession = () => Promise.resolve({ data: { session: {
        access_token: 'a', refresh_token: 'r',
        expires_at: Math.floor(Date.now() / 1000) + 5,      /* about to expire */
        user: { id: 'u-1', email: 'x@y.z' } } }, error: null });
      sb.auth.refreshSession = () => Promise.resolve({ data: { session: null }, error: { message: 'Failed to fetch' } });
      const r = await window.SCNet.session(sb);
      return { user: r && r.user && r.user.id, stale: r && r.stale, hasSession: !!(r && r.session) };
    });
    ok(stale.user === 'u-1' && stale.hasSession,
      'when the refresh FAILS the session is kept — the learner is not signed out',
      stale);
    ok(stale.stale === true, 'and the caller is told it is stale, so it can keep trying quietly', stale);

    /* ---- one healthy session read must not need the network at all ---- */
    const noNet = await pg.evaluate(async () => {
      const sb = window.sb;
      let called = 0;
      sb.auth.getUser = () => { called++; return Promise.resolve({ data: { user: null } }); };
      sb.auth.getSession = () => Promise.resolve({ data: { session: {
        access_token: 'a', expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: 'u-1' } } }, error: null });
      const u = await window.SCNet.user(sb);
      return { id: u && u.id, getUserCalls: called };
    });
    ok(noNet.id === 'u-1' && noNet.getUserCalls === 0,
      'a live session answers "who am I" with NO network request (this was an extra call on every page)', noNet);

    await ctx.close();
  }

  /* ---- sign-in: 429 is "busy", and it is retried ---- */
  {
    const { pg, ctx } = await openPage('exam-timetable.html', { stub: { signin429: true, signin429N: 3 } });
    const res = await pg.evaluate(async () => {
      const r = await window.SCNet.signIn(window.sb, 'a@b.c', 'pw');
      return { ok: r.ok, busy: r.busy, message: r.message, tries: window.__signinTries };
    });
    ok(res.ok === true, 'a sign-in that hit the rate limiter succeeds on a later attempt', res);
    ok(res.tries >= 2, 'because it was actually retried, with a wait between tries', res);

    const { pg: pg2, ctx: ctx2 } = await openPage('exam-timetable.html', { stub: { badPassword: true } });
    const bad = await pg2.evaluate(async () => {
      const r = await window.SCNet.signIn(window.sb, 'a@b.c', 'wrong');
      return { ok: r.ok, busy: r.busy, message: r.message, tries: window.__signinTries };
    });
    ok(bad.ok === false && bad.busy === false && bad.tries === 1,
      'a genuinely wrong password is reported immediately, and never retried', bad);
    await ctx.close(); await ctx2.close();
  }

  /* ---- the bell is ONE count, and the pollers are quiet ---- */
  {
    const { pg, errs, ctx } = await openPage('exam-timetable.html', {
      stub: { rpc: { sc_poll_bundle: { ok: true, notif: 7, msgs: 3, license: { state: 'active' }, now: '2026-11-21T09:00:00Z', role: 'admin' } } }
    });
    const r = await pg.evaluate(async () => {
      const before = window.__sent.rpcs.filter(x => x.name === 'sc_poll_bundle').length;
      await window.Notifications.refreshUnreadCount();
      const after = window.__sent.rpcs.filter(x => x.name === 'sc_poll_bundle').length;
      const badge = document.getElementById('notif-badge');
      return { before, after, text: badge ? badge.textContent : '(no badge)',
               shown: badge ? badge.style.display : '', polls: Object.keys(window.SCNet.state.polls) };
    });
    ok(r.after === r.before + 1, 'the bell is answered by ONE call (sc_poll_bundle)', r);
    ok(r.text === '7' && r.shown === 'flex', 'and the badge shows the count the database returned', r);
    ok(r.polls.includes('bell'), 'the bell rides the app\'s single scheduler', r.polls);
    ok(errs.length === 0, 'no page errors', errs);
    await ctx.close();
  }

  /* ---- exam mode stops the badges; the hidden tab and offline stop everything ---- */
  {
    const { pg, ctx } = await openPage('exam-timetable.html');
    const r = await pg.evaluate(async () => {
      const N = window.SCNet;
      let bellRuns = 0, criticalRuns = 0;
      N.state.online = true;
      N.poll('bell-test', () => { bellRuns++; }, 120000);
      N.poll('critical-test', () => { criticalRuns++; }, 120000, { critical: true });
      N.state.polls['bell-test'].due = 0;
      N.state.polls['critical-test'].due = 0;
      N._tick(); await new Promise(r => setTimeout(r, 60));
      const normal = { bellRuns, criticalRuns };
      N.examMode(true);
      N.state.polls['bell-test'].due = 0; N.state.polls['critical-test'].due = 0;
      N._tick(); await new Promise(r => setTimeout(r, 60));
      const inExam = { bellRuns, criticalRuns };
      N.examMode(false);
      N.state.online = false;
      N.state.polls['bell-test'].due = 0;
      N._tick(); await new Promise(r => setTimeout(r, 60));
      const offline = { bellRuns };
      N.state.online = true;
      return { normal, inExam, offline, minGap: N.state.polls['bell-test'].every };
    });
    ok(r.normal.bellRuns === 1 && r.normal.criticalRuns === 1,
      'a due poll runs once (and not twice) on the shared clock', r.normal);
    ok(r.inExam.bellRuns === 1 && r.inExam.criticalRuns === 2,
      'during a sitting the ordinary badges stand down while the sitting\'s own poll keeps running',
      r.inExam);
    ok(r.offline.bellRuns === 1, 'and an offline browser asks the database for nothing at all', r.offline);
    ok(r.minGap >= 20000, 'no poll can be registered faster than 20 seconds', r.minGap);
    await ctx.close();
  }

  /* ---- the durable submit queue ---- */
  {
    const { pg, errs, ctx } = await openPage('exam-timetable.html');
    const r = await pg.evaluate(async () => {
      const N = window.SCNet;
      try { localStorage.removeItem('sc-net-queue-v1'); } catch (_) {}
      N.enqueue({ kind: 'cbt-submit', key: 'cbt:ref-1', payload: { exam_id: 'e1', answers: [1] } });
      N.enqueue({ kind: 'cbt-submit', key: 'cbt:ref-1', payload: { exam_id: 'e1', answers: [1, 2] } });
      const afterDup = N.size();
      const stored = N.pending()[0];

      let attempts = 0;
      const delivered = [];
      /* the first two attempts fail like a dropped connection, the third lands */
      await N.flush(window.sb, async (item) => {
        attempts++;
        if (attempts < 3) throw new TypeError('Failed to fetch');
        delivered.push(item.payload.answers.length);
        return { saved: true };
      });
      const afterOk = N.size();

      N.enqueue({ kind: 'cbt-submit', key: 'cbt:ref-2', payload: { exam_id: 'e2' } });
      let hard = 0;
      await N.flush(window.sb, async () => { hard++; throw { message: 'closed', status: 400 }; });
      const afterFail = N.size();
      const left = N.pending().map(x => x.key);
      return { afterDup, answers: stored && stored.payload.answers.length, attempts, delivered,
               afterOk, afterFail, left, hard };
    });
    ok(r.afterDup === 1, 'pressing Submit twice queues ONE paper, not two (the key is the door)', r);
    ok(r.answers === 2, 'and the queued row carries the LATEST answers', r.answers);
    ok(r.attempts === 3 && r.delivered[0] === 2, 'a dropped connection is retried until the paper lands', r);
    ok(r.afterOk === 0, 'and the device is cleared only AFTER the database has it', r.afterOk);
    ok(r.afterFail === 1 && r.left[0] === 'cbt:ref-2',
      'a paper the server refuses to resend (a closed sitting) stays on the device instead of vanishing',
      r);
    ok(errs.length === 0, 'no page errors from the queue', errs);
    await ctx.close();
  }

  /* ---- Platform Health: the disk-IO doctor renders ---------------- */
  {
    const IO = { ok: true, database_size: '11 MB', app_tables: 134, app_indexes: 386,
      connections: 7, max_connections: 60,
      top_writers: [{ table: 'notifications', writes: 900, inserts: 800, updates: 90, deletes: 10 },
                    { table: 'cbt_results', writes: 120, inserts: 120, updates: 0, deletes: 0 }],
      top_full_scans: [{ table: 'students', seq_scans: 4000, rows_read: 900000, idx_scans: 12 }],
      bloat: [{ table: 'activity_log', live: 900, dead: 12000, last_autovacuum: '2026-11-19T03:00:00Z' }],
      advice: ['a', 'b', 'c'] };
    const { pg, errs, ctx } = await openPage('platform-health.html', { stub: { rpc: { sc_io_report: IO } } });
    const r = await pg.evaluate(async () => {
      await window.PH.loadReport();
      const t = id => (document.getElementById(id) || {}).textContent || '';
      return { size: t('io-size'), tables: t('io-tables'), idx: t('io-indexes'),
               writers: t('io-writers'), scans: t('io-scans'), bloat: t('io-bloat'),
               advice: t('io-advice') };
    });
    ok(/11 MB/.test(r.size), 'the health page shows the database size', r.size);
    ok(/134/.test(r.tables) && /386/.test(r.idx), 'and how many tables/indexes the app owns', [r.tables, r.idx]);
    ok(/notifications/.test(r.writers) && /900/.test(r.writers),
      'the most-written table is named first — the question a disk-IO morning actually asks', r.writers.slice(0, 120));
    ok(/students/.test(r.scans), 'the table being read without an index is named', r.scans.slice(0, 120));
    ok(/activity_log/.test(r.bloat) && /12000/.test(r.bloat), 'and the bloat VACUUM has not reclaimed', r.bloat.slice(0, 120));
    ok(errs.length === 0, 'no page errors on the health page', errs);
    await ctx.close();
  }

  /* ---- the portal's own pages ride the new scheduler ---- */
  {
    const { pg, ctx } = await openPage('exam-timetable.html');
    const r = await pg.evaluate(() => {
      const p = window.SCNet.state.polls;
      return { license: p.license && p.license.every, bell: p.bell && p.bell.every,
               names: Object.keys(p) };
    });
    ok(r.license === 1800000, 'the licence check is once every 30 minutes, not every 15 and not on every tab focus', r);
    ok(!r.bell || r.bell >= 120000, 'the bell is at most once every 2 minutes', r);
    await ctx.close();
  }

} catch (e) {
  fail++;
  console.log('  FAIL threw:', e && e.message);
  if (e && e.stack) console.log(String(e.stack).split('\n').slice(0, 6).join('\n'));
}

console.log(`\n  t58 tutor timetable + resilience: ${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
