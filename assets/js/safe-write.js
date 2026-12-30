/* ============================================================================
   safe-write.js — ROUND 99 (the school's screenshot: “Marks written: 0 · errors: 24”)

   THE FAULT, IN THE SCHOOL'S OWN WORDS
   ------------------------------------
       ATTENDANCE PUSH — PROBLEM
       Marks written: 0 · unchanged: 0 · errors: 24
       - AKINMOLAYAN IYANU FAVOUR /*: there is no unique or exclusion constraint
         matching the ON CONFLICT specification

   That message is Postgres refusing an `INSERT … ON CONFLICT (a,b,c)` because the
   table has **no unique index on those columns**. `database/complete-schema.sql`
   does declare them, so a school whose database was created from an older build
   simply does not have them — and every write that relies on `ON CONFLICT` fails,
   one row at a time, with nothing written at all. The report card is then empty
   even though the register was taken and the marks were entered.

   We do not touch the school's database schema. We do not need to: the browser can
   do exactly what `ON CONFLICT` does — look the row up, update it if it exists,
   insert it if it does not — one row at a time, inside a transaction-free client
   that already has the right permissions. Slower, but it works on every database,
   old or new.

   WHAT THIS FILE IS
   -----------------
   `SCWrite.upsert(sb, table, rows, keyCols)` → a write that cannot be refused for a
   missing constraint:
     1. try the fast path (a real upsert, one request for the whole batch);
     2. if the database answers "no unique or exclusion constraint", remember that
        for this table+key **for the rest of the session** and take the slow path:
        select the existing rows by key, update those, insert the rest;
     3. return `{ ok, written, updated, inserted, failed:[{row, error}] }` — a count a
        person can act on, never a silent zero.

   `SCWrite.canUpsert(table, keyCols)` — the remembered capability, for a panel that
   wants to say which path it is about to take.
   ========================================================================== */
(function (root) {
  'use strict';

  var MEM = {};            // 'table|a,b,c' → { ok:true } | { ok:false, error:'…' }
  var KEY = 'sc-write-capability-v1';

  function load() {
    try {
      var raw = (root.sessionStorage ? root.sessionStorage.getItem(KEY) : null);
      if (raw) MEM = JSON.parse(raw) || {};
    } catch (_) { }
  }
  function save() {
    try { if (root.sessionStorage) root.sessionStorage.setItem(KEY, JSON.stringify(MEM)); } catch (_) { }
  }
  load();

  function id(key) { return Array.isArray(key) ? key.join(',').toLowerCase() : String(key == null ? '' : key).toLowerCase(); }
  function isConstraintRefusal(msg) {
    return /no unique or exclusion constraint|ON CONFLICT|there is no unique constraint|42P10/i.test(String(msg || ''));
  }
  function colOf(row, k) { return row && Object.prototype.hasOwnProperty.call(row, k) ? row[k] : undefined; }

  function canUpsert(table, keyCols) {
    var m = MEM[idOf(table, keyCols)];
    return m ? m.ok !== false : null;        // null = not tried yet
  }
  function idOf(table, keyCols) { return table + '|' + id(keyCols); }

  function remember(table, keyCols, ok, error) {
    MEM[idOf(table, keyCols)] = ok ? { ok: true } : { ok: false, error: String(error || '') };
    save();
  }

  function forget() { MEM = {}; save(); }

  /* ============================================================ the batched path
     ROUND 103 — WHY THIS REPLACED THE ROW-BY-ROW PATH
     -------------------------------------------------
     The row-by-row path did one SELECT and one WRITE for every single mark: 148
     learners × 16 headings = 2,368 round trips, and a school on a slow link watched
     "Recover every recorded mark" run for an hour. Worse, it wrote every row it was
     given, even rows the database already held byte for byte — so a rerun did the
     same hour of work and changed nothing.

     This path does four things instead:
       1. collapse duplicate keys in the batch (the last row wins) — a duplicate key
          can no longer be inserted twice;
       2. ONE read for the whole batch, filtered on the narrowest key column
          (`column_id` for marks), paged until complete;
       3. compare, row by row: identical rows are counted "unchanged" and never sent.
          Only genuinely missing or genuinely different rows are written;
       4. write the rest in batches — inserts 200 at a time, updates grouped by
          identical payload and applied to up to 100 ids per request. A rerun of a
          finished job therefore costs one read and zero writes.
     ======================================================================== */
  /* ROUND 103 AUDIT — A KEYLESS BATCH USED TO COLLAPSE INTO ONE ROW.
     With no key columns every row produced the same empty key, so `byKey` kept one
     row and the other 2,367 were silently dropped. A caller with no key gets each row
     treated as its own (there is nothing to match it against), never merged. */
  function keyOf(row, keyCols) {
    if (!keyCols || !keyCols.length) return '\u0001' + (row && row.__scIx != null ? row.__scIx : '');
    var parts = [];
    for (var i = 0; i < keyCols.length; i++) {
      var v = colOf(row, keyCols[i]);
      parts.push(v === undefined || v === null ? '\u0000' : String(v));
    }
    return parts.join('\u001f');
  }
  /* a value's identity for comparison: a JSON column compared as "[object Object]"
     made two different values look identical, so a real correction was never written */
  function valOf(v) {
    if (v === null || v === undefined) return '\u0000';
    if (typeof v === 'object') { try { return 'j:' + JSON.stringify(v); } catch (_) { return 'j:' + String(v); } }
    return String(v);
  }
  function sigOf(row, drop) {
    var ks = Object.keys(row).filter(function (k) { return drop.indexOf(k) < 0 && k !== 'id'; }).sort();
    return ks.map(function (k) { var v = row[k]; return k + '=' + (v === null || v === undefined ? '\u0000' : String(v)); }).join('\u001f');
  }
  function sameRow(have, want) {
    var ks = Object.keys(want);
    for (var i = 0; i < ks.length; i++) {
      var k = ks[i];
      if (k === 'id') continue;
      var a = have[k], b = want[k];
      if (a === undefined) continue;                       /* column not selected: cannot judge */
      if (a === null && b === null) continue;
      if (typeof b === 'number' && a !== null && Number(a) === Number(b)) continue;
      if (valOf(a) !== valOf(b)) return false;
    }
    return true;
  }
  async function pool(items, width, fn) {
    var i = 0, out = [];
    var workers = [];
    for (var w = 0; w < Math.max(1, Math.min(width, items.length)); w++) {
      workers.push((async function () {
        while (true) {
          var ix = i++;
          if (ix >= items.length) return;
          out[ix] = await fn(items[ix], ix);
        }
      })());
    }
    await Promise.all(workers);
    return out;
  }

  async function readExisting(sb, table, rows, keyCols, opts) {
    if (!keyCols || !keyCols.length) return { rows: [], truncated: false };
    /* pick the key column with the fewest distinct values — the cheapest filter that
       still returns every candidate row. `column_id` for marks is typically one page. */
    var best = null;
    for (var k = 0; k < keyCols.length; k++) {
      var col = keyCols[k], vals = {}, nulls = false;
      for (var i = 0; i < rows.length; i++) {
        var v = colOf(rows[i], col);
        if (v === undefined) { vals = null; break; }
        if (v === null) nulls = true; else vals[String(v)] = 1;
      }
      if (vals === null) continue;
      var n = Object.keys(vals).length;
      if (!best || n < best.n) best = { col: col, n: n, vals: Object.keys(vals), nulls: nulls };
    }
    if (!best) return { rows: [], truncated: false };

    /* ROUND 103 — the read must fetch every column we intend to compare, or a row
       whose mark differs looks "unchanged" and is never corrected. So: the key
       columns, the id, and the union of the payload columns in this batch. */
    var want = {};
    keyCols.forEach(function (k) { want[k] = 1; });
    if (opts && opts.select) String(opts.select).split(',').forEach(function (x) { x = x.trim(); if (x) want[x] = 1; });
    else rows.slice(0, 50).forEach(function (r) { Object.keys(r || {}).forEach(function (k) { want[k] = 1; }); });
    delete want.id;
    var select = ['id'].concat(Object.keys(want)).join(',');

    var all = [], truncated = false;
    var CH = 60;                                  /* values per request: keeps the URL sane */
    var MAX_ROWS = 200000;                        /* past this the read is not "the batch" */
    var readPart = async (useIs) => {
      var from = 0, page = 1000;
      while (true) {
        var q = sb.from(table).select(select);
        if (useIs) q = q.is(best.col, null); else q = q.in(best.col, best.part);
        var r = await q.range(from, from + page - 1);
        if (r && r.error) throw new Error(r.error.message || r.error);
        var data = (r && r.data) || [];
        all = all.concat(data);
        if (data.length < page) return;
        from += page;
        /* ROUND 103 AUDIT — THE SILENT TRUNCATION.
           This used to break out after sixty pages and return what it had. Every row past
           the cut then looked MISSING, so the writer INSERTED a second copy of rows the
           database already held — the exact duplicate fault this file exists to prevent.
           A read that cannot finish is now reported, and the writer refuses to insert on
           the strength of it. */
        if (from >= MAX_ROWS) { truncated = true; return; }
      }
    };
    for (var b = 0; b < best.vals.length; b += CH) {
      best.part = best.vals.slice(b, b + CH);
      await readPart(false);
      if (truncated) break;
    }
    /* rows whose key column is NULL are real rows and must be matched too */
    if (!truncated && best.nulls) await readPart(true);
    return { rows: all, truncated: truncated };
  }

  async function batchPath(sb, table, rowsIn, keyCols, opts) {
    opts = opts || {};
    var t0 = Date.now();
    var out = { ok: true, written: 0, updated: 0, inserted: 0, unchanged: 0, failed: [], path: 'batched (read once, write only what is missing or wrong)' };
    if (opts.onProgress) opts.onProgress(0, rowsIn.length, 'reading what is already saved');

    /* 1 — collapse duplicate keys (a keyless batch keeps every row) */
    var keyless = !keyCols || !keyCols.length;
    var byKey = {}, order = [];
    for (var i = 0; i < rowsIn.length; i++) {
      if (keyless) { rowsIn[i].__scIx = i; order.push(rowsIn[i].__scIx); byKey[rowsIn[i].__scIx] = rowsIn[i]; continue; }
      var K = keyOf(rowsIn[i], keyCols);
      if (!byKey[K]) { byKey[K] = rowsIn[i]; order.push(K); } else { byKey[K] = rowsIn[i]; }
    }
    var rows = order.map(function (K) { return byKey[K]; });

    /* 2 — one read */
    var existing, truncated = false;
    try {
      var read = await readExisting(sb, table, rows, keyCols, opts);
      existing = read.rows || read;
      truncated = !!read.truncated;
    } catch (e) {
      out.ok = false; out.error = 'could not read what is already saved: ' + ((e && e.message) || e); return out;
    }
    var have = {};
    existing.forEach(function (r) { have[keyOf(r, keyCols)] = r; });
    /* the truncation is reported even when nothing had to be inserted: a caller that
       cannot read the whole set must not be told "all clear" either. */
    if (truncated) { out.truncated = true; out.read = existing.length; }

    /* 3 — compare */
    var toInsert = [], toUpdate = [];
    rows.forEach(function (r) {
      var K = keyOf(r, keyCols);
      var h = keyless ? null : have[K];
      if (!h) { toInsert.push(r); return; }
      if (sameRow(h, r)) { out.unchanged++; return; }
      var patch = {};
      Object.keys(r).forEach(function (k) { if (k !== 'id') patch[k] = r[k]; });
      toUpdate.push({ id: h.id, patch: patch, key: K });
    });
    if (opts.onProgress) opts.onProgress(out.unchanged, rows.length, 'compared ' + rows.length + ' row(s) with the database');

    /* 4a — updates, grouped by identical payload */
    if (toUpdate.length) {
      var groups = {}, gorder = [];
      toUpdate.forEach(function (u) {
        var g = sigOf(u.patch, keyCols.concat(['created_at', 'updated_at']));
        if (!groups[g]) { groups[g] = { patch: u.patch, ids: [] }; gorder.push(g); }
        groups[g].ids.push(u.id);
      });
      await pool(gorder, 4, async function (g) {
        var grp = groups[g];
        try {
          for (var b = 0; b < grp.ids.length; b += 100) {
            var ids = grp.ids.slice(b, b + 100);
            var up = await sb.from(table).update(grp.patch).in('id', ids);
            if (up && up.error) throw new Error(up.error.message || up.error);
            out.updated += ids.length; out.written += ids.length;
          }
        } catch (e) {
          var msg = String((e && e.message) || e);
          grp.ids.slice(0, 40).forEach(function (idv) { out.failed.push({ id: idv, error: msg }); });
          out.ok = false;
        }
      });
    }
    if (opts.onProgress) opts.onProgress(out.written, rows.length, 'updated ' + out.updated + ' row(s)');

    /* ROUND 103 AUDIT — a truncated read means "I do not know what is already there",
       and inventing an insert on that basis makes duplicates. The corrections found are
       still applied; the inserts are refused, by name, with what to do about it. */
    if (truncated && toInsert.length) {
      out.ok = false;
      out.truncated = true;
      out.error = 'the rows already saved could not all be read (' + existing.length + ' read), so '
        + toInsert.length + ' row(s) were NOT inserted — inserting on a partial read would duplicate them. '
        + 'Nothing was lost: what was read was corrected. Narrow the write (one class, one heading) and try again.';
      out.skippedForSafety = toInsert.length;
      toInsert = [];
    }

    /* 4b — inserts, 200 at a time; a failed chunk is retried row by row */
    for (var b = 0; b < toInsert.length; b += 200) {
      var part = toInsert.slice(b, b + 200);
      var r2;
      try {
        r2 = await sb.from(table).insert(part);
        if (r2 && r2.error) throw new Error(r2.error.message || r2.error);
        out.inserted += part.length; out.written += part.length;
      } catch (e2) {
        var why = String((e2 && e2.message) || e2);
        if (isConstraintRefusal(why)) { out.ok = false; out.error = why; }
        for (var c = 0; c < part.length; c++) {
          try {
            /* `.select('id')` is not universal (older clients, and the test doubles):
               if it is not there, the insert still happens and we simply do not learn
               the new id — nothing depends on it. */
            var chain = sb.from(table).insert(part[c]);
            var r3 = (chain && typeof chain.select === 'function') ? await chain.select('id') : await chain;
            if (r3 && r3.error) throw new Error(r3.error.message || r3.error);
            if (!keyless && r3 && r3.data && r3.data[0] && r3.data[0].id != null) have[keyOf(part[c], keyCols)] = r3.data[0];
            out.inserted++; out.written++;
          } catch (e3) {
            var m3 = String((e3 && e3.message) || e3);
            /* a row that already exists (inserted a moment ago by another tab, or a
               duplicate the read missed) is not a failure: make it an update. */
            var hh = have[keyOf(part[c], keyCols)];
            if (/duplicate key|already exists|23505/i.test(m3) && !keyless) {
              /* ROUND 103 AUDIT — the row that refused the insert may be one this tab
                 never read (another tab wrote it a second ago). Look it up by its own key
                 rather than trusting a map built before the write. */
              if (!hh || hh.id == null) {
                try {
                  var lq = sb.from(table).select('id');
                  keyCols.forEach(function (kc) { var v = colOf(part[c], kc); lq = (v === null || v === undefined) ? lq.is(kc, null) : lq.eq(kc, v); });
                  var found = await (typeof lq.limit === 'function' ? lq.limit(1) : lq.range(0, 0));
                  if (found && !found.error && found.data && found.data[0]) hh = found.data[0];
                } catch (_) { }
              }
              if (hh && hh.id != null) {
                try {
                  var up2 = await sb.from(table).update(part[c]).eq('id', hh.id);
                  if (up2 && up2.error) throw new Error(up2.error.message || up2.error);
                  out.updated++; out.written++; continue;
                } catch (e4) { m3 = String((e4 && e4.message) || e4); }
              }
            }
            out.ok = false;
            if (out.failed.length < 60) out.failed.push({ row: part[c], error: m3 });
          }
        }
      }
      if (opts.onProgress) opts.onProgress(out.written, rows.length, 'inserted ' + out.inserted + ' new row(s)');
    }

    if (keyless) rowsIn.forEach(function (r) { try { delete r.__scIx; } catch (_) { } });
    out.ms = Date.now() - t0;
    out.total = rows.length;
    if (out.failed.length) out.ok = false;
    return out;
  }

  /* ------------------------------------------------------------------- the fast path */
  async function fastPath(sb, table, rows, keyCols) {
    var q = sb.from(table).upsert(rows, keyCols && keyCols.length ? { onConflict: keyCols.join(',') } : undefined);
    var r = await q;
    if (r && r.error) return { ok: false, error: String(r.error.message || r.error), constraint: isConstraintRefusal(r.error.message || r.error) };
    return { ok: true, written: rows.length, updated: 0, inserted: rows.length, failed: [] };
  }

  /* ------------------------------------------------------------------------ upsert */
  /* ROUND 103 AUDIT — A WRITE MUST INVALIDATE THE SHARED READ CACHE.
     data-plane.js caches a table for the rest of the run and column-repair.js, the
     processing screen and every audit read through it. This writer never told the cache
     a row had changed, so a mark written here was still "missing" to the very next
     audit in the same session — the repair then re-inserted it or reported it as
     absent. Every successful write now drops that table's cached copy. */
  function dropCache(table) {
    try {
      var D = (typeof window !== 'undefined' ? window : globalThis).SCData;
      if (D && typeof D.forget === 'function') D.forget(table);
    } catch (_) { }
  }

  async function upsert(sb, table, rowsIn, keyCols, opts) {
    var res = await upsertCore(sb, table, rowsIn, keyCols, opts);
    if (res && res.written) dropCache(table);
    return res;
  }

  /* ============================================================ ROUND 108 — THE EMPTY STRING
     THE SCHOOL'S OWN SCREEN SAID IT: "2200 mark(s) were REFUSED by the database —
     invalid input syntax for type uuid: """. Two thousand two hundred marks sat in the
     record with no cell, the pass reported 0 recovered, and pressing it again produced
     the same 2,200 refusals, for ever.
     ---------------------------------------------------------------------------------
     The cause is one character. A row built from a spreadsheet carries "" where it has
     no learner id — an empty string, not a missing value. Postgres will not accept "" in
     a uuid column, and it refuses the WHOLE batch of 200, so one blank row took 199 good
     marks down with it. The same is true of a numeric column and of a date.
     A blank cell means "not recorded", so it is written as NULL — which is what the
     column always meant. Nothing is invented and no value is changed: "" → null only,
     and only for columns the database types (uuid, numbers, dates).
     ================================================================================= */
  var UUIDISH = /^(id|student_id|column_id|class_id|subject_id|term_id|session_id|exam_id|staff_id|user_id|created_by|updated_by)$/;
  var NUMISH = /^(score|max_mark|total|mark|marks|ca1|ca2|exam|weight|amount|height|weight_kg)$/;
  function scrub(table, row) {
    if (!row || typeof row !== 'object') return row;
    var out = row, changed = false;
    for (var k in row) {
      if (!Object.prototype.hasOwnProperty.call(row, k)) continue;
      var v = row[k];
      if (v !== '') continue;
      if (UUIDISH.test(k) || NUMISH.test(k)) {
        if (!changed) { out = {}; for (var kk in row) if (Object.prototype.hasOwnProperty.call(row, kk)) out[kk] = row[kk]; changed = true; }
        out[k] = null;
      }
    }
    return out;
  }
  function scrubAll(table, rows) {
    var any = false;
    for (var i = 0; i < rows.length; i++) { var r = rows[i]; if (r && typeof r === 'object') { for (var k in r) if (r[k] === '') { any = true; break; } } if (any) break; }
    if (!any) return rows;
    var out = [];
    for (var j = 0; j < rows.length; j++) out.push(scrub(table, rows[j]));
    return out;
  }

  async function upsertCore(sb, table, rowsIn, keyCols, opts) {
    opts = opts || {};
    var rows = Array.isArray(rowsIn) ? rowsIn.slice() : (rowsIn ? [rowsIn] : []);
    /* ROUND 108 — a blank cell is written as NULL, never as "" (see the note above):
       one blank learner id used to refuse a whole batch of 200 marks. */
    rows = scrubAll(table, rows);
    keyCols = (keyCols || []).slice();
    if (!rows.length) return { ok: true, written: 0, updated: 0, inserted: 0, unchanged: 0, failed: [], note: 'nothing to write' };
    if (!sb || typeof sb.from !== 'function') return { ok: false, error: 'The database is not connected', failed: [], written: 0 };

    var known = canUpsert(table, keyCols);
    if ((known === false && !opts.forceFast) || !keyCols.length) {
      return batchPath(sb, table, rows, keyCols, opts);
    }

    var fast = await fastPath(sb, table, rows, keyCols);
    if (fast.ok) { remember(table, keyCols, true, ''); fast.path = 'upsert'; fast.unchanged = 0; return fast; }

    /* ROUND 103 — ANY refusal takes the batched path, not only "no unique constraint".
       A policy error, a timeout, a 500: the old code returned {ok:false} and the caller
       reported "nothing was actually fixed" while the rows were still missing. Now the
       write is attempted the way that works. */
    if (fast.constraint) remember(table, keyCols, false, fast.error);
    var s = await batchPath(sb, table, rows, keyCols, opts);
    s.why = fast.error;
    s.path = (s.path || '') + (fast.constraint ? ' — this database has no unique index for ON CONFLICT' : ' — the fast write was refused: ' + fast.error);
    return s;
  }

  root.SCWrite = {
    upsert: upsert,
    canUpsert: canUpsert,
    isConstraintRefusal: isConstraintRefusal,
    forget: forget,
    /* the sentence a panel should show, so the school learns what happened */
    sentence: function (res) {
      if (!res) return 'Nothing was written.';
      if (res.error && !res.written) return 'Nothing was written: ' + res.error;
      var s = (res.written || 0) + ' mark(s) written (' + (res.inserted || 0) + ' new, ' + (res.updated || 0) + ' updated)';
      if (res.unchanged) s += ' · ' + res.unchanged + ' already correct (left untouched)';
      if (res.failed && res.failed.length) s += ' · ' + res.failed.length + ' refused';
      /* ROUND 103 AUDIT — the writer was changed to read once and write only what is
         missing or wrong, and its path no longer starts with "row-by-row"; this line
         still tested for that old wording, so from then on the school was never told why
         its write had taken the slow path at all. The reason now comes from the path
         itself, whichever branch produced it. */
      if (res.path && /no unique index/i.test(res.path)) {
        s += ' — written the slow way, because this database has no unique index for ON CONFLICT';
      } else if (res.path && /fast write was refused/i.test(res.path)) {
        s += ' — written the slow way, after the database refused the fast write';
      }
      return s + '.';
    }
  };
})(typeof window !== 'undefined' ? window : globalThis);
