# Test catalogue

Every test in the repository, by file. All of them passed on 2026-12-25: **513 unit and screen tests** and **113 security rules tests**.

Do not edit by hand: `npm run docs:tests` rebuilds this file. Run it when you add, rename or remove tests. How to run and write tests: [testing.md](testing.md).

## Unit and screen tests (`npm test`)

`tests/screens/` runs whole screens on an in-memory stand-in for Firebase. It does not check security rules or indexes; the rules tests do the rules.

### [tests/audit.test.js](../tests/audit.test.js) — 1

- says what happened in plain words, for any action, so the log never shows a raw key

### [tests/backup.test.js](../tests/backup.test.js) — 1

- the backup lists every college collection the security rules know

### [tests/boundary.test.js](../tests/boundary.test.js) — 1

- shows a message with a way out instead of a blank page when a screen throws

### [tests/calc-edges.test.js](../tests/calc-edges.test.js) — 10

The business rules on missing, blank and odd input: old records without newer fields must not break anything.


**records with fields missing**

- counts attendance documents that have no marks yet
- matches subjects whose name or code is blank
- keeps the saved names on a slot whose subject and teacher are gone
- labels a period with no clock time by its number
- turns documents with empty, nested and date values into rows

**odd input**

- has no grade points without papers or below the lowest band
- gives no periods for unreadable times
- writes the year of a class, however high
- plans nothing for a course with no length, and names a department without a code by its name
- imports a subject for a course with no length, and rejects blank numbers

### [tests/calc.test.js](../tests/calc.test.js) — 64


**attendance**

- excludes leave from the percentage
- lists the marks of a subject date by date, newest first, and skips keys it does not know
- totals records per subject across assignments
- builds a valid field-path key

**results**

- passes only when every paper reaches its pass mark
- counts an absent paper as zero and fails it
- does not pass with no papers

**keys**

- normalises enrollment numbers and rooms so case differences collide
- gives an enrollment number with slashes a key that can be a document id
- uses the college time zone for the calendar date
- rejects a time zone typo before it is saved

**attendance write plan**

- creates, adds, edits, and skips unchanged marks

**publish gate**

- finds missing marks and marks under the wrong section, and passes a complete exam

**batch grouping**

- keeps each batch under the lookup cost limit and loses nothing

**login name**

- maps a bare username to a fixed address and leaves emails alone

**attendance streak**

- counts the latest days present and stops at an absent day
- skips leave-only days and is 0 with no records

**automatic timetable**

- places every session with no teacher, room or section clash
- spreads a subject over different days when it can
- keeps away from places that are already taken
- says why a class could not be placed: the teacher is busy in other sections
- uses the next room when the first is taken, and reports what cannot fit
- gives the same answer for the same input, and slotLocks names three places

**csvEscape**

- quotes cells and neutralises spreadsheet formulas

**leaveOverlaps**

- finds waiting or approved leave that shares a day, and ignores the rest

**parseCsv**

- reads quotes, commas and line breaks inside cells, CRLF, a BOM and blank lines
- round-trips what toCsv wrote

**library dates**

- adds days across month and year ends
- counts overdue days: due 15 July, back 17 July is 2; on time or early is 0

**promotion**

- leaves students who already have a target enrollment

**periodTimes**

- cuts the day into classes and drops a part that does not fit
- gives nothing for an end before the start or a bad length

**class now and alerts**

- finds the class in progress and the next one, only for that day
- alerts only inside the short windows
- reads the weekday and clock in the college time zone

**one-day changes**

- a cancelled class stays listed but never counts as current, next, or an alert
- a student sees the substitute name; the away teacher sees it covered; the substitute gets the class

**attendance period choices**

- lists only that class on that weekday, in order, and falls back to 1-8
- picks the running lesson today, the next before it, the last after it, the first on other days

**attendance advice**

- says how many classes to attend to get back to 75%, and how many can be missed above it

**grade points**

- reads a scale and refuses a broken one
- averages the papers, and a failed or absent paper earns 0
- uses the college scale when it has one, and CGPA is the mean of the exams

**docRows**

- makes one column per field, with id first, dates as text and maps as JSON

**fee ledger**

- adds in paise so 0.1 + 0.2 stays 0.3, and shows a credit as negative
- lists only students who owe, biggest first
- accepts money with at most two decimals and refuses the rest

**assignment links and state**

- accepts https links only
- says submitted, overdue or open
- writes a student class line, leaving out what is missing
- takes the enrollment made last as the current one, whatever order they arrive in
- counts a finished class for an exam only if it was still there when the exam was held or entered
- offers nothing that is inactive or under something inactive, and ignores any academic year
- a student academic year is two years in order, tidied to 2025-2029
- a section is taught the subjects of its own department and semester, and older records match on course
- a department is hidden when its course is inactive, and so is everything under it
- the last 7 days start six days back, across a month and a year
- a class is promoted only within its own course and department
- a record with no parent fits under any, and every other one only under its own
- the timetable shows names as they are today, and says when nobody takes a class
- pressing the chosen faculty status again takes it back, and clears a saved mark
- the same subject entered twice is one, but a lab with its own code is not

**who and when**

- finds periods that overlap by the clock
- shows a parent what students see

### [tests/classnow.test.js](../tests/classnow.test.js) — 2

- shows today's classes only, marks the one running, and counts the finished ones
- shows nothing when the college has the timetable switched off

### [tests/crudpage.test.js](../tests/crudpage.test.js) — 17

- deletes a record that nothing uses
- keeps a record that is in use, and does not name a switched-off feature
- tells an already inactive record what still holds it, not to make it inactive again
- says ended teaching assignments count too, when they are what holds the record
- search narrows the list by what is shown
- a dropdown filter keeps only the rows that point at the chosen record
- moving a semester to another year moves the copy its sections hold
- refuses a code another record already has, ignoring capitals
- lets another course use the same code
- does not copy a value the source record lacks, which the database would refuse
- choices follow the parent field, and changing the parent clears the child
- removes the old fields a record no longer has when it is saved
- the list filters narrow the same way as the form
- refuses values that do not make sense together
- a number below the lowest allowed is refused even when the browser lets it through
- writes nothing when a record may not become inactive
- refuses to move a record that something points at

### [tests/deletecollege.test.js](../tests/deletecollege.test.js) — 1

- nothing is deleted until the college code is typed

### [tests/editfaculty.test.js](../tests/editfaculty.test.js) — 1

- saving a teacher who was deactivated after the form opened writes "No teacher" on their classes

### [tests/erase.test.js](../tests/erase.test.js) — 2

A tiny store: path -> data. Listing a collection returns its direct documents.

- removes every record of one college, children first, and leaves the others
- never puts more than 8 files of bytes in one batch

### [tests/features.test.js](../tests/features.test.js) — 2

- hides a switched-off feature whatever the case of its address
- a list that belongs to no feature stays on when others are switched off

### [tests/hosting.test.js](../tests/hosting.test.js) — 2

- both hosts send one security policy, and it allows the theme script in index.html
- a missing built file is not answered with the app page

### [tests/landing.test.js](../tests/landing.test.js) — 1

- has one main heading, a skip link, a way to sign in, and no empty links

### [tests/live.test.js](../tests/live.test.js) — 4

A stand-in for the Firestore library: it records which paths are written.

- a write touches the signal once, after a second, however many writes came
- marking a notification read does not wake anyone
- a batch touches only if it changed something besides read marks
- no signed-in college user, no touch

### [tests/login.test.js](../tests/login.test.js) — 1

Every email is already taken in Auth; `gone` is this college's deleted logins for it.

- takes over only a deleted login of the same role

### [tests/modal.test.js](../tests/modal.test.js) — 2

- keeps focus in the field while typing (the dialog must not steal it on each re-render)
- wraps Tab inside the dialog

### [tests/onlyonce.test.js](../tests/onlyonce.test.js) — 1

- writes only if nobody else saved since the counter was read

### [tests/openclasses.test.js](../tests/openclasses.test.js) — 2

- hides classes under an inactive course or department, whatever year an older record names
- asks for names 30 at a time, each once, and leaves out what is gone

### [tests/remove.test.js](../tests/remove.test.js) — 4

`rows` holds what each collection returns; `writes` records the batch.

- deletes a student with no history, frees the number and blocks their login and their parent
- deletes a deactivated student whose only record is a withdrawn enrollment, together with it
- keeps anyone with history, without naming a switched-off feature
- keeps a faculty member who only ever stood in as a substitute

### [tests/rename.test.js](../tests/rename.test.js) — 3

- renaming a subject updates the stale copies, and leaves published exam papers alone
- shows the current name, reads each record once, and keeps the written name when the record is gone
- keeps the list when a name cannot be read, and reads each name again only after 10 minutes

### [tests/report.test.js](../tests/report.test.js) — 2

- does nothing without an address, and sends at most five reports when one is set
- ignores browser noise so it cannot use up the five

### [tests/savestudent.test.js](../tests/savestudent.test.js) — 2

- a bad academic year is refused before any login account is created
- a CSV year error names the column and every other error keeps its code

### [tests/screens/academics.test.js](../tests/screens/academics.test.js) — 37

Courses, departments, semesters, sections, subjects and teaching assignments, including the semester review.


**courses**

- adds a course with departments and then proposes its semesters
- refuses bad input
- will not delete or deactivate a course in use
- deactivates, shows inactive ones, reactivates and deletes an unused course
- searches the list
- opens the semester review on request and retires extra semesters
- stops an approval that no longer fits
- checks names, numbers, clashes and changes made meanwhile
- says when there is nothing to propose, and when it cannot read

**departments**

- adds one to a course; the code may repeat in another course only
- cannot move a used department to another course, and cannot be deleted
- tells apart an inactive one that is still used
- says when the list cannot be read

**semesters**

- refuses a duplicate number and one past the course length
- locks the place of a used semester, and passes a move down to its sections
- clears the department when the course changes, and filters by both

**sections**

- creates several at once with the next free letters
- reports more sections than there are letters
- edits the room, locks a used section and deletes an empty one

**subjects**

- adds one after checking marks and semester
- refuses the same name and code twice in one department and semester
- cannot move a subject that is taught to another semester
- renames a subject on its classes and timetable
- imports from CSV, skipping bad and repeated rows
- says when the import cannot read what exists

**teaching assignments**

- assigns a teacher, one per subject and section
- replaces a teacher and moves the timetable to them
- explains a clash in the new teacher timetable, and other errors
- refuses to replace an assignment that has already ended
- ends an assignment, removing its periods, then deletes it
- keeps an ended assignment that has records
- marks a class whose teacher is inactive, filters and searches
- says when assignments cannot be read

**making semesters with students inactive**

- keeps unticked rows and typed names when the college changes underneath
- warns in the review before it retires them
- says how many are enrolled when deactivating from the list
- asks again when the edit form makes it inactive

### [tests/screens/admin.test.js](../tests/screens/admin.test.js) — 30

Users and the audit log, college settings and backup, profile, announcements, class materials and files.


**users and audit**

- adds a college admin, emails them, and blocks and unblocks them
- shows why a login could not be made, and can be closed
- lets a college admin manage librarians only, and nobody themselves
- shows the audit log with names instead of ids
- reaches audit entries older than the newest 100
- says when a list cannot be read

**college settings**

- saves new details with an audit entry, after checking time zone and grade points
- downloads one file or the whole backup
- asks before a download that would use much of the shared daily reads
- hides what belongs to switched-off features and reports a failed download

**profile**

- changes the password after checking the current one
- emails a reset link, and students can only download their documents
- shows a parent no documents

**files**

- uploads into the next free slot, downloads with an extension, and removes
- refuses the wrong type, too big a file and a full folder
- stops at a full folder
- shrinks a large photo before saving it
- explains a file with no content, and marks an unfinished upload

**announcements**

- publishes, edits, archives, republishes and deletes, each with an audit entry
- lets an admin reach announcements older than the newest 50
- shows an admin the read error
- shows each role only what is meant for it
- says when there are none, or they cannot be read
- says there is nothing for a teacher, and shows a read error
- shows the read error to a teacher

**class materials**

- lets a teacher upload to their own running class only
- lets an admin ask for ended classes and upload to them
- shows a student the materials of their section, read only
- says when there are no classes or they cannot be read
- shows a read error

### [tests/screens/classes.test.js](../tests/screens/classes.test.js) — 32

The timetable (by hand, one-day changes, automatic) and attendance (register, faculty, reports, a student's own).


**timetable, by an admin**

- shows the section week and adds a period with its locks
- says when the place is already booked, and passes other errors on
- moves a period and deletes it
- changes one day: cancel, substitute, and back to normal
- keeps inactive teachers out, and hides old sections until asked
- says when a section has no assignments or its week cannot be read
- generates a week, checking the inputs first, and replaces the old one
- fills only empty periods, and says what could not be placed
- reports a clash met while saving

**timetable, for teachers and students**

- shows a teacher their own week
- shows each class at its own time, with its section, when sections keep different times
- shows a student their section week
- tells a student without a class
- shows a read error

**class register**

- saves a new period for the class, all present by default
- is not offered for a day that has not come
- can be saved again after a save that stopped part way
- audits a corrected mark
- offers periods 1 to 8 without a timetable, and says when there is no class or student
- tells a teacher with no classes
- shows read and save errors

**faculty attendance**

- marks, saves and clears
- shows a read error

**class reports**

- counts a class over a time range, filters, exports and prints
- leaves out last year's students of the section, but keeps anyone marked in this class
- shows a read error

**looking up one student**

- finds them and shows every subject

**my attendance**

- shows a card per subject with advice, then date by date
- keeps earlier semesters listed, but the number on top and the advice are about this one
- says when nothing is recorded, when a subject only has leave, and on the last allowed class
- shows an empty and a failed state
- shows the read error

### [tests/screens/dashboard.test.js](../tests/screens/dashboard.test.js) — 34

Each role's home page, the "Your classes today" card and the class-time pop-ups.


**an admin**

- sees counts, the week, the queue and recent activity
- sees only the parts that are switched on
- sees failed reads
- sees a failed overview read

**a teacher**

- sees classes, own attendance, leave and the week in class
- reads only this month of their own attendance
- still sees the page when the optional chart cannot load
- titles the card by what is switched on
- shows leave alone when attendance is off
- shows a failed read

**a student**

- is praised for high attendance and a streak
- is told they are on track
- is warned under the line
- is not told a good earlier semester makes up for this one, but sees it while in no class
- is told to wait when nothing is recorded
- sees a failed read

**a parent**

- sees whether the child is on track
- sees how many classes are needed this semester
- sees that nothing is recorded
- sees a failed read

**classes today**

- shows the class on now with its progress
- shows what is next, with a long wait in hours
- says when the day is over
- shows cancelled and substituted classes
- says when nothing is running, and shows a teacher who covers them
- adds a class a teacher covers for someone else
- stays hidden when the read fails
- stays hidden when the timetable is switched off
- stays hidden on a day without classes
- pops a message as a class starts, once
- warns ahead and reports changes of the day
- reports cover to a teacher and the end of a class

**a student home page**

- shows a notice for students behind five newer ones for staff
- names its subjects without reading every subject of the college

### [tests/screens/dialogs.test.js](../tests/screens/dialogs.test.js) — 45

Every dialog in the app closes on Escape without saving anything.


**Escape closes the dialog**

- add course
- import subjects
- add sections
- semester review
- assign a teacher
- timetable slot
- delete slot
- one-day change
- generate timetable
- announcement
- new assignment
- hand in
- event form
- a crowded day
- create exam
- unpublish
- add faculty
- import faculty
- edit faculty
- fee entry
- create library
- replace librarian
- add book
- add copies
- issue a book
- create college
- delete college
- college features
- platform password
- platform admin
- new request
- review request
- add student
- promote a class
- edit student
- enroll
- student login
- my password
- college settings
- college admin

**other ways to dismiss**

- closes a dialog by pressing the backdrop, not the box
- closes the notifications list
- lets a pop-up message be dismissed
- shows more rows per page
- shows a student the files their college uploaded, with no way to remove them

### [tests/screens/exams.test.js](../tests/screens/exams.test.js) — 26

Exams: creating, papers, publishing and unpublishing, marks entry, a student's results and hall ticket.


**exams, by an admin**

- creates and edits an exam
- adds a paper, removes it with its marks, then deletes the exam
- lists what is missing before it allows publishing
- removes a record entered for the wrong section
- offers only the subjects of the exam department and semester, with their codes
- refuses a paper whose pass marks are above its maximum, or that ends before it starts
- lets an admin remove marks left by a replaced teacher
- drops the old result of a student who is no longer in the class when publishing again
- publishes results, exports them, and unpublishes with a reason
- checks the marks again at the moment of publishing
- shows a failed read
- shows a failed summary read

**marks entry, by a teacher**

- offers only the teacher own papers and saves marks
- still takes marks after the class was promoted, but not for a withdrawn student
- offers every section the teacher takes for the subject
- says when there is no paper for their classes
- shows failed reads instead of crashing
- shows a failed roster read

**a semester that the next class uses again**

- does not wait for marks of last year's class, and does not show it to the teacher
- still counts a class that moved on after the exam was held
- publishes a corrected old exam again for the students of that time, not for the class there now
- says why an exam has no students

**a student**

- sees upcoming papers and prints the hall ticket
- sees published results with SGPA and CGPA, also as a parent
- is told when nothing is published, and when a read fails
- shows failed reads

### [tests/screens/office.test.js](../tests/screens/office.test.js) — 19

Fees, leave requests and concerns, and homework assignments, for each role that uses them.


**fees**

- records charges and payments that keep a running balance
- saving again after a failed save makes one entry, not two
- lists who owes money and exports it
- shows failed reads instead of crashing
- shows a failed read of who owes fees
- lets a student read and print their own entries
- shows a student a failed read

**requests, filed by a student or teacher**

- asks for leave with its checks, then cancels it
- files a concern as a teacher

**requests, answered by an admin**

- rejects only with a reason, resolves concerns, and exports
- revokes an approved leave from the full list
- shows a failed read

**assignments, set by a teacher or admin**

- posts an assignment with its checks, then deletes it
- shows who handed in and who did not
- shows a failed read

**assignments, handed in by a student**

- hands in a link and replaces it
- explains an empty list, no class, and a failed read
- says when not enrolled
- shows a failed read

### [tests/screens/people.test.js](../tests/screens/people.test.js) — 31

Students and faculty: lists, add, CSV import, edit, deactivate, enroll, promote, report card, parent login, delete.


**student list**

- adds a student with a login, the number index and an audit entry
- refuses a used number, a bad year and a login without an email; adds one without a login
- explains a refused save
- passes on other save errors
- imports a CSV file row by row and reports the bad rows
- filters by status and number, edits from the list and exports
- pages through a long list
- deletes someone with no history, and keeps anyone with records
- says when the list cannot be read

**a student profile**

- edits details, checking the academic year
- deactivates (blocking the login and withdrawing classes) and reactivates
- creates a login later for a student without one
- reuses the blocked login of a deleted student, and says why another role cannot
- enrolls, completes and withdraws
- adds, blocks and unblocks a parent login
- prints a report card with attendance, results and CGPA
- shows an empty report card, and documents
- says when the student does not exist or cannot be read
- shows a read error for the profile
- shows a read error for the enrollments
- shows a read error for the report card

**faculty list**

- adds a faculty member with a login, and refuses a used code
- imports, searches, exports and edits
- says when the list cannot be read

**a faculty profile**

- deactivates, showing "No teacher" on their classes, and reactivates
- edits the name everywhere and records the old employee code
- says when the classes cannot be read, not that there are none
- shows classes, the attendance history and documents
- says when they do not exist
- shows a read error for the profile
- shows a read error for the history

### [tests/screens/places.test.js](../tests/screens/places.test.js) — 25

The library, the college calendar, and the platform admin's pages (colleges and admins).


**library, set up by an admin**

- creates the first library with its librarian
- turns a library off and on, replaces the librarian and adds another library
- shows a failed read
- tells a student when there is none

**library, run by the librarian**

- adds, edits, archives and restores books, and adds copies
- issues a copy after checking the copy, the student and the limit
- takes a book back, and copes with a loan already closed
- takes a book back by its accession code, however far down the list its loan is
- shows failed reads of books and loans

**library, seen by others**

- shows a student the books and their own loans
- gives a teacher the catalog only

**calendar**

- lets an admin add, edit and delete events
- counts every sign-up, also beyond the names it lists
- moves between months and lists a crowded day
- shows a failed read instead of crashing
- lists what is coming up on a dashboard
- says when nothing is coming
- shows the error on a dashboard

**platform: colleges**

- creates a college and its first admin, refusing bad or taken codes
- suspends, reactivates and switches features
- deletes a college and everything in it
- offers to finish a half-done delete
- shows a failed read

**platform: admins**

- lists admins, adds one and changes a password
- shows a failed read

### [tests/screens/rest.test.js](../tests/screens/rest.test.js) — 15

Promoting a class, the app entry point, crash reporting, Firebase start-up, paging and the landing page's variants.


**promoting a class**

- completes this semester and enrolls everyone in the next
- leaves students already placed in the target semester
- warns when the next section still has its own class, and mixes the two only when told again
- refuses a section of the same semester, or when all are placed
- counts one student, and says when there is nowhere to go
- says when the students of a section cannot be read
- shows a failed read

**paging a long list**

- loads a page, then more, and refreshes only the first page when the college changes
- reads once after a pause in the typing, not once a letter
- drops the next part of a list that changed while it was loading
- reports a failed read

**start-up**

- mounts the app, reloads once for a missing page file, and registers the service worker in production
- sends at most five crash reports, without browser noise
- connects to the emulators, once for the second app too
- shows the landing page with a contact address and to someone already signed in

### [tests/screens/safety.test.js](../tests/screens/safety.test.js) — 24

Cases found by a code audit: logins that must not be shared or left behind, exports of every row, double bookings by clock time, long saves split into small ones, and history that must be written.


**logins**

- never gives two CSV rows with one email the same account
- removes the new account when its records cannot be saved, so the email works again
- says the college was created when only the email failed

**a password email that does not go**

- is said for one new login
- is listed by row after an import, and the row still counts as imported

**long lists and long saves**

- exports every student, not only the loaded page
- moves more periods than one save can hold
- changes nothing when the new teacher is busy at that time
- says how many periods stayed behind when a later save fails

**clock time clashes**

- refuses a teacher who is busy at that time under another period number
- refuses a second class for the section at that time, with another teacher and room

**moving a period that has a one-day change**

- is refused while the change is still to come
- works when the change is in the past

**failures that must be said**

- when the timetable cannot read its sections
- when a posted assignment is not deleted

**generating a week**

- keeps a busy teacher out of a period that overlaps in clock time
- gives a period the time the section already uses for it, and refuses periods that would overlap

**logins kept for a retry**

- reuses the earlier login only for the same password

**editing a student**

- lets an admin correct the course and department
- withdraws the old class when a student moves to another course
- withdraws the old class when only the department changes, but not one that serves every department
- asks for a department when only the course was changed

**enrolling**

- offers only the student’s own course and department, and records it
- is not offered for an inactive student

### [tests/screens/shell.test.js](../tests/screens/shell.test.js) — 35

Sign-in, the app frame each role gets, live refresh, and the things on every page.


**sign-in**

- sends a visitor to the sign-in page and signs them in
- turns a bare username into the fixed address and sends a reset link to it
- refuses a blocked account
- refuses an account with no record
- refuses a college that cannot be read
- refuses an account that cannot be read
- refuses a parent while parent access is off
- refuses a librarian while the library is off

**a dropped network**

- does not sign the person out

**each role gets its own menu**

- admin
- office
- teacher
- student
- parent
- librarian
- platform
- leaves out a switched-off feature and sends its address to the dashboard
- says so for an address that does not exist
- opens the public home page without waiting for sign-in
- collapses the sidebar, remembers it, and signs out
- opens the menu as a drawer on a phone
- keeps a remembered collapsed sidebar, and works when storage is blocked
- warns while offline

**live refresh**

- reloads the page data after someone else changes the college
- does not reload a student page, so students do not use up the read quota
- stays quiet when the college cannot be listened to

**notifications**

- counts what is new, marks it seen and remembers the sound choice
- counts a notice for this role behind newer ones for others
- follows one notice and clears only that one
- tells a student about decided requests and new results of their semester
- says when the news cannot be checked, and when there is none
- asks again when the tab comes back, at most every 30 seconds, and chimes for something new

**search**

- finds pages, students by name or enrollment number, and faculty
- opens from the keyboard, and reports a failed search
- offers only pages to a student

### [tests/search.test.js](../tests/search.test.js) — 7

The prefix queries find nothing here, so only the read of everyone can.

- a surname in the middle of a name is found
- a fresh result wins over the remembered copy, so a deactivated student drops out
- an old audit entry names the teacher, not their id
- does not read all students when the start of the name already gives 1 hit(s)
- does not read all students when the start of the name already gives 2 hit(s)
- does not read all students when the start of the name already gives 5 hit(s)
- once everyone is remembered, a surname also finds people whose name does not start with it

### [tests/semesters.test.js](../tests/semesters.test.js) — 10

- proposes only the semesters an active department lacks
- retires the extra ones by name and status, and brings them back when the duration grows again
- proposes nothing new for an inactive course, and brings an old shared semester back once
- allows one running teacher for a subject in a section
- names new sections with the letters not yet used
- adds codes only to a semester name that is used twice
- reads a subject from a CSV row and refuses a bad or existing one
- reads departments from "Name, CODE" lines and refuses a bad or repeated one
- allows one active semester per department and number, within the course duration
- says which semester a section is in

### [tests/stash.test.js](../tests/stash.test.js) — 3

- remembers a value and forgets it again
- does not throw when the browser blocks storage
- treats a damaged saved value as nothing

### [tests/table.test.js](../tests/table.test.js) — 7

- shows 15 rows per page and moves to the next page
- a paged list from the server fetches the next part when Next is pressed on its last page
- Next waits while the next part loads, so a double click fetches it once, and a failed fetch shows its error
- sorts a column both ways when its heading is clicked
- plain tables show every row and no controls
- a column with render is sorted and filtered by its text(), and ignored without one
- shows no filter box when no column can be searched

### [tests/teacher.test.js](../tests/teacher.test.js) — 1

- an inactive teacher shows as "No teacher" on classes, periods, assignments and coming substitute days

### [tests/timetable.test.js](../tests/timetable.test.js) — 4

- ending a class removes only its own periods, locks and coming bookings
- deleting one period takes its coming booking and writes its log entry with it
- a class of an inactive teacher is marked, even without the saved flag
- an assignment with anything recorded under it is not deleted, and one with nothing is

### [tests/useasync.test.js](../tests/useasync.test.js) — 2

- a live change reloads without showing loading; a changed input shows it
- shows the error, not an endless loading state, when the first load fails (also under StrictMode, which runs the effect twice)

## Security rules tests (`npm run test:rules`)

### [tests/rules/rules.test.js](../tests/rules/rules.test.js) — 113

Needs the Firestore emulator: npm run test:rules


**tenant isolation**

- a college admin reads their own college but not another
- another college's admin cannot write here either
- a student reads only their own record
- a suspended college is locked out
- a deactivated user is denied even with a valid session

**backup**

- a college admin can read every collection in the CSV backup

**platform admin**

- cannot read college data
- switches features off for a college, and the college cannot switch them back on
- lists colleges ordered by name
- creates a college with its first super admin in one batch
- can add another platform admin, with an audit entry, and nobody else can
- cannot create a super admin for an existing college

**deleting a college**

- a platform admin reads and removes records only while the college is marked DELETING
- the DELETING mark cannot be taken back
- a deleted college's code cannot be used for a new college
- "platform" cannot be a college code, so no delete can reach the platform admins
- nobody in the college can use it, or delete it, once it is marked

**user management**

- a college admin cannot touch a super admin, nor create admins
- nobody can create a platform admin or a super admin from a college
- a super admin can create a college admin; the audit entry must be new
- a college admin can deactivate a faculty login but not move it to another college

**attendance**

- the assigned teacher can mark; another teacher or a wrong label cannot
- adding a new entry is free; changing an existing one needs a new audit entry used once
- two entries in one write are refused
- a replaced teacher loses write access immediately
- a student reads only their own attendance
- a student's pages may ask for names in groups, exams by semester, and this semester's attendance and assignments
- a student can be marked only in the section they are enrolled in
- a register saves in groups of 14 lookups, 60 students over several batches

**marks and results**

- the assigned teacher enters marks within range
- a new marks record needs a student enrolled in that class
- another section's teacher cannot write or overwrite marks
- cannot use a draft exam id to write into a published exam
- correcting saved marks needs a new audit entry used once
- marks are locked once the exam is published
- students see only published results of their own, fetched by id
- results can be written only while the exam is a draft

**one-day timetable changes**

- only an admin writes a change; everyone in the college reads it
- the id must be date_slotId, a substitute must be named, and not the same teacher
- another college cannot read it

**timetable locks and enrollment numbers**

- saves a slot with its locks, and refuses a clash
- a slot cannot be moved onto a place another slot holds
- rejects an enrollment number that collides after normalising
- accepts an enrollment number with slashes under a key without them, once
- the enrollment number cannot be changed

**files and audit**

- only fixed slot ids are accepted, which caps the files per folder
- status only moves forward and a record is deleted only after DELETED
- a student can read their files but not upload or mark them deleted
- class materials: enrolled students read, withdrawn ones do not, a replaced teacher cannot upload
- faculty documents are private to the owner and admins
- students cannot write audit logs; staff can, but only as themselves

**admin clean-up, locks after publish, and the rest of the rules**

- an admin can remove a stray marks record while the exam is a draft, not after, and a teacher cannot
- a paper needs sensible marks, and an old paper without them can still be renamed
- an admin can remove a result only while the exam is a draft
- papers can change only while the exam is a draft
- a paper can be removed together with its marks while the exam is a draft
- class sessions: only the assigned teacher, with the right id
- faculty attendance: admins write with the right id and status; faculty cannot
- college settings: only the super admin, only the allowed fields
- a 12-student marks batch, 6 logged mark corrections and a 450-result publish chunk fit the lookup limits
- replacing a teacher moves the timetable slots, and fails if the new teacher is already booked
- a faculty rename can update names on slots (a few at a time), assignments, and the login
- a student rename updates enrollments and the login; deactivation withdraws enrollments
- only admin accounts are listed on the Users page

**admin clean-up, locks after publish, and the rest of the rules › file content (stored in Firestore)**

- bytes are accepted only for a PENDING file, from its uploader, at exactly the declared size
- once READY the bytes cannot be replaced, and only permitted people read them
- remove: mark DELETED, then delete the bytes and the record together
- class materials: enrolled students read the bytes of a READY file; withdrawn ones do not

**student requests**

- a student files a request for themselves only, as PENDING, with their own name
- only the student and admins can read it
- the student can cancel a pending request but cannot approve it
- an admin decides a leave request once, and a grievance can only be resolved

**promote a class**

- 100 students move in one batch: 100 completed, 100 new enrollments and an audit entry

**faculty requests and leave rules**

- faculty file and read their own requests only
- a request message needs at least 10 characters
- a rejection needs a reason, and an approved leave can be revoked only with one

**library**

- a book edit keeps sizes and status in range
- admins add books and copies; students cannot; everyone in the college reads books
- a copy is issued with a new loan, and a second issue of the same copy fails
- cannot issue without a loan, to an unknown name, or as a student
- a return closes the loan and frees the copy together, once
- the librarian runs the library: adds books, issues and returns; looks up one student but cannot list students
- a librarian is told a copy does not exist; a student is not, and another library's copy stays closed
- with no library created, nobody can add books or issue; faculty and students never can
- an admin creates libraries (several allowed) with the librarian login in the same batch; nobody else can
- a librarian works only in their own library
- turning a library off freezes it for everyone but keeps the data; turning it on restores it
- replacing the librarian needs the new login and the old one blocked in the same batch
- a student reads only their own loans

**calendar, events and read state**

- admins write events; everyone in the college reads them; other colleges cannot
- a user signs up as themselves, only where sign-up is on, and can leave again
- only admins can list who signed up
- read state is yours alone and holds only the seen-at times

**automatic timetable saving**

- five generated classes with their locks go through in one batch
- a generated class that lands on a taken teacher is refused, and the whole batch with it
- a class is removed together with its three locks

**live-update signal**

- any active member of the college can read and touch it, nobody else
- rejects touches that carry data, claim another user, or come within a second of the last one

**parent logins**

- a parent reads their own child only: profile, enrollment, attendance, published result
- a parent cannot write anything, and cannot read the child's documents
- only an admin can create a parent login, never with a role above it

**fee ledger**

- only an admin adds an entry, with its own audit entry, a positive amount and a known type
- entries are never edited or deleted, even by an admin
- a student and their parent read their own entries, nobody else does

**assignments and submissions**

- a teacher posts for a class they teach, never for someone else's; students cannot post
- rejects a task with an empty title or a link that is not https
- a task is never edited, even by its owner; only the owner or an admin deletes it
- a student hands in once under their own id with an https link; others cannot
- a student withdrawn from the class cannot hand in
- the owner teacher and an admin read hand-ins; another teacher and another student do not

**deleting a person**

- a student goes only together with their enrollment number, and only an admin can do it
- only an admin deletes a faculty member

**teacher name on posted assignments**

- an admin may change only the copied name; a teacher may not change it
