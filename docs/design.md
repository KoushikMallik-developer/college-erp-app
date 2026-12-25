# Screen design

Last updated: 2026-12-20. Name, voice, logo, colour and type are in the [brand guide](brand-guidelines.md). Colour tokens are in `src/styles/app.css`.

## Screens by role

| Role | Menu |
|---|---|
| Platform Admin | Colleges, Platform admins |
| Admins | Dashboard, Students, Faculty, Academics, Timetable, Attendance, Exams, Assignments, Class materials, Fees, Library, Calendar, Leave requests, Announcements, Users & audit (Super Admin also: College settings) |
| Faculty | Dashboard, Attendance, Marks entry, Assignments, Class materials, Library, My timetable, Calendar, My requests, Announcements, My profile |
| Student | Dashboard, My attendance, My results, Assignments, My fees, Class materials, Library, Timetable, Calendar, My requests, Announcements, My profile |
| Parent | Dashboard, Attendance, Results, Timetable, Fees, Calendar, Announcements, My profile |
| Librarian | Dashboard, Library, Calendar, Announcements, My profile |

Public: `/` (landing page) and `/login`. Menus are defined in `navFor()` in `src/app/App.jsx`. A switched-off module has no menu entry and its address goes to the dashboard.

**Academics tabs:** Courses → Departments → Semesters → Sections → Subjects → Teaching assignments, in that order, because each needs the one before it.

## Layout

- Desktop: left sidebar (can be hidden), top bar with search, theme switch, bell and profile.
- At 800 px and below: the sidebar slides in, and a bottom bar shows up to four main pages plus "More".
- Content is at most 1600 px wide.

## Patterns to reuse (`src/components/ui.jsx`)

| Need | Use | Notes |
|---|---|---|
| Page title and main button | `PageHeader` | |
| List of records | `Table` | Sorting, pages of 15, "Filter rows" above 10 rows. `plain` for registers, `paged` for plain with pages. A column with `render` needs `text` to be sortable |
| Own search and filters | `SearchBox`, `RefFilters`, then `Table filter={false}` | Changing a parent filter clears the child |
| Show hidden records | `Switch` "Show inactive" | |
| Add or edit | `Modal` with `Input`, `Select`, `Textarea`; `useForm`, `useAction` | Buttons at the bottom right |
| Dropdown of records | `toOptions(records, field)` | Sorted by label |
| Risky action | `useConfirm` | Say what stays and what is lost |
| Messages | `Alert` | `ok` shows as a toast; errors stay |
| Loading and empty | `Loading`, `Spinner`, `Empty` | |
| Status | `Badge` | Always with text, never colour alone |
| CSV import | `ImportCsv` | At most 300 rows; lists failed rows |
| CSV export | `downloadCsv` | Query every matching row on click, not the rows on screen |

## Rules for screens

- **Say which one.** Section and semester names repeat. In any dropdown use `sectionLabels` / `semesterLabels` or `namedClasses`.
- **Dependent choices** go parent first (course, department, semester, section), and changing a parent empties the children.
- **Errors** say what happened and what to do next, in plain words.
- **Tables on phones** become cards; each cell shows its column name (`data-label`).
- **Row buttons** stay fixed at the right edge only from 1280 px; narrower screens scroll sideways.
- **Accessibility:** labels on every field, keyboard use, visible focus, dialogs trap focus and close with Escape, 44 px touch targets on phones, respect reduced motion.
- **Theme:** use tokens (`bg-card`, `text-muted`, `--brand`), not raw colours. Check light and dark.
- **Print:** report cards and reports print without the menu (`print:hidden`).

## Main journeys

1. **Set up a college:** course (with its departments) → approve semesters → add sections → subjects → faculty → teaching assignments → students → enroll → timetable.
2. **A teacher's day:** dashboard shows the class now → Attendance → pick class, date, period → save.
3. **Exam:** admin creates exam and papers → teachers enter marks → admin checks gaps and publishes → student sees the result.
4. **New semester:** publish the old exams (an ended assignment can no longer enter marks) → Promote a class, highest semester first → end old assignments → assign teachers → generate the timetable → create the new exams (one created before the old class was promoted counts that class too).
