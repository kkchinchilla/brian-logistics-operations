# Increment 1.4.75 — Attendance route filtering, shared templates and reused plate numbers

Date: 2026-12-02. Web release; no new Android bundle.

## Accepted behavior

1. The attendance matrix's **+** editor lists active routes whose `temperature_zone` exactly matches the clicked group's **displayed name**, after trimming surrounding whitespace. For example, a group renamed to 常溫 lists only 常溫 routes. Stable category keys are not used as temperature mappings. A group without matching routes explains the empty result. 值班、跟車、學習 remain available. Editing a retained trip preserves its existing route even if it no longer matches the displayed name or is inactive/deleted. The separate 新增配送趟次 form still lists all eligible active routes, including routes without historical times. No new database dispatch restriction or automatic group mapping is introduced.
2. 單日範本 now offers **共用（不綁定司機）** and **司機專用**. A named shared template can be saved without choosing a driver; select an explicit driver when applying it to dates. Reuse the same shared template for another driver without changing its ownership or overwriting either driver's personal template. Existing personal templates can be copied using **另存為共用範本**. Supervisors retain their existing scheduling permissions; drivers remain read-only.
3. A deleted vehicle's plate number can be entered again through 新增車輛. The new vehicle receives a new ID; the old deleted vehicle remains linked to its historical records. Undeleted vehicles, including temporarily inactive ones, still cannot share a plate number. Vehicle labels are not unique. Route names already allow duplicates; regression coverage verifies creating a same-named route after deletion with a distinct ID. There is no restore/reactivation flow.

## Persistence and compatibility

- Migration `20261202090227_increment_1475_reusable_templates_and_catalog_reuse.sql` replaces the all-record vehicle plate uniqueness constraint with a partial unique index on `deleted_at IS NULL`.
- The existing template table gains an independent UUID primary key and optional name. `driver_id` becomes nullable with an ordinary unique constraint, retaining one personal template per driver while allowing multiple shared templates.
- Existing driver-template save/apply RPC signatures remain compatible. The new shared-template RPCs use checked private implementations and invoker public wrappers, with fixed search paths and explicit grants.
- Shared and personal application use one implementation of the existing transaction, version, conflict, leave, closeout, execution, special-duty, occupied-column, overwrite and retry checks. Rental status continues to derive from the actual driver/date bindings. No payroll rule changes.
- Existing route/vehicle deletion guards and group usage checks cover both template kinds. Vehicle dependency links open the correct shared template by its ID.
- No operational records, closed snapshots or existing template contents are deleted or reassigned. Tests use disposable databases and fictional browser fixtures only.
- The isolated reviewer build hides the shared-template option if its older schema lacks the new columns. Production does not silently fall back on schema/network errors.

## Acceptance and regression coverage

- `npm run test:attendance-templates`: migration preservation; deleted-name/plate reuse and new IDs; undeleted uniqueness; save without driver; applying to two drivers; personal-template preservation; stale revisions; idempotence; invalid targets; direct-write denial; driver/anonymous permissions; leave, closed dates and single-day changes; atomic rollback; template/deletion/group references.
- `npm run test:attendance-templates-ui`: actual built attendance UI for Brian, supervisor and driver; exact temperature filtering, retained existing route, empty states and special duties; named save/reload; explicit apply-time driver; copying personal templates; dirty/busy/stale-save behavior; 320–1366px widths.
- `tests/increment_1475/native-concurrency.mjs`: PostgreSQL 17 with pg-safeupdate; delete/add race for reused plate, duplicate insertion race, stale concurrent template saves and idempotent concurrent application.
- Existing build/check and application tests, route-option tests, vehicle-deletion and attendance-settings UI checks, date navigation, and all-dashboard responsive suite (126 viewport + 18 enlarged-text cases).
- Manual local preview: create/save fictional shared template without driver; choose apply tab and driver; inspect calendar, retained template name and application summary.

## Manual acceptance

1. In a 常溫 table block, open **+**: only 常溫 delivery routes appear, along with special-duty options. Check 冷凍 and an unmatched group.
2. Open 單日範本／批次排班 → 共用（不綁定司機） → 新增共用範本. Name it, add route/vehicle rows, save without selecting a driver.
3. Open 套用指定日期, select a driver and dates, then apply. Reopen the same template and apply to another driver on appropriate dates. Existing personal templates remain available under 司機專用.
4. In a disposable test setup, delete an unused vehicle, create a vehicle using the same plate, and confirm it is a new entry. A second undeleted vehicle with that plate is rejected. Repeat a deleted route's name; history still points to the retained original ID.

Deployment requires green verify/layout/database-safety jobs, application of the versioned production migration, and published asset verification before reporting completion.
