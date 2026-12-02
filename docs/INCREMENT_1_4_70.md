# Increment 1.4.70 — fix shared table-settings save

Date: 2026-12-02. Base: 1.4.69 (`183463e`).

## Reported failure and correction

Saving a group rename, such as 日配 → 常溫, failed with `UPDATE requires a WHERE clause`. The save routine's default-snapshot maintenance updated every saved row without a predicate. The hosted API connection preloads `safeupdate`, which rejects this SQL. PGlite did not load that native library, so the original tests missed the production-only failure.

The new migration replaces only `private.attendance_board_save_groups(jsonb,integer)`. Its update now has `WHERE defaults IS DISTINCT FROM (old_defaults||defaults)`: it fills missing default keys only, preserves stored values, and does not write already-complete rows. No global guard, role, grant, operational row, label, or UI is changed by applying the migration. The user's unsaved rename remains theirs to confirm.

## Regression coverage

- The attendance database suite and portable-schema restore apply 1.4.70 after 1.4.69.
- A new isolated PostgreSQL 17 job installs the actual `pg-safeupdate` extension from pinned upstream commit `37dbc9c4acf5e2504adf2b218e9c6b41751022f3`.
- The test first runs the original routine and requires the exact reported failure, including transaction rollback. It then applies the correction and verifies a successful 日配 → 常溫 rename with the guard still enabled.
- Synthetic complete and incomplete date settings verify that only missing defaults are written and existing overrides remain unchanged. Brian-only permissions and anonymous/direct-write denials are checked again.
- This native regression job is a prerequisite for GitHub Pages deployment. It runs in a disposable container, never against the company or reviewer backend.

References: [Supabase configuration](https://supabase.com/docs/guides/database/custom-postgres-config), [pg-safeupdate](https://github.com/eradman/pg-safeupdate).
