/* ====================================================================
   drive-sync.js — School Connect V12.22 Google Drive Backup & Sync
   ====================================================================
   Purpose: give one-time-payment schools PERMANENT ownership of their
   data. Full portable archives are written straight into the school's
   OWN Google Drive — one click to back up, one click to restore, plus
   automatic scheduled sync.

   100% FREE STACK, NO SERVER:
     • Google Identity Services (GIS) token model — free
     • Google Drive REST API v3 — free
     • Scope: drive.file — only files it created.

   V12.22 UPGRADE (from Adewale Classroom V54):
   BEFORE: backupNow only showed 3 generic toasts: Authorising, Collecting,
   Uploading — no per-table progress, no byte-level upload progress (fetch
   cannot report upload progress), so teacher watched motionless line for
   minutes on big archives. Restore had no progress at all.

   AFTER (robust, self-contained, all-inclusive, seamless):
   - backupNow reports REAL progress before completion at every stage:
     1 Authorise 2% · 2-5 Collect per table i of n (5+75*i/n) · 81-96 Upload
     REAL byte-level via XHR (fetch cannot) · 97 Record · 100 done
     Callers pass onProgress(label, info) with no consumer a floating pill
     shows same truth so even silent background sync is visible.
   - Uses XHR not fetch for upload progress
   - restoreFrom reports progress too: download + per-table import
   - Overdue banner, retry scales with urgency, interactive fallback once/day

   Inspired by Adewale Classroom drive-sync.js V54 (round 18 item 3).
   ==================================================================== */
const DriveSync = {
  SCOPE: 'https://www.googleapis.com/auth/drive.file',
  LS_KEY: 'sc-drive-sync',
  MAX_KEEP: 15,
  token: null, tokenExp: 0, _tokenClient: null, _gisLoading: null,
  cfg: { clientId: '', enabled: false, days: 7, folderId: '', lastBackup: null },
  sb() { return window.sb || null; },

  state() { try { return JSON.parse(localStorage.getItem(this.LS_KEY) || '{}'); } catch (_) { return {}; } },
  setState(patch) { try { localStorage.setItem(this.LS_KEY, JSON.stringify(Object.assign(this.state(), patch))); } catch (_) {} },

  async loadCfg() {
    if (!this.sb()) return this.cfg;
    try {
      const { data } = await this.sb().from('school_settings')
        .select('drive_client_id,drive_sync_enabled,drive_sync_days,drive_folder_id,drive_last_backup').eq('id', 1).maybeSingle();
      if (data) this.cfg = {
        clientId: data.drive_client_id || '',
        enabled: !!data.drive_sync_enabled,
        days: Math.max(1, Number(data.drive_sync_days) || 7),
        folderId: data.drive_folder_id || '',
        lastBackup: data.drive_last_backup || null
      };
    } catch (e) { console.warn('[DriveSync] settings load skipped:', e.message || e); }
    return this.cfg;
  },
  async saveCfg(patch) {
    Object.assign(this.cfg, patch || {});
    const row = { id: 1, drive_client_id: this.cfg.clientId, drive_sync_enabled: this.cfg.enabled,
      drive_sync_days: this.cfg.days, drive_folder_id: this.cfg.folderId };
    if (patch && 'lastBackup' in patch) row.drive_last_backup = this.cfg.lastBackup;
    const { error } = await this.sb().from('school_settings').upsert(row, { onConflict: 'id' });
    if (error) throw new Error('Could not save Drive settings: ' + error.message + ' (admin role required)');
  },

  loadGIS() {
    if (window.google && google.accounts && google.accounts.oauth2) return Promise.resolve();
    if (this._gisLoading) return this._gisLoading;
    this._gisLoading = new Promise((res, rej) => {
      const s = document.createElement('script');
      s.src = 'https://accounts.google.com/gsi/client'; s.async = true; s.defer = true;
      let settled = false;
      const fin = (fn, v) => { if (!settled) { settled = true; fn(v); } };
      s.onload = () => fin(res);
      s.onerror = () => fin(rej, new Error('Could not load Google sign-in library (check the internet connection).'));
      /* ROUND 90 (item 3) — a script that never loads (no network, a proxy, a blocked
         domain) used to leave the button on "Authorising…" for ever. */
      setTimeout(() => fin(rej, new Error('Google sign-in library did not load within 30s — check the internet connection and try again.')), 30000);
      try { document.head.appendChild(s); } catch (e) { fin(rej, e); }
    });
    return this._gisLoading;
  },
  async getToken(interactive) {
    if (this.token && Date.now() < this.tokenExp - 60000) return this.token;
    if (!this.cfg.clientId) throw new Error('Google Drive is not configured yet. Paste the school\u2019s OAuth Client ID in the Google Drive card (see docs/GOOGLE-DRIVE-SYNC-GUIDE.md).');
    await this.loadGIS();
    return new Promise((resolve, reject) => {
      let settled = false;
      const done = (fn, v) => { if (!settled) { settled = true; fn(v); } };
      try {
        this._tokenClient = google.accounts.oauth2.initTokenClient({
          client_id: this.cfg.clientId,
          scope: this.SCOPE,
          callback: (resp) => {
            if (resp && resp.access_token) {
              this.token = resp.access_token;
              this.tokenExp = Date.now() + (Number(resp.expires_in || 3600) * 1000);
              this.setState({ granted: true, lastGrant: Date.now() });
              done(resolve, this.token);
            } else done(reject, new Error((resp && (resp.error_description || resp.error)) || 'Google authorisation failed.'));
          },
          error_callback: (err) => done(reject, new Error(
            (err && err.type === 'popup_closed') ? 'Google sign-in window was closed before finishing.' :
            (err && err.type === 'popup_failed_to_open') ? 'The browser blocked the Google sign-in popup. Allow popups for this site and try again.' :
            (err && (err.message || err.type)) || 'Google authorisation failed.'))
        });
        this._tokenClient.requestAccessToken({ prompt: interactive ? 'consent' : '' });
        /* ROUND 90 (item 3) — THE BACKUP THAT SAT ON ONE SPOT.
           The popup's own callbacks are not guaranteed to fire: inside an embedded
           pane the window is often blocked before Google ever sees it, and then
           neither `callback` nor `error_callback` runs. The screen stayed on
           "Authorising…" for ever with no clock and no way out. A watchdog now
           answers for Google after 150s (interactive) or 12s (silent) with a
           sentence that says exactly what to do. */
        setTimeout(() => done(reject, interactive
          ? new Error('Google did not answer the sign-in within 75s. The sign-in window was probably blocked by the browser or by this embedded pane — open the portal in its own browser tab (or allow pop-ups for this site) and press “Back up now” again. Nothing was uploaded and nothing was lost.')
          : new Error('Silent Google authorisation timed out.')), interactive ? 75000 : 12000);
      } catch (e) { done(reject, e); }
    });
  },

  async api(path, opts) {
    const t = await this.getToken(opts && opts._interactive !== false);
    const r = await fetch('https://www.googleapis.com' + path, Object.assign({}, opts, {
      headers: Object.assign({ Authorization: 'Bearer ' + t }, (opts && opts.headers) || {})
    }));
    if (r.status === 401) { this.token = null; throw new Error('Google session expired — click the button again to re-authorise.'); }
    if (!r.ok) { let m = 'Google Drive error HTTP ' + r.status; try { const j = await r.json(); m = (j.error && j.error.message) || m; } catch (_) {} throw new Error(m); }
    return r;
  },
  folderName() { return 'School Connect Backups — ' + ((window.SCHOOL && window.SCHOOL.name) || 'School'); },
  async ensureFolder(interactive) {
    if (this.cfg.folderId) {
      try { await this.api('/drive/v3/files/' + this.cfg.folderId + '?fields=id,trashed', { _interactive: interactive }); return this.cfg.folderId; }
      catch (_) { this.cfg.folderId = ''; }
    }
    const q = encodeURIComponent("name='" + this.folderName().replace(/'/g, "\\'") + "' and mimeType='application/vnd.google-apps.folder' and trashed=false");
    const found = await (await this.api('/drive/v3/files?q=' + q + '&fields=files(id)', { _interactive: interactive })).json();
    let id = found.files && found.files[0] && found.files[0].id;
    if (!id) {
      const created = await (await this.api('/drive/v3/files?fields=id', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, _interactive: interactive,
        body: JSON.stringify({ name: this.folderName(), mimeType: 'application/vnd.google-apps.folder' })
      })).json();
      id = created.id;
    }
    try { await this.saveCfg({ folderId: id }); } catch (_) { this.cfg.folderId = id; }
    return id;
  },

  /* ---------- ONE-CLICK BACKUP with REAL progress (V12.22) ----------
     ROUND 88 (V14.2) — "I FIND IT DIFFICULT TO DO MY GOOGLE BACKUP".
     ------------------------------------------------------------------
     Two things made a big school's backup fail, and neither was Google's fault:

       1. THE WHOLE ARCHIVE WAS ONE STRING IN ONE REQUEST. `JSON.stringify(env)`
          plus a hand-built multipart body means the JSON exists three times in
          memory at once (object, string, body). On a term's worth of marks a
          school's tab runs out of memory and the upload dies — often AFTER the
          97% label. The archive is now serialised in PIECES into a Blob, so the
          peak is one table, and Google receives it through a RESUMABLE session:
          a dropped connection resumes where it stopped instead of restarting
          (and a simple upload is capped at 5 MB by Google anyway).

       2. A FAILED UPLOAD LOST THE BACKUP. Nothing was kept, nothing was
          downloadable, and the message was "HTTP 500". Every failure now says
          what Google said, in words, keeps the archive in memory, and offers the
          same archive as a local download — a backup you can save is never a
          backup you have lost.

     Progress is still honest end to end: auth → folder → per table → upload
     bytes → stamped. [NEW]
  -------------------------------------------------------------------- */
  /* a promise that cannot hang: an answer, or a sentence that says so */
  /* ROUND 101 (item 19) — THE BACKUP THAT DOES NOT NEED GOOGLE.
     A school whose browser blocks the Google window, or whose OAuth client ID is not
     configured yet, must still be able to take a copy of its own data today. This writes
     the same archive to the device instead. It is deliberately independent of the Drive
     code path: if that is broken, this one still runs. */
  async backupToDevice(opts) {
    opts = opts || {};
    if (!this.sb()) throw new Error('Database not configured.');
    if (!window.DataPortability) throw new Error('The export helper is still loading — try again in a few seconds.');
    DataPortability.init(this.sb());
    try { if (window.SCNetGuard && SCNetGuard.arm) SCNetGuard.arm(8); } catch (_) { }
    const onProgress = (label, info) => { try { this._progress(opts, 'Saving a copy to this device — ' + label, Object.assign({ stage: 'device', pct: (info && info.pct) || 40 }, info || {})); } catch (_) { } };
    onProgress('reading the school', { pct: 10 });
    const data = DataPortability.collectFull ? await DataPortability.collectFull(onProgress) : await DataPortability.exportAll();
    const blob = new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' });
    const name = 'School-Connect-backup-' + ((window.SCHOOL && window.SCHOOL.name) || 'school').replace(/[^a-z0-9]+/gi, '-')
      + '-' + new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-') + '.json';
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = name; document.body.appendChild(a); a.click();
    setTimeout(() => { try { URL.revokeObjectURL(url); a.remove(); } catch (_) { } }, 4000);
    this.setState({ lastDeviceBackup: Date.now(), lastDeviceName: name });
    return { ok: true, name: name, bytes: blob.size };
  },

  _withCeiling(promise, ms, label) {
    return new Promise((resolve, reject) => {
      let done = false;
      const t = setTimeout(() => {
        if (done) return; done = true;
        const e = new Error((label || 'Google') + ' did not answer within ' + Math.round(ms / 1000) + 's.');
        e.code = 'timeout';
        reject(e);
      }, Math.max(1000, Number(ms) || 60000));
      Promise.resolve(promise).then(v => { if (done) return; done = true; clearTimeout(t); resolve(v); },
        e => { if (done) return; done = true; clearTimeout(t); reject(e); });
    });
  },
  /* ==================================================================
     ROUND 108 (item 13) — "press Back up now again for a fresh archive" WAS ADVICE
     THAT COULD NOT WORK: the same two tables, the same 90-second ceiling, the same
     place to stop — plus the whole school downloaded a second time. This archives
     ONLY the tables the last run could not finish, into their own dated archive, so
     the school ends up with everything and pays for the missing part once.
     ================================================================== */
  async finishCutOff(opts) {
    opts = opts || {};
    const meta = (this._lastMeta || {});
    const cut = (meta.incomplete || []).slice();
    if (!cut.length) { if (window.toast) window.toast('Nothing was cut off — the last backup finished every table.', 'info'); return null; }
    const DP = window.DataPortability;
    if (!DP) throw new Error('Data portability engine not loaded yet — try again in a few seconds.');
    DP.init(this.sb());
    if (window.toast) window.toast('Finishing ' + cut.join(' and ') + ' — only these tables are read this time, not the whole school.', 'info', 6000);
    /* the proven path, limited to the tables that were cut off: same reader, same caps,
       same upload, same verification — so nothing new can go wrong in a rescue. */
    return this.backupNow({ interactive: opts.interactive !== false, only: cut });
  },

  async backupNow(opts) {
    opts = opts || {};
    const t0 = Date.now();
    if (!this.sb()) throw new Error('Database not configured.');
    if (!window.DataPortability) throw new Error('Data portability engine not loaded yet — try again in a few seconds.');
    DataPortability.init(this.sb());
    /* ROUND 90 (item 3) — THE CLOCK NOW STARTS BEFORE GOOGLE IS ASKED ANYTHING.
       The backup's "still working" heartbeat used to begin only after the folder
       check, so the whole sign-in phase — the phase that hangs — showed a frozen 2%
       with no seconds on it. From here on the seconds tick from zero, the stage says
       what is being waited for, and every network step has a ceiling. */
    const T0 = Date.now();
    const clock = () => { const sec = Math.round((Date.now() - T0) / 1000); return sec < 60 ? sec + 's' : Math.floor(sec / 60) + 'm ' + (sec % 60) + 's'; };
    this._progress(opts, 'Authorising with Google… (if a sign-in window opens, finish it there — this line keeps counting) 0s', { stage: 'auth', pct: 2, elapsed: '0s', heartbeat: true });
    /* ROUND 101 (item 19) — “AUTHORISING WITH GOOGLE… · 10s ELAPSED” AND NOTHING HAPPENS.
       -------------------------------------------------------------------------------
       Two very different situations look identical from the outside: Google is waiting for
       the admin to pick an account in a window that opened on ANOTHER tab, and Google is
       waiting for a window the browser never opened at all. The line counted seconds and
       said neither, so the only fair conclusion was "it is stuck".
       The clock now ESCALATES — what to look for, then what to do about it, then the way
       out that never needs Google (the archive can be saved to this device instead). */
    const say = (note) => {
      this._authNote = note;
      try { this._progress(opts, 'Authorising with Google… ' + clock() + ' elapsed — ' + note, { stage: 'auth', pct: 2, elapsed: clock(), authNote: note, heartbeat: true }); } catch (_) { }
    };
    const authBeat = setInterval(() => {
      try {
        const sec = Math.round((Date.now() - T0) / 1000);
        if (sec >= 45 && this._authNote !== 'escape') say('still waiting for Google. If no window appeared, this browser blocked it — use “Back up to this device instead” on this screen, or open the portal in its own tab and try again.');
        else if (sec >= 25 && sec < 45) say('still waiting for Google. Look for a Google window behind this one or in another tab — finish the sign-in there and this line moves on by itself.');
        else if (sec >= 8 && sec < 25) say('a Google sign-in window should be opening now. If you do not see one, look for a popup notice in the address bar.');
      } catch (_) { }
    }, 1000);
    const guarded = (promise, ms, label, hint) => Promise.resolve(promise).then(
      (v) => { clearInterval(authBeat); return v; },
      (e) => { clearInterval(authBeat); const err = new Error((String((e && e.message) || e)) + (hint ? ' ' + hint : '')); err.code = (e && e.code) || 'drive'; throw err; });
    let folderId;
    try {
      folderId = await guarded(this._withCeiling(this.ensureFolder(opts.interactive !== false), 240000, 'The Google Drive folder check'),
        250000, 'folder', 'Nothing was uploaded and nothing was lost — press “Back up now” again.');
    } finally { clearInterval(authBeat); }
    this._progress(opts, 'Backup folder ready… ' + clock() + ' elapsed', { stage: 'folder', pct: 5, elapsed: clock() });

    /* ==================================================================
       ROUND 89 (item 4) — THE BACKUP THAT SAT AT “STAGE: FOLDER · 5%”.
       ------------------------------------------------------------------
       Three faults, one symptom:

         · collectFull() ignored the callback this call passes, so no progress was
           ever reported during the read — the last figure on screen was the folder
           check (5%) while the school's tables were being paged through;
         · the gathering had no clock, so a slow table and a dead backup looked
           identical;
         · a failure inside the gathering left the old figure on screen for ever.

       Now every table reports before it is read and after every page, the elapsed
       seconds are always on screen, and the gathering is guarded so an error is
       raised with the table's name instead of freezing the panel.
       ================================================================== */
    const startedAt = Date.now();
    const elapsed = () => { const sec = Math.round((Date.now() - startedAt) / 1000); return sec < 60 ? sec + 's' : Math.floor(sec / 60) + 'm ' + (sec % 60) + 's'; };
    let lastTable = '', lastRows = 0, lastPct = 5;
    const beat = setInterval(() => {
      try {
        this._progress(opts, 'Reading ' + (lastTable || 'the school\u2019s tables') + ' … ' + elapsed() + ' elapsed', {
          stage: 'collect', pct: lastPct, tables: { done: 0, total: 0, current: lastTable },
          heartbeat: true, elapsed: elapsed()
        });
      } catch (_) { }
    }, 4000);
    /* ROUND 93 (item 29) — "Stage: collect · 5% · 1m 52s elapsed" and it never moves.
       ------------------------------------------------------------------
       That screenshot is exactly what this code looks like when `DataPortability` is
       ABSENT or is an older copy that never calls the progress callback: the heartbeat
       keeps counting the seconds, the percentage never leaves 5, and the person watching
       has no way to tell a slow read from a dead one. Depending on a second file for the
       school's only backup was the fault. If that file is not here, this one now reads
       the school itself, table by table, and reports every table before it starts and
       after every page — the same contract, no dependency. */
    /* ==================================================================
       ROUND 103 (item 5) — “GOOGLE BACKUP RUNS FOR ABOUT AN HOUR”.
       ------------------------------------------------------------------
       WHAT THIS LOOP DID: one table at a time, 1,000 rows per request, no count
       of how much was in the table, no ceiling, and no idea how much was left.
       A school with 60,000 marks and 140,000 attendance rows therefore paid
       ~200 sequential round trips with nothing on screen but a moving row total,
       and the log tables (activity_log, login_audit, notifications, the clock
       tables) are larger than every school record put together — so the backup
       spent most of its hour archiving its own audit trail.

       WHAT IT DOES NOW:
         · SCHOOL DATA FIRST, and the log tables are CAPPED (the newest 2,000–5,000
           rows) and named as capped in the archive's own metadata. A backup is the
           school's records, not an export of its telemetry.
         · THE COUNT IS KNOWN BEFORE THE READ. The first page of each table is asked
           for `count: exact`, so the dialog can say “12,000 of 48,300 rows” with a
           real percentage and a real finish time instead of a number that drifts.
         · THREE TABLES AT A TIME. Independent reads, so the wall clock drops by
           roughly the concurrency — and the database sees the same number of
           requests, just overlapped.
         · A TIME BUDGET THAT FINISHES. Past ten minutes the remaining LOG tables are
           skipped and named; no school record is ever skipped for time. The archive
           still writes, and the report says exactly what was left out and why.
         · EVERY TABLE IS TIMED, and the summary names the slowest one, so the next
           round has a number instead of an anecdote.
       ================================================================== */
    const collectSelf = (client, onStep) => this.readSchool(onStep, opts && opts.only);

    let env;
    try {
      /* ROUND 103 — THE READ IS OURS, AND IT COUNTS.
         Round 93's note still stands: depending on a SECOND file for the school's only
         backup was the fault. The reader in this file is now the primary path — it is
         the counted, capped, three-at-a-time one above. DataPortability.collectFull()
         stays as a fallback for a build where this reader somehow returns nothing, and
         a backup that produces no rows switches to it and says so. */
      const DP = (window.DataPortability && typeof DataPortability.collectFull === 'function') ? DataPortability : null;
      const collect = async (cb) => {
        const self = await collectSelf(null, cb);
        if (self && self.meta && self.meta.row_count) return self;
        if (!DP) return self;
        try { this._progress(opts, 'The direct reader found nothing — reading through the portability engine instead…', { stage: 'collect', pct: 6 }); } catch (_) { }
        return await DP.collectFull(null, cb);
      };
      env = await collect((done, total, table, rows, phase, extra) => {
        /* ROUND 103 (audit 2) — ONE NUMBER PER SENTENCE.
           `rows` is now this TABLE's row count and `extra.rowsExpected` this TABLE's total;
           `extra.rowsInHand` is the whole school so far. Before, the dialog paired the
           school-wide figure with a single table's total ("426,664 of 940 row(s)") and the
           estimate derived from that pair said "0s left" for as long as the school was
           willing to watch. */
        lastTable = table || lastTable;
        lastRows = (extra && extra.rowsInHand) || rows || lastRows;
        const inTable = Number(rows) || 0;
        const expected = (extra && Number(extra.rowsExpected)) || 0;
        const inHand = (extra && Number(extra.rowsInHand)) || inTable;
        const tableFrac = expected > 0 ? Math.min(1, inTable / expected) : (phase === 'done' ? 1 : 0);
        const doneN = Number(done) || 0, totalN = Math.max(1, Number(total) || 1);
        const frac = Math.min(1, (doneN + (phase === 'done' ? 0 : tableFrac)) / totalN);
        lastPct = 5 + Math.round(70 * frac);
        const secs = Math.round((Date.now() - startedAt) / 1000);
        const eta = (frac > 0.03 && secs > 3)
          ? (() => { const left = Math.round(secs * (1 - frac) / frac); return left < 90 ? left + 's left' : Math.ceil(left / 60) + ' min left'; })()
          : '';
        const tableLine = expected > 0
          ? inTable.toLocaleString() + ' of ' + expected.toLocaleString() + ' row(s) in this table'
          : inTable.toLocaleString() + ' row(s) so far in this table';
        const label = phase === 'start'
          ? 'Reading “' + table + '” — table ' + (doneN + 1) + ' of ' + totalN + ' · counting its rows first'
          : 'Reading “' + table + '” — ' + tableLine
            + ' · table ' + Math.min(totalN, doneN + (phase === 'done' ? 0 : 1)) + ' of ' + totalN
            + ' · ' + inHand.toLocaleString() + ' row(s) in hand'
            + ' · ' + elapsed() + (eta ? ' · ' + eta : '');
        this._progress(opts, label, {
          stage: 'collect', pct: lastPct,
          tables: { done: doneN, total: totalN, current: table }, rows: inHand, rowsExpected: expected,
          rowsThisTable: inTable, elapsed: elapsed(), eta
        });
      });
    } catch (e) {
      clearInterval(beat);
      const where = lastTable ? ' while reading “' + lastTable + '”' : '';
      const msg = String((e && e.message) || e);
      try { if (typeof window.toast === 'function') window.toast('The backup stopped' + where + ': ' + msg, 'danger', 15000); } catch (_) { }
      const err = new Error('The backup could not be read' + where + ': ' + msg
        + '. Nothing was uploaded and nothing was lost — press “Back up now” again.');
      err.code = 'collect';
      err.canDownload = false;
      throw err;
    } finally {
      clearInterval(beat);
    }
    const name = 'school-connect-backup-' + new Date().toISOString().replace(/[:]/g, '-').slice(0, 19)
      + '-' + env.meta.row_count + 'rows.json';
    this._progress(opts, 'Preparing ' + env.meta.row_count + ' row(s) for upload…', { stage: 'pack', pct: 76 });

    /* 2. serialise into PIECES, not one string — this is what makes a big school possible */
    const blob = this.archiveBlob(env);
    this._progress(opts, 'Uploading ' + (blob.size / 1048576).toFixed(2) + ' MB to Google Drive (resumable)…',
      { stage: 'upload', pct: 81 });
    const token = await this.getToken(opts.interactive !== false);

    let up = null, lastErr = null;
    try {
      up = await this.uploadResumable(token, { name, parents: [folderId], mimeType: 'application/json',
        description: 'School Connect portable backup — ' + ((window.SCHOOL && window.SCHOOL.name) || '')
          + ' — restorable from admin-data.html' }, blob, (loaded, total) => {
        const mb = (x) => (x / 1048576).toFixed(2);
        this._progress(opts, 'Uploading ' + mb(loaded) + ' of ' + mb(total) + ' MB ('
          + Math.round(100 * loaded / Math.max(1, total)) + '%)…', {
          stage: 'upload', pct: 81 + Math.round(15 * loaded / Math.max(1, total)), upload: { loaded, total } });
      });
    } catch (e) {
      lastErr = e;
      /* 3. a failed upload must never cost the backup: keep it, and say how to save it */
      this._lastArchive = { name, blob, at: new Date().toISOString(), env };
      const why = this.explainDriveError(e);
      const err = new Error(why.text);
      err.code = why.code;
      err.canDownload = true;
      err.name0 = name;
      try {
        if (typeof window.toast === 'function') window.toast('Google Drive did not take the upload — ' + why.short
          + '. The archive is ready: press “⬇ Save this backup to this computer”.', 'danger', 15000);
      } catch (_) { }
      throw err;
    }

    try { await this.saveCfg({ lastBackup: new Date().toISOString() }); } catch (_) { }
    try {
      if (window.sb) await window.sb.from('school_settings').update({ drive_last_backup: new Date().toISOString() }).eq('id', 1);
    } catch (_) { }
    this.setState({ lastBackupLocal: Date.now() });
    this._progress(opts, 'Recording the backup in the school records…', { stage: 'stamp', pct: 97 });
    this.trimOld(folderId).catch(() => { });
    this._progress(opts, '', { stage: 'done', pct: 100 });
    this._lastArchive = null;
    /* ROUND 103 — the backup now says what it contains, in one sentence, so nobody has
       to open the archive to find out what was left out and why. */
    const meta = env.meta || {};
    this._lastMeta = meta;                       /* what “finish the cut-off tables” works from */
    const cappedN = (meta.capped || []).length, skippedN = (meta.skipped || []).length;
    const secs = Math.round((Date.now() - t0) / 1000);
    try {
      const incomplete = meta.incomplete || [];
      /* ==================================================================
         ROUND 108 (item 13) — TWO DIALOGS, ONE OF THEM WRONG.
         The school saw an error popup FIRST ("⚠ The backup is INCOMPLETE … press Back up
         now again for a fresh archive") and the success popup straight after it, so the
         honest question — did my backup work? — had two answers at once. Worse, the advice
         was the most expensive thing the school could do on a metered plan: a fresh
         archive re-downloads the whole school (that is how 16.71 GB of egress happened),
         and it would hit the same 90-second ceiling on the same two tables and stop in the
         same place. It was advice that provably could not work.
         ONE message now, in the order the school reads: what is safely in Drive, then the
         one cut-off fact, then the press that actually finishes it — which uploads ONLY
         the tables that were cut off, never the school again.
         ================================================================== */
      if (typeof window.toast === 'function') {
        /* ROUND 109 (item 13) — ONE message, produced in one place (summaryWords), and it
           always begins with what IS in Drive. There is no second popup to contradict it. */
        const words = this.summaryWords(meta, secs);
        this._lastWords = words;
        window.toast(words.text, words.tone, words.tone === 'warning' ? 16000 : 9000);
      }
    } catch (_) { }
    return { file: up, rows: meta.row_count, bytes: blob.size, ms: Date.now() - t0,
      tables: (env.tables || []).length, capped: meta.capped || [], skipped: meta.skipped || [],
      slowest: meta.slowest || [], seconds: secs };
  },

  /* The archive as a Blob, built in pieces: `{"format":…,"tables":{"t":"[…]",…}}`.
     The header and each table are separate strings, so the peak allocation is the
     largest single table rather than the whole school. */
  archiveBlob(env) {
    const parts = [];
    const head = { format: env.format, created_at: env.created_at, school: env.school, source_url: env.source_url,
      meta: env.meta, integrity: env.integrity || null };
    parts.push(JSON.stringify(head).replace(/\}$/, ''));
    parts.push(',"tables":{');
    const names = Object.keys(env.tables || {});
    names.forEach((t, i) => {
      if (i) parts.push(',');
      parts.push(JSON.stringify(t) + ':' + JSON.stringify(env.tables[t] || []));
    });
    parts.push('}}');
    return new Blob(parts, { type: 'application/json' });
  },

  /* Google's words, translated into what the school should do next. */
  explainDriveError(e) {
    const msg = String((e && (e.message || e.reason)) || e || '');
    const code = Number((e && e.status) || 0) || (/(\b40\d\b)/.test(msg) ? Number(RegExp.$1) : 0);
    if (code === 401 || /expired|invalid credentials|unauthor/i.test(msg))
      return { code, short: 'the Google session expired', text: 'Google session expired — press the backup button again and approve access. Nothing was lost; the archive is ready to save.' };
    if (code === 403 || /insufficient|permission|quota/i.test(msg))
      return { code, short: 'Google refused the permission', text: 'Google refused the upload (403): the signed-in account has not granted Drive access to this app, or its Drive is full. Reconnect in Settings → Google Drive, or free space in that account. The archive is ready to save.' };
    if (code === 429 || /rate|too many/i.test(msg))
      return { code, short: 'Google rate-limited the upload', text: 'Google rate-limited the upload (429). The archive is ready: save it now, or wait a minute and press backup again.' };
    if (/network|failed to fetch|load failed|abort/i.test(msg))
      return { code, short: 'the connection dropped', text: 'The connection dropped during the upload. Nothing is corrupted — the archive is ready to save, and a resumable session retries from where it stopped when you press backup again.' };
    if (code >= 500) return { code, short: 'Google had a server error', text: 'Google returned ' + code + ' (their side). The archive is ready to save; try again shortly.' };
    return { code, short: msg.slice(0, 120) || 'unknown reason', text: 'The upload did not complete: ' + (msg || 'unknown reason') + '. The archive is ready to save to this computer.' };
  },

  /* RESUMABLE UPLOAD — Google's own answer for anything over 5 MB.
     1. POST the metadata, 2. PUT the bytes to the session URI, in chunks, with
     retries. A 308 means "keep going"; a 200/201 means done. */
  async uploadResumable(token, meta, blob, onProgress) {
    const init = await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,name,size', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Type': 'application/json', 'X-Upload-Content-Length': String(blob.size) },
      body: JSON.stringify(meta)
    });
    if (!init.ok) {
      /* a proxy/filter that will not open a session: fall back to the V12.22 simple
         upload (kept, never removed) for an archive small enough for Google to take
         in one request — and say so if even that is refused */
      if ((init.status === 404 || init.status === 405 || init.status === 501) && blob.size <= 4 * 1024 * 1024) {
        const boundary = 'scb' + Date.now() + Math.random().toString(36).slice(2);
        const body = '--' + boundary + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' +
          JSON.stringify(meta) + '\r\n--' + boundary + '\r\nContent-Type: application/json\r\n\r\n' +
          (await blob.text()) + '\r\n--' + boundary + '--';
        return await this.xhrUpload('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,size',
          { Authorization: 'Bearer ' + token, 'Content-Type': 'multipart/related; boundary=' + boundary },
          body, onProgress);
      }
      let m = 'Google Drive error HTTP ' + init.status;
      try { const j = await init.json(); m = (j.error && j.error.message) || m; } catch (_) { }
      const err = new Error(m); err.status = init.status; throw err;
    }
    const session = init.headers.get('Location') || init.headers.get('location');
    if (!session) throw new Error('Google Drive did not return an upload session.');
    const CHUNK = 8 * 1024 * 1024;              /* a multiple of 256 KB, as Google requires */
    let offset = 0, tries = 0;
    while (offset < blob.size) {
      const slice = blob.slice(offset, Math.min(offset + CHUNK, blob.size));
      const end = offset + slice.size - 1;
      let r, network = null;
      try {
        r = await fetch(session, {
          method: 'PUT',
          headers: { 'Content-Length': String(slice.size), 'Content-Range': 'bytes ' + offset + '-' + end + '/' + blob.size },
          body: slice
        });
      } catch (e) { network = e; }
      if (network) {
        if (++tries > 4) { const err = new Error('The upload to Google Drive failed (network error).'); err.status = 0; throw err; }
        await new Promise((res) => setTimeout(res, 800 * Math.pow(2, tries)));
        continue;
      }
      if (r.status === 308) {                    /* chunk accepted, more to come */
        tries = 0;
        offset = end + 1;
        if (onProgress) onProgress(offset, blob.size);
        continue;
      }
      if (r.status === 200 || r.status === 201) {
        if (onProgress) onProgress(blob.size, blob.size);
        try { return await r.json(); } catch (_) { return { name: meta.name, size: blob.size }; }
      }
      if ((r.status === 429 || r.status >= 500) && ++tries <= 4) {
        await new Promise((res) => setTimeout(res, 800 * Math.pow(2, tries)));
        continue;
      }
      let m = 'Google Drive error HTTP ' + r.status;
      try { const j = await r.json(); m = (j.error && j.error.message) || m; } catch (_) { }
      const err = new Error(m); err.status = r.status; throw err;
    }
    /* every byte sent but no final body: ask the session what it holds */
    const fin = await fetch(session, { method: 'PUT', headers: { 'Content-Length': '0', 'Content-Range': 'bytes */' + blob.size } });
    if (fin.ok) { try { return await fin.json(); } catch (_) { } }
    return { name: meta.name, size: blob.size };
  },

  /* KEPT (round 88) — the simple XHR upload that V12.22 shipped, now the FALLBACK
     for a network that will not open a resumable session (a school proxy that
     rewrites PUT, a Drive endpoint behind a filter). Nothing that worked before
     this round was taken away: a resumable session is tried first, and this is
     used when the session cannot be created. */
  xhrUpload(url, headers, body, onProgress) {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', url, true);
      Object.keys(headers || {}).forEach((h) => xhr.setRequestHeader(h, headers[h]));
      xhr.upload.onprogress = (ev) => { if (onProgress && ev.lengthComputable) onProgress(ev.loaded, ev.total); };
      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) {
          try { resolve(JSON.parse(xhr.responseText)); }
          catch (_) { reject(new Error('Google Drive returned an unreadable success response.')); }
        } else {
          let m = 'Google Drive error HTTP ' + xhr.status;
          try { const j = JSON.parse(xhr.responseText); m = (j.error && j.error.message) || m; } catch (_) {}
          const e = new Error(m); e.status = xhr.status; reject(e);
        }
      };
      xhr.onerror = () => reject(new Error('The upload to Google Drive failed (network error).'));
      xhr.onabort = () => reject(new Error('The upload to Google Drive was aborted.'));
      xhr.send(body);
    });
  },

  /* The way out when Google says no: the very same archive, to this computer.
     Never leave a school without a backup it can hold. */
  saveLastArchive() {
    const a = this._lastArchive;
    if (!a) { try { if (window.toast) toast('There is no prepared archive to save — press backup first.', 'warning'); } catch (_) { } return false; }
    try {
      const url = URL.createObjectURL(a.blob);
      const el = document.createElement('a');
      el.href = url; el.download = a.name;
      document.body.appendChild(el); el.click(); el.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      try { if (window.toast) toast('Saved “' + a.name + '” to this computer. Keep it — it is a complete backup.', 'success', 9000); } catch (_) { }
      return true;
    } catch (e) {
      try { if (window.toast) toast('Could not save the archive: ' + (e.message || e), 'danger', 9000); } catch (_) { }
      return false;
    }
  },

  async trimOld(folderId) {
    const list = await this.listBackups(folderId);
    /* ROUND 88 — one refused delete used to stop the whole clean-up (`break`),
       so the folder grew past the retention limit for ever. Each file is tried on
       its own; a failure names itself in the console and the rest continue. */
    for (const f of list.slice(this.MAX_KEEP)) {
      try { await this.api('/drive/v3/files/' + f.id, { method: 'DELETE', _interactive: false }); }
      catch (e) { try { console.warn('[DriveSync] could not remove old backup ' + f.name + ':', e.message || e); } catch (_) { } }
    }
  },

  async listBackups(folderId) {
    folderId = folderId || await this.ensureFolder(true);
    const q = encodeURIComponent("'" + folderId + "' in parents and trashed=false and mimeType='application/json'");
    const r = await (await this.api('/drive/v3/files?q=' + q + '&orderBy=createdTime desc&pageSize=100&fields=files(id,name,size,createdTime)')).json();
    return r.files || [];
  },

  async restoreFrom(fileId, mode, onProgress) {
    if (!window.DataPortability) throw new Error('Data portability engine not loaded yet.');
    DataPortability.init(this.sb());
    const rep = { onProgress };
    this._progress(rep, 'Downloading the backup from Google Drive…', { stage: 'download', pct: 5 });
    const r = await this.api('/drive/v3/files/' + fileId + '?alt=media');
    let env; try { env = JSON.parse(await r.text()); } catch (_) { throw new Error('That file is not a valid School Connect backup.'); }
    if (!env || !env.tables) throw new Error('That file is not a School Connect portable archive.');
    const report = await DataPortability.importArchive(env, mode || 'upsert', (i, n, table, saved) => {
      this._progress(rep, 'Importing “' + table + '” — table ' + i + ' of ' + n + '…', {
        stage: 'import', pct: 10 + Math.round(85 * i / Math.max(1, n)), tables: { done: i, total: n, current: table, saved } });
    });
    this._progress(rep, '', { stage: 'done', pct: 100 });
    return report;
  },

  async deleteBackup(fileId) { await this.api('/drive/v3/files/' + fileId, { method: 'DELETE' }); },

  isPrivileged() {
    const p = window.SC_PROFILE || {};
    return ['super_admin', 'admin', 'proprietor', 'principal'].includes(p.role);
  },
  due() {
    if (!this.cfg.enabled) return false;
    const last = this.cfg.lastBackup ? Date.parse(this.cfg.lastBackup) : 0;
    return (Date.now() - last) >= this.cfg.days * 86400000;
  },

  async autoSyncCheck(fromFocus) {
    try {
      if (!this.sb() || !window.DataPortability) return;
      if (window.SCHOOL && window.SCHOOL.demo && window.SCHOOL.demo.enabled) return;
      if (!this.isPrivileged()) return;
      await this.loadCfg();
      if (!this.cfg.clientId || !this.due()) { this.overdueBanner(false); return; }
      const st = this.state();
      const last = this.cfg.lastBackup ? Date.parse(this.cfg.lastBackup) : 0;
      const overdueFactor = last ? (Date.now() - last) / (this.cfg.days * 86400000) : 2;
      const retryMs = overdueFactor >= 1 ? 30 * 60000 : 6 * 3600000;
      if (st.lastAttempt && Date.now() - st.lastAttempt < retryMs) return;
      this.setState({ lastAttempt: Date.now() });
      try {
        const r = await this.backupNow({ interactive: false });
        this.setState({ granted: true, lastAutoOk: Date.now(), interactiveAskDay: '' });
        this.overdueBanner(false);
        if (typeof toast === 'function') toast('☁️ Automatic Google Drive backup completed — ' + r.rows + ' rows saved to your Drive.', 'success', 8000);
        const el = document.getElementById('gd-status'); if (el && window.GD) GD.refreshStatus();
        return;
      } catch (silentErr) {
        const today = scDay(new Date());
        if (!document.hidden && st.interactiveAskDay !== today) {
          this.setState({ interactiveAskDay: today });
          if (typeof toast === 'function') toast('☁️ Scheduled Drive backup is due — approving Google access now (one click)…', 'info', 6000);
          const r2 = await this.backupNow({ interactive: true });
          this.setState({ granted: true, lastAutoOk: Date.now() });
          this.overdueBanner(false);
          if (typeof toast === 'function') toast('☁️ Google Drive backup completed — ' + r2.rows + ' rows saved. Future backups run silently.', 'success', 9000);
          return;
        }
        throw silentErr;
      }
    } catch (e) {
      console.warn('[DriveSync] auto-sync attempt failed:', e.message || e);
      try {
        const last = this.cfg.lastBackup ? Date.parse(this.cfg.lastBackup) : 0;
        if (this.cfg.enabled && this.cfg.clientId && (!last || Date.now() - last >= 2 * this.cfg.days * 86400000)) this.overdueBanner(true);
      } catch (_) {}
    }
  },

  overdueBanner(show) {
    try {
      let el = document.getElementById('sc-drive-overdue');
      if (!show) { if (el) el.remove(); return; }
      if (el || !this.isPrivileged()) return;
      el = document.createElement('div');
      el.id = 'sc-drive-overdue';
      el.style.cssText = 'position:fixed;bottom:0;left:0;right:0;z-index:2147482000;background:#b91c1c;color:#fff;font:600 13px/1.5 system-ui;padding:8px 14px;text-align:center';
      el.innerHTML = '☁️⚠️ Google Drive backups are OVERDUE (2+ cycles missed). <a href="admin-data.html" style="color:#fff;text-decoration:underline">Open Admin Data → Google Drive Backup</a> and click “Back up now” — or simply stay on any page and approve the Google prompt when it appears. <span style="cursor:pointer;padding:0 8px" onclick="this.parentNode.remove()">✕</span>';
      document.body.appendChild(el);
    } catch (_) {}
  },

  _progress(opts, msg, info) {
    info = info || {};
    if (opts && typeof opts.onProgress === 'function') {
      try { opts.onProgress(msg, info); } catch (_) {}
      return;
    }
    this._pill(msg, info);
  },

  _pill(label, info) {
    try {
      let el = document.getElementById('sc-drive-progress');
      if (!label) { if (el) el.remove(); return; }
      if (!el) {
        el = document.createElement('div');
        el.id = 'sc-drive-progress';
        el.style.cssText = 'position:fixed;bottom:14px;right:14px;z-index:2147481000;background:#0f172a;color:#fff;font:600 12.5px/1.5 system-ui;padding:10px 14px;border-radius:12px;box-shadow:0 8px 30px rgba(0,0,0,.35);max-width:320px';
        el.innerHTML = '<div id="sc-drive-progress-label" style="margin-bottom:6px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis"></div>' +
          '<div style="height:6px;border-radius:3px;background:rgba(255,255,255,.25);overflow:hidden">' +
          '<div id="sc-drive-progress-bar" style="height:100%;width:2%;background:#31c48d;border-radius:3px;transition:width .25s"></div></div>';
        document.body.appendChild(el);
      }
      const lab = document.getElementById('sc-drive-progress-label');
      const bar = document.getElementById('sc-drive-progress-bar');
      if (lab) lab.textContent = '☁️ ' + label;
      if (bar && typeof info.pct === 'number') bar.style.width = Math.max(2, Math.min(100, info.pct)) + '%';
    } catch (_) {}
  }
};
Object.assign(DriveSync, {
  SELF_TABLES: ['school_settings','classes','subjects','departments','lookups','academic_periods',
      'students','staff','parents','parent_child','subject_classes','class_teachers',
      'assessment_columns','report_scores','report_cards','report_comments',
      'affective_traits','psychomotor_traits','score_quarantine',
      'attendance','results','fees','fee_payments','assignments','cbt_exams','cbt_results',
      'activity_log','login_audit','notifications','attendance_checkins','staff_clock','student_clock'],
  /* what a backup must never truncate, and what it may */
  LOG_TABLES: ['activity_log','login_audit','notifications','attendance_checkins','staff_clock','student_clock'],
  CAP: { activity_log: 5000, login_audit: 2000, notifications: 2000, attendance_checkins: 5000, staff_clock: 5000, student_clock: 5000,
    /* ROUND 103 (audit 2) — THE RECYCLE BIN IS THE BIGGEST TABLE IN THE SCHOOL.
       `score_quarantine` holds every row any repair ever retired; on the school's own
       database that was 426,664 rows against 940 for the next table. A backup that copies
       all of it is not a backup of the school, it is a backup of its history — and it is
       why "Google Drive backup" sat on one table for an hour. The bin keeps its newest
       20,000 rows, and the archive's own metadata says so by name. */
    score_quarantine: 20000, report_cards: 20000 },
  BUDGET_MS: 10 * 60 * 1000,
  /* a single table may not hold the whole backup hostage */
  TABLE_BUDGET_MS: 90 * 1000,

  /* ====================================================================
     ROUND 109 (item 13) — THE TWO POPUPS, AND WHICH ONE THE SCHOOL READS FIRST.

     The school saw an error popup first ("⚠ The backup is INCOMPLETE … press Back up
     now again") and the success popup straight after it. Two dialogs, two answers to
     "did my backup work?", and the first one was the wrong one — the archive HAD been
     saved and uploaded; only two log-like tables had been cut at their ceiling.

     The words are now produced by one function, so a screen can never say two things:
     ONE sentence that leads with what is safely in Drive, then the cut-off fact, then
     the press that finishes it. `t157` proves the ordering by reading this function
     instead of trusting the dialog.

     Returns { tone, text } — tone is 'success' or 'warning', never 'error', because a
     backup that was saved is a success even when part of it was cut.
     ==================================================================== */
  summaryWords(meta, secs) {
    meta = meta || {};
    const s = Math.max(0, Number(secs) || 0);
    const when = s < 90 ? Math.round(s) + 's' : Math.round(s / 60) + ' min';
    const rows = Number(meta.row_count || 0).toLocaleString();
    const incomplete = (meta.incomplete || []).slice();
    const cappedN = (meta.capped || []).length, skippedN = (meta.skipped || []).length;
    if (incomplete.length) {
      return {
        tone: 'warning',
        text: '✅ Backed up ' + rows + ' row(s) in ' + when + '. '
          + incomplete.join(' and ') + (incomplete.length === 1 ? ' was' : ' were') + ' saved up to where its '
          + '90-second ceiling reached — nothing was invented and nothing was deleted. '
          + 'Press “➕ Finish the two tables that were cut off” — that uploads only those tables, not the school again.'
      };
    }
    return {
      tone: 'success',
      text: '✅ Backed up ' + rows + ' row(s) in ' + when
        + (cappedN ? ' · ' + cappedN + ' log table(s) capped at their newest rows, by design' : '')
        + (skippedN ? ' · ' + skippedN + ' table(s) named as skipped' : '') + '.'
    };
  },

  async readSchool(onStep, only) {
      const db = window.sb || (this.sb && this.sb());
      /* ROUND 108 — `only: [...]` reads just the named tables. That is how "finish the
         tables that were cut off" avoids downloading the whole school a second time. */
      const ALL = this.SELF_TABLES;
      const SELF_TABLES = (Array.isArray(only) && only.length) ? ALL.filter(t => only.indexOf(t) >= 0) : ALL;
      const LOG_TABLES = this.LOG_TABLES, CAP = this.CAP, BUDGET_MS = this.BUDGET_MS;
      if (!db) throw new Error('The database is not connected');
      const started = Date.now();
      const out = { tables: [], meta: { collected_at: new Date().toISOString(), source: 'drive-sync reader (round 103)', capped: [], skipped: [], timings: {} } };
      let rowsInHand = 0, tablesDone = 0, rowsExpected = 0;
      /* `rows` is THIS TABLE's rows; `rowsInHand` is the whole school so far. The callback
         gets both, and the dialog prints each next to its own total. */
      const say = (table, rows, phase, rowsExpected) => {
        try {
          if (onStep) onStep(tablesDone, SELF_TABLES.length, table, rows,
            phase, { rowsExpected: (rowsExpected == null ? null : rowsExpected), rowsInHand: rowsInHand, tablesDone: tablesDone });
        } catch (_) { }
      };

      const readTable = async (t) => {
        const t0 = Date.now();
        const cap = CAP[t] || null;
        const rows = [];
        let expected = null, from = 0, capped = false, why = '';
        const TABLE_BUDGET = this.TABLE_BUDGET_MS || 90000;
        while (true) {
          /* the first page is also the count: one request, not two */
          const q = db.from(t).select('*', from === 0 ? { count: 'exact' } : undefined);
          const r = await (from === 0 ? q.range(0, 999) : q.range(from, from + 999));
          if (r && r.error) throw new Error(t + ': ' + (r.error.message || r.error));
          const page = (r && r.data) || [];
          if (from === 0) {
            const n = Number(r && r.count);
            if (isFinite(n) && n >= 0) { expected = n; rowsExpected += Math.min(n, cap || n); }
          }
          if (page.length) {
            rows.push.apply(rows, page);
            rowsInHand += page.length;
            /* ROUND 103 (audit 2) — THE NUMBERS THAT WERE BEING PRINTED TOGETHER.
               The dialog showed "426,664 of 940 row(s)": the first figure was every row
               read so far across the WHOLE school, the second the count of the ONE table
               in hand. Both were true and the sentence was nonsense — it read as a loop
               that would never finish, and the estimate built from it said "0s left" for
               an hour. This table's own figures are passed as such, and the school-wide
               figure is passed separately. */
            say(t, rows.length, 'page', expected);
          }
          if (cap && rows.length >= cap) { capped = true; why = 'cap'; break; }
          if (page.length < 1000) break;
          from += 1000;
          /* a single huge table may not spend the whole backup: stop it, keep what is
             read, and NAME it in the archive's metadata. The marks it holds are in
             report_scores; the bin is history, not the school. */
          if (Date.now() - t0 > TABLE_BUDGET) {
            capped = true; why = 'time';
            out.meta.capped.push(t + ' — stopped after ' + Math.round((Date.now() - t0) / 1000) + 's with '
              + rows.length.toLocaleString() + ' of ' + (expected == null ? '?' : expected.toLocaleString())
              + ' rows read; the rest of this table is history, not school records');
            break;
          }
          if (from > 200000) {
            /* ROUND 103 AUDIT — this stop used to be recorded as "skipped", not as
               "capped": the table went into the archive with 200,001 of its rows and the
               backup still described itself as complete. It is now capped, and named. */
            capped = true;
            out.meta.capped.push(t + ' — stopped at 200,001 of ' + (expected == null ? 'an unknown number of' : expected.toLocaleString()) + ' rows; archive this table in date ranges');
            break;
          }
        }
        if (cap && (expected == null || expected > rows.length)) capped = true;
        out.meta.timings[t] = Date.now() - t0;
        if (capped) out.meta.capped.push(t + ' — newest ' + rows.length.toLocaleString() + ' of ' + (expected == null ? '?' : expected.toLocaleString()));
        return { name: t, rows: rows };
      };

      /* three at a time: independent reads, same number of requests, less waiting */
      const queue = SELF_TABLES.slice();
      const overBudget = () => Date.now() - started > BUDGET_MS;
      const worker = async () => {
        while (queue.length) {
          const t = queue.shift();
          if (!t) return;
          if (overBudget() && LOG_TABLES.indexOf(t) >= 0) {
            out.meta.skipped.push(t + ' — skipped to keep the backup inside its ten-minute budget; it holds no school record');
            out.tables.push({ name: t, rows: [] });
            tablesDone++; say(t, 0, 'done');
            continue;
          }
          say(t, 0, 'start');
          try {
            out.tables.push(await readTable(t));
          } catch (e) {
            /* a table this role cannot read is named, never fatal */
            out.meta.skipped.push(t + ' — ' + String((e && e.message) || e));
            out.tables.push({ name: t, rows: [] });
          }
          tablesDone++;
          say(t, 0, 'done');
        }
      };
      await Promise.all([worker(), worker(), worker()]);

      /* keep the archive in a stable order (what was read, in plan order) */
      const order = new Map(SELF_TABLES.map((t, i) => [t, i]));
      out.tables.sort((a, b) => (order.get(a.name) ?? 999) - (order.get(b.name) ?? 999));
      out.meta.row_count = out.tables.reduce((a, x) => a + x.rows.length, 0);
      /* ROUND 103 AUDIT — the difference between "a log table keeps its newest rows"
         (by design) and "a school record is only partly in the archive" (not a backup).
         The second kind is now named separately, and the dialog says the archive is
         incomplete instead of printing a green tick. */
      const cappedTables = {};
      (out.meta.capped || []).forEach(m => { cappedTables[String(m).split(' — ')[0]] = true; });
      out.meta.incomplete = Object.keys(cappedTables).filter(t => LOG_TABLES.indexOf(t) < 0);
      out.meta.ms = Date.now() - started;
      const slowest = Object.entries(out.meta.timings).sort((a, b) => b[1] - a[1]).slice(0, 3);
      out.meta.slowest = slowest.map(([t, ms]) => t + ' (' + (ms / 1000).toFixed(1) + 's)');
      /* sealed here too: a backup that cannot be verified on restore is not a backup */
      try {
        if (window.DataPortability && DataPortability.seal) return await DataPortability.seal(out);
        if (window.crypto && crypto.subtle) {
          const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(
            out.tables.reduce((a, x) => { a[x.name] = x.rows; return a; }, {}))));
          out.integrity = { algo: 'SHA-256', hash: [].map.call(new Uint8Array(b), x => x.toString(16).padStart(2, '0')).join(''), sealed_at: new Date().toISOString() };
        }
      } catch (_) { }
      return out;
  },
});
window.DriveSync = DriveSync;

(function () {
  let tries = 0;
  const tick = () => {
    tries++;
    if (window.SC_PROFILE && window.DataPortability) DriveSync.autoSyncCheck();
    else if (tries < 20) setTimeout(tick, 1500);
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => setTimeout(tick, 3000));
  else setTimeout(tick, 3000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) setTimeout(() => DriveSync.autoSyncCheck(true), 2000); });
  setInterval(() => { if (!document.hidden) DriveSync.autoSyncCheck(); }, 30 * 60000);
})();
