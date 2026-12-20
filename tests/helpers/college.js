// One small college, the same shape as scripts/seed-demo.js, with a record in most collections.
import { Timestamp } from './firestore.js';

export const IID = 'demo';
export const TODAY = '2026-09-07'; // a Monday

export function demoCollege() {
  const at = (iso) => Timestamp.fromDate(new Date(`${iso}T09:00:00Z`));
  const made = at('2026-09-01');
  const user = (role, name, email, extra) => ({ institutionId: IID, role, displayName: name, email, active: true, createdAt: made, updatedAt: made, ...extra });
  const c = (path) => `institutions/${IID}/${path}`;
  const student = (id, name, number, extra) => ({ name, enrollmentNumber: number, enrollmentKey: number, email: `${id}@demo.test`, status: 'ACTIVE', academicYear: '2026-2030', createdAt: made, ...extra });
  const enrollment = (id, name, number, sectionId = 'sec1') => ({ studentId: id, studentName: name, enrollmentNumber: number, courseId: 'c1', departmentId: 'd1', semesterId: 'sem1', sectionId, status: 'ACTIVE', enrolledAt: made, updatedAt: made });
  const teaching = (facultyId, facultyName, subjectId, subjectName, sectionId) => ({ facultyId, facultyName, subjectId, subjectName, sectionId, semesterId: 'sem1', active: true, createdAt: made });
  const slot = (assignmentId, facultyId, facultyName, subjectId, subjectName, sectionId, dayOfWeek, period, room, startTime, endTime) => ({ assignmentId, facultyId, facultyName, subjectId, subjectName, sectionId, semesterId: 'sem1', dayOfWeek, period, room, roomKey: room.toLowerCase(), startTime, endTime });
  return {
    'users/platform': user('PLATFORM_ADMIN', 'Platform Admin', 'admin@techomato.local', { institutionId: 'platform' }),
    'users/admin': user('SUPER_ADMIN', 'Priya Principal', 'principal@demo.test'),
    'users/office': user('COLLEGE_ADMIN', 'Om Office', 'office@demo.test'),
    'users/teacher': user('FACULTY', 'Meera Rao', 'teacher@demo.test', { facultyId: 'f1' }),
    'users/student': user('STUDENT', 'Aarav Sharma', 's1@demo.test', { studentId: 's1' }),
    'users/parent': user('PARENT', 'Neha Sharma', 'parent@demo.test', { studentId: 's1' }),
    'users/librarian': user('LIBRARIAN', 'Lata Library', 'librarian@demo.test', { libraryId: 'lib1' }),
    [`institutions/${IID}`]: { name: 'Demo College', code: IID, status: 'ACTIVE', timezone: 'UTC', createdAt: made, updatedAt: made },

    [c('libraries/lib1')]: { name: 'Demo library', librarianEmail: 'librarian@demo.test', librarianUid: 'librarian', status: 'ACTIVE', createdAt: made },
    [c('courses/c1')]: { name: 'B.Sc.', code: 'BSC', duration: 6, status: 'ACTIVE' },
    [c('departments/d1')]: { name: 'Mathematics', code: 'MAT', courseId: 'c1', status: 'ACTIVE' },
    [c('semesters/sem1')]: { name: 'Semester 1', courseId: 'c1', departmentId: 'd1', number: 1, status: 'ACTIVE' },
    [c('semesters/sem2')]: { name: 'Semester 2', courseId: 'c1', departmentId: 'd1', number: 2, status: 'ACTIVE' },
    [c('sections/sec1')]: { name: 'Section A', courseId: 'c1', departmentId: 'd1', semesterId: 'sem1', room: 'R101', status: 'ACTIVE' },
    [c('sections/sec2')]: { name: 'Section B', courseId: 'c1', departmentId: 'd1', semesterId: 'sem1', status: 'ACTIVE' },
    [c('sections/sec3')]: { name: 'Section C', courseId: 'c1', departmentId: 'd1', semesterId: 'sem2', status: 'ACTIVE' },
    [c('subjects/sub1')]: { name: 'Algebra', code: 'MA101', courseId: 'c1', departmentId: 'd1', semesterNumber: 1, maxMarks: 100, passMarks: 40, status: 'ACTIVE' },
    [c('subjects/sub2')]: { name: 'Physics', code: 'PH101', courseId: 'c1', departmentId: 'd1', semesterNumber: 1, maxMarks: 100, passMarks: 40, status: 'ACTIVE' },

    [c('faculty/f1')]: { name: 'Meera Rao', employeeCode: 'E01', email: 'teacher@demo.test', phone: '9000000001', departmentId: 'd1', designation: 'Lecturer', status: 'ACTIVE', uid: 'teacher' },
    [c('faculty/f2')]: { name: 'Ravi Iyer', employeeCode: 'E02', email: '', designation: 'Lecturer', status: 'ACTIVE' },
    [c('students/s1')]: student('s1', 'Aarav Sharma', 'EN001', { uid: 'student', parentUid: 'parent', parentEmail: 'parent@demo.test' }),
    [c('students/s2')]: student('s2', 'Diya Patel', 'EN002'),
    [c('enrollmentNumberIndex/EN001')]: { studentId: 's1' },
    [c('enrollmentNumberIndex/EN002')]: { studentId: 's2' },
    [c('enrollments/s1_sem1')]: enrollment('s1', 'Aarav Sharma', 'EN001'),
    [c('enrollments/s2_sem1')]: enrollment('s2', 'Diya Patel', 'EN002'),

    [c('teachingAssignments/a1')]: teaching('f1', 'Meera Rao', 'sub1', 'Algebra', 'sec1'),
    [c('teachingAssignments/a2')]: teaching('f2', 'Ravi Iyer', 'sub2', 'Physics', 'sec1'),
    [c('timetableSlots/t1')]: slot('a1', 'f1', 'Meera Rao', 'sub1', 'Algebra', 'sec1', 1, 1, 'R101', '10:00', '10:50'),
    [c('timetableSlots/t2')]: slot('a2', 'f2', 'Ravi Iyer', 'sub2', 'Physics', 'sec1', 1, 2, 'R101', '11:00', '11:50'),

    [c('studentAttendance/s1_a1')]: { studentId: 's1', assignmentId: 'a1', subjectId: 'sub1', semesterId: 'sem1', sectionId: 'sec1', facultyId: 'f1', records: { d20260824_1: 'ABSENT', d20260831_1: 'PRESENT' }, updatedAt: made },
    [c('announcements/n1')]: { title: 'Welcome to the new term', body: 'Classes begin on Monday.', status: 'PUBLISHED', audienceRoles: [], publishedAt: at('2026-09-05'), createdBy: 'admin', createdAt: at('2026-09-05') },
    [c('auditLogs/l1')]: { actorUid: 'admin', action: 'RESULTS_PUBLISHED', entityType: 'exams', entityId: 'x', metadata: {}, timestamp: made, updatedAt: made },
  };
}
