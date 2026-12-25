# Plan

Last updated: 2026-12-26. This lists what exists and known gaps. It has no dates: none have been decided.

## Built

All modules in [product.md](../product.md), for the seven roles.

## Known gaps, in suggested order

| # | Gap | Why it matters | Where |
|---|---|---|---|
| 1 | Several protections are checked only in the app (list in [system_design.md](../system_design.md) section 6) | Two admins at the same second, or a hand-made request, can get past them | `firestore.rules`, or functions on Blaze |
| 2 | No browser tests in the repository | Screen bugs are found by hand | new |
| 3 | `VITE_ERROR_URL` is missing from `.env.example`, and the security policy blocks a new host until it is added | Crash reports can silently not arrive | `.env.example`, `vercel.json`, `firebase.json` |
| 4 | The `academicYears` collection is unused | Dead rules and backup entry | `firestore.rules`, `src/lib/backup.js` (check for old data first) |
| 5 | No automatic backup | A mistake cannot be undone | Manual CSV download; scheduled export needs Blaze |
| 6 | No repeat (supplementary) exams | An exam created and held after its class was promoted does not list that class, and an exam cannot be limited to chosen students | `inExam` in `src/lib/calc.js`, `Exams.jsx` |
| 7 | A student who repeats a semester | Last year's attendance in it still counts in the overall percentage | `semesterAttendance` in `src/lib/data.js`, `Attendance.jsx` |

## Before a whole college signs in

- Move to the Blaze plan: the free plan carries about 300 students, for all colleges together (count in [system_design.md](../system_design.md#10-capacity)).

## Before more colleges

- Move files to Cloud Storage (they share the 1 GiB).
- Decide how long a suspended college's data is kept before deletion.

## Open product questions

- Do any colleges need yearly programmes instead of semesters?
- Should subjects carry credits, so SGPA can weigh papers?
- Is 900 KB per file enough for student documents?

## How to add to this plan

Add a row with the problem, why it matters and where to look. Remove the row when it is fixed, and update the other documents in the same change.
