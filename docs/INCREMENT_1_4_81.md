# Increment 1.4.81 — Karen 管理員權限

Date: 2026-12-03. Web release based on 1.4.80; Android package unchanged.

## Accepted behavior

- Promote the verified existing Karen account from 主管 to **管理員**, with the
  same application access as Brian: account administration, monthly payroll and
  exports, route/duty/rental rates, vehicle/route deletion, and attendance table settings.
- Account management shows and filters 管理員 separately from 主管. The 自己 marker
  and credential-change sign-out notice identify the actual signed-in account.
- Brian keeps his access; ordinary supervisors and drivers receive no new privileges.
  Existing attendance, assignments, billing settings and payroll remain unchanged.

## Implementation

- Administrator membership is bound to immutable account IDs in the private
  `account_admin_members` table. RLS and explicit revoked grants prevent browser or
  Edge-service callers from adding themselves. Membership records retain the grant
  time, database actor and reason. The initial migration preserves Brian's existing
  verified binding; Karen is granted separately after verifying her live account.
- The existing dispatcher base role remains the shared operational permission layer.
  Protected administrator membership plus `can_manage_finance` is the actual elevated
  role; the authoritative account directory exposes `is_admin`, and the UI displays
  **管理員**. Renaming a user or changing browser metadata cannot grant that role.
- Finance checks and account service guards accept any explicitly authorized active
  administrator with an undeleted Auth identity. Live-session checks remain required
  for account management. The directory's retention metadata and account/billing
  mutation audit are preserved; audit entries use the actual administrator's ID.
- Both administrator accounts retain the existing protection against role demotion
  or account deletion through ordinary account editing. Administrator provisioning
  remains an authorized maintenance operation, not a new user-facing permission toggle.
- The Brian-specific attendance exclusion is unchanged. Promotion grants access and
  does not remove any person's attendance history, assignments or billing setting.

## Acceptance and release

- Isolated database tests exercise both admins' capabilities, identical payroll reads,
  table/order settings, rate writes, catalog deletion, account/billing writes, audit
  identity and protected admin roles. Ordinary users, spoofed names/actors, revoked
  sessions, disabled accounts and deleted Auth accounts remain denied.
- Account Edge/UI tests cover the additional administrator, correct role/filter/self
  labels, protected controls, and own-versus-other credential changes.
- All five dashboard layouts are checked for the additional admin on mobile/desktop,
  including the distinct route template and enlarged text. Existing regression and
  native PostgreSQL checks remain required. All test data is fictional and isolated.
- Apply the tested migration, grant only the verified Karen ID, deploy the tested
  account Edge Function with JWT verification retained, and publish the tested main
  commit. Verify both admins and no other account have the elevated capability, and
  confirm the account directory returns Karen as an administrator.
