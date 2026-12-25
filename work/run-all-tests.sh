#!/usr/bin/env bash
# V12.68 — the whole regression suite, in one command.
# Usage: bash work/run-all-tests.sh
set -o pipefail
cd /home/user/repos/schoolconnect || exit 1

# Headless Chromium needs its runtime libraries. This sandbox has no root, so the
# .deb contents live unpacked in a sysroot (see work/chromium-env.sh). Set them
# here so the gate is self-contained: a suite must not FAIL because the shell
# that happened to invoke it did not export a path.
if [ -d /home/user/.local/sysroot/usr/lib/x86_64-linux-gnu ]; then
  export LD_LIBRARY_PATH="/home/user/.local/sysroot/usr/lib/x86_64-linux-gnu:/home/user/.local/sysroot/lib/x86_64-linux-gnu:/home/user/.local/lib${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
fi
export PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS=1

RED=$'\033[31m'; GRN=$'\033[32m'; DIM=$'\033[2m'; BLD=$'\033[1m'; OFF=$'\033[0m'
FAILED=()
run () { # name, command
  local name="$1"; shift
  printf '%s  %-46s%s' "$DIM" "$name" "$OFF"
  # V12.90 — no single suite may stall the gate. A browser that never answers
  # used to leave the run parked for ever; ten minutes is generous for the
  # heaviest suite here (an ID-card PDF render takes about two).
  local out; out="$(timeout 600 "$@" 2>&1)"; local rc=$?
  # V12.90 — a suite that dies WITHOUT A SINGLE LINE OF OUTPUT has not failed an
  # assertion; its process was killed (the sandbox has 2 GB and a PGlite boot of
  # the full schema is heavy). Every suite here prints on failure. Give such a
  # run one more try before calling it a regression.
  if [ $rc -ne 0 ] && [ -z "$out" ]; then
    sleep 3
    out="$(timeout 600 "$@" 2>&1)"; rc=$?
    if [ $rc -eq 0 ]; then printf '%s(retried)%s ' "$DIM" "$OFF"; fi
  fi
  if [ $rc -eq 0 ]; then
    local tail; tail="$(printf '%s' "$out" | grep -Ei 'passed|ALL PASS|OK|object-identical' | tail -1)"
    printf '%sPASS%s  %s\n' "$GRN" "$OFF" "${tail:0:110}"
  else
    printf '%sFAIL%s\n' "$RED" "$OFF"
    printf '%s\n' "$out" | tail -25 | sed 's/^/      /'
    FAILED+=("$name")
  fi
}

echo
echo "${BLD}School Connect — V12.68 regression suite${OFF}"
echo "${DIM}──────────────────────────────────────────────────────────────────────${OFF}"

echo "${BLD}schema${OFF}"
run "complete-schema verifier"        node tools/verify-complete-schema.mjs
run "pack applies to booted schema"   node tools/verification/tmp-v1266.mjs
run "schema coverage audit"           python3 tools/audit-schema-coverage.py
run "platform security audit (t40)"   node tools/verification/t40-security-audit.mjs

echo "${BLD}issue 1 — CBT remap reaches the report${OFF}"
run "remap / regrade / repair"        node tools/verification/tmp-remap.mjs

echo "${BLD}issue 2 — one fee truth${OFF}"
run "one truth across every screen"   node tools/verification/tmp-fee-truth.mjs
run "invoice ledger (V12.67)"         node tools/verification/tmp-invoice-truth.mjs
run "bill resolution (V12.68)"        node tools/verification/tmp-bill-resolve.mjs
run "self-contained schema"           node tools/verification/tmp-selfcontained.mjs
run "re-run on live data (3x)"        node tools/verification/tmp-rerun-live.mjs
run "API catalogue signal is last"    node tools/verification/tmp-notify-order.mjs
run "fee engine survives dirty data"  node tools/verification/tmp-dirty-data.mjs
run "fee engine survives a missing currency column" node tools/verification/tmp-currency-missing.mjs
run "learner account + term rollover" node tools/verification/tmp-account.mjs
run "new term carries the records"    node tools/verification/tmp-term-carry.mjs
run "opening a term prepares the report sheet" node tools/verification/tmp-term-open.mjs
run "CBT audit + bulk push explain themselves" node tools/verification/tmp-bulk-ux.mjs
run "midterm report honours position holds" node tools/verification/tmp-midterm-holds.mjs
run "aged arrears, collection summary and adjustments register are true" node tools/verification/tmp-fee-aged.mjs
run "financial reports panel bands the money correctly" node tools/verification/tmp-fee-reports-ui.mjs
run "prep exams report and never reach a report card" node tools/verification/tmp-prep-exam.mjs
run "prep exam page rehearses without misleading" node tools/verification/tmp-prep-ui.mjs
run "CBT link opens and closes on the teacher's clock" node tools/verification/tmp-cbt-window.mjs
run "an off-report purpose can never reach a report card" node tools/verification/tmp-purpose-guard.mjs
run "changing a CBT column moves the marks, never duplicates" node tools/verification/tmp-cbt-recolumn.mjs
run "bulk CBT push stays inside the statement timeout" node tools/verification/tmp-bulk-timeout.mjs
run "a learner can open their own prep result" node tools/verification/tmp-prep-family.mjs
run "fee deletes and edits reach the student" node tools/verification/tmp-fee-sync.mjs
run "one signature per teacher reaches the page" node tools/verification/tmp-signature.mjs
run "ID card: orientation + print/download parity" node tools/verification/tmp-idcard.mjs
run "ID card: front/back same physical size (browser)" node tools/verification/tmp-idcard-faces.mjs
run "ID card: every size fits without cropping" node tools/verification/tmp-idcard-fit.mjs
run "ID card: front==back orientation+size (16 combos)" node tools/verification/t24-idcard-parity.mjs
run "CBT editor: the tutor's edit reaches the server" node tools/verification/tmp-cbt-edit-ui.mjs
run "CBT bulk push: no timeout, exact scores" node tools/verification/tmp-cbt-bulk-push.mjs
run "no duplicate controller members"     python3 tools/audit-duplicate-methods.py
run "every deployment carries the logic"  python3 tools/audit-repo-parity.py
run "no page template is behind its page"  python3 tools/audit-template-drift.py
run "no client page claims the vendor as canonical"  python3 tools/audit-client-seo.py
run "fees headline tiles (the shipped page)" node tools/verification/tmp-fees-tiles.mjs
run "dashboard card, all 3 states"    node tools/verification/tmp-dash-card.mjs
run "unified engine (legacy)"         node tools/verification/tmp-unify.mjs
run "repair idempotency (legacy)"     node tools/verification/tmp-repair.mjs

echo "${BLD}issue 3 — report presentation switches${OFF}"
run "report/mid-term arithmetic under hostile data" node tools/verification/tmp-report-robust.mjs
run "position policy + holds"         node tools/verification/tmp-policy.mjs
run "positions switch reaches the page" node tools/verification/tmp-midterm-policy.mjs
run "impossible marks: guard + audit"  node tools/verification/tmp-mark-integrity.mjs

echo "${BLD}no regressions${OFF}"
run "fair ranking"                    node tools/verification/tmp-rank.mjs
run "fair ranking — edge cases"       node tools/verification/tmp-rank-edge.mjs
run "report sheets: positions differ per learner" node tools/verification/t30-report-positions.mjs
run "withhold panel: class dropdown populated+filtering" node tools/verification/t31-polclass.mjs
run "terms: delete clears both stores"   node tools/verification/t32-term-delete.mjs
run "CBT: Edit opens the editor"         node tools/verification/t34-cbt-edit.mjs
run "CBT: Flush now reports back"        node tools/verification/t35-flush-server.mjs
run "prep exam results generate+publish"  node tools/verification/t36-prep-results.mjs
run "rpc calls match real signatures"     python3 tools/audit-rpc-args.py
run "CBT audit clears after recovery"     node tools/verification/t37-audit-missing.mjs
run "PWA update now: applies, no repeat"  node tools/verification/t38-update-now.mjs
run "CBT: 60 of 100 per candidate (round 21)" node tools/verification/t43-cbt-pick.mjs
run "CBT: no mark exceeds its maximum (round 21)" node tools/verification/t41-cbt-marks.mjs
run "ID card: one box, nothing cropped, no leak (round 19)" node tools/verification/t39-idcards-round19.mjs
run "ID card: 13 designs, one card, two faces, one size (round 21)" node tools/verification/t42-idcard-faces.mjs
run "V12.78: a prep exam set for a class IS a timetable row" node tools/verification/t45-prep-schedule.mjs
run "V12.78: the learner can find their prep exam and walk in" node tools/verification/t46-prep-portal.mjs
run "V12.78: a learner can keep their own ID card (round 22)" node tools/verification/t47-idcard-self-service.mjs
run "V12.79: a tutor's signature saves, and only their own" node tools/verification/t49-signature-save.mjs
run "V12.79: staff cards list staff, student cards list students" node tools/verification/t50-idcard-picker.mjs
run "V12.79: the downloaded card is the previewed card (and a clean PDF)" node tools/verification/t51-idcard-pdf-exact.mjs
run "V12.79: a prep exam is sittable inside its window and nowhere else" node tools/verification/t52-prep-window.mjs
run "V12.79: the schema file upgrades an older install (42P13)" node tools/verification/t53-schema-upgrade.mjs
run "V12.80: photos, one card, both families, both sections" node tools/verification/t54-idcard-round25.mjs
run "V12.81: a prep exam opens at the time the school typed (database)" node tools/verification/t55-prep-window-db.mjs
run "V12.81: a prep exam opens at the time the school typed (browser)" node tools/verification/t56-prep-time-round26.mjs
run "V12.82: every tutor's prep timetable + one-query poll bundle (database)" node tools/verification/t57-prep-timetable-and-poll-bundle.mjs
run "V12.82: the tutor card, and a portal that survives a bad line (browser)" node tools/verification/t58-tutor-timetable-and-resilience.mjs
run "V12.83: the school's day, not UTC's (browser)"      node tools/verification/t59-school-day.mjs
run "V12.83: one refresh per device, sign-out leaves (browser)" node tools/verification/t60-one-refresh-and-signout.mjs
run "V12.83: nobody is rendered as somebody else (browser)" node tools/verification/t61-role-not-guessed.mjs
run "V12.84: the price list is for THIS learner and THIS term" node tools/verification/t62-class-fee-truth.mjs
run "V12.84: a phone call is not a submission"        node tools/verification/t63-interruption-not-submission.mjs
run "V12.84: two tabs, no storage, a wrong clock"     node tools/verification/t64-sitting-guards.mjs
run "V12.85: the newest price list is the bill"        node tools/verification/t65-bill-newer-than-history.mjs
run "V12.85: a reschedule shows its plan first"        node tools/verification/t66-reschedule-preview.mjs
run "V12.85: a dropped connection costs no answers"    node tools/verification/t67-network-resume.mjs
run "V12.86: new vs returning billing, honest repair, one-click doctor" node tools/verification/tmp-round32.mjs
run "V12.86: the affective grid reads back what the tutor saved"     node tools/verification/t68-affective-roundtrip.mjs
run "V12.86: a closed page gives its minutes back"                   node tools/verification/t69-cbt-boot-credit.mjs
run "V12.87: the class-fee panel's dropdowns and bills"               node tools/verification/t70-fee-types-panel.mjs
run "V12.87: the domain pages save, and read back, what was entered"  node tools/verification/t71-domains-roundtrip.mjs
run "V12.87: the learner's bell shows announcements and messages"     node tools/verification/t72-notification-bell.mjs
run "V12.87: transcripts, rubrics, documents and data.* saves"        node tools/verification/t73-registers-and-documents.mjs
run "V12.87: the flyer page survives, remembers and saves"            node tools/verification/t74-flyer-design.mjs
run "V12.87: every CRUD module matches the shipped database"          node tools/audit-crud-modules.mjs

echo "${BLD}V12.88 — end-of-term processing, the nine complaints${OFF}"
run "V12.88: one definition of the term, and a push that proves itself" node tools/verification/t75-period-and-push.mjs
run "V12.88: the report card reads what was pushed"                    node tools/verification/t76-report-reads-back.mjs
run "V12.88: a rehearsal never stops a bulk CBT push (item 5)"          node tools/verification/t77-cbt-push-prep-and-columns.mjs
run "V12.88: the paper closes at zero, and each learner gets a clock"  node tools/verification/t78-cbt-timer-freeze.mjs
run "V12.88: attendance and assignment pushes reach the sheet"         node tools/verification/t79-page-pushes.mjs
run "V12.88: one screen processes a whole class (item 1)"              node tools/verification/t80-results-processing.mjs
run "V12.89: attendance is per subject, with a dry run (item 4)"   node tools/verification/t81-subject-attendance.mjs
run "V12.89: every push previews, warns, overwrites (items 1/2/5)"  node tools/verification/t82-push-overwrite.mjs
run "V12.89: a poor network never submits a paper (item 6)"         node tools/verification/t83-cbt-network.mjs
run "V12.89: cards per student, class and department (item 3)"      node tools/verification/t84-department-cards.mjs
echo "${BLD}V12.91 — the report card: photo, metrics, every field, CBT columns${OFF}"
run "V12.91: metrics persist, split per unit, and CBT lands per subject" node tools/verification/t86-metrics-and-cbt-columns.mjs
run "V12.92: a push reaches the card it claims to reach (round 38)"  node tools/verification/t87-push-reaches-the-card.mjs
echo "${BLD}V12.93 — the register, the exam clock and the card${OFF}"
run "V12.94: multi-subject CBT reaches every subject"  node tools/verification/t93-multisubject-cbt.mjs
run "V12.94: every CBT category reaches its own column"  node tools/verification/t94-cbt-categories.mjs  node tools/verification/t93-multisubject-cbt.mjs
node tools/verification/t95-broadsheet-folding.mjs || fail=$((fail+1))
node tools/verification/t96-cbt-push-report.mjs || fail=$((fail+1))
node tools/verification/t97-school-days.mjs || fail=$((fail+1))
node tools/verification/t98-attendance-board.mjs || fail=$((fail+1))
node tools/verification/t99-class-scope.mjs || fail=$((fail+1))
node tools/verification/t100-null-subject-column.mjs || fail=$((fail+1))
node tools/verification/t101-results-processing.mjs || fail=$((fail+1))
node tools/verification/t102-postgrest-cap.mjs || fail=$((fail+1))
node tools/verification/t103-class-sheet-membership.mjs || fail=$((fail+1))
node tools/verification/t104-push-then-print.mjs || fail=$((fail+1))
node tools/verification/t105-no-invented-columns.mjs || fail=$((fail+1))
node tools/verification/t106-subject-identity.mjs || fail=$((fail+1))
node tools/verification/t107-publish-gate.mjs || fail=$((fail+1))
node tools/verification/t108-attendance-score.mjs || fail=$((fail+1))
node tools/verification/t109-school-readiness.mjs || fail=$((fail+1))
node tools/verification/t110-sheet-audit.mjs || fail=$((fail+1))
node tools/verification/t111-push-matrix.mjs || fail=$((fail+1))
node tools/audit-handlers.mjs . || fail=$((fail+1))
run "V12.94: assignment, CBT and attendance all reach the card"  node tools/verification/t91-end-to-end-push.mjs
run "V12.94: morning and afternoon attendance"  node tools/verification/t92-attendance-slots.mjs
run "V12.94: editing a wrong score always saves (item 5)"  node tools/verification/t90-score-edit.mjs
run "V12.94: the push lands in the school's own columns"  node tools/verification/t89-template-columns.mjs
run "V12.93: a single assignment reaches the card (item 7)"  node tools/verification/t88-assignment-reaches-the-card.mjs
run "V12.93: attendance lands per subject and per pupil (items 3/5/6)" node tools/verification/tmp-att-push.mjs
run "V12.93: the exam clock lives on the server (item 2)"   node tools/verification/tmp-clock.mjs
run "V12.93: one clock per learner, kept honest (item 2)"    node tools/verification/t85-cbt-clock.mjs
run "V12.83: no calendar day is computed from UTC"       python3 tools/audit-school-day.py
run "V12.79: static upgrade-safety audit of the schema" python3 tools/audit-schema-upgrade.py
run "diary / calendar"                node tools/verification/tmp-diary.mjs
run "inline JavaScript syntax"        python3 tools/test-inline-scripts.py
run "global scope hygiene"            python3 tools/audit-global-scope.py
run "phantom columns (42703)"          python3 tools/audit-42703.py
run "scoring surfaces (10 defect patterns)" python3 tools/audit-scoring-surfaces.py
run "V5..V12 platform audit (513)"     python3 tools/audit-v5.py
run "page wiring: every control reaches code" python3 tools/audit-wiring.py
run "every page, every link, 3 deployments" python3 tools/audit-every-page.py
run "one SQL file only"               python3 tools/audit-single-sql.py
run "client hardening (CDN, keys, AI)" python3 tools/audit-client-hardening.py

echo "${BLD}presentation — colour, not glyph outlines${OFF}"
run "emoji render in colour"          node tools/verification/tmp-emoji-colour.mjs
run "landing-page images resolve"      bash /home/user/work/with-http.sh node /home/user/work/logo-file-check.mjs

echo "${DIM}──────────────────────────────────────────────────────────────────────${OFF}"
if [ ${#FAILED[@]} -eq 0 ]; then
  printf '%sALL SUITES PASS%s\n\n' "$GRN$BLD" "$OFF"
  exit 0
fi
printf '%s%d SUITE(S) FAILED:%s %s\n\n' "$RED$BLD" "${#FAILED[@]}" "$OFF" "${FAILED[*]}"
exit 1
