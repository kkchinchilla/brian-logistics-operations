# Increment 1.4.76 — 出勤表司機順序

Date: 2026-12-02. Web release based on 1.4.75; no Android bundle is rebuilt.

## Behavior

Brian opens **每日出勤 → 表格設定 → 司機順序**, rearranges rows with drag handles, up/down buttons or keyboard arrows, previews the ordered list, then confirms saving. The setting is shared across the company. Other supervisors see the order; drivers continue seeing only their own assignments. Only the existing verified Brian account can save it, enforced in the database.

The editor lists all driver identities, independently of the attendance search filter. Inactive drivers are labelled; the existing roster rule still shows them only on dates with retained records. Reordering changes presentation only: assignments, leave, route/vehicle references, payroll, account details and driver-specific template ownership are not changed. Driver dropdowns on other screens retain their existing ordering.

- Open and future dates use the saved order.
- New drivers append after previously ordered drivers, in stable ID order until Brian rearranges them.
- Closed dates preserve their order metadata. Reopening uses current shared order; reclosing captures it again. The existing eligibility rule still determines which driver rows appear.
- Existing dates closed before this feature receive metadata matching the previous `ORDER BY id` display. Operational closeout snapshots are untouched.
- Search preserves the relative order of matching rows. Cancel or an abandoned tab change discards only the unsaved draft. A failed save keeps the draft. Concurrent saves require a fresh revision; changed roster membership requires reopening the settings.

## Implementation

Migration `20261202095135_increment_1476_attendance_driver_order.sql` adds a private, append-only order version table and a driver-order array to private close-layout metadata. Existing layout/settings RPCs return the relevant order and Brian-only editor data. The new public save RPC is a security-invoker wrapper around a checked private implementation with a fixed search path. Browser roles have no direct table access; drivers receive an empty order array rather than other drivers' IDs.

Order saves and closing share the existing attendance transaction lock. Saves validate the revision, complete current driver membership, duplicate/null/unknown IDs, and driver role. New or removed identities cannot be used to hide existing eligible rows: rendering sorts an unchanged, filtered roster and appends any unranked identities. All operational records and prior closing snapshots remain intact.

The new tab reuses the existing settings workspace, review/footer, cancellation and Android Back behavior. Styles are attendance-only. Backward-compatible layout payloads keep the isolated reviewer and historical fixtures usable without showing an unavailable ordering tab.

## Acceptance checks

- `npm run test:driver-order`: initial order and migration preservation; open/future and explicit/implicit closed dates; reopen/reclose; unchanged assignments/payroll; new/inactive drivers; stale revisions and invalid membership; Brian-only writes, supervisor reads, driver privacy, anonymous/inactive/direct-table denial; audit revisions and invoker wrapper.
- `npm run test:driver-order-ui`: actual built pages with synthetic data; full roster independent of search; assignment identity preserved; buttons, keyboard and drag; preview/cancel/tab discard; failed/busy/double-save protection; reload and closed-date behavior; inactive visibility; role controls; 320–1366px sizing.
- Native PostgreSQL 17 plus pg-safeupdate: migration/backfill, concurrent reordering, close-first and save-first races, retained assignment count.
- Existing attendance, group-settings, shared-template and whole-application checks; all five dashboards at desktop/mobile widths and enlarged text.
- Manual preview: open the third settings tab, change a driver's position, inspect the review list, save and verify the board's new row order.

## Deployment

Run isolated checks and GitHub verify/layout/database-safety before applying the versioned migration and promoting the commit to main. Compare production aggregate counts and verify schema/grants, then confirm GitHub Pages serves the matching attendance script/styles. Test data stays in disposable databases and local previews.
