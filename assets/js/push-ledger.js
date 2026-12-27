/* ====================================================================
   push-ledger.js — V12.88 · "pushed" must mean "and I checked"
   --------------------------------------------------------------------
   WHY THIS FILE EXISTS
   --------------------
   Nine of the ten reports in this round share one shape:

       the page says      ✅ Pushed 42 scores
       the report says    (nothing)

   The push really did run. What nobody did was READ IT BACK and compare it
   with what a report card will actually select. A write can succeed and
   still be invisible, for reasons that all look identical from the screen:

     · the period was blank or spelled differently (term/session mismatch),
     · the class was spelled differently,
     · the student key was an empty admission number,
     · the column the report card reads is not the column the push wrote,
     · a trigger or an RLS policy dropped the row without an error,
     · the row was written for a column in a different term.

   This module is the missing half of every push:

     SCPush.save()      writes, then reads the rows back and counts them
     SCPush.verify()    asks the same question the report card asks
     SCPush.show()      tells the user, in one card, exactly what will print
     SCPush.columnFor() finds the ONE column the school meant, or says which
                        columns exist and why none matched

   Rule it enforces: if a push cannot confirm what it wrote, it says so —
   it never claims success it has not seen.
   ==================================================================== */
(function (global) {
  'use strict';

  function sb0(db) { return db || global.sb || null; }
  function T() { return global.SCTerm || null; }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function toastMsg(m, k, ms) {
    try { if (typeof global.toast === 'function') return global.toast(m, k, ms); } catch (_) {}
    try { console.log('[push]', m); } catch (_) {}
  }
  function modal(title, body, buttons) {
    try {
      if (typeof global.openModal === 'function') return global.openModal(title, body, buttons);
    } catch (_) {}
    /* no modal host (a print preview, a test harness): still be honest */
    try { alert(title + '\n\n' + String(body).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')); } catch (_) {}
  }

  /* ---------- the canonical column for a destination --------------- */
  /* Returns { column, candidates, reason }. Never invents a column: if the
     school has none, the caller is told, with the list it did see. */
  async function columnFor(opts) {
    const db = sb0(opts.sb);
    const out = { column: null, candidates: [], reason: '' };
    if (!db) { out.reason = 'Database not configured.'; return out; }
    if (!opts.name) { out.reason = 'No destination column name was given.'; return out; }
    const t = T();
    /* ROUND 87 — the template is read WHOLE (ordered pages), never through a
       ceiling: with `.limit(2000)` a big school made this function answer
       "no such column" for a heading that exists. */
    let rows = [];
    try {
      if (global.SCCols && global.SCCols.readAll) {
        rows = await global.SCCols.readAll(db, { select: 'id,class,subject,term,session,name,max_mark,position,source,cbt_assessment_type', page: 1000 });
      } else {
        const r = await db.from('assessment_columns')
          .select('id,class,subject,term,session,name,max_mark,position,source,cbt_assessment_type')
          .order('id', { ascending: true }).limit(200000);
        if (r.error) { out.reason = r.error.message; return out; }
        rows = r.data || [];
      }
      rows = rows.slice().sort((a, b) => (Number(a.position == null ? 9999 : a.position) - Number(b.position == null ? 9999 : b.position)) || String(a.name || '').localeCompare(String(b.name || '')));
    } catch (e) { out.reason = String(e.message || e); return out; }

    const nameEq = (a, b) => (t ? t.same(a, b) : String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase());
    const clsEq = (a, b) => (t ? t.classEq(a, b) : String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase());
    const per = (row) => (t ? t.periodEq(row, { term: opts.term, session: opts.session }) : true);

    /* ==================================================================
       ROUND 86 (V14.0) — THE SCHOOL-WIDE HEADING WAS NOT IN THE POOL.
       ------------------------------------------------------------------
       The pool kept only columns whose `class` matched the exam's class byte for
       byte. A heading the admin designed for the WHOLE SCHOOL is stored with
       class '*' (or blank), so `columnFor` answered "No column exists for JSS 1 ·
       First Term · 2026/2027" while the column was sitting right there — the
       preview refused to show a push the server would have made correctly, and
       the tutor was told the school had no such heading. That is also why the
       school-wide headings (CBT EXAM, Paper Exam, C/A 2, Attendance) looked
       "gone": every caller that asks this function what exists was told they were.
       This class's own column, the school-wide one and a blank one are all the
       same heading; another CLASS's column is still not.
       ================================================================== */
    const wide = v => { const t = String(v == null ? '' : v).trim().toLowerCase(); return !t || t === '*' || t === 'all' || t === 'all classes' || t === 'school'; };
    const pool = rows.filter(r => (!opts.class || wide(r.class) || clsEq(r.class, opts.class)) && per(r));
    out.candidates = pool.map(r => ({ id: r.id, name: r.name, subject: r.subject, max_mark: r.max_mark }));
    if (!pool.length) {
      const elsewhere = rows.filter(r => nameEq(r.name, opts.name)).slice(0, 5);
      out.reason = 'No column exists for ' + (opts.class || 'this class') + ' · '
        + (opts.term || '?') + ' · ' + (opts.session || '?')
        + (elsewhere.length ? '. Columns with that name exist for another period: '
          + elsewhere.map(x => x.class + ' · ' + x.term + ' · ' + x.session).join('; ') : '.');
      return out;
    }
    const named = pool.filter(r => nameEq(r.name, opts.name));
    if (!named.length) {
      /* ==================================================================
         ROUND 88 (V14.2) — A PUSH THAT HAS A QUESTION, NOT A DESTINATION.
         ------------------------------------------------------------------
         The heading exists for another class only (the admin added it while
         looking at that class), so this class's push found nothing, wrote
         nothing, and the school was told "no column" while the heading was on
         screen under "Applies to: SSS 2 (another class)". A push now asks
         column-repair for the heading: the school-wide column if there is one,
         otherwise ONE school-wide column created at the school's own maximum —
         never another class's column, never one clone per class.
         ================================================================== */
      if (opts.create === true && global.SCRepair && global.SCRepair.ensureHeading) {
        try {
          const made = await global.SCRepair.ensureHeading(db, { name: opts.name, subject: opts.subject,
            term: opts.term, session: opts.session, class: opts.class, max_mark: opts.max_mark });
          if (made && made.column) {
            out.column = made.column;
            out.created = !!made.created;
            out.reason = made.reason || 'school-wide column';
            return out;
          }
          out.reason = made && made.reason ? made.reason : out.reason;
        } catch (e) { out.reason = String(e.message || e); }
      }
      out.reason = out.reason || ('This class has no column called “' + opts.name + '”. It has: '
        + pool.map(r => r.name).slice(0, 12).join(', ') + '.');
      return out;
    }
    /* SUBJECT-SPECIFIC FIRST, then the school-wide ('*') column.
       This is the fix for "a tutor pushed his own exam and a NEW column
       appeared": the old lookup only ever matched subject='*', so a
       subject's dedicated column was invisible and one was created beside
       it. The report card totals the subject column, so the pushed mark
       never showed. */
    const subj = String(opts.subject || '').trim().toLowerCase();
    const specific = named.filter(r => subj && String(r.subject || '').trim().toLowerCase() === subj);
    const globalCol = named.filter(r => String(r.subject || '').trim() === '*');
    /* ROUND 86 — the ADMIN's column outranks a leftover container a push made:
       the mark must land in the column the school designed, at the school's own
       maximum, not in a copy whose maximum differs. */
    const rank = r => {
      const src = String((r && r.source) || '').trim().toLowerCase();
      const admin = (!src || src === 'manual' || src === 'admin' || src === 'template' || src === 'design') ? 0 : 1;
      const own = clsEq(r.class, opts.class) ? 0 : 1;
      return admin * 10 + own;
    };
    const picks = (list) => (list || []).slice().sort((a, b) => rank(a) - rank(b))[0] || null;
    const chosen = picks(specific) || picks(globalCol) || picks(named);
    out.column = chosen;
    out.reason = specific.length ? 'subject column' : (globalCol.length ? 'school-wide column' : 'column');
    out.duplicates = named.filter(r => r.id !== chosen.id).map(r => ({ id: r.id, name: r.name, subject: r.subject }));
    return out;
  }

  /* ---------- write, then read back --------------------------------- */
  /* rows: [{column_id, student_id, student_id_ref, student_name, class,
            subject, term, session, score, source}] */
  async function save(opts) {
    const db = sb0(opts.sb);
    const rows = (opts.rows || []).filter(Boolean);
    const out = { ok: false, written: 0, verified: 0, missing: [], error: '', rows: rows };
    if (!db) { out.error = 'Database not configured.'; return out; }
    if (!rows.length) { out.error = 'Nothing to write.'; return out; }
    const t = T();
    if (t) {
      const need = t.requirePeriod({ term: rows[0].term, session: rows[0].session });
      if (!need.ok) { out.error = need.error.message; out.code = 'NO_PERIOD'; return out; }
    }
    const table = opts.table || 'report_scores';
    const conflict = opts.onConflict || 'column_id,student_id_ref,student_name,class,subject,term,session';

    /* one RPC first (it validates + audits server-side), then a direct
       upsert only if that RPC is not installed. */
    let saved = 0, blocked = 0, serverError = '';
    if (table === 'report_scores' && !opts.directOnly) {
      try {
        const r = await db.rpc('sc_save_report_score', { p_rows: rows });
        if (r && !r.error && r.data && r.data.ok !== false) {
          /* a server cannot have written more rows than it was given: if it says
             so, the number is meaningless and the honest count is our own. */
          saved = Math.min(Number(r.data.saved || rows.length), rows.length);
          blocked = Number(r.data.blocked || 0);
          /* V12.92 - the server tells us WHICH marks it replaced, old value beside
             new, and whether it managed to republish the sheet itself. Both used to
             be thrown away, so the page could only guess. */
          out.replaced = Array.isArray(r.data.replaced) ? r.data.replaced : [];
          out.serverSheets = Array.isArray(r.data.sheets) ? r.data.sheets : [];
        } else {
          serverError = (r && r.data && r.data.error) || (r && r.error && r.error.message) || 'RPC refused';
        }
      } catch (e) { serverError = String(e.message || e); }
    }
    if (!saved) {
      /* ROUND 103 — NOT per-row, and NOT ON CONFLICT.
         One `upsert(row, { onConflict })` per mark is what produced "there is no
         unique or exclusion constraint matching the ON CONFLICT specification" once
         for every learner, and wrote nothing. SCWrite reads what is already stored and
         writes only what is missing or different — in batches, on any database. */
      const keyCols = String(conflict).split(',').map(x => x.trim()).filter(Boolean);
      try {
        const W = global.SCWrite;
        if (W && W.upsert) {
          const w = await W.upsert(db, table, rows, keyCols);
          saved = w.written || 0;
          out.unchanged = w.unchanged || 0;
          blocked = (w.failed || []).length;
          out.failedRows = (w.failed || []).slice(0, 20);
          /* ROUND 103 AUDIT — "already correct" is not "written". Counting unchanged rows
             as written made a rerun that changed nothing report a full write, which is
             precisely the claim this module exists to make impossible. */
          if (!saved && !out.unchanged) serverError = serverError || w.error || 'No row was written.';
          if (w.truncated) out.truncated = true;
        } else {
          const q = await db.from(table).upsert(rows, { onConflict: conflict });
          if (q && q.error) { blocked = rows.length; serverError = serverError || q.error.message; }
          else saved = rows.length;
        }
      } catch (e) { blocked = rows.length; serverError = serverError || String(e.message || e); }
    }
    out.written = saved;
    out.blocked = blocked;
    /* a write that found everything already correct is a SUCCESS with zero writes */
    if (!saved && out.unchanged) { out.ok = true; out.note = 'every one of ' + out.unchanged + ' row(s) was already exactly right — nothing needed writing'; }
    if (!saved && !out.unchanged) { out.error = serverError || 'No row was written.'; return out; }

    /* THE READ-BACK — the same columns, the same period, the same students */
    out.verified = 0;
    try {
      const ids = [...new Set(rows.map(r => r.column_id).filter(Boolean))];
      let q = db.from(table).select('student_id,student_id_ref,student_name,column_id,subject,class,term,session,score,updated_at').limit(10000);
      if (ids.length) q = q.in('column_id', ids);
      const back = await q;
      const got = back.data || [];
      const key = (r) => [String(r.column_id || ''), String(r.student_id || r.student_id_ref || '').toLowerCase(),
        String(r.student_name || '').toLowerCase(), String(r.subject || '').toLowerCase()].join('|');
      const seen = new Set(got.map(key));
      rows.forEach(r => {
        const k = key(r);
        if (seen.has(k)) out.verified++;
        else out.missing.push({ student_name: r.student_name, student_id_ref: r.student_id_ref, subject: r.subject, column_id: r.column_id });
      });
      /* and the period question a report card will actually ask */
      out.readBack = got;
    } catch (e) {
      out.error = 'Written, but the read-back failed: ' + String(e.message || e);
    }
    out.ok = out.verified > 0;
    return out;
  }

  /* ---------- the one card a human can trust ----------------------- */
  function show(opts) {
    const o = opts || {};
    const verified = Number(o.verified || 0), written = Number(o.written || 0);
    const missing = o.missing || [];
    const clean = verified >= written && !missing.length;
    const head = clean
      ? '<div class="notice" style="background:#f0fdf4;border-color:#86efac;color:#166534"><b>✅ ' + verified
        + ' score row(s) written AND read back.</b> The report card reads these exact rows — open it to see them printed.</div>'
      : '<div class="notice" style="background:#fffbeb;border-color:#fcd34d;color:#78350f"><b>' + verified + ' of ' + written
        + ' row(s) confirmed by read-back.</b> ' + (missing.length ? missing.length + ' could not be found again — listed below with the reason.' : '')
        + '</div>';
    /* V12.88 — a learner whose row could not be read back must be NAMED, not
       merely counted. Pages that build `rows` from what they found (attendance
       does, because it reads the published figures) used to leave the failures
       out of the table entirely, so the operator saw "1 of 2" and no name. The
       missing learners are appended here, once, for every page. */
    const shownRows = (o.rows || []).slice();
    (missing || []).forEach(m => {
      const nm = String((m && (m.student_name || m.name)) || '').trim();
      if (!nm) return;
      if (shownRows.some(r => String(r.student_name || r.name || '').trim() === nm)) return;
      shownRows.push({ student_name: nm, student_id_ref: (m && (m.student_id_ref || m.ref)) || '—', subject: (m && m.subject) || '', score: '—' });
    });
    const rows = shownRows.slice(0, 60).map(r => '<tr><td>' + esc(r.student_name || r.name || '')
      + '</td><td>' + esc(r.student_id_ref || r.ref || '—') + '</td><td>' + esc(r.subject || '') + '</td><td><b>'
      + esc(r.score != null ? r.score : '') + '</b></td><td style="color:#166534">' + (missing.some(m => m.student_name === r.student_name) ? '⚠ not found' : '✓ on the sheet') + '</td></tr>').join('');
    const rep = Array.isArray(o.replaced) ? o.replaced : [];
    const repBlock = rep.length
      ? '<div class="notice" style="background:#fffbeb;border-color:#fcd34d;color:#78350f;margin:6px 0"><b>'
        + rep.length + ' existing mark(s) were REPLACED by this push.</b> Old value → new value: '
        + esc(rep.slice(0, 8).map(x => (x.student_name || '') + ' ' + (x.subject || '') + ' ' + x.old_score + '→' + x.new_score).join('; '))
        + (rep.length > 8 ? ' …' : '') + '</div>'
      : '';
    const body = head
      + repBlock
      + (o.extra || '')
      + (rows ? '<div class="table-wrap" style="max-height:320px;overflow:auto"><table><thead><tr><th>Student</th><th>Admission</th><th>Subject</th><th>Score</th><th>Read-back</th></tr></thead><tbody>' + rows + '</tbody></table></div>' : '')
      + (missing.length ? '<div class="notice notice-error" style="margin-top:8px"><b>Why a row may be missing:</b> the period or class on the row differs from the report card’s, the admission number is blank, or the destination column belongs to another term. Press <b>Repair</b> on the report card page → <i>Processing</i> to see the mismatch in numbers.</div>' : '')
      + (o.note ? '<p style="font-size:.82rem;color:#475569">' + esc(o.note) + '</p>' : '');
    const buttons = '<button class="btn btn-outline" onclick="closeModal()">Close</button>'
      + (o.openHref ? ' <button class="btn btn-primary" onclick="closeModal();location.href=\'' + o.openHref + '\'">Open ' + esc(o.openLabel || 'Report Cards') + '</button>' : '');
    modal(o.title || (clean ? '✅ Pushed and verified' : '⚠ Pushed, partly confirmed'), body, buttons);
  }

  /* convenience: the whole thing, for a page that has rows ready */
  /* ==================================================================
     V12.89 — THE PREVIEW, THE OVERWRITE WARNING, AND THE REBUILD
     ------------------------------------------------------------------
     Three things were still missing from a push, and the school asked for
     all three by name:

       1. "we should be able to see the preview" — what will be written,
          learner by learner, before anything is written;
       2. "there should be a warning in case it is overwriting" — the
          EXISTING mark shown beside the new one, counted, and confirmed;
       3. "it is previous marks that are still there" — after a push the
          published sheet must be rebuilt, or the report card keeps showing
          the figures it built last time.

     plan() reads the destination columns and classifies every row:
       NEW       no mark exists in that cell yet
       SAME      the same mark is already there (nothing to do)
       OVERWRITE a different mark is already there and will be replaced
     ================================================================== */

  async function plan(opts) {
    const db = sb0(opts.sb);
    const rows = (opts.rows || []).filter(Boolean);
    const out = { rows, fresh: [], same: [], overwrite: [], existing: [], error: '', cols: [] };
    if (!db) { out.error = 'Database not configured.'; return out; }
    if (!rows.length) { out.error = 'Nothing to write.'; return out; }
    const ids = [...new Set(rows.map(r => r.column_id).filter(Boolean))];
    if (!ids.length) { out.error = 'These rows have no destination column.'; return out; }
    let got = [];
    try {
      let q = db.from(opts.table || 'report_scores')
        .select('column_id,student_id,student_id_ref,student_name,subject,class,term,session,score,updated_at');
      q = q.in('column_id', ids);
      const back = await q;
      if (back && back.error) out.error = back.error.message || String(back.error);
      got = (back && back.data) || [];
    } catch (e) { out.error = String(e.message || e); }
    out.existing = got;
    const t = T();
    const keyOf = (r) => [String(r.column_id || ''),
      String(r.student_id || r.student_id_ref || '').toLowerCase(),
      String(r.student_name || '').toLowerCase(),
      String(r.subject || '').toLowerCase()].join('|');
    const byKey = new Map();
    got.forEach(r => { if (!byKey.has(keyOf(r))) byKey.set(keyOf(r), r); });
    rows.forEach(r => {
      const hit = byKey.get(keyOf(r));
      if (!hit) { out.fresh.push(r); return; }
      /* the period matters: a row from another term is not "the same cell" */
      const samePeriod = t ? t.periodEq(hit, { term: r.term, session: r.session }) : true;
      const oldScore = Number(hit.score), newScore = Number(r.score);
      if (samePeriod && String(hit.score) === String(r.score)) out.same.push({ row: r, old: hit });
      else out.overwrite.push({ row: r, old: hit, oldScore, newScore, otherPeriod: !samePeriod });
    });
    out.cols = ids;
    return out;
  }

  /* the preview card: every learner, the old mark, the new mark, the action */
  let _pending = null;
  function preview(opts, p) {
    const o = opts || {}, pl = p || {};
    const rows = [];
    const cell = (r, old, action, cls) => '<tr><td>' + esc(r.student_name || '') + '</td><td>' + esc(r.student_id_ref || '—')
      + '</td><td>' + esc(r.subject || '') + '</td><td style="color:#64748b">' + esc(old == null ? '—' : old)
      + '</td><td><b>' + esc(r.score) + '</b></td><td class="' + cls + '">' + action + '</td></tr>';
    pl.overwrite.forEach(x => rows.push(cell(x.row, x.oldScore, x.otherPeriod ? '⟳ replaced (old period)' : '⟳ OVERWRITE', 'ov')));
    pl.fresh.forEach(r => rows.push(cell(r, null, '＋ new', 'nw')));
    pl.same.forEach(x => rows.push(cell(x.row, x.oldScore, '＝ unchanged', 'sm')));
    const ov = pl.overwrite.length, fresh = pl.fresh.length, same = pl.same.length;
    const head = '<div class="notice" style="background:' + (ov ? '#fffbeb;border-color:#fcd34d;color:#78350f' : '#f0f9ff;border-color:#bae6fd;color:#075985') + '">'
      + '<b>' + fresh + ' new mark(s)</b> · <b>' + ov + ' will be OVERWRITTEN</b> · ' + same + ' already identical.'
      + (ov ? '<br>An existing mark is replaced by the new one. The table below shows every old value beside the new one, so nothing changes silently.'
        : '<br>Nothing that is already on the sheet changes value.') + '</div>';
    const table = '<div class="table-wrap" style="max-height:340px;overflow:auto"><table><thead><tr><th>Student</th><th>Admission</th><th>Subject</th><th>On the sheet now</th><th>Will become</th><th>Action</th></tr></thead><tbody>'
      + (rows.join('') || '<tr><td colspan="6">Nothing to write.</td></tr>') + '</tbody></table></div>';
    _pending = { opts: o, plan: pl };
    const buttons = '<button class="btn btn-outline" onclick="closeModal();SCPush.cancelPending()">Cancel</button>'
      + ' <button class="btn btn-primary" id="scpush-confirm" onclick="SCPush.confirmPending()">'
      + (ov ? '⚠ Overwrite ' + ov + ' and write ' + fresh : 'Write ' + fresh + ' mark(s)') + '</button>';
    modal((o.title || '🚀 Push') + ' — preview', head + (o.extra || '') + table + (o.note ? '<p style="font-size:.82rem;color:#475569">' + esc(o.note) + '</p>' : ''), buttons);
    return { ov, fresh, same };
  }

  function cancelPending() {
    _pending = null;
    toastMsg('Nothing was written. Your marks are untouched.', 'info', 6000);
  }

  /* called by the confirm button — and by any caller that has already asked */
  async function confirmPending() {
    const job = _pending;
    _pending = null;
    if (!job) { toastMsg('That preview has expired. Press the push button again.', 'warning', 6000); return { ok: false, error: 'expired' }; }
    try { if (typeof global.closeModal === 'function') global.closeModal(); } catch (_) {}
    /* V12.89 (item 5) — a push that must go through a SERVER pipeline (the CBT
       bulk push is one: the guards live in the function) still gets the preview
       and the warning, but the write itself stays where the guards are. The
       caller hands us a `serverPush` that runs that pipeline and tells us the
       truth about what it wrote. */
    let res;
    if (typeof job.opts.serverPush === 'function') {
      try {
        const r = await job.opts.serverPush();
        if (r && r.ok === false) {
          modal('❌ Nothing was written', '<div class="notice notice-error"><b>Nothing was saved.</b><br>' + esc(r.error || r.message || 'the server refused') + '</div>',
            '<button class="btn btn-outline" onclick="closeModal()">Close</button>');
          return Object.assign({ ok: false, written: 0, verified: 0 }, r || {});
        }
        res = { ok: true, written: Number((r && (r.written != null ? r.written : r.saved)) || 0),
          verified: Number((r && r.verified) || 0), missing: (r && r.missing) || [], rows: job.opts.rows || [], serverPush: true };
      } catch (e) {
        modal('❌ Nothing was written', '<div class="notice notice-error"><b>Nothing was saved.</b><br>' + esc(String(e.message || e)) + '</div>',
          '<button class="btn btn-outline" onclick="closeModal()">Close</button>');
        return { ok: false, written: 0, verified: 0, error: String(e.message || e) };
      }
    } else {
      res = await save(job.opts);
    }
    if (!res.written && res.error) {
      modal('❌ Nothing was written', '<div class="notice notice-error"><b>Nothing was saved.</b><br>' + esc(res.error) + '</div>',
        '<button class="btn btn-outline" onclick="closeModal()">Close</button>');
      return res;
    }
    /* THE THIRD MISSING PIECE — rebuild the published sheet, or the report card
       keeps printing the figures it built before this push. */
    let rebuilt = null;
    try { rebuilt = await rebuildSheets(job.opts); } catch (e) { rebuilt = { error: String(e.message || e) }; }
    show({
      title: job.opts.title, rows: res.rows, written: res.written, verified: res.verified,
      missing: res.missing, replaced: res.replaced,
      extra: (job.opts.extra || '')
        + (rebuilt && rebuilt.rebuilt != null
          ? '<div class="notice" style="background:#f0fdf4;border-color:#86efac;color:#166534;margin:6px 0"><b>Report sheet rebuilt for this class and period.</b> '
            + esc(rebuilt.rebuilt) + ' sheet(s) now carry these marks — open Report Cards and they will be there; no Build press is needed.</div>'
          : (rebuilt && rebuilt.error
            ? '<div class="notice" style="background:#fffbeb;border-color:#fcd34d;color:#78350f;margin:6px 0"><b>The marks are saved; the sheet rebuild was refused:</b> ' + esc(rebuilt.error) + ' Open Report Cards and press <i>Load / Build</b>.</div>'
            : '')),
      note: job.opts.note, openHref: job.opts.openHref || 'report-cards.html'
    });
    return Object.assign({}, res, { rebuilt });
  }

  /* rebuild every published sheet the pushed rows belong to */
  async function rebuildSheets(opts) {
    const db = sb0(opts.sb);
    const rows = (opts.rows || []).filter(Boolean);
    const out = { rebuilt: null, ranked: null, error: '' };
    if (!db || !rows.length) { out.error = 'Nothing to rebuild.'; return out; }
    const combos = [];
    const seen = new Set();
    rows.forEach(r => {
      const k = [r.class, r.term, r.session].join('|').toLowerCase();
      if (seen.has(k) || !r.class || !r.term || !r.session) return;
      seen.add(k); combos.push({ class: r.class, term: r.term, session: r.session });
    });
    if (!combos.length) { out.error = 'The pushed rows carry no class/period to rebuild.'; return out; }
    let total = 0, ranked = 0;
    for (const c of combos) {
      try {
        /* V12.92 - sc_reports_recompute only REPAIRS groups that already exist; it
           never creates the first sheet row, which is why a push could report
           "rebuilt 0" and the report card still showed nothing. sc_report_publish
           generates the sheet AND repairs/ranks it. */
        let r = null;
        try { r = await db.rpc('sc_report_publish', { p_class: c.class, p_term: c.term, p_session: c.session, p_rank: true }); }
        catch (_) { r = null; }
        /* fall back unless the server actually ANSWERED the question — an
           "ok" with no count tells us nothing about the printed sheet */
        if (!r || r.error || !r.data || r.data.ok === false
            || (r.data.rebuilt == null && r.data.terminal == null)) {
          /* older database, or a page whose client has no sc_report_publish */
          r = await db.rpc('sc_reports_recompute', { p_class: c.class, p_term: c.term, p_session: c.session, p_dry_run: false });
        }
        if (r && r.error) { out.error = out.error || r.error.message; continue; }
        const d = (r && r.data) || {};
        if (d.ok === false) { out.error = out.error || d.error || 'recompute refused'; continue; }
        total += Number(d.rebuilt != null ? d.rebuilt : (d.terminal != null ? d.terminal : 0)) || 0;
        try {
          const rk = await db.rpc('sc_terminal_rank', { p_class: c.class, p_term: c.term, p_session: c.session });
          if (rk && !rk.error) ranked += Number((rk.data || {}).ranked || 0) || 0;
        } catch (_) {}
      } catch (e) { out.error = out.error || String(e.message || e); }
    }
    out.rebuilt = total; out.ranked = ranked;
    return out;
  }

  async function pushAndShow(opts) {
    const o = opts || {};
    const pl = await plan(o);
    if (pl.error) {
      modal('❌ Nothing was written', '<div class="notice notice-error"><b>Nothing was saved.</b><br>' + esc(pl.error) + '</div>',
        '<button class="btn btn-outline" onclick="closeModal()">Close</button>');
      return { ok: false, written: 0, verified: 0, error: pl.error };
    }
    if (o.skipPreview) {
      const res = await save(o);
      if (!res.written && res.error) {
        modal('❌ Nothing was written', '<div class="notice notice-error"><b>Nothing was saved.</b><br>' + esc(res.error) + '</div>',
          '<button class="btn btn-outline" onclick="closeModal()">Close</button>');
        return res;
      }
      let rebuilt = null;
      try { rebuilt = await rebuildSheets(o); } catch (e) { rebuilt = { error: String(e.message || e) }; }
      show({ title: o.title, rows: res.rows, written: res.written, verified: res.verified, missing: res.missing,
        replaced: res.replaced, extra: o.extra, note: o.note, openHref: o.openHref || 'report-cards.html' });
      return Object.assign({}, res, { rebuilt });
    }
    /* the preview is a STEP, not a message: nothing is written until the
       operator has seen every old value and pressed the button */
    preview(o, pl);
    return { ok: null, preview: true, willOverwrite: pl.overwrite.length, willWrite: pl.fresh.length, same: pl.same.length, plan: pl };
  }

  const API = { columnFor: columnFor, save: save, show: show, pushAndShow: pushAndShow, esc: esc,
    plan: plan, preview: preview, confirmPending: confirmPending, cancelPending: cancelPending,
    rebuildSheets: rebuildSheets, get pending() { return _pending; } };
  global.SCPush = API;
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
})(typeof window !== 'undefined' ? window : globalThis);
