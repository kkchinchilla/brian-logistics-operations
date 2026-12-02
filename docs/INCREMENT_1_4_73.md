# Increment 1.4.73 — Brian-only route deletion

Date: 2026-12-02. Base: web 1.4.72. Approved request: Brian should be able to delete any route.

## User flow

路線管理 → select an existing route → **刪除此路線** → review the saved route and its impact → **確認刪除**. The action appears only for Brian. Active, inactive, unused and already-used routes all support deletion. It is separate from the existing reversible 停用 action. Unsaved editor changes require an explicit discard before opening deletion confirmation.

Deletion removes the route from the catalog, counts and new-trip choices. It retains the original route ID, name, existing past/future assignments, observations, payroll rules, reporting mappings and history. Existing trips are not cancelled or reassigned. Existing day templates remain saved, but their deleted route must be replaced before reuse; the confirmation shows the affected template count. This follows the existing rule that new template applications require active routes. The attendance editor preserves the selected route when editing its retained trip, with 「僅保留此趟次」 in the option label.

Supervisors keep existing create/edit/deactivate permissions; drivers remain read-only. No payroll, dispatch grouping, time, vehicle binding or special-duty rules change. Interface copy remains Traditional Chinese. Android packaging is unchanged.

## Database and preservation

`20261202071313_increment_1473_brian_route_deletion.sql` is additive. It adds deletion actor/time/revision columns, reserves those writes for checked RPCs, removes direct authenticated physical DELETE, and keeps permitted historical SELECTs. The migration itself deletes no route and rewrites no operational records.

Public invoker RPCs call private implementations that check the verified Brian identity through the existing finance-owner authorization. Deletion uses the shared attendance transaction lock, row lock, expected revision, idempotent retry and a scoped UPDATE compatible with pg-safeupdate. The trigger deactivates the route without revalidating potentially incomplete legacy fields, so those routes can be deleted too. Deleted route identities cannot be renamed or reactivated. The existing shared temperature-zone rename can still update their category; assignment snapshots are not rewritten.

New-reference guards cover all six operational route FK sources and JSON day templates, using the same transaction lock. A deleted route cannot be used for a new trip, copied to another service date or revived from cancellation. Existing unchanged references remain usable, including observations/executions derived from retained runs. The other three route FK sources—payroll rules, reporting mappings and route audit—retain their identities and original history. Category usage counts include retained routes so existing category deletion restrictions continue to work.

Failures keep the confirmation open and require a fresh check. Saving disables repeated confirmation and dismissal. Successful deletion updates the current filtered list even if the later refresh fails. The native dialog has keyboard focus handling, mobile scrolling and Android Back support. Styles are scoped to the route dashboard.

The company build fails closed if migration columns are missing. The explicitly isolated reviewer build can fall back to its older schema and hide the new action; its management API has been unavailable. Company backend validation and fictional browser tests are separate.

## Acceptance checks

- `npm run test:route-deletion`: disposable PGlite database; permission/bypass attempts, active/inactive/incomplete/used routes, stale revisions, preservation of trips/templates/payroll/report mappings, close/reopen/reclose, historical edits, new-reference guards and shared category renaming.
- `npm run test:route-deletion-ui`: real built pages with fictional data and external requests blocked; role visibility, confirmation/cancel, unsaved edits, stale error/recheck, busy state, search/count updates, reviewer fallback and 320–1366px layouts.
- `npm run test:attendance-route-options`: real attendance form regression including the retained deleted route versus new trip choices and the preceding untimed-route fix.
- `tests/increment_1473/native-concurrency.mjs`: disposable PostgreSQL 17 with the pinned real pg-safeupdate extension; assignment-first preserves the assignment, deletion-first rejects the new assignment, and edit-first makes the confirmation stale.
- Existing all-dashboard layout, route, vehicle, attendance, finance, permissions, schema and demo checks remain deployment gates. No production route is deleted as a test.

## Rollback boundary

Keep the additive migration and guards after deployment. Do not clear deletion metadata or deploy an older route catalog that exposes retained deleted rows as editable. Use a targeted follow-up increment for any rollback. Historical records and pricing are not part of route deletion.
