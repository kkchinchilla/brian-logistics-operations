# Increment 1.4.74 — Chinese weekday on attendance dates

Date: 2026-12-02. Base: web 1.4.73.

Approved request: the attendance date should include a single Chinese weekday character, for example **12/02/2026 三**.

The existing compact date control now displays **MM/DD/YYYY 日／一／二／三／四／五／六**, with one space before the weekday. It applies to Brian, supervisors and drivers on desktop and mobile. The weekday comes from the selected calendar date using UTC calendar arithmetic, so the device timezone cannot shift it. Previous/next navigation, calendar selection and restored or programmatically updated dates refresh both date and weekday together.

Month-only controls keep their MM/YYYY format. Existing typography, spacing, date input behavior, permissions, attendance data and business rules are unchanged. The attendance page requests the updated shared script with a new cache version. No database migration is required; Android packaging is unchanged.

Acceptance: the existing date-navigation suite covers all seven weekdays, the requested 2026-12-02 example, leap day, year boundaries, all three account roles, invalid dates and unchanged monthly controls. It is run in Asia/Taipei and America/Los_Angeles. Existing all-dashboard browser layout checks cover mobile/desktop widths and enlarged text, including the route dashboard's separate template. GitHub deployment remains gated on verification, layout and database-safety checks.
