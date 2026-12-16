// What the CSV backup (College settings) downloads: every record collection of a college. tests/backup.test.js fails if
// the security rules gain a collection that is not listed here. The third entry is the feature the records belong to:
// its own button is hidden while that is off, but "Download everything" takes all of them.
// Not records of their own: a change signal, per-user "seen" marks, and two indexes rebuilt from students and the timetable.
export const NOT_BACKED_UP = ['meta', 'readState', 'enrollmentNumberIndex', 'timetableLocks'];
export const DATASETS = [
  ['students', 'Students'], ['faculty', 'Faculty'], ['enrollments', 'Enrollments'], ['teachingAssignments', 'Teaching assignments'],
  ['departments', 'Departments'], ['courses', 'Courses'], ['subjects', 'Subjects'], ['academicYears', 'Academic years'], ['semesters', 'Semesters'], ['sections', 'Sections'],
  ['timetableSlots', 'Timetable', 'timetable'], ['timetableChanges', 'Timetable changes', 'timetable'],
  ['studentAttendance', 'Student attendance', 'attendance'], ['classSessions', 'Attendance registers', 'attendance'], ['facultyAttendance', 'Faculty attendance', 'attendance'],
  ['exams', 'Exams', 'exams'], ['examSubjects', 'Exam papers', 'exams'], ['studentMarks', 'Marks', 'exams'], ['results', 'Results', 'exams'],
  ['tasks', 'Assignments', 'assignments'], ['submissions', 'Assignment hand-ins', 'assignments'], ['fees', 'Fees', 'fees'],
  ['libraries', 'Libraries', 'library'], ['books', 'Library books', 'library'], ['bookCopies', 'Book copies', 'library'], ['loans', 'Book loans', 'library'],
  ['calendarEvents', 'Calendar', 'calendar'], ['requests', 'Leave requests and concerns', 'requests'], ['announcements', 'Announcements', 'announcements'],
  ['auditLogs', 'Audit log'],
];
