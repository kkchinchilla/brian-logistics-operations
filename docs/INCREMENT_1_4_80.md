# Increment 1.4.80 — 簡化計費設定與主管姓名顏色

Date: 2026-12-03. Web release based on 1.4.79; Android package unchanged.

## Accepted behavior

- Brian's account editor retains only **計費：是／否**, default **是**.
  Remove the date input, scheduling/history controls and future-status text.
- A changed setting applies to work dated the day it is saved and onward, using
  **Asia/Taipei** on the server. Earlier service dates keep their previous billing
  treatment. The existing append-only history, concurrent-edit protection, all-payroll
  exclusion, retained attendance/counts, and same-day latest-version behavior remain.
- Name/role-only edits do not create or change a billing version.
- 主管 names on the attendance board use the existing yellow accent; 司機 names
  retain their existing text color. This applies to both board renderers at desktop
  and mobile widths. Eligibility, row order and dashboard permissions are unchanged.

## Implementation

- `accounts-1419.js` sends only the boolean and expected revision for billing changes.
  It no longer supplies a date or renders a schedule. The helper text states that
  changes apply from today and that earlier payroll is preserved.
- `account-admin/handler.mjs` derives the date from its trusted server clock, in
  Taiwan time, then calls the existing atomic account RPC. Legacy requests with a
  current-day date still work; a different client-supplied date receives a refresh
  instruction before any account mutation, avoiding silently reinterpreting an old editor.
- Existing database schema and payroll calculation are unchanged. The production
  preflight found no saved billing versions or future settings to reconcile.
- Name styling is scoped to attendance cells whose roster role is `dispatcher`.
  Account and attendance asset versions are refreshed to avoid cached old controls.

## Acceptance and release

- Account UI/Edge tests cover default 是, date-free payloads, save/reload and stale
  errors, name-only preservation, Taiwan midnight, old-client current-day compatibility,
  and rejection of past/future dates before creating an Auth account.
- Browser acceptance covers actual computed supervisor/driver colors in both board
  renderers at desktop/mobile widths, unchanged assignment and permission behavior,
  the simplified editor at 320–1366 px, and retained unpaid attendance/monthly counts.
- Existing payroll tests continue to prove preservation before a change date, all
  components excluded during 否 periods, same-day corrections and both CSV exports.
- Build/check, regression, native database and all-dashboard browser checks remain
  required, including the separate route template, scrolling and enlarged text.
  All test records are fictional and isolated from company data.
- Release the tested account Edge Function with JWT verification retained, promote
  the same tested commit to main, and verify published files. No migration or company
  data edits are required for this release.
