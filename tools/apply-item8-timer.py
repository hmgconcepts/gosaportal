#!/usr/bin/env python3
"""V12.88 (item 8) — re-apply the "the paper must close when the clock says so"
patch to cbt-exam.html.

The patch was written once during round 34 and then lost: `tools/sync-root-pages.py
--apply` promoted a STALE assets/templates/pages/cbt-exam.html over the root page
and removed 6 KB of it. The template has since been cleaned up, and this script
re-applies the same contract from the root page:

  * Exam.answer() refuses to record anything after time-up
  * Exam.timeIsUp() / Exam.freezePaper() / Exam.answersToSend()
  * timeUp() zeroes the clock, freezes the paper and saves the sitting
  * submit() grades and sends the FROZEN paper
  * a saved deadline is reused only when learner + paper + duration all match
  * the sitting is written down (saveSitting) on the heartbeat and at time-up

Run from the repo root: python3 tools/apply-item8-timer.py
"""
import re
import sys

PATH = 'cbt-exam.html'
src = open(PATH, encoding='utf-8').read()
before = len(src)
applied = []


def sub(needle, replacement, label):
    global src
    n = src.count(needle)
    if n == 0:
        print('  SKIP (already applied or moved):', label)
        return False
    if n != 1:
        sys.exit('  ABORT: %r matched %d times (%s)' % (needle[:60], n, label))
    src = src.replace(needle, replacement, 1)
    applied.append(label)
    return True


# ---------------------------------------------------------------- 1. answer()
OLD_ANSWER = """  Exam.answer = function(v){
    this.answers[this.idx] = v;
    this.saveDraft();
  };
"""
NEW_ANSWER = """  /* V12.88 (item 8) — "at 20 minutes it says time up, but the student keeps
     answering". The clock stopped and the banner appeared, yet every option was
     still live: the paper had no concept of being CLOSED. A mark written after
     time-up is not the candidate's timed performance, and it also means the
     attempt that is finally submitted can differ from the attempt the clock
     ended — the worst of both worlds.
     Once time is up the paper is frozen: answers are snapshotted at that instant,
     further changes are refused with a plain explanation, and the snapshot is
     what gets sent. Navigation stays open so the candidate can still review what
     they wrote before pressing Send. */
  Exam.answer = function(v){
    if(this.timeIsUp && this.timeIsUp()){
      try{ toast('\\u23f1 Time is up — this paper is closed for answers. Your last answer is saved; press Send.','warning',6000); }catch(_){}
      try{ this.render(); }catch(_){}
      return;
    }
    this.answers[this.idx] = v;
    this.saveDraft();
  };
  Exam.timeIsUp = function(){
    if(this._timeUpShown) return true;
    if(!this.deadline) return false;
    return this.remaining<=0 || (this.deadline - this.now())<=0;
  };
  /* the exact answers that existed when the clock reached zero */
  Exam.freezePaper = function(){
    try{ this.frozenAnswers = this.answers.slice(); }catch(_){ this.frozenAnswers=null; }
    try{ this.frozenAt = new Date().toISOString(); }catch(_){}
    try{ document.querySelectorAll('.option-label').forEach(el=>{
      el.style.pointerEvents='none'; el.style.opacity='.62'; el.style.cursor='not-allowed';
    }); }catch(_){}
    try{ document.querySelectorAll('textarea, input').forEach(el=>{ el.setAttribute('readonly','readonly'); el.style.background='#f8fafc'; }); }catch(_){}
    try{ document.querySelectorAll('.q-palette button, .cbt-subject-tabs button').forEach(el=>{ el.disabled=false; }); }catch(_){}
  };
  /* what the candidate actually answered, honouring the freeze */
  Exam.answersToSend = function(){
    return (this.frozenAnswers || this.answers || []).slice();
  };
"""
sub(OLD_ANSWER, NEW_ANSWER, 'answer() guard + timeIsUp/freezePaper/answersToSend')

# ---------------------------------------------------------------- 2. timeUp()
sub("""  Exam.timeUp = function(){
    if (this._done || this._timeUpShown) return;
    this._timeUpShown = true;
    try { this.saveDraft(); } catch(_) {}
    try { localStorage.setItem(this.deadlineKey(), String(Date.now())); } catch(_) {}
""",
    """  Exam.timeUp = function(){
    if (this._done || this._timeUpShown) return;
    this._timeUpShown = true;
    /* V12.88 (item 8) — zero the counter as well as the label, snapshot the
       paper and shut it: from this instant nothing the candidate types can
       change what is sent. */
    this.remaining = 0;
    try { this.freezePaper(); } catch(_) {}
    try { this.saveDraft(); } catch(_) {}
    try { localStorage.setItem(this.deadlineKey(), String(Date.now())); } catch(_) {}
    try { this.saveSitting(); } catch(_) {}
""",
    'timeUp() zeroes the clock and freezes the paper')

# banner wording: say the paper is closed, not that answers are still welcome
sub("""      + '<p style="margin:0 0 10px;color:#7f1d1d;font-size:.9rem">Your answers are saved. Nothing has been sent yet — '
      + 'press the button so the paper is submitted under your name. It will be sent automatically in 2 minutes, or as soon as you come back if you step away.</p>'""",
    """      + '<p style="margin:0 0 10px;color:#7f1d1d;font-size:.9rem"><b>The paper is now closed for answers</b> — what you had written at 0:00 is what will be marked, and you can still review it. '
      + 'Nothing has been sent yet: press the button so the paper is submitted under your name. It will be sent automatically in 2 minutes, or as soon as you come back if you step away.</p>'""",
    'time-up banner says the paper is closed for answers')

# ---------------------------------------------------------------- 3. submit()
sub("""    const graded = (window.CBT && window.CBT.gradeSubmission) ? window.CBT.gradeSubmission(this.data, this.answers) : { score: 0, total: 0, percent: 0, grade: 'F', correct: 0, wrong: 0, skipped: 0 };""",
    """    /* V12.88 (item 8) — grade and send the paper as it stood when the clock hit
       zero, not the paper as it stands now. A late write must never reach the
       marker. */
    const finalAnswers = this.answersToSend();
    const graded = (window.CBT && window.CBT.gradeSubmission) ? window.CBT.gradeSubmission(this.data, finalAnswers) : { score: 0, total: 0, percent: 0, grade: 'F', correct: 0, wrong: 0, skipped: 0 };""",
    'submit() grades the frozen paper')

sub("""        answer: this.answers[i]
      })),""",
    """        answer: finalAnswers[i]
      })),""",
    'answers_data carries the frozen paper')

# ---------------------------------------------------------------- 4. sitting identity
sub("""  /* V12.88 (item 8) — "when the next student logs into the same system, the
     duration is ambiguous". A deadline used to be restored from localStorage on""",
    """  /* V12.88 (item 8) — "when the next student logs into the same system, the
     duration is ambiguous". A deadline used to be restored from localStorage on""", 'noop-check')  # guard: already applied?

SITTING_ANCHOR = """  Exam.deadlineKey = function(code){"""
SITTING_ADD = """  /* V12.88 (item 8) — "when the next student logs into the same system, the
     duration is ambiguous". A deadline used to be restored from localStorage on
     the strength of the exam CODE alone (plus a fallback identity of 'anon'),
     so:
       · the next candidate on the same device could inherit the paper's
         REMAINING time instead of its full duration, and
       · a paper whose duration a teacher had since changed from 20 to 25
         minutes kept the old 20-minute deadline, so "time up" arrived five
         minutes early on a fresh sitting.
     A saved sitting is now only honoured when it provably belongs to THIS
     learner, THIS paper and THIS duration. Anything else starts a clean clock at
     the duration the exam says today. */
  Exam.sittingStamp = function(){
    return {
      student: String((this.student && this.student.id_ref) || '').trim().toUpperCase(),
      exam: String((this.data && this.data.id) || '').trim(),
      duration: Number((this.data && (this.data.duration_min || this.data.duration)) || 0),
      client: String(this.clientRef || '')
    };
  };
  Exam.savedSitting = function(key){
    try{
      const raw = localStorage.getItem(key + '-state');
      if(!raw) return null;
      const st = JSON.parse(raw);
      if(!st || !st.deadline) return null;
      const now = this.sittingStamp();
      if(String(st.exam||'') !== String(now.exam||'')) return null;          /* a different paper */
      if(String(st.student||'') && String(now.student||'') && String(st.student)!==String(now.student)) return null; /* a different learner */
      if(Number(st.duration||0) && Number(now.duration||0) && Number(st.duration)!==Number(now.duration)) return null; /* duration changed */
      if(!st.student && !st.client) return null;                              /* nobody we can name */
      return st;
    }catch(_){ return null; }
  };
  Exam.saveSitting = function(){
    try{
      const st = this.sittingStamp();
      st.deadline = this.deadline;
      st.saved_at = Date.now();
      localStorage.setItem(this.deadlineKey() + '-state', JSON.stringify(st));
    }catch(_){}
  };
"""
if 'Exam.sittingStamp' not in src:
    idx = src.find(SITTING_ANCHOR)
    if idx < 0:
        sys.exit('  ABORT: cannot find Exam.deadlineKey to anchor the sitting helpers')
    src = src[:idx] + SITTING_ADD + src[idx:]
    applied.append('sittingStamp/savedSitting/saveSitting')
else:
    print('  SKIP (already applied or moved): sitting helpers')

# ---------------------------------------------------------------- 5. boot restore
sub("""    const _savedDeadline=Number(localStorage.getItem(_deadlineKey)||0);
    if(_savedDeadline && _savedDeadline>this.now() && _savedDeadline - this.now() < (data.duration||45)*60*1000*2){
      this.deadline=_savedDeadline;
      this.startTs=this.now()-(((data.duration||45)*60*1000)-(this.deadline-this.now()));
    }else{
      this.deadline = this.now() + ((data.duration || 45) * 60 * 1000);
      try{ localStorage.setItem(_deadlineKey, String(this.deadline)); }catch(_){}
    }""",
    """    /* V12.88 (item 8b) — a restored deadline must belong to THIS learner, THIS
       paper and THIS duration, or a clean full clock starts. Anything else is a
       clock the candidate never earned. */
    this._paperDurationMs = ((data.duration_min || data.duration || 45) * 60 * 1000);
    const _sitting = this.savedSitting(_deadlineKey);
    const _savedDeadline = _sitting ? Number(_sitting.deadline || 0) : 0;
    if(_savedDeadline && _savedDeadline>this.now() && _savedDeadline - this.now() < this._paperDurationMs*2){
      this.deadline=_savedDeadline;
      this.startTs=this.now()-(this._paperDurationMs-(this.deadline-this.now()));
    }else{
      this.deadline = this.now() + this._paperDurationMs;
      try{ localStorage.setItem(_deadlineKey, String(this.deadline)); }catch(_){}
      /* the stale keys are cleared, so the next learner on this device cannot
         read a clock that was never theirs */
      try{ localStorage.removeItem(_deadlineKey + '-state'); }catch(_){}
    }
    /* a device clock that disagrees with the server by more than ten minutes is
       not trusted to measure an exam: the anchor above came from the server. */
    if(this.serverSkew && Math.abs(this.serverSkew) > 10*60*1000){
      try{ toast('This device\\u2019s clock is ' + Math.round(Math.abs(this.serverSkew)/60000) + ' minute(s) away from the school\\u2019s clock. The paper is timed by the school\\u2019s clock.','info',12000); }catch(_){}
    }""",
    'boot restore matches learner + paper + duration')

# ---------------------------------------------------------------- 6. heartbeat
sub("""      /* V12.86 — the heartbeat that lets a rebooted page know how long it was gone. */
      try { localStorage.setItem(this.deadlineKey() + '-hb', String(Date.now())); } catch(_) {}""",
    """      /* V12.86 — the heartbeat that lets a rebooted page know how long it was gone. */
      try { localStorage.setItem(this.deadlineKey() + '-hb', String(Date.now())); } catch(_) {}
      /* V12.88 — and the sitting itself, so a second learner on this device can
         prove the saved clock is not theirs. */
      try { this.saveSitting(); } catch(_) {}""",
    'heartbeat writes the sitting')

open(PATH, 'w', encoding='utf-8').write(src)
print('cbt-exam.html: %d byte(s) %s' % (len(src) - before, '+' if len(src) >= before else ''))
print('applied:')
for a in applied:
    print('  -', a)
