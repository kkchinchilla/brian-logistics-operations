# Increment 1.4.71 — Brian-only vehicle deletion

Approved scope, 2026-12-02: implement the reviewed vehicle deletion prototype on the 1.4.70 web application and deploy to GitHub Pages. The existing vehicle editor, three KPIs, roster, many-to-many effective-dated bindings and other dashboards remain in place. Android packaging is unchanged.

## User flow

- Brian: 車輛管理 → vehicle **⋯** → **刪除車輛** → usage check → **確認刪除**. Mobile places ⋯ beside the plate in the pinned column. The vehicle editor also offers deletion, after explicitly discarding any unsaved fields.
- Current/future bindings, reusable day templates or unclosed operational records prevent deletion. Show counts, source/date/driver context and links to existing binding or attendance/template screens. Recheck after resolving them. Nothing is automatically unbound or rescheduled.
- A confirmed deletion removes the vehicle from the normal fleet and new-selection lists. The original vehicle ID, plate, bindings, attendance, expenses and payroll history remain. An unused vehicle is retained the same way. Inactive vehicles remain visible and can still be reactivated; deletion is a separate operation.
- Cancel is read-only. Failures keep the selected vehicle visible and require a fresh usage check. A successful save preserves search, updates KPIs and announces the result.
- Supervisors retain existing editing/binding permissions. Drivers still cannot manage vehicles. The UI and database both restrict deletion to the verified Brian identity used for finance administration.

## Database

`20261202060211_increment_1471_brian_vehicle_deletion.sql` adds `deleted_at`, `deleted_by` and `deletion_revision` to vehicles. It does not rewrite operational records or delete any vehicle during migration.

Public invoker RPCs call checked, fixed-search-path private implementations. Both the check and deletion verify Brian. The delete transaction checks the latest vehicle revision and dependencies under the same advisory lock used by attendance writes, then locks and updates exactly that vehicle with a WHERE clause. Retrying an already completed deletion is idempotent. Direct authenticated DELETE and direct writes to deletion metadata are revoked; ordinary vehicle fields remain editable through column grants. Deleted identities cannot be edited or reactivated through the regular editor.

The dependency scan covers all eleven vehicle FK relationships, plus JSON references in day templates: bindings; runs; actual observations; extra trips; executions; legacy attendance; expenses; special work; original/corrected attribution; pending change requests; and templates. Counts include every matching reference (they are not unique trip totals). The detail list is capped at 200 while the check covers all rows. Binding end dates are inclusive in Asia/Taipei. Rejected/void/cancelled records without ongoing actual work do not block deletion.

Reference-write triggers serialize with deletion and prevent new use of deleted identities, including cached legacy clients. Existing unchanged historical references remain valid. Retained runs may still produce their own actual/execution records after reopening, so established close/reclose behavior continues. The existing audited replacement-reconciliation RPC can also record and correct identities from already-retained execution/work records; its original authorization and audit checks remain in force. Vehicle SELECT continues to expose retained identities to existing permitted historical lookups. No payroll formula, rental snapshot, driver account, restore or plate-reuse policy is introduced.

## Acceptance and release checks

- `npm run test:vehicle-deletion`: isolated PGlite fixtures; migration preservation, Brian/supervisor/driver/anonymous permissions and bypass attempts, stale revisions, current/future/inclusive bindings, template/open trip/expense blockers, original historical labels, closed attendance, unchanged payroll, reopen/reclose, retained replacement corrections, deleted-vehicle assignment guards and complete FK trigger coverage.
- `npm run test:vehicle-deletion-ui`: built pages with fictional backend; desktop and 320–1366px layouts, pinned mobile menu, blocked details and links, editor discard, cancel, stale/error/recheck, saving state, list/count/search refresh, role visibility and reviewer-only compatibility.
- `tests/increment_1471/native-concurrency.mjs`: disposable PostgreSQL 17 with the real pinned pg-safeupdate library. Two separate concurrent sessions prove that a newly committed binding blocks deletion and a deletion committed first blocks the binding.
- Existing database, authentication, payroll, demo, portable-schema and all-dashboard layout checks remain deployment gates. No operational production record is used as a deletion test.

The isolated reviewer project's management API is currently unresponsive. Its explicit compatibility flag permits its old vehicle schema and hides deletion when columns are absent. This fallback never applies to the company build. Company database migration and publication are verified separately through migration/schema checks and the main GitHub Actions deployment.

## Rollback boundary

If a UI rollback is required, keep the additive migration and guards: previously deleted identities must stay protected and readable. Do not clear deletion metadata, physically remove retained rows, or restore an old UI that lists every vehicle without checking deletion state. Apply a targeted follow-up increment after reviewing any production deletion activity.

## Verification evidence

The first complete branch workflow passed all verification, layout and native database safety jobs: [GitHub Actions](https://github.com/kkchinchilla/brian-logistics-operations/actions/runs/46823760675). Browser testing includes all five dashboards, the attendance settings regression and nine vehicle deletion scenarios. An additional desktop/mobile visual review used an isolated copy with fictional records. Final release publication is gated on the same checks against the final main commit.
