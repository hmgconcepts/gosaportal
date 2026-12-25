#!/usr/bin/env python3
"""V12.90 — THE CBT CLOCK, REBUILT AROUND ONE HONEST NUMBER.

What the school reported (round 36, item 2)
-------------------------------------------
"Students doing a 25-minute paper see TIME UP at about 20 minutes and 00:00
blinks, but they can still work. Now, worse, at 00:00 they can do nothing at all
even though their time is not finished. And when the next student logs into the
same machine, the duration is ambiguous — sometimes they cannot do anything."

What is actually wrong (four faults, all in this page)
-----------------------------------------------------
1. `resyncClock()` overwrote the candidate's own clock with the PAPER WINDOW's
   remaining time:

       this.deadline = this.now() + Number(state.seconds_left || 0) * 1000;

   `sc_cbt_window_state` returns `seconds_left` as "seconds until the paper
   closes", and returns **null** when the paper has no closing time at all
   (`Number(null || 0)` → 0). So:
     · an open paper (no start/closing time) collapsed to **deadline = now**, i.e.
       00:00 the instant the learner returned to the tab → time-up → frozen;
     · a paper with a window closing 20 minutes after the class start clamped a
       25-minute candidate to 20 minutes → "time up at 20 of 25".
   And resync runs on every `online`, every `connectionchange` and **every
   visibilitychange** — i.e. every time a learner looks away and back.

2. The clock was re-derived from a *relative* number every time, so it could move
   BACKWARDS. Nothing in the page ever moved it forwards again.

3. The skew correction re-based `now()` but not `deadline`, so correcting a wrong
   device clock silently added or removed exactly the correction from the paper.

4. Identity keys fell back to `'anon'` (`deadlineKey`, `lockKey`, `outboxKey`,
   draft): on an open paper with no admission number typed, two different
   learners shared ONE saved clock, ONE draft, ONE client_ref and ONE device lock
   — the second learner inherited the first one's expired clock (dead 00:00) or
   the first one's submission reference (the server said "already submitted").

5. Freezing was irreversible: `timeUp()` moved every input to readonly and there
   was no path back, so a wrong 00:00 locked the paper for the rest of the
   sitting.

The fix
-------
One number decides the sitting: `deadline` = the learner's own start + the
paper's own length (summed over subjects when the paper carries per-subject
minutes), capped only by a closing time the SCHOOL typed (`close_at`).

  · a resync may correct the skew and may CLOSE the paper when the school closed
    it — it may never shorten the learner's clock;
  · the deadline may only ever move FORWARD (interruption credit, skew
    correction applied to both sides, self-heal of a previously shortened
    clock) — never backward;
  · every identity key is keyed on the learner (ad mission number, else the name
    they typed) so one device can host many candidates safely;
  · a paper that finds itself at 00:00 with time genuinely left un-freezes itself
    and says so;
  · the header states the three facts an invigilator needs: length, start, and the
    school-clock end time.

Run from the repo root: python3 tools/apply-round37-cbt-clock.py
"""
import sys

P = 'cbt-exam.html'
src = open(P, encoding='utf-8').read()
before = len(src)
applied = []


def sub(old, new, label):
    global src
    n = src.count(old)
    if n != 1:
        sys.exit('ABORT %s — matched %d times' % (label, n))
    src = src.replace(old, new, 1)
    applied.append(label)


# ---------------------------------------------------------------------------
# 1. the clock arithmetic, in one place
# ---------------------------------------------------------------------------
ANCHOR = "  Exam.now = function(){ return Date.now() + (this.serverSkew || 0); };"
CLOCK = r"""  /* the school's clock, not the device's — and a clock that cannot be NaN */
  Exam.now = function(){
    const sk = Number(this.serverSkew);
    return Date.now() + (Number.isFinite(sk) ? sk : 0);
  };

  /* ==================================================================
     V12.90 (item 2) — THE CLOCK
     ------------------------------------------------------------------
     Every question about time on this page is answered here and nowhere
     else, so the header, the tick, the resync and the freeze can never
     disagree about how long a paper is or when it ends.
     ================================================================== */

  /* who this sitting belongs to. NEVER 'anon': two open-paper candidates on one
     laptop must not share a key. */
  Exam.identityRef = function(){
    const st = this.student || {};
    const raw = String(st.id_ref || '').trim() || String(st.name || '').trim() || 'guest';
    return raw.toUpperCase().replace(/[^A-Z0-9]/g,'').slice(0,14) || 'GUEST';
  };

  /* the paper's own length, in milliseconds.
     A multi-subject paper can carry per-subject minutes; when it does, the
     sitting is their sum so that EVERY subject gets its own time. When it does
     not (the normal case) every subject shares the paper's one clock. */
  Exam.durationMs = function(){
    const d = this.data || {};
    try {
      const map = d.subject_minutes || d.subject_times || null;
      if (map && typeof map === 'object' && !Array.isArray(map)) {
        const vals = Object.keys(map).map(k => Number(map[k])).filter(n => Number.isFinite(n) && n > 0);
        if (vals.length) return Math.round(vals.reduce((a,b) => a+b, 0) * 60000);
      }
      if (Array.isArray(d.sections) && d.sections.length) {
        const mins = d.sections.map(s => Number(s && (s.minutes != null ? s.minutes : s.duration)));
        if (mins.every(n => Number.isFinite(n) && n > 0)) return Math.round(mins.reduce((a,b) => a+b, 0) * 60000);
      }
    } catch(_) {}
    let m = Number(d.duration_min || d.duration || 0);
    if (!Number.isFinite(m) || m <= 0) m = 45;
    if (m > 24*60) m = m/60;            /* a duration typed in seconds (1500) is 25 minutes */
    return Math.round(m * 60000);
  };

  /* the only end this page may never cross: a closing time the SCHOOL typed.
     A closing time the server merely derives from start + duration is not a
     clamp on a candidate who arrived late — it is when new entries stop. */
  Exam.hardCloseAt = function(){
    const raw = (this.data && (this.data.close_at || this.data.closes_at_explicit)) || null;
    if (!raw) return 0;
    const t = new Date(raw).getTime();
    return Number.isFinite(t) ? t : 0;
  };

  Exam.creditCapMs = function(){ return 30 * 60 * 1000; };

  Exam.remainingMs = function(){
    const d = Number(this.deadline || 0);
    if (!Number.isFinite(d) || !d) return this.durationMs();
    return Math.max(0, d - this.now());
  };

  /* persist the one number, in the one place */
  Exam.writeDeadline = function(){
    try { localStorage.setItem(this.deadlineKey(), String(this.deadline)); } catch(_) {}
    try { this.saveSitting(); } catch(_) {}
  };

  /* move the end by an amount — the ONLY way the clock changes after it starts.
     Never negative in practice: every caller passes a credit or a skew delta. */
  Exam.shiftDeadline = function(deltaMs){
    const dt = Number(deltaMs);
    if (!Number.isFinite(dt) || !dt) return 0;
    const was = Number(this.deadline || 0);
    if (!Number.isFinite(was) || !was) { this.deadline = this.now() + this.durationMs(); }
    else this.deadline = was + dt;
    this.remaining = Math.max(0, Math.ceil(this.remainingMs()/1000));
    this.writeDeadline();
    return dt;
  };

  /* DECIDE THE CLOCK FOR THIS SITTING — once, at start.
     A saved sitting is honoured only when it provably belongs to this learner,
     this paper and this duration; and even then the end it advertises is never
     allowed to be EARLIER than the time this learner had actually earned
     (start + length + handed-back minutes). That single rule is what un-sticks a
     device whose clock was shortened by the old resync bug. */
  Exam.claimClock = function(key){
    const dur = this.durationMs();
    this._paperDurationMs = dur;
    const hard = this.hardCloseAt();
    const now = this.now();
    const cap = this.creditCapMs();
    const saved = this.savedSitting(key || this.deadlineKey());
    let deadline = 0, startedAt = 0, credits = 0;
    if (saved) {
      const sd = Number(saved.deadline || 0);
      startedAt = Number(saved.started_at || 0);
      credits = Number(saved.credits || 0);
      if (sd > now && (sd - now) <= dur + cap) {
        deadline = sd;
        /* self-heal: what this learner had EARNED by then */
        if (startedAt > 0) {
          const earned = startedAt + dur + Math.min(credits, cap);
          if (earned > deadline) deadline = earned;
        }
      }
    }
    if (!deadline) {
      deadline = now + dur;
      startedAt = now;
      credits = 0;
      try { localStorage.removeItem(key + '-state'); } catch(_) {}
      try { localStorage.removeItem(key + '-hb'); } catch(_) {}
    }
    if (hard && hard > 0 && hard > now && deadline > hard) deadline = hard;
    this.deadline = deadline;
    this.startTs = startedAt || (deadline - dur);
    this._paperCreditsMs = credits;
    this.interruptTotalMs = credits;
    this.remaining = Math.max(0, Math.ceil((deadline - now)/1000));
    this.writeDeadline();
    return { deadline, startedAt: this.startTs, durationMs: dur, credits };
  };

  /* the three facts an invigilator needs, in the header */
  Exam.clockNote = function(){
    const dur = Math.round(this.durationMs()/60000);
    const st = this.startTs || (this.deadline - this.durationMs());
    const end = Number(this.deadline || 0);
    const hhmm = (t) => {
      if (!Number.isFinite(t) || !t) return '—';
      try {
        const d = new Date(t);
        return String(d.getHours()).padStart(2,'0') + ':' + String(d.getMinutes()).padStart(2,'0');
      } catch(_) { return '—'; }
    };
    const subs = (this.subjectList ? this.subjectList() : []).length;
    return (subs > 1 ? subs + ' subjects · one clock · ' : '')
      + dur + ' min · started ' + hhmm(st) + ' · ends ' + hhmm(end) + ' (school time)';
  };

  /* the subjects in this paper, in order — used for the clock note and for the
     "every subject gets its own time" statement */
  Exam.subjectList = function(){
    const out = [];
    (this.qs() || []).forEach(q => {
      const s = String((q && (q.section || q.subject)) || 'General').trim() || 'General';
      if (!out.includes(s)) out.push(s);
    });
    return out;
  };

  /* A PAPER THAT FINDS ITSELF AT 00:00 WITH TIME LEFT IS RELEASED.
     Nothing about a bad line, a closed lid, a resync or a second learner on the
     device may end a paper that still has time on it. */
  Exam.recoverClock = function(why){
    if (this._done) return false;
    const left = this.remainingMs();
    const grace = 1500;
    if (left <= grace) return false;
    const wasFrozen = !!this._timeUpShown;
    this.remaining = Math.max(0, Math.ceil(left/1000));
    if (wasFrozen) {
      this._timeUpShown = false;
      this.frozenAnswers = null;
      this.frozenAt = null;
      try { const o = document.getElementById('sc-timeup'); if (o) o.remove(); } catch(_) {}
      try {
        document.querySelectorAll('.option-label').forEach(el => {
          el.style.pointerEvents = ''; el.style.opacity = ''; el.style.cursor = '';
        });
        document.querySelectorAll('textarea, input').forEach(el => {
          el.removeAttribute('readonly'); el.style.background = '';
        });
      } catch(_) {}
      (this.interruptLog = this.interruptLog || []).push({
        at: new Date().toISOString(), why: 'clock_recovered',
        detail: String(why || 'the paper still had time'), restored_ms: Math.round(left)
      });
      try { toast('⏱ Your clock was corrected — you still have ' + Math.ceil(left/60000) + ' minute(s). The paper is open again.', 'success', 12000); } catch(_) {}
      try { this.tick(); } catch(_) {}
    }
    return wasFrozen;
  };

"""
sub(ANCHOR, CLOCK, 'the clock arithmetic (duration, hard close, claim, recover)')

# ---------------------------------------------------------------------------
# 2. keys that are keyed on the learner, never on 'anon'
# ---------------------------------------------------------------------------
sub("""  Exam.deadlineKey = function(code){
    const c = String(code || (this.data && this.data.code) || '').toUpperCase().replace(/[^A-Z0-9]/g,'');
    const st = String((this.student && this.student.id_ref) || this.clientRef || 'anon').toUpperCase().replace(/[^A-Z0-9]/g,'').slice(0,12);
    return 'cbt-deadline-' + c + '-' + st;
  };""",
    """  Exam.deadlineKey = function(code){
    const c = String(code || (this.data && this.data.code) || '').toUpperCase().replace(/[^A-Z0-9]/g,'');
    /* V12.90 — keyed on the LEARNER. The old fallback was `clientRef || 'anon'`,
       and for an open paper with no admission number typed that meant every
       candidate on the device shared one saved clock (and one draft, and one
       submission reference). */
    return 'cbt-deadline-' + c + '-' + this.identityRef();
  };""",
    'deadlineKey is identity-scoped')

sub("""  Exam.lockKey = function(){
    const c = String((this.data && this.data.code) || '').toUpperCase().replace(/[^A-Z0-9]/g,'');
    const st = String((this.student && this.student.id_ref) || this.clientRef || 'anon').toUpperCase().replace(/[^A-Z0-9]/g,'').slice(0,12);
    return 'cbt-active-' + c + '-' + st;
  };""",
    """  Exam.lockKey = function(){
    const c = String((this.data && this.data.code) || '').toUpperCase().replace(/[^A-Z0-9]/g,'');
    return 'cbt-active-' + c + '-' + this.identityRef();
  };""",
    'lockKey is identity-scoped')

sub("""  Exam.outboxKey = function(){
    const code = String((this.data && this.data.code) || '').toUpperCase().replace(/[^A-Z0-9]/g,'');
    const stu  = String((this.student && this.student.id_ref) || this.clientRef || 'anon').toUpperCase().replace(/[^A-Z0-9]/g,'').slice(0,14);
    return 'cbt-outbox-' + code + '-' + stu;
  };""",
    """  Exam.outboxKey = function(){
    const code = String((this.data && this.data.code) || '').toUpperCase().replace(/[^A-Z0-9]/g,'');
    return 'cbt-outbox-' + code + '-' + this.identityRef();
  };""",
    'outboxKey is identity-scoped')

# ---------------------------------------------------------------------------
# 3. the sitting stamp carries what the clock needs
# ---------------------------------------------------------------------------
sub("""  Exam.sittingStamp = function(){
    return {
      student: String((this.student && this.student.id_ref) || '').trim().toUpperCase(),
      exam: String((this.data && this.data.id) || '').trim(),
      duration: Number((this.data && (this.data.duration_min || this.data.duration)) || 0),
      client: String(this.clientRef || '')
    };
  };""",
    """  Exam.sittingStamp = function(){
    return {
      student: this.identityRef(),
      exam: String((this.data && this.data.id) || '').trim(),
      duration: Math.round(this.durationMs() / 60000),
      client: String(this.clientRef || '')
    };
  };""",
    'the sitting stamp uses the same identity and the same duration')

sub("""  Exam.saveSitting = function(){
    try{
      const st = this.sittingStamp();
      st.deadline = this.deadline;
      st.saved_at = Date.now();
      localStorage.setItem(this.deadlineKey() + '-state', JSON.stringify(st));
    }catch(_){}
  };""",
    """  Exam.saveSitting = function(){
    try{
      const st = this.sittingStamp();
      st.deadline = this.deadline;
      st.started_at = this.startTs || 0;
      st.credits = this.interruptTotalMs || 0;
      st.duration_ms = this.durationMs();
      st.saved_at = Date.now();
      localStorage.setItem(this.deadlineKey() + '-state', JSON.stringify(st));
    }catch(_){}
  };""",
    'the saved sitting records the start and the credits')

sub("""      if(String(st.student||'') && String(now.student||'') && String(st.student)!==String(now.student)) return null; /* a different learner */""",
    """      if(String(st.student||'') !== String(now.student||'')) return null;    /* a different learner — always disqualifying now */""",
    'a sitting stamped for another learner is never honoured')

# ---------------------------------------------------------------------------
# 4. the boot claim
# ---------------------------------------------------------------------------
sub("""    /* V12.88 (item 8b) — a restored deadline must belong to THIS learner, THIS
       paper and THIS duration, or a clean full clock starts. Anything else is a
       clock the candidate never earned. */
    this._paperDurationMs = ((data.duration_min || data.duration || 45) * 60 * 1000);
    const _savedSit = this.savedSitting(_deadlineKey);
    const _savedDeadline = _savedSit ? Number(_savedSit.deadline || 0) : 0;
    if(_savedDeadline && _savedDeadline>this.now() && _savedDeadline - this.now() < this._paperDurationMs*2){
      this.deadline=_savedDeadline;
      this.startTs=this.now()-(this._paperDurationMs-(this.deadline-this.now()));
    }else{
      this.deadline = this.now() + this._paperDurationMs;
      try{ localStorage.setItem(_deadlineKey, String(this.deadline)); }catch(_){}
      /* the stale keys are cleared, so the next learner on this device cannot
         read a clock that was never theirs */
      try{ localStorage.removeItem(_deadlineKey + '-state'); }catch(_){}
    }""",
    """    /* V12.90 (item 2) — ONE DECISION, ONE PLACE.
       A restored deadline must belong to THIS learner, THIS paper and THIS
       duration, and it may never be earlier than the time this learner actually
       earned (start + length + minutes handed back). `claimClock` owns that rule
       and is the only thing that decides when this paper ends. */
    this.claimClock(_deadlineKey);""",
    'boot claims the clock through claimClock()')

# ---------------------------------------------------------------------------
# 5. the resync may not touch the learner's remaining time
# ---------------------------------------------------------------------------
sub("""    if (state.state === 'expired' || state.state === 'closed' || state.state === 'archived') {
      this.netBanner('off', '⛔ This paper closed while your connection was down ('
        + (state.message || 'the school closed it') + '). Your answers are still on this device — send them now and your tutor will see them.');
      if (typeof this.timeUp === 'function') { try { this.timeUp(); } catch (_) {} }
      return state;
    }
    /* still open: the countdown is re-based, and a queued submission is retried */
    try { if (this.deadline) { this.deadline = this.now() + Math.max(0, Number(state.seconds_left || 0)) * 1000; this.tick(); } } catch (_) {}""",
    """    if (state.state === 'expired' || state.state === 'closed' || state.state === 'archived') {
      this.netBanner('off', '⛔ This paper closed while your connection was down ('
        + (state.message || 'the school closed it') + '). Your answers are still on this device — send them now and your tutor will see them.');
      if (typeof this.timeUp === 'function') { try { this.timeUp('server_closed'); } catch (_) {} }
      return state;
    }
    /* ==============================================================
       V12.89 and earlier did this here:

           this.deadline = this.now() + Number(state.seconds_left || 0) * 1000;

       `seconds_left` is when the PAPER closes, not when this candidate's
       time runs out — and it is null on a paper with no closing time, so
       `Number(null || 0)` collapsed the clock to NOW. Resync runs on every
       online event, every connection change and every return to the tab,
       which is why a 25-minute paper died at 20 minutes, and why a fresh
       learner on a used device found a dead 00:00 waiting for them.

       It is now used for exactly what it means: a closing time the SCHOOL
       typed. If the sitting is inside it, the candidate's own clock stands.
       ============================================================== */
    const hard = this.hardCloseAt();
    if (hard && hard > 0 && this.now() > hard) {
      this.netBanner('off', '⛔ This paper closed at the time the school set. Your answers are still on this device — send them now.');
      try { this.timeUp('server_closed'); } catch (_) {}
      return state;
    }
    /* and a paper that finds itself out of time with time left is released */
    try { this.recoverClock('resync'); } catch (_) {}
    try { this.tick(); } catch (_) {}""",
    'resync may not shorten the learner clock')

sub("""    if (state.server_now) {
      this.serverSkew = new Date(state.server_now).getTime() - Date.now();
      try { localStorage.setItem(this.deadlineKey() + '-skew', String(this.serverSkew)); } catch (_) {}
    }""",
    """    if (state.server_now) {
      const t = new Date(state.server_now).getTime();
      if (Number.isFinite(t)) {
        const prev = Number.isFinite(Number(this.serverSkew)) ? Number(this.serverSkew) : 0;
        const next = t - Date.now();
        /* V12.90 — the deadline is an instant on the SCHOOL's clock. When the
           skew is corrected the instant must be corrected with it, or the
           candidate silently loses (or gains) exactly the correction. */
        const delta = next - prev;
        this.serverSkew = next;
        if (delta && this.deadline) { try { this.shiftDeadline(delta); } catch(_) {} }
        try { localStorage.setItem(this.deadlineKey() + '-skew', String(this.serverSkew)); } catch (_) {}
      }
    }""",
    'a skew correction moves the deadline with it')

# ---------------------------------------------------------------------------
# 6. the tick uses the one number and can release a wrong 00:00
# ---------------------------------------------------------------------------
sub("""        if (this.pausedAt || (typeof document !== 'undefined' && document.hidden)) return;
        toast('Time up.', 'warning');
        this.timeUp();""",
    """        if (this.pausedAt || (typeof document !== 'undefined' && document.hidden)) return;
        /* V12.90 — a zero on the screen is a claim; verify it against the one
           number before taking the paper away. If there is time left, the paper
           is released instead of closed. */
        if (this.recoverClock('tick')) return;
        toast('Time up.', 'warning');
        this.timeUp();""",
    'the tick releases a wrong zero instead of closing the paper')

# ---------------------------------------------------------------------------
# 7. timeUp may not close a paper that still has time; and it says why it closed
# ---------------------------------------------------------------------------
sub("""  Exam.timeUp = function(){
    if (this._done || this._timeUpShown) return;
    this._timeUpShown = true;""",
    """  Exam.timeUp = function(reason){
    if (this._done || this._timeUpShown) return;
    /* V12.90 — a paper is only ever closed by TIME, or by the SCHOOL closing it.
       If there is still time on this candidate's own clock, the clock is
       corrected instead of the paper being taken away. */
    if (reason !== 'server_closed' && this.recoverClock('time_up_guard')) return;
    this._timeUpShown = true;
    this._timeUpReason = String(reason || 'time_elapsed');""",
    'timeUp refuses to close a paper with time left')

sub("""    try { localStorage.setItem(this.deadlineKey(), String(Date.now())); } catch(_) {}""",
    """    /* the honest end: this sitting is over, and the record says why */
    try { localStorage.setItem(this.deadlineKey(), String(this.now())); } catch(_) {}""",
    'the expired clock is written on the school clock')

open(P, 'w', encoding='utf-8').write(src)
print('cbt-exam.html: %+d bytes' % (len(src) - before))
for a in applied:
    print('  -', a)
