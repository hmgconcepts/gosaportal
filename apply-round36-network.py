#!/usr/bin/env python3
"""V12.89 (item 6) — the paper, the network, and the words "automatically submitted".

What happened in the school: the connection was poor, and during that window
papers were submitted without the candidate pressing anything, while the
connection could not have carried them anyway. Three separate faults produced
that:

  a) `timeUp()`'s grace timer checked `navigator.onLine`, which is true on a
     connected Wi-Fi with no internet — so it fired into a dead network;
  b) `submit()` marks the attempt `_done` and clears the timer BEFORE it tries
     to send, so a failed send left a finished-looking paper with nothing
     delivered and no one retrying it;
  c) nothing gave back the minutes lost to the outage, so the clock punished the
     candidate for the school's connection.

This patch adds a delivery state machine to the paper and routes every send
through it:

    draft → frozen → queued → sending → delivered | refused

  · nothing is ever "sent" until the server confirms it (`delivered`);
  · while the device is offline, or the last attempt failed recently, a send is
    QUEUED instead: the frozen paper is written to a durable outbox and a banner
    says so, plainly, to the candidate;
  · the outbox is retried on a timer, on `online`, on visibility, and on the
    next boot — idempotently, by client_ref;
  · time lost to an outage is credited back to the deadline (bounded), so an
    outage cannot eat the paper;
  · the header shows the state, so "did it go?" is answerable by the candidate
    and by the invigilator.

Run from the repo root: python3 tools/apply-round36-network.py
"""
import sys

PATH = 'cbt-exam.html'
src = open(PATH, encoding='utf-8').read()
before = len(src)
applied = []


def sub(old, new, label):
    global src
    n = src.count(old)
    if n != 1:
        sys.exit('ABORT %s — matched %d times' % (label, n))
    src = src.replace(old, new, 1)
    applied.append(label)


# ---------------------------------------------------------------- the machine
ANCHOR = "  Exam.tick = function(){"
NET = r"""  /* ==================================================================
     V12.89 (item 6) — THE DELIVERY STATE MACHINE
     ------------------------------------------------------------------
     A paper is only "sent" when the server has confirmed it. Until then the
     paper is frozen (no more marks can change), the answers live in a durable
     outbox on this device, and the page keeps trying — on a timer, when the
     connection returns, when the tab comes back, and on the next boot.
     Nothing about a poor connection can lose the paper, and nothing about a
     poor connection can submit it on the candidate's behalf.
     ================================================================== */
  Exam.delivery = { state:'draft', attempts:0, lastAt:0, ref:'', error:'' };
  Exam.outboxKey = function(){
    const code = String((this.data && this.data.code) || '').toUpperCase().replace(/[^A-Z0-9]/g,'');
    const stu  = String((this.student && this.student.id_ref) || this.clientRef || 'anon').toUpperCase().replace(/[^A-Z0-9]/g,'').slice(0,14);
    return 'cbt-outbox-' + code + '-' + stu;
  };
  /* offline = the device says so, OR the last send failed within two minutes
     (a connected Wi-Fi with no internet reports onLine true — which is how the
     grace timer fired into a dead network) */
  Exam.isOffline = function(){
    try { if (typeof navigator !== 'undefined' && navigator.onLine === false) return true; } catch(_) {}
    const d = this.delivery || {};
    return d.state === 'queued' && d.lastAt && (Date.now() - d.lastAt) < 120000;
  };
  Exam.sayDelivery = function(msg, tone){
    this.delivery = this.delivery || {};
    try {
      const host = document.getElementById('sc-delivery');
      if (host) {
        host.style.display = '';
        host.className = 'card';
        host.style.cssText = 'position:sticky;top:0;z-index:60;border-left:5px solid '
          + ({ok:'#16a34a', warn:'#d97706', bad:'#b91c1c', info:'#0284c7'}[tone] || '#0284c7')
          + ';background:' + ({ok:'#f0fdf4', warn:'#fffbeb', bad:'#fef2f2', info:'#f0f9ff'}[tone] || '#f0f9ff') + ';margin:0 0 10px';
        host.innerHTML = '<div style="font-size:.9rem">' + msg + '</div>';
      }
    } catch(_) {}
  };
  Exam.queuePaper = function(why){
    /* the frozen paper, safely on this device */
    let payload = null;
    try { payload = this.buildPayload ? this.buildPayload() : null; } catch(_) { payload = null; }
    this.delivery.state = 'queued';
    this.delivery.lastAt = Date.now();
    this.delivery.error = String(why || '');
    try {
      const rec = { at: Date.now(), why: String(why || ''), code: (this.data && this.data.code) || '',
        student: (this.student && this.student.id_ref) || '', exam: (this.data && this.data.id) || '',
        answers: (this.frozenAnswers || this.answers || []).slice(), client_ref: this.clientRef,
        deadline: this.deadline || 0, duration: (this.data && (this.data.duration_min || this.data.duration)) || 0,
        payload: payload };
      localStorage.setItem(this.outboxKey(), JSON.stringify(rec));
      if (payload) {
        const q = JSON.parse(localStorage.getItem('cbt-pending-queue') || '[]');
        if (!q.some(x => (x.client_ref || '') === (payload.client_ref || ''))) q.push(payload);
        localStorage.setItem('cbt-pending-queue', JSON.stringify(q.slice(-10)));
      }
    } catch(_) {}
    this.sayDelivery('<b>Your answers are saved on this device.</b> The connection dropped, so the paper has not been sent yet — '
      + 'it will send itself the moment the connection returns, and it will keep trying. <b>Do not close this page.</b> '
      + (why ? '<span style="color:#64748b">(' + String(why) + ')</span>' : ''), 'warn');
    /* try again shortly — and on every event that suggests the network changed */
    clearInterval(this._outboxTimer);
    this._outboxTimer = setInterval(() => { try { this.flushOutbox(); } catch(_){} }, 20000);
    return { queued: true };
  };
  Exam.buildPayload = function(){
    /* the same payload submit() builds, from the frozen paper, so a queued send
       is byte-for-byte the send that would have happened */
    const graded = (window.CBT && window.CBT.gradeSubmission) ? window.CBT.gradeSubmission(this.data, this.answersToSend()) : { score:0,total:0,percent:0,grade:'F',correct:0,wrong:0,skipped:0 };
    return {
      exam_id: this.data.id, student_id: (this.student && this.student.id) || null,
      student_name: this.student && this.student.name, student_class: this.student && this.student.class,
      student_id_ref: this.student && this.student.id_ref, student_type: this.data.exam_mode,
      client_ref: this.clientRef, client_engine: 'v5.1',
      score: graded.score, total: graded.total, percent: graded.percent,
      correct_count: graded.correct, wrong_count: graded.wrong, skipped_count: graded.skipped,
      time_taken: Math.round((this.now() - (this.startTs || this.now())) / 1000),
      violations: this.violations || 0, violation_log: this.violationLog || [],
      interruptions: (this.interruptLog || []).length, interruption_ms: this.interruptTotalMs || 0,
      interruption_log: (this.interruptLog || []).slice(-20), paused_clock: (this.interruptTotalMs || 0) > 0,
      answers_data: this.qs().map((q, i) => ({ index: (q._orig_index != null ? q._orig_index : i),
        subject: (q.section || q.subject || 'General'), answer: (this.frozenAnswers || this.answers || [])[i] })),
      flagged_questions: [], flag_notes: (this.flagNotes || {})
    };
  };
  /* the ONLY way the paper is sent from now on */
  Exam.sendPaper = function(opts){
    const o = opts || {};
    if (this.delivery && this.delivery.state === 'delivered') return Promise.resolve({ already: true });
    if (this.isOffline() && !o.force) return Promise.resolve(this.queuePaper('no connection'));
    this.delivery.state = 'sending';
    this.delivery.attempts = (this.delivery.attempts || 0) + 1;
    this.delivery.lastAt = Date.now();
    this.sayDelivery('<b>Sending your paper…</b> Please keep this page open until it says <i>delivered</i>.', 'info');
    return Promise.resolve(this.submit()).then(() => {
      if (this.delivery.state === 'sending') {
        /* submit() failed to get an acknowledgement — queue, never lie */
        return this.queuePaper('the server did not confirm it');
      }
      return this.delivery;
    });
  };
  Exam.markDelivered = function(ref){
    this.delivery.state = 'delivered';
    this.delivery.ref = String(ref || '');
    this.delivery.lastAt = Date.now();
    clearInterval(this._outboxTimer);
    try { localStorage.removeItem(this.outboxKey()); } catch(_) {}
    this.sayDelivery('✅ <b>Delivered.</b> The school has your paper'
      + (ref ? ' (reference <code>' + String(ref).slice(0,18) + '</code>)' : '')
      + '. You may close this page.', 'ok');
  };
  Exam.flushOutbox = async function(){
    if (this.delivery && this.delivery.state === 'delivered') return { delivered: true };
    let rec = null;
    try { rec = JSON.parse(localStorage.getItem(this.outboxKey()) || 'null'); } catch(_) { rec = null; }
    if (!rec) return { empty: true };
    if (this.isOffline()) return { waiting: true };
    this.delivery.state = 'sending';
    try {
      const r = await this.sendPaper({ force: true });
      return r;
    } catch (e) {
      this.queuePaper(String(e.message || e));
      return { queued: true };
    }
  };
  /* time lost to an outage is given back — bounded, and written to the log */
  Exam.creditOutage = function(ms){
    const cap = 10 * 60 * 1000;                    /* at most ten minutes per outage */
    const totalCap = 30 * 60 * 1000;               /* and thirty minutes per sitting */
    const already = this.interruptTotalMs || 0;
    const credit = Math.max(0, Math.min(Number(ms) || 0, cap, totalCap - already));
    if (credit > 0) {
      this.deadline = (this.deadline || this.now()) + credit;
      this.interruptTotalMs = already + credit;
      (this.interruptLog = this.interruptLog || []).push({ away_ms: Number(ms) || 0, credited_ms: credit, at: new Date().toISOString(), why: 'network_outage' });
      try { localStorage.setItem(this.deadlineKey(), String(this.deadline)); } catch(_) {}
      this.remaining = Math.max(0, Math.ceil((this.deadline - this.now()) / 1000));
      try { toast('📶 The connection dropped for ' + Math.round(credit/1000) + ' second(s) — that time is added back to your paper.', 'info', 10000); } catch(_) {}
    }
    return credit;
  };
  if (typeof window !== 'undefined') {
    window.addEventListener('offline', () => {
      Exam._offlineFrom = Date.now();
      if (!Exam._done) Exam.sayDelivery('<b>The connection has dropped.</b> Keep answering — your paper is saved on this device as you go, and it will not be sent until the connection returns.', 'warn');
    });
    window.addEventListener('online', () => {
      const from = Exam._offlineFrom || 0;
      Exam._offlineFrom = 0;
      if (from) { try { Exam.creditOutage(Date.now() - from); } catch(_) {} }
      try { Exam.flushOutbox(); } catch(_) {}
    });
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) { try { Exam.flushOutbox(); } catch(_) {} }
    });
  }

"""
sub(ANCHOR, NET + ANCHOR, 'delivery state machine + outbox + outage credit')

# ---------------------------------------------------------------- route sends
sub("""    const send = () => { try { document.getElementById('sc-timeup').remove(); } catch(_) {} this.submit(); };""",
    """    /* V12.89 — never send into a dead network: queue it, keep trying, and say so */
    const send = () => {
      try { document.getElementById('sc-timeup').remove(); } catch(_) {}
      try { this.sendPaper(); } catch(_) { try { this.queuePaper('send failed'); } catch(__) {} }
    };""",
    'the time-up send button queues when offline')

sub("""      if (document.hidden || !navigator.onLine) return;                    /* never while away or offline */
      if (Date.now() - this._timeUpIdleSince < 120000) return;             /* let them re-read */
      send();""",
    """      if (document.hidden || this.isOffline()) return;                    /* never while away or offline */
      if (Date.now() - this._timeUpIdleSince < 120000) return;             /* let them re-read */
      send();""",
    'the grace timer uses the delivery state, not navigator.onLine')

# ---------------------------------------------------------------- deliverable proof
sub("""    if (!confirmed) {""",
    """    /* V12.89 — the state machine is told the truth, and only the truth */
    try {
      if (confirmed) {
        this.markDelivered((resp && resp.data && (resp.data.result_id || resp.data.attempt_id || resp.data.id)) || this.clientRef);
      } else if (!terminalError) {
        this.delivery.state = 'queued';
        this.delivery.error = 'not acknowledged';
        try { this.queuePaper('the server did not confirm it'); } catch(_) {}
      } else {
        this.delivery.state = 'refused';
        this.delivery.error = String((resp && resp.data && resp.data.error) || 'refused');
        this.sayDelivery('⚠️ The school refused this paper: <b>' + this.esc(String(this.delivery.error)) + '</b>. '
          + 'Your answers are saved on this device — show this screen to the invigilator.', 'bad');
      }
    } catch(_) {}
    if (!confirmed) {""",
    'submit() reports delivery, queue or refusal')

# ---------------------------------------------------------------- boot: resume a queued paper
sub("""    this.tick();
    this.render();""",
    """    /* V12.89 — a paper that was queued before a reload sends itself now */
    try {
      const rec = JSON.parse(localStorage.getItem(this.outboxKey()) || 'null');
      if (rec && rec.code === (this.data && this.data.code)) {
        this.delivery.state = 'queued';
        this.sayDelivery('<b>Your paper from earlier is still on this device and has not been delivered yet.</b> It is being sent now — keep this page open.', 'warn');
        setTimeout(() => { try { this.flushOutbox(); } catch(_) {} }, 1500);
      }
    } catch(_) {}
    this.tick();
    this.render();""",
    'a queued paper resumes on boot')

open(PATH, 'w', encoding='utf-8').write(src)
print('cbt-exam.html: %+d bytes' % (len(src) - before))
for a in applied:
    print('  -', a)
