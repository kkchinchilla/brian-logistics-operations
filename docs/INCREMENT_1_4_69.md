# Increment 1.4.69 — 出勤表格設定

Date: 2026-12-02. Base: published 1.4.68, commit `f4566d605f6a8c3aa6d6132c4c78b8d844334e6a`.

## Result

Brian opens **每日出勤 → 表格設定** to manage the company's attendance table. Supervisors continue scheduling and closing dates; drivers continue viewing only their own assignments. Only the existing verified Brian account can change shared groups or daily column counts. This uses the existing server-side owner binding and active profile checks, not a client-provided role.

**共用版型** provides group names, optional column prefixes, default column counts, drag handles and accessible move buttons, addition, retirement and restoration. **當日欄數** edits only the date selected on the board. Both have a table-header preview and an explicit review/save step. Switching tabs with an unsaved draft asks before discarding it. Failed saves retain the draft. Keyboard Escape and Android Back close the workspace through the same cancellation behavior.

## Data and scope

| Change | Effect |
| --- | --- |
| Group label or order | All open and future dates; stable assignment category keys remain unchanged |
| Default columns | Dates without saved column configuration; occupied columns always remain visible |
| Daily columns | Selected date only; cannot remove an occupied delivery, standby, follow-along or learning column |
| Retire group | Blocked while used by an open schedule, applied schedule baseline or driver template; historical references retained |
| Closed date | Saved labels, order and column counts remain unchanged |
| Reopen and reclose | Uses current shared configuration when reopened; freezes that layout on reclose |

The initial configuration remains 日配（日、2）, OC（OC、3）, 鮮二（鮮二、3）, 冷凍（冷凍、4）, 低鮮（低鮮、4）. Attendance groups are independent of route temperature zones. Each column still consists of route/duty plus vehicle. Technical bounds: 1–30 active groups, 1–30 columns per group, names up to 30 characters, optional prefixes up to 12. No routing, vehicle, pay, or duty compensation rules change.

Template application now skips dates whose configured columns cannot hold the template, explaining that Brian must adjust their columns first. It never enlarges the table implicitly, including for Brian. Existing batch conflict and overwrite rules remain in place.

## Implementation

- Migration `20261202033951_increment_1469_attendance_table_settings.sql` adds a private stable-key catalog, configuration revision history, per-date default snapshots and layout metadata associated with close events. Existing operational rows are not rewritten.
- Existing Chinese category strings become opaque stable keys. New keys use UUIDs. Labels can change without changing runs, observations, special duties, applied rows or templates.
- Closed-layout metadata is backfilled from existing close-event snapshots. Separate metadata preserves original operational and monthly-report snapshots. Empty dates covered by cumulative closing retain the first closing layout that covered them.
- New public RPC wrappers use `SECURITY INVOKER`; checked `SECURITY DEFINER` implementation remains in the private schema with fixed search paths and explicit grants. Anonymous execution is denied. New private tables have RLS and no browser-role table privileges.
- Shared saves use the existing transaction-wide attendance lock and a revision check. Daily saves also compare the previously read counts and recheck occupancy. Direct browser writes to the old daily-count table are revoked. Its legacy RPC enforces the same Brian-only rule.
- Live metadata is used by the board, scheduling selectors, templates and driver cards. A layout-load failure disables editing and offers retry instead of assigning columns from temperature zones.
- New styling is scoped to the attendance settings workspace. Existing date controls, dashboard navigation, route editor and other dashboard layouts retain their styles.

## Acceptance and verification

Run `npm run build`, `npm run check`, `npm test`, `npm run test:attendance-settings`, `npm run test:attendance-settings-ui`, `npm run test:ui-layout`, plus the existing workflow checks. Tests use synthetic data in isolated PGlite/browser fixtures; no production records are used as fixtures.

New database checks cover migration preservation, default seeding, stable identities, revisions, closed/implicit-date history, reopen/reclose, invalid inputs, occupied-slot guards, template boundaries, retirement, private-function and direct-table permissions, driver isolation and anonymous denial. New browser checks cover the reviewed save flow, failed-save recovery, cancellation, dynamic table headers, date scope, permissions, metadata failure and 320/390/736/1024/1366 px layouts. Existing browser checks also cover all five dashboards, including the separate route template.

## Release sequence

1. Pass isolated database, browser and regression checks.
2. Apply the additive migration to the selected backend before deploying the new attendance assets. Verify unchanged operational counts, schema objects, function grants and layout snapshot coverage.
3. Publish the source increment to GitHub `main`; the existing Actions workflow verifies and deploys `dist/` to GitHub Pages.
4. Verify the deployed script and stylesheet versions and the live login/attendance asset links.

Rollback: retain the migration and its metadata; restore the previous frontend only after assessing whether Brian has added custom groups, because older clients cannot display them correctly. Prefer a forward fix once custom groups are in use. Never delete group keys or close-layout history to roll back a UI change.

The independent reviewer database's management connection timed out during this release. Its build has a narrowly scoped compatibility flag: only a missing layout RPC (`PGRST202`) reads its existing five groups and daily counts and hides the unavailable settings entry. Network/auth errors do not trigger this fallback. The company build has no compatibility flag and requires the new schema. The reviewer switches to dynamic groups automatically once its migration can be applied. Historical offline demos also retain their original read-only layout metadata.
