# Increment 1.4.82 — 管理員不列入每日出勤

Date: 2026-12-03. Supersedes the Brian-only attendance exception retained in 1.4.81.

- All 管理員, including Brian and Karen, are excluded from attendance rows,
  scheduling/template choices and editable row-order settings. Ordinary 主管
  remain assignable and keep yellow names; both administrators retain management access.
- The server supplies an authoritative `is_admin` flag from protected membership.
  Attendance filters that flag for both current and legacy table layouts. Server
  scheduling guards reject administrator targets, including stale clients.
- Attendance order reads and saves exclude administrator membership, including
  inactive administrators. Old order revisions and closed layouts are not rewritten.
- The shared historical identity directory remains available for monthly reports
  and existing vehicle records. Payroll calculations, billing settings, assignments,
  templates and finalized records are not deleted or recalculated by this migration.

Acceptance: isolated database checks cover two administrators, ordinary supervisors,
drivers, inactive admins, stale ordering, scheduling APIs and direct inserts. Existing
records and a nonzero historical payroll result must remain identical. Native
PostgreSQL checks run with safeupdate. Browser checks exercise both attendance layouts,
mobile/desktop widths, scheduling/template choices, row settings and preserved report
identity; the existing all-dashboard suite includes the separate route layout.

Release: apply the tested migration, publish the tested web build and verify the live
administrator flags and eligible roster. No account-role grant or Edge Function change
is required for this increment.
