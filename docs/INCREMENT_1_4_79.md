# Increment 1.4.79 — 主管出勤與帳號計費生效設定

Date: 2026-12-03. Web release based on 1.4.78; Android package unchanged.

## Accepted behavior

- Active 主管 join the attendance and assignment roster alongside 司機. The server-bound
  Brian identity is excluded. Account roles, supervisor dashboards, driver read-only
  views, and Brian-only finance/account administration remain unchanged.
- The same eligibility applies to manual plans, personal day templates, batch scheduling,
  extra trips, duty/standby, leave, row ordering and vehicle-binding selectors. Inactive
  people remain available to label existing history but cannot receive new assignments.
- Brian's account directory/editor adds **計費：是／否**, default **是**, and
  **計費生效日**. A future setting is shown beside the current status. The editor
  shows the effective-date schedule; ordinary name/role edits preserve it.
- User confirmed: use a chosen effective date and exclude **all payroll amounts**
  during 否 periods: 配送、值班、跟車、學習、租車扣款、加給／獎懲.
  Earlier service dates retain their previous setting. A later 是 version resumes pay.
  Same-date corrections use the latest version while retaining every audit version.
  Backdating explicitly recalculates from that chosen date; the editor explains this.
- Monthly records/counts are retained. Each pay line resolves billing by its service
  date; excluded lines have amount 0 and status 不計費, without missing-rate warnings.
  A month crossing a change shows 部分計費. Monthly totals, detail and both CSV exports
  use the same database result. Original adjustments remain visible as records even
  when their amounts are excluded from payroll. Independent expense records retain
  their existing separate treatment and are not automatically added to payroll.

Example: setting 否 from 2026-12-15 retains the previous billing treatment through
2026-12-14 and excludes all payroll components from 2026-12-15 until the next setting.
This changes billing eligibility, not existing route/duty rates or confirmed attendance.

## Implementation and preservation

Migration `20261203012932_increment_1479_supervisor_attendance_payroll_status.sql`:

- Separates assignment eligibility from authorization and excludes Brian by the existing
  bound UUID helper, never by display name. A supervisor-only roster RPC returns the
  eligible identities. Direct assignment writes also enforce eligibility.
- Retains saved row order and closed-layout snapshots; newly eligible supervisors append
  to the current order and Brian can reorder them using the existing settings.
- Stores append-only versions in private `account_payroll_versions`, with account ID,
  effective date, boolean, revision, timestamp and verified actor. No versions means 是;
  migration does not change any existing account's payroll status or operational data.
- Keeps account writes service-only behind the existing authenticated/live-session
  `account-admin` endpoint. Billing plus name/role updates commit atomically. Expected
  revision and the transaction lock prevent stale concurrent saves from overwriting
  a newer version. Invalid input is rejected before creating an Auth account.
- Preserves the existing directory implementation in a private helper and extends its
  response, retaining deployed retention metadata and owner checks. New public RPCs
  are security invoker; private data helpers have fixed search paths and explicit grants.
- Payroll result version 1479 contains authoritative effective-date rules and per-line
  eligibility. The browser validates eligibility, counts, amounts and component sums;
  it does not calculate an alternative payroll result after an API failure.

No assignments, confirmations, existing pay adjustments, template contents, account
roles or credentials are rewritten. Deactivated/deleted profiles retain their billing
history for historical reporting. Existing closing/reopening semantics are unchanged.
The older isolated reviewer backend keeps its existing roster via an explicitly scoped
missing-RPC fallback; unsupported billing controls stay hidden there. Company errors
never fall back to an incomplete driver-only roster.

## Acceptance and release

- `test:account-billing`: isolated PostgreSQL-compatible fixtures cover supervisor
  assignments/templates/duties/leave/bindings, Brian exclusion, inactive/access denial,
  unchanged history/order, effective-date/default/mixed-month/re-enable/correction
  behavior, all payroll components, retained counts, missing-rate handling, account
  creation/deletion and atomic stale-write rejection. The actual monthly UI and both
  CSV exporters consume the real SQL result in the test.
- Account Edge/UI tests cover boolean/date/revision validation, default 是, future
  settings, name-only edits, owner verification and unchanged Auth operations.
- `test:account-billing-ui`: built attendance/account/monthly pages, permitted roles,
  supervisor selectors and empty templates, default/effective-date inputs, future
  setting reload, stale errors, retained unpaid daily records, and 320–1366 px layouts.
- Native PostgreSQL 17 with pg-safeupdate verifies migration installation, a supervisor
  closeout with unpaid work, and concurrent setting changes: only one commits and the
  stale attempt rolls back name, version and audit together.
- Existing regression, schema and all-dashboard browser checks remain required,
  including the distinct route template and mobile scrolling/large-text behavior.
  All automated data is fictional and isolated from company records.

Release order: green branch checks; apply the tested migration; deploy the tested
`account-admin` files with JWT verification retained; verify unchanged operational data
and default statuses; promote the same source to main; verify Pages deployment and
published assets. Existing older clients cannot alter billing settings they do not send.
