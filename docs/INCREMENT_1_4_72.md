# Increment 1.4.72 — restore untimed routes in Add trip

Date: 2026-12-02. Base: 1.4.71 (`736c4a6`).

「新增配送趟次」 omitted active routes without saved start/end times. The route editor and database already supported such routes following the approved 1.4.18 simplification, but the attendance form still applied its old fixed-time filter. The same form also lost the selected route when editing an untimed trip.

The dropdown now includes every enabled route with a nonblank delivery temperature zone, regardless of saved times. The form introduction and empty-catalog message no longer require or promise start/end times. Existing timed routes remain available and their historical snapshots and known-period overlap checks stay intact. Driver, vehicle, attendance-slot, permission, leave and closeout rules are unchanged. No database migration, route backfill or production data mutation is needed. The script version is bumped for company and reviewer builds; Android packaging is unchanged.

## Acceptance checks

- `npm run test:attendance-route-options` loads the actual attendance form and shared helpers into a DOM, backed by an isolated PGlite database containing the current migrations and fictional identities. The test reproduces the missing untimed option on 1.4.71 and passes after this fix.
- It checks mixed timed/untimed choices, disabled and missing/blank-zone exclusions, successful submission of an untimed route through the real form into the database without invented times, editing an existing untimed trip, an all-untimed catalog, the empty-catalog explanation, closed-date/driver protections, and preservation of historical route times.
- Existing route, attendance, vehicle deletion, permissions, payroll, portable-schema, demo and all-dashboard browser checks remain GitHub deployment gates.
- Deployment verification checks the successful Pages workflow and compares the published attendance HTML/JavaScript against the release build. Production trips are not created for verification.
