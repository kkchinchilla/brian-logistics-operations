# Increment 1.4.78 — 移除共用單日範本

Date: 2026-12-03. Web release based on 1.4.77; Android bundle unchanged.

## User request and behavior

Remove the shared single-day template function and its saved data. The scheduling
dialog now opens directly to a driver with one **司機** selector. **範本類型**,
the shared-template list/name editor, and **另存為共用範本** are removed.

Each driver keeps their own template. Saving an empty template, importing the day's
plan, date selection, batch application, revision checks, discard/failed-save behavior,
permissions and rental calculation keep their existing behavior. Driver links from
vehicle dependencies still open the correct personal template. Retired shared links
no longer open an editor. The reviewer build uses the same driver-only UI.

## Data removal

Migration `20261203004359_increment_1478_remove_shared_templates.sql`, under the existing
scheduling transaction lock:

1. Deletes shared-template application receipts identified by a `template_id` key in
   `attendance_template_batches.request_payload`.
2. Deletes template definitions where `driver_id IS NULL`.
3. Requires a non-null driver on every template, preventing shared records from returning.
4. Replaces the personal apply implementation with the same logic without a shared
   template parameter, then drops both shared public RPCs and their private helpers.

The personal template IDs, rows (including empty arrays), revisions and audit fields
are retained. Personal application receipts retain idempotence. Dated assignments,
applied-row snapshots, attendance, leave, closeouts and payroll records are retained,
including trips previously scheduled from a shared template. Removing a reusable
template does not cancel work already assigned to a driver. No `CASCADE` is used.
Existing IDs/nullable metadata columns remain for RPC response compatibility; this
does not allow shared templates once `driver_id` is required and the shared APIs are gone.

## Acceptance and deployment

- `test:driver-only-templates`: exact removal scope; unchanged personal templates,
  receipts and operational records; retired APIs and null-driver insertion denied;
  personal save/clear/refill/apply, idempotence, stale versions, leave/closeout guards,
  atomic batch rollback, permissions and vehicle dependencies.
- `test:driver-only-templates-ui`: actual built UI with fictional data for Brian,
  supervisor and driver; direct opening, absent shared controls/requests, driver
  switching/discard, save/apply scoping, driver links, retired links, mobile/desktop.
- `test:empty-driver-templates-ui` continues testing empty save/reopen/page reload,
  failed/busy saves and adding trips back against the simplified current UI.
- PostgreSQL 17 + pg-safeupdate checks a legacy save racing retirement and concurrent
  personal apply retries. All tests use isolated fictional records.
- Existing application, schema, route-filter, vehicle-dependency and all-dashboard
  layout checks remain in the deployment workflow. Historical migration tests still
  exercise older migrations as upgrade prerequisites; they do not restore the feature.

After green branch checks, apply the removal migration, verify only the authorized
shared data disappeared, promote the tested commit to main, and verify the published
scripts. The user explicitly authorized shared-data deletion; the migration contains
no copied company records. A rollback to 1.4.77 would expose removed APIs and is not
compatible. Use a forward fix; do not recreate the deleted shared templates.

Manual acceptance: open **每日出勤 → 單日範本／批次排班**, select a driver, edit
or clear their trips, save and reopen. Confirm there is no template-type/name selector
or shared-copy action; existing assigned dates still retain their trips.
