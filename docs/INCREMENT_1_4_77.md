# Increment 1.4.77 — 儲存空白司機單日範本

Date: 2026-12-02. Web release based on 1.4.76; Android bundle unchanged.

## Corrected requirement

The user retracts the earlier explanation about needing an unbound template.
The requested behavior is to select a driver, remove all rows under **當日的預排趟次**,
and click **儲存單日範本**. The driver's template stays empty when reopened.
This correction does not request deletion of existing shared templates or records.

## Behavior and implementation

- Personal templates accept an explicit empty array. Driver selection remains required.
- Empty saves keep the same template ID and driver, advance the existing revision,
  and preserve the updated-by audit fields. New empty personal templates are also valid.
- UI empty/success messages distinguish a saved empty template from an unsaved edit.
- Removing rows without saving remains a draft; discarding restores the last saved version.
  Failed/stale saves retain the draft. Trips can be added again and saved normally.
- Saving changes no dated assignments, leave, closeouts, actual execution or payroll records.
  Empty templates cannot be applied to dates, including with overwrite enabled.
- Existing supervisor authorization, row validation, locking, revision checks and shared
  template behavior remain in place. No role, route, vehicle or payroll rule changes.

Migration `20261202125505_increment_1477_empty_driver_templates.sql` relaxes the table's
row-count constraint only for driver-bound templates. The existing personal-save RPC
becomes a security-invoker wrapper around a private implementation retaining all its
authorization/version checks. Only `[]` bypasses the nonempty normalizer at save time;
shared saves and all applications continue using the normalizer requiring 1–150 trips.
The migration rewrites no stored templates or operational data.

## Acceptance

- `npm run test:empty-driver-templates`: reproduce the old failure; migration preservation;
  save/reload empty and refill; identity/revision/audit; unchanged schedules, leave,
  closeouts, execution and batch records; stale/invalid saves; empty-apply denial;
  supervisor/driver/anonymous permissions and direct-write/constraint protection.
- `npm run test:empty-driver-templates-ui`: built UI with fictional backend for Brian and
  supervisor; remove/save/reopen/page reload; discard, failed and busy saves; add back;
  invalid/incomplete/shared validation; disabled application; 320–1366px layouts.
- `tests/increment_1477/native-concurrency.mjs`: PostgreSQL 17 with pg-safeupdate;
  concurrent clear/refill rejects the stale writer, and empty apply retains assigned trips.
- Existing build/check, application, schema, shared-template and CI regression suites.
  All fixtures remain isolated from company data.

## Deployment and rollback

Run the isolated checks and green branch CI, apply the versioned database migration,
then promote to main for GitHub Pages. Verify the production function/constraint and
published script. Production acceptance does not clear any real driver's template.

For a frontend rollback, redeploy 1.4.76; retain this compatible database migration.
Do not restore the old minimum-row constraint while saved empty templates exist.
Prefer a forward fix; do not delete templates to make a rollback constraint pass.

Manual acceptance: open **每日出勤 → 單日範本／批次排班 → 司機專用**, choose the
intended driver, remove each trip with **×**, then **儲存單日範本**. Close and reopen:
the rows remain empty. Check that the already scheduled dates still retain their trips.
