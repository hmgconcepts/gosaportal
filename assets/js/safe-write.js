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

  /* ------------------------------------------------------------------ the slow path */
  async function slowPath(sb, table, rows, keyCols) {
    var out = { ok: true, written: 0, updated: 0, inserted: 0, failed: [] };
    for (var i = 0; i < rows.length; i++) {
      var row = rows[i];
      try {
        /* what identifies this row */
        var q = sb.from(table).select('*');
        for (var k = 0; k < keyCols.length; k++) {
          var col = keyCols[k];
          var v = colOf(row, col);
          q = (v === undefined || v === null) ? q.is(col, null) : q.eq(col, v);
        }
        var found = await q.limit(1);
        if (found && found.error) throw new Error(found.error.message || found.error);
        var hit = (found && found.data && found.data[0]) || null;
        if (hit && hit.id != null) {
          var up = await sb.from(table).update(row).eq('id', hit.id);
          if (up && up.error) throw new Error(up.error.message || up.error);
          out.updated++;
        } else {
          var ins = await sb.from(table).insert(row);
          if (ins && ins.error) throw new Error(ins.error.message || ins.error);
          out.inserted++;
        }
        out.written++;
      } catch (e) {
        out.ok = false;
        if (out.failed.length < 40) out.failed.push({ row: row, error: String((e && e.message) || e) });
      }
    }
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
  async function upsert(sb, table, rowsIn, keyCols, opts) {
    opts = opts || {};
    var rows = Array.isArray(rowsIn) ? rowsIn.slice() : (rowsIn ? [rowsIn] : []);
    if (!rows.length) return { ok: true, written: 0, updated: 0, inserted: 0, failed: [], note: 'nothing to write' };
    if (!sb || typeof sb.from !== 'function') return { ok: false, error: 'The database is not connected', failed: [], written: 0 };

    var known = canUpsert(table, keyCols);
    if (known === false && !opts.forceFast) {
      var slow = await slowPath(sb, table, rows, keyCols);
      slow.path = 'row-by-row (this database has no unique index for ON CONFLICT)';
      return slow;
    }

    var fast = await fastPath(sb, table, rows, keyCols);
    if (fast.ok) { remember(table, keyCols, true, ''); fast.path = 'upsert'; return fast; }

    if (fast.constraint) {
      /* the database said, in as many words, that it has no unique index for this key:
         that fact does not change while the session lasts, so remember it. */
      remember(table, keyCols, false, fast.error);
      var s = await slowPath(sb, table, rows, keyCols);
      s.path = 'row-by-row (this database has no unique index for ON CONFLICT)';
      s.why = fast.error;
      return s;
    }
    return { ok: false, error: fast.error, written: 0, updated: 0, inserted: 0, failed: [], path: 'upsert' };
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
      if (res.failed && res.failed.length) s += ' · ' + res.failed.length + ' refused';
      if (res.path && res.path.indexOf('row-by-row') === 0) s += ' — written row by row because this database has no unique index for ON CONFLICT';
      return s + '.';
    }
  };
})(typeof window !== 'undefined' ? window : globalThis);
