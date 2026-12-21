# Techomato Colleges: system design

Last updated: 2026-12-20. What the app does is in [product.md](product.md). The rules in [firestore.rules](firestore.rules) are the exact authority on access.

## 1. Architecture

```mermaid
flowchart LR
    B[Browser: React app] --> A[Firebase Authentication]
    B --> F[Cloud Firestore + Security Rules]
    H[Static host: Vercel or Firebase Hosting] --> B
```

- One Firebase project, one deployment, many colleges.
- **No server code and no Cloud Functions** (they need the paid Blaze plan). The browser reads and writes Firestore directly. The security rules decide what is allowed.
- Spark limits shape the design: about 50,000 reads, 20,000 writes and 20,000 deletes a day and 1 GiB stored, **shared by all colleges**. Check the current numbers before a launch.
- Rules cannot loop, cannot filter a query by a lookup, and allow about 20 lookups per batch.

## 2. Code layout

```text
src/
  main.jsx          start, service worker (production only)
  app/              App.jsx (routes and menus), AuthProvider, LiveProvider
  features/<area>/  screens: academics, attendance, exams, students, faculty, library, ...
  components/       ui.jsx (shared UI), Bell, SearchPalette, FilePanel, ImportCsv, ...
  lib/              calc.js (pure rules), data.js, tenant.js, audit.js, files.js, paged.js,
                    remove.js, erase.js, backup.js, features.js, firebase.js, firestore-live.js
  styles/app.css    colour tokens and shared styles
scripts/            create-platform-admin.js, seed-demo.js (emulator only)
tests/              unit and UI tests; tests/rules/ for security rules
public/             icons, manifest, sw.js
```

Screens query Firestore themselves through `tcol`/`tdoc`. Shared work goes in `src/lib`. There is no service layer.

## 3. Sign-in and accounts

- Email and password only. A bare username such as `admin` maps to a fixed internal email (`loginEmail`).
- `users/{uid}` holds `institutionId`, `role`, `active`, and `studentId`, `facultyId` or `libraryId`. It is the only source of role and status. There are no custom claims.
- `AuthProvider` loads the user and college, and signs out inactive users and suspended colleges. It gives screens `uid`, `iid`, `role`, `has(feature)`, `today()` and `now()`.
- **Creating a login:** a second Firebase app instance creates the account with a random password nobody sees, then a password-set email is sent. The admin stays signed in.
- A login cannot be removed from a browser. Deleting a person sets `active: false, deleted: true`, and the same email can be taken over again for the same role.
- The first Platform Admin is created with `scripts/create-platform-admin.js`.

## 4. Data model

Global collections:

| Path | Holds |
|---|---|
| `users/{uid}` | institutionId, role, displayName, email, studentId / facultyId / libraryId, active, deleted, auditId |
| `institutions/{iid}` | name, code (= id), address, contact, timezone, academicSettings.gradeScale, plan, off[] (modules switched off), status `ACTIVE` `SUSPENDED` `DELETING` |
| `platformAuditLogs/{id}` | actorUid, action, institutionId, metadata, timestamp |
| `retiredCodes/{iid}` | codes of erased colleges, never reused |

Everything else is under `institutions/{iid}/`:

| Collection (id) | Main fields |
|---|---|
| `courses` | name, code, duration, status, semesterChanges (counter) |
| `departments` | courseId, name, code, status |
| `semesters` | courseId, departmentId, number, name, status, sectionsAdded (counter) |
| `sections` | courseId, departmentId, semesterId, name, room, status |
| `subjects` | courseId, departmentId, semesterNumber, name, code, maxMarks, passMarks, status |
| `academicYears` | not used by any screen; kept in the rules and backup for old data |
| `students` | uid, enrollmentNumber, enrollmentKey, name, email, phone, admissionDate, academicYear, courseId, departmentId, status |
| `enrollmentNumberIndex/{enrollmentKey}` | studentId |
| `faculty` | uid, employeeCode, name, email, phone, departmentId, designation, status |
| `enrollments/{studentId}_{semesterId}` | studentId, studentName, enrollmentNumber, courseId, semesterId, sectionId, status `ACTIVE` `COMPLETED` `WITHDRAWN`, enrolledAt |
| `teachingAssignments` | facultyId, facultyName, subjectId, subjectName, sectionId, semesterId, active, teacherInactive, createdAt, endedAt |
| `timetableSlots` | sectionId, subjectId, facultyId, assignmentId, dayOfWeek, period, startTime, endTime, room, roomKey, names |
| `timetableLocks/{room\|faculty\|section}_{key}_{day}_{period}` | slotId |
| `timetableChanges/{date}_{slotId}` | type `CANCELLED` `SUBSTITUTE`, reason, substitute |
| `studentAttendance/{studentId}_{assignmentId}` | studentId, subjectId, semesterId, sectionId, facultyId, records `{d20261031_2: "PRESENT"}`, auditId |
| `classSessions/{assignmentId}_{date}_{period}` | present, absent and leave counts |
| `facultyAttendance/{facultyId}_{date}` | status, markedBy |
| `exams` | name, type, courseId, semesterId, startDate, endDate, status `DRAFT` `PUBLISHED` |
| `examSubjects/{examId}_{subjectId}` | subjectName, maxMarks, passMarks, date, startTime, endTime, room |
| `studentMarks/{paperId}_{studentId}` | examId, assignmentId, sectionId, marks, absent, enteredBy |
| `results/{examId}_{studentId}` | total, maxTotal, percentage, passed, subjects |
| `tasks`, `submissions/{taskId}_{studentId}` | assignment work and the submitted link |
| `fees` | studentId, type `CHARGE` `PAYMENT`, amount, date, title, auditId |
| `libraries`, `books`, `bookCopies/{code}`, `loans` | library; a copy and its loan change together |
| `calendarEvents` (+ `rsvps/{uid}`) | type, title, startDate, endDate |
| `announcements` | title, body, audienceRoles, status, publishedAt |
| `requests` | kind `LEAVE` `GRIEVANCE`, subject, message, dates, status, response |
| `auditLogs` | actorUid, action, entityType, entityId, metadata, timestamp |
| `readState/{uid}`, `meta/live` | what a user has seen; the change signal |
| `…/documents/{slot}` + `/content/data` | file record and its bytes (under students, faculty, teachingAssignments) |

**Copied names.** Many records keep a copy of a name (subject, teacher, student) so lists need few reads. When a name changes, the screen updates the copies (`setSubjectNameOnClasses`, `setTeacherOnClasses`, `withCurrentNames`, `copiedTo`). Published results keep the old names on purpose.

## 5. Security

- Deny by default. The last rule refuses everything not listed.
- **Tenant isolation:** the college comes from the path, never from a field. `tenantOk(iid)` requires an active user of that college and an `ACTIVE` college.
- Nobody can create a Platform Admin from a college, change their own user record, or move a user to another college.
- Reference data (courses, departments, semesters, sections, subjects, timetable, exams, announcements) and teaching assignments are readable by every active user of the college, because rules cannot say "only my section" for a list.
- A browser holds only the Firebase web config, which is not secret. App Check (reCAPTCHA) is optional.
- Both hosting configs send the same Content-Security-Policy. A new outside service must be allowed there. If the theme script in `index.html` changes, update its hash.

## 6. How writes are kept correct

| Need | Technique |
|---|---|
| Unique enrollment number | A create-only index document in the same batch |
| No login without its records | `commitLogin(batch, email)` removes the new Auth account when the batch fails |
| Marks only for the class | A new `studentMarks` record needs an enrollment in that semester and section |
| No timetable clash | Three create-only lock documents; the slot rule checks each lock names this slot |
| One record per student and class | Fixed document IDs and map keys |
| A change must be logged | The rule requires an audit entry that is **new in this batch** |
| Two admins adding the same things | `onlyOnce(ref, field)`: a transaction writes only if a counter has not moved (bulk sections, semester approval) |
| A replaced teacher loses access | A new assignment per teacher; the old one is `active: false` |
| Results appear at once | Draft results are written first, then one write sets the exam to `PUBLISHED` |
| Delete only unused records | The screen checks before deleting (not the rules) |

**Checked only in the app, not in the rules** (a second admin acting in the same second, or a hand-made request, can get past them): one teacher per subject and section, one active semester per number, no overlapping clock times for a room or teacher, delete and move protection, the running-class block, unique employee code, the 3-book limit, and feature switches.

**Rule lookup limit.** A batch allows about 20 lookups. Attendance saves in groups that cost at most 14 (`groupByCost`); timetable slots (and a replaced teacher's slots) save 5 at a time; marks save at most 12 new records at a time. These saves are not atomic as a whole, but each group can be repeated.

## 7. Live refresh and reads

- `firestore-live.js` replaces the write functions. After a write it touches `meta/live` (at most once in 10 seconds, enforced by rules).
- `LiveProvider` listens to that one document and reloads open screens at most every 2 minutes, only in the visible tab. Staff only: students and parents do not listen (they are most of the users and share the read quota), so their pages update when opened. Their saves still signal staff.
- Screens use `useAsync` (reloads quietly on a change) or `usePaged` (15 rows per server page).
- No other live listeners.

## 8. Files

Spark has no file storage, so a file is a record plus a `content/data` document holding the bytes (at most 921,600 bytes). The IDs are fixed slots, which caps files per folder. Order: record `PENDING` → bytes → `READY`. Removal: `DELETED` → delete both. Rules check who may read or upload each kind. The type is not verified and there is no virus scan.

## 9. Module switches, backup, erase

- `institutions/{iid}.off` lists switched-off modules. The app hides menu, route, dashboard, bell and search entries. Rules do not block the data.
- `DATASETS` in `backup.js` drives the CSV backup and the college erase. A test fails if the rules gain a collection that is not listed.
- **Offboarding a college:** suspend it, wait the agreed time, then **Delete** on the Colleges page. The status becomes `DELETING` (one way), and `erase.js` removes every record and user document and retires the code. A run that stops is finished with "Finish deleting". Download the login list it offers and remove those accounts in the Firebase console. A large college can take several days under the delete quota. There are no backups afterwards.

## 10. Capacity

- Spark suits a pilot of one college of about 2,000 students. With 5 periods a day, attendance alone is about 10,000 writes a day. A full round of marks (about 12,000) on the same day passes the limit and stops the service for every college.
- Files share the 1 GiB: 2,000 students × 3 files × 250 KB does not fit.
- One document per student per session would fill the storage in months. Do not add such a design.
- Move to Blaze before onboarding more paying colleges.

## 11. Deployment and operations

1. Firebase project: enable Email/Password, create Firestore (the region cannot be changed later), set `.firebaserc`.
2. `npx firebase deploy --only firestore` for rules and indexes. **Do this first whenever either file changes**, then release the app.
3. Host with Vercel (`vercel.json`) or `npx firebase deploy --only hosting`. Add the domain to Authentication's authorized domains.
4. Environment variables are in `.env.example`. `VITE_ERROR_URL` (optional) receives crash reports; its host must also be allowed in the Content-Security-Policy.
5. Watch usage in the Firebase console. Use a separate project for development, or the emulators.

Full steps are in [README.md](README.md).

## 12. Later, with Blaze

Cloud Functions for account creation and disabling, server-side checks of the app-only rules above, server-computed dates and results, per-college usage limits, Cloud Storage for files, and the same email in several colleges (Identity Platform).
