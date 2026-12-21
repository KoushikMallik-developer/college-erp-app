# Techomato Colleges: product

Last updated: 2026-12-20. This describes what the app does today. How it works inside is in [system_design.md](system_design.md).

## 1. What it is

A web app that runs a college's daily work: students, staff, academics, timetable, attendance, exams, fees, assignments, library, calendar and announcements. Many colleges share one deployment, and each college sees only its own data.

**Goals**
- Replace spreadsheets and paper registers with one set of records.
- Let teachers record attendance and marks only for their own classes.
- Let students and parents see their own information.
- Keep each college's data separate.
- Stay free to run on the Firebase Spark plan for a pilot.

**Not included:** online payments, admission applications, hostel, transport, payroll, placements, inventory, mobile store apps, push notifications, online exams, subscription billing, self-service college sign-up, custom domains or branding per college.

## 2. Roles

| Role | What they do |
|---|---|
| Platform Admin | Owns the deployment. Creates, suspends and deletes colleges, switches modules on or off per college, adds other platform admins. Cannot read a college's data, except while deleting that college |
| Super Admin | Everything a College Admin does, plus college settings, the CSV backup, and creating College Admins |
| College Admin | Students, faculty, academics, timetable, attendance, exams, assignments, class materials, fees, library, calendar, announcements, requests, users and the audit log |
| Faculty | Attendance, marks, assignments, class materials, own timetable, library, calendar, leave requests and concerns |
| Student | Own attendance, results, hall ticket, timetable, assignments, fees, class materials, library loans, calendar, requests |
| Parent | Read-only view of one student: attendance, results, timetable, fees, calendar, announcements |
| Librarian | Books and loans of their own library, calendar, announcements |

A user belongs to one college, and one email address belongs to one college. A deactivated user or a suspended college is refused on the next request.

## 3. Academic structure

```
Course (B.Tech)  →  Department (CSE)  →  Semester (CSE Semester 1)  →  Section (Section A)
Subject belongs to a course, a department and a semester number.
Teaching assignment = one teacher + one subject + one section.
Enrollment = one student in one section for one semester.
```

- A course has a duration in semesters (1 to 20).
- A student's **academic year** (such as 2025-2029) is a detail on the student only. The semester decides their current class.

### 3.1 Semesters
- Saving a course or a department **proposes** the missing semesters, for each active department, up to the course's duration. Nothing is saved until an admin approves. Names, numbers and status can be edited first.
- When the duration drops, extra semesters are renamed with `_old` and made inactive. They are offered again if the duration grows.
- One active semester per department and number. The number cannot exceed the course duration.

### 3.2 Sections
- "Add section" asks course, department, semester and a count, and creates Section A, B and so on. The room is added later.

### 3.3 Subjects
- Added one at a time, or imported from CSV with the columns `courseCode, departmentCode, semester, name, code, maxMarks, passMarks`. Bad and existing rows are listed and skipped.

### 3.4 Teaching assignments
- A subject in a section has one running teacher. Another can take over only after **End** or **Replace teacher**.
- **Replace teacher** moves the class's timetable periods too. It is refused when the new teacher is busy at any of those times.
- A replaced or ended assignment stays as history. It can be deleted only if nothing was recorded under it.

### 3.5 Inactive, delete and move
- Courses, departments, semesters, sections and subjects can be made inactive. They then disappear from lists that create new records. Existing records keep their names.
- A course, department or semester with a running class cannot be made inactive.
- If students are still enrolled there, the admin is told how many and must confirm before it is made inactive or retired.
- A record can be deleted only while nothing uses it.
- A department cannot move to another course once it has semesters, subjects or students. A semester or section with students, classes or exams cannot be moved. A subject with teaching assignments or exam papers cannot move to another course, department or semester.

## 4. Students and faculty

- Create, edit, import from CSV (row by row results), export to CSV, deactivate.
- Enrollment numbers are unique in a college, ignoring letter case, and cannot be changed. Employee codes are unique.
- A login is created with the person. They set their own password from an email. One email is one login: a CSV row that repeats an email is refused. If saving the person fails, the new login is removed.
- Export to CSV writes every row that matches the filters, not only the rows on screen.
- Only an active student can be enrolled, and only into a semester of their own course and department. An admin can correct a student's course and department with Edit student.
- A student or faculty member can be **deleted** only while they have no history. Otherwise deactivate them, which also blocks their login.
- Deactivating a teacher shows "No teacher" on their classes until a replacement or reactivation.
- **Promote a class** moves one section's students to another semester. If it stops part way, run it again.
- Documents: PDF, JPEG or PNG, at most 900 KB each, 5 per student and 5 per faculty member. Large photos are shrunk in the browser.
- **Parent login:** an admin creates it on the student's page.

## 5. Timetable

- A week of Monday to Saturday, with numbered periods and start and end times.
- No room, teacher or section can be booked twice in one period. A room or teacher also cannot be booked twice at overlapping clock times.
- **Generate** asks when the college starts and ends and how long a class is. It fills empty periods, or replaces the week, and reports classes it could not place.
- **One-day change:** cancel a class or name a substitute for one date. The substitute's own classes are not checked for a clash.
- Students and faculty get an on-screen message before, at the start of, and after a class, only while the app is open.

## 6. Attendance

- A teacher marks Present, Absent or Leave for their class, date and period.
- Percentage = present / (present + absent). Leave is not counted.
- A correction to a saved mark is logged in the audit log.
- Students see how many classes they must attend to reach 75%, or how many they may still miss.
- Admins record faculty attendance, and can list students under 75% and print the report.

## 7. Exams and results

- An admin creates an exam for a semester and adds papers with maximum and pass marks (maximum above 0, pass from 0 to the maximum), and optional date, time and room.
- Faculty enter marks one class at a time: a teacher of the same subject in several sections picks each in turn.
- Teachers enter marks for their own classes, for students enrolled in that class. A missing student is marked absent.
- Results can be published only when every enrolled student has a mark for every paper. Marks are locked after publishing. Unpublish to correct them; publishing again removes the results of students who are no longer in the class. If a class's teacher was replaced, the new teacher cannot change the earlier marks: an admin sees them under **Check for missing marks** and can remove them to be entered again.
- Students see only their own published results, with SGPA per exam and CGPA overall. Grade points are set in college settings. All papers weigh the same.
- Students can print a hall ticket.

## 8. Other modules

| Module | Rules |
|---|---|
| Assignments | A teacher posts a task with a due date and optional link. Students submit a link and may replace it until the due date. A posted task cannot be edited |
| Class materials | The teacher or an admin uploads files (20 per class). Enrolled students read them |
| Fees | A ledger of charges and payments. Entries cannot be edited or deleted. No online payment |
| Library | Created by an admin, with its own librarian login. 14-day loans, at most 3 per student per library, no fines. Books and loans are listed 15 at a time; books are searched by the start of the title |
| Requests | Students and faculty file leave or concerns. An admin approves, rejects with a reason, resolves or revokes. Approved leave does not change attendance |
| Calendar | Holidays, exams and events, with optional sign-up |
| Announcements | Posted by admins to chosen roles. A parent sees what students see. The role choice filters the screen only |
| Search, notification bell | Ctrl K or `/` to search. The bell shows new items |

A Platform Admin can switch any module off for a college (timetable, attendance, exams, assignments, materials, fees, library, calendar, requests, announcements, documents, parent logins, search, notifications). This hides it in the app. It does not delete records.

## 9. Quality requirements

- **Security:** every read and write is checked by the security rules. The audit log cannot be edited or deleted.
- **Privacy:** collect little personal data. A college can be erased completely (sign-in accounts are removed by hand).
- **Quota:** reads and writes must stay small, because all colleges share the free daily limits.
- **Devices:** works on phones and desktops, light and dark theme, keyboard use, readable contrast.
- **Offline:** the app shell opens offline. Data needs a connection.
- **Backup:** there is no automatic backup. A Super Admin downloads CSV files from college settings. Uploaded files and sign-in accounts are not in them.
