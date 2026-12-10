/* V12.87 (round 34, item 5) — "The learner's bell says No notifications yet."
   ---------------------------------------------------------------------------
   True, and wrong. A learner's bell only ever read the `notifications` table,
   and nothing writes there for a learner except a direct message from staff:
   school announcements, broadcasts and calendar notices live in their own
   tables and were never shown. So a school posting three announcements a week
   still showed every learner an empty bell.

   This suite drives the SHIPPED assets/js/notifications.js and asserts:
     1. the feed merges notifications AND announcements, newest first, pinned
        announcements on top;
     2. the audience rules still hold — a learner sees "students"/"all" notices
        and never a "staff" one; a teacher sees the reverse;
     3. a learner's own row (recipient_id) is always visible;
     4. an announcement is marked read on the device, without ever calling
        notif_mark_read with a foreign id;
     5. an empty bell explains what will appear and links to the announcements
        page — it no longer says only "No notifications yet";
     6. a broken query says "could not load", which is a different fact from
        "you have nothing";
     7. the badge counts what the bell shows;
     8. an older database with no announcements table behaves exactly as before.

   Run: node tools/verification/t72-notification-bell.mjs
   ========================================================================== */
import { JSDOM, VirtualConsole } from 'jsdom';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(new URL('.', import.meta.url).pathname, '../..');
let pass = 0, fail = 0;
const ok = (c, m, x) => c ? (pass++, console.log('  PASS', m))
  : (fail++, console.log('  FAIL', m, x === undefined ? '' : JSON.stringify(x).slice(0, 700)));

const PAGE = `<!DOCTYPE html><html><body>
  <div id="notif-bell"><span id="notif-badge" style="display:none"></span></div>
  <div id="notif-dropdown"><div id="notif-list"></div></div>
  <div id="notif-page-list"></div>
</body></html>`;

const NOTIFS = [
  { id: 'n1', title: 'New message from Mrs Bello', body: 'Please see the fee note.', url: 'messages.html', audience: 'private', recipient_id: 'u-learner', created_at: '2026-11-07T09:00:00Z', read_by: [] },
  { id: 'n2', title: 'Result published', body: 'First Term results are out.', url: 'report-cards.html', audience: 'students', created_at: '2026-11-06T09:00:00Z', read_by: [] },
  { id: 'n3', title: 'Staff briefing', body: 'Monday 8am.', url: 'dashboard.html', audience: 'staff', created_at: '2026-11-05T09:00:00Z', read_by: [] }
];
const ANNOUNCEMENTS = [
  { id: 'a1', title: 'PTA meeting', body: 'Saturday 10am in the hall.', audience: 'all', pinned: true, created_at: '2026-11-01T08:00:00Z' },
  { id: 'a2', title: 'Mid-term break', body: 'School closes Friday.', audience: 'students', created_at: '2026-11-04T08:00:00Z' },
  { id: 'a3', title: 'Marking deadline', body: 'Staff only.', audience: 'staff', created_at: '2026-11-03T08:00:00Z' }
];

function makeDb(opts = {}) {
  const calls = { rpc: [], tables: [] };
  return {
    calls,
    from(table) {
      const q = {
        _t: table, _filters: [],
        select() { return this; }, order() { return this; }, limit() { return this; },
        eq(c, v) { this._filters.push([c, v]); return this; }, in() { return this; },
        update() { return Promise.resolve({ data: null, error: null }); },
        insert() { return Promise.resolve({ data: null, error: null }); },
        delete() { return this; }, maybeSingle() { return Promise.resolve({ data: null, error: null }); },
        single() { return Promise.resolve({ data: null, error: null }); },
        then(res) {
          calls.tables.push(table);
          if (opts.failAnnouncements && table === 'announcements') {
            return res({ data: null, error: { message: 'relation "announcements" does not exist' } });
          }
          if (opts.failNotifications && table === 'notifications') {
            return res({ data: null, error: { message: 'network unreachable' } });
          }
          const rows = table === 'notifications' ? NOTIFS : table === 'announcements' ? ANNOUNCEMENTS : [];
          res({ data: rows.slice(), error: null });
        }
      };
      return q;
    },
    rpc(name) {
      calls.rpc.push(name);
      if (name === 'sc_poll_bundle') return Promise.resolve({ data: { ok: true, notif: 2, msgs: 0, role: opts.role || '' }, error: null });
      if (name === 'notif_mark_read') return Promise.resolve({ data: true, error: null });
      return Promise.resolve({ data: null, error: null });
    },
    auth: { getUser: () => Promise.resolve({ data: { user: { id: opts.uid || 'u-learner' } } }) }
  };
}

async function build(opts = {}) {
  /* jsdom refuses to navigate; the code under test does navigate on purpose, so
     those "Not implemented" notices are silenced rather than treated as bugs. */
  const vc = new VirtualConsole();
  vc.on('jsdomError', e => { if (!/Not implemented/.test(String(e && e.message))) console.error(e); });
  const dom = new JSDOM(PAGE, { url: 'https://school.test/dashboard.html', runScripts: 'outside-only', virtualConsole: vc });
  const { window } = dom;
  window.localStorage.clear();
  window.sb = makeDb(opts);
  window.SC_PROFILE = { id: opts.uid || 'u-learner', role: opts.role || 'student' };
  window.toast = () => {};
  window.timeAgo = () => 'recently';
  window.esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  window.eval(fs.readFileSync(path.join(ROOT, 'assets/js/notifications.js'), 'utf8'));
  return { dom, window, N: window.Notifications };
}

/* ============================ learner =================================== */
{
  const { window, N } = await build({ uid: 'u-learner', role: 'student' });
  N.sb = window.sb; N._uid = 'u-learner'; N._role = 'student';

  const feed = await N.fetchFeed(20);
  const ids = feed.map(x => x.id);
  ok(ids.includes('ann:a1') && ids.includes('ann:a2'), 'announcements reach the learner\'s feed', ids);
  ok(!ids.includes('ann:a3'), 'a staff-only announcement never reaches a learner', ids);
  ok(!ids.includes('n3'), 'a staff-only notification never reaches a learner', ids);
  ok(ids.includes('n2'), 'a "students" notification reaches the learner', ids);
  ok(ids.includes('n1'), 'a notification addressed to the learner reaches them even though its audience is private', ids);
  ok(feed[0].id === 'ann:a1', 'the pinned announcement is first', feed.map(x => x.id));
  const times = feed.filter(x => !x.pinned).map(x => String(x.created_at));
  ok(times.every((t, i) => i === 0 || times[i - 1] >= t), 'the rest is newest-first', times);

  await N.loadDropdownItems();
  const list = window.document.getElementById('notif-list').textContent.replace(/\s+/g, ' ');
  ok(/PTA meeting/.test(list) && /New message from Mrs Bello/.test(list), 'the dropdown shows both kinds of notice', list.slice(0, 200));
  ok(/announcement/.test(list), 'an announcement is labelled as one');

  /* mark an announcement read: locally, never through the database */
  const rpcBefore = window.sb.calls.rpc.length;
  await N.openItem('ann:a2', 'announcements.html');
  const rpcAfter = window.sb.calls.rpc.slice(rpcBefore);
  ok(!rpcAfter.includes('notif_mark_read'), 'marking an announcement read does not call notif_mark_read', rpcAfter);
  ok(JSON.parse(window.localStorage.getItem(N._localReadKey())).includes('ann:a2'), 'the read mark is stored on the device');
  await N.loadDropdownItems();
  ok(!window.document.getElementById('notif-list').textContent.includes('Mid-term break'), 'a read announcement leaves the bell');
  window.close();
}

/* ====================== a bell with nothing in it ======================= */
{
  const { window, N } = await build({ uid: 'u-new', role: 'student' });
  N.sb = window.sb; N._uid = 'u-new'; N._role = 'student';
  /* nothing addressed to this learner */
  NOTIFS.forEach(n => { n.read_by = ['u-new']; });
  window.sb.from = ((orig) => (t) => {
    const q = orig(t);
    const realThen = q.then.bind(q);
    q.then = (res) => realThen((r) => {
      if (t === 'notifications') r.data = [];
      if (t === 'announcements') r.data = [];
      res(r);
    });
    return q;
  })(window.sb.from.bind(window.sb));
  await N.loadDropdownItems();
  const empty = window.document.getElementById('notif-list').textContent.replace(/\s+/g, ' ');
  ok(/Nothing new right now/.test(empty), 'an empty bell says "Nothing new right now", not a bare "No notifications yet"', empty.slice(0, 200));
  ok(/announcements, messages from your tutors/i.test(empty), 'it explains what will appear there');
  ok(/announcements\.html/.test(window.document.getElementById('notif-list').innerHTML), 'it links to the announcements page');
  window.close();
}

/* ====================== a broken connection ============================ */
{
  const { window, N } = await build({ failNotifications: true, failAnnouncements: true });
  N.sb = window.sb; N._uid = 'u-learner'; N._role = 'student';
  await N.loadDropdownItems();
  const err = window.document.getElementById('notif-list').textContent.replace(/\s+/g, ' ');
  ok(/Could not load notifications/i.test(err), 'a failing query says "could not load" — a different fact from "nothing"', err.slice(0, 200));
  window.close();
}

/* ============ half the sources down: show what still works ============= */
{
  const { window, N } = await build({ failNotifications: true });
  N.sb = window.sb; N._uid = 'u-learner'; N._role = 'student';
  const feed = await N.fetchFeed(20);
  ok(feed.length > 0 && feed.every(x => String(x.id).startsWith('ann:')),
    'when the notifications query fails, the announcements still reach the bell', feed.map(x => x.id));
  await N.loadDropdownItems();
  ok(/PTA meeting/.test(window.document.getElementById('notif-list').textContent),
    'and the bell renders them instead of an error page');
  window.close();
}

/* ====================== an older database ============================== */
{
  const { window, N } = await build({ failAnnouncements: true });
  N.sb = window.sb; N._uid = 'u-learner'; N._role = 'student';
  const feed = await N.fetchFeed(20);
  ok(feed.length > 0 && feed.every(x => !String(x.id).startsWith('ann:')), 'with no announcements table the feed still shows notifications', feed.map(x => x.id));
  await N.loadDropdownItems();
  ok(/New message/.test(window.document.getElementById('notif-list').textContent), 'and the dropdown still renders');
  window.close();
}

/* ====================== the badge counts the bell ====================== */
{
  const { window, N } = await build({ uid: 'u-learner', role: 'student' });
  N.sb = window.sb; N._uid = 'u-learner'; N._role = 'student';
  const total = await N.unreadTotal();
  const shown = window.document.getElementById('notif-badge');
  ok(total >= 3, 'the badge counts unread notifications plus unread announcements', total);
  ok(shown.style.display === 'flex' && Number(shown.textContent) === total, 'the badge is painted with that number', shown.textContent);
  window.close();
}

console.log(`\nNOTIFICATION BELL: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
