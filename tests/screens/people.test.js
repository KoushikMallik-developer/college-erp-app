// @vitest-environment jsdom
// Students and faculty: lists, add, CSV import, edit, deactivate, enroll, promote, report card, parent login, delete.
import { describe, expect, it, vi } from 'vitest';
import { afterTyping, IID, all, auth, button, buttons, click, db, dialog, field, fileOf, fill, h, options, pickFile, row, rows, settle, setup, show, submit, text } from '../helpers/app.js';
import Students from '../../src/features/students/Students.jsx';
import StudentDetail from '../../src/features/students/StudentDetail.jsx';
import Faculty from '../../src/features/faculty/Faculty.jsx';
import FacultyDetail from '../../src/features/faculty/FacultyDetail.jsx';

setup();
const c = (p) => `institutions/${IID}/${p}`;
const audits = () => db.under(c('auditLogs')).map((a) => a.action);
const students = () => show(h(Students));
const student = (id = 's1', opts) => show(h(StudentDetail), { path: `/students/${id}`, route: '/students/:id', ...opts });
const faculty = (id = 'f1') => show(h(FacultyDetail), { path: `/faculty/${id}`, route: '/faculty/:id' });
const tab = (name) => click(all('[role=tab]').find((t) => t.textContent === name));
const confirm = (label) => click(label, dialog());
const csv = async (content) => pickFile(dialog().querySelector('input[type=file]'), fileOf(content, 'x.csv'));
const downloads = () => {
  const names = [];
  vi.spyOn(window.HTMLAnchorElement.prototype, 'click').mockImplementation(function () { names.push(this.download); });
  URL.createObjectURL = vi.fn(() => 'blob:x');
  URL.revokeObjectURL = vi.fn();
  return names;
};

async function addStudent(values) {
  await click('Add student');
  for (const [label, value] of Object.entries(values)) await fill(label, value);
  await submit();
}
const NEW = { 'Enrollment number': ' en010 ', 'Full name': 'Kabir Das', Email: 'Kabir@demo.test', Phone: '9000000000', 'Admission date': '2026-07-01', 'Academic year': '2026 - 2030', Course: 'B.Sc.', Department: 'Mathematics' };

describe('student list', () => {
  it('adds a student with a login, the number index and an audit entry', async () => {
    await students();
    await addStudent(NEW);
    const s = db.under(c('students')).find((x) => x.name === 'Kabir Das');
    expect(s).toMatchObject({ enrollmentNumber: 'en010', enrollmentKey: 'EN010', academicYear: '2026-2030', status: 'ACTIVE', uid: 'new1', email: 'kabir@demo.test' });
    expect(db.read(c('enrollmentNumberIndex/EN010')).studentId).toBe(s.id);
    expect(db.read('users/new1')).toMatchObject({ role: 'STUDENT', studentId: s.id });
    expect(auth.sendPasswordResetEmail).toHaveBeenCalledWith(expect.anything(), 'kabir@demo.test');
    expect(audits()).toContain('STUDENT_CREATED');
    expect(row('Kabir Das')).toBeTruthy();
  });

  it('refuses a used number, a bad year and a login without an email; adds one without a login', async () => {
    await students();
    await addStudent({ ...NEW, 'Enrollment number': 'en001' });
    expect(text()).toContain('already exists');
    await fill('Enrollment number', 'en011');
    await fill('Academic year', '2026');
    await submit();
    expect(text()).toContain('Academic year must look like');
    await fill('Academic year', '2026-2030');
    await fill('Email', '');
    await submit();
    expect(text()).toContain('Add an email to create a login');
    await click(dialog().querySelector('input[type=checkbox]'));
    await submit();
    expect(db.under(c('students')).find((x) => x.enrollmentKey === 'EN011').uid).toBeNull();
    expect(auth.createUserWithEmailAndPassword).not.toHaveBeenCalled();
    await click('Add student');
    await click('Cancel', dialog());
  });

  it('explains a refused save', async () => {
    db.failOn({ op: 'set', path: /students\/auto/ });
    await students();
    await addStudent(NEW);
    expect(text()).toContain('may have just been taken');
  });

  it('passes on other save errors', async () => {
    db.failOn({ op: 'set', path: /students\/auto/, code: 'unavailable', message: 'No network' });
    await students();
    await addStudent(NEW);
    expect(text()).toContain('No network');
  });

  it('imports a CSV file row by row and reports the bad rows', async () => {
    const names = downloads();
    await students();
    await click('Import CSV');
    await click('Download a template');
    expect(names).toEqual(['student-template.csv']);
    await csv('a,b\n1,2');
    expect(text()).toContain('Missing: enrollmentNumber');
    await csv('enrollmentNumber,name,email,phone,admissionDate,academicYear');
    expect(text()).toContain('no rows');
    await csv(['enrollmentNumber,name,email,phone,admissionDate,academicYear', ...Array.from({ length: 301 }, (_, i) => `N${i},a,,,2026-07-01,2026-2030`)].join('\n'));
    expect(text()).toContain('at most 300 rows');
    const input = dialog().querySelector('input[type=file]');
    let picked = 'x.csv';
    Object.defineProperty(input, 'value', { configurable: true, get: () => picked, set: (v) => { picked = v; } });
    await click(input);
    expect(picked).toBe(''); // so that picking the corrected x.csv again is noticed
    await pickFile(input, undefined);
    await fill('Course (for every row)', 'B.Sc.');
    await fill('Department (for every row)', 'Mathematics');
    await csv('enrollmentNumber,name,email,phone,admissionDate,academicYear\nA1,Asha,asha@demo.test,9999999999,2026-07-01,2026-2030\nEN001,Again,,,2026-07-01,2026-2030\nA2,No Date,,,soon,2026-2030\nA3,No Year,,,2026-07-01,');
    expect(text()).toContain('4 students found');
    await click('Import', dialog());
    await settle(20);
    expect(text()).toContain('1 imported, 3 not imported.');
    expect(text()).toContain('Row 3: A student with this enrollment number already exists.');
    expect(text()).toContain('Needs an enrollment number, a name and an admission date');
    expect(text()).toContain('In the CSV this is the academicYear column.');
    await click(dialog().querySelector('input[type=checkbox]'));
    await csv('a,b\n1,2'); // the next file replaces the result on screen; the list must reload all the same
    await click('Close', dialog());
    expect(row('Asha')).toBeTruthy();
  });

  it('filters by status and number, edits from the list and exports', async () => {
    const names = downloads();
    const finished = db.Timestamp.fromMillis(1000);
    db.seed({ [c('students/s3')]: { name: 'Old Boy', enrollmentNumber: 'ZZ9', enrollmentKey: 'ZZ9', status: 'INACTIVE' },
      [c('enrollments/s2_sem0')]: { studentId: 's2', studentName: 'Diya Patel', semesterId: 'sem0', status: 'COMPLETED', updatedAt: finished } });
    await students();
    expect(rows().join()).not.toContain('Old Boy');
    await fill('Status', 'INACTIVE');
    await afterTyping();
    expect(rows().join()).toContain('Old Boy');
    await fill('Status', '');
    await fill('Search by enrollment number', 'en002');
    await afterTyping();
    expect(rows()).toHaveLength(1);
    await click('Export CSV');
    expect(names).toEqual(['students.csv']);
    await click('Edit', row('Diya Patel'));
    await fill('Full name', 'Diya P. Patel');
    await submit();
    expect(db.read(c('students/s2')).name).toBe('Diya P. Patel');
    expect(db.read(c('enrollments/s2_sem1')).studentName).toBe('Diya P. Patel');
    expect(db.read(c('enrollments/s2_sem0'))).toMatchObject({ studentName: 'Diya P. Patel', updatedAt: finished }); // exams go by when they finished
    await click('Promote a class');
    await click('Close', dialog());
  });

  it('pages through a long list', async () => {
    db.seed(Object.fromEntries(Array.from({ length: 40 }, (_, i) => [c(`students/p${i}`), { name: `P ${i}`, enrollmentNumber: `P${100 + i}`, enrollmentKey: `P${100 + i}`, status: 'ACTIVE' }])));
    await students();
    expect(text()).toContain('1–15 of 15+');
    await click('Next');
    expect(text()).toContain('16–30 of 30+');
    await click('Next');
    expect(text()).toContain('of 42');
    await click('Previous');
    expect(text()).toContain('16–30 of 42');
  });

  it('deletes someone with no history, and keeps anyone with records', async () => {
    db.seed({ [c('students/s9')]: { name: 'Typo Person', enrollmentNumber: 'T1', enrollmentKey: 'T1', status: 'ACTIVE', uid: 'u9' }, 'users/u9': { institutionId: IID, role: 'STUDENT', active: true }, [c('enrollmentNumberIndex/T1')]: { studentId: 's9' },
      [c('enrollments/s9_sem1')]: { studentId: 's9', status: 'WITHDRAWN' }, [c('students/s2/documents/f01')]: { name: 'x' } });
    await students();
    await click('Delete', row('Typo Person'));
    await confirm('Delete');
    expect(db.read(c('students/s9'))).toBeUndefined();
    expect(db.read(c('enrollmentNumberIndex/T1'))).toBeUndefined();
    expect(db.read(c('enrollments/s9_sem1'))).toBeUndefined();
    expect(db.read('users/u9')).toMatchObject({ active: false, deleted: true });
    await click('Delete', row('Diya Patel'));
    await confirm('Delete');
    expect(text()).toContain('Diya Patel has enrollments, documents, so they cannot be deleted');
    await click('Delete', row('Aarav Sharma'));
    await confirm('Delete');
    expect(text()).toContain('student attendance');
  });

  it('says when the list cannot be read', async () => {
    db.failOn({ op: 'list', path: /students$/, message: 'cannot list' });
    await students();
    expect(text()).toContain('cannot list');
  });
});

describe('a student profile', () => {
  it('edits details, checking the academic year', async () => {
    await student();
    await click('Edit details');
    await fill('Academic year', 'next year');
    await submit();
    expect(text()).toContain('Academic year must look like');
    await fill('Academic year', '');
    await fill('Full name', 'Aarav S.');
    await submit();
    expect(db.read(c('students/s1'))).toMatchObject({ name: 'Aarav S.', academicYear: '' });
    expect(db.read('users/student').displayName).toBe('Aarav S.');
    expect(audits()).toContain('STUDENT_RENAMED');
    await click('Edit details');
    await submit();
    expect(audits()).toContain('STUDENT_UPDATED');
    await click('Edit details');
    await click('Cancel', dialog());
  });

  it('deactivates (blocking the login and withdrawing classes) and reactivates', async () => {
    await student();
    await click('Deactivate');
    await confirm('Deactivate');
    expect(db.read(c('students/s1')).status).toBe('INACTIVE');
    expect(db.read('users/student').active).toBe(false);
    expect(db.read(c('enrollments/s1_sem1')).status).toBe('WITHDRAWN');
    await click('Reactivate');
    await confirm('Reactivate');
    expect(db.read(c('students/s1')).status).toBe('ACTIVE');
    expect(db.read('users/student').active).toBe(true);
    await click('Delete');
    await confirm('Delete');
    expect(text()).toContain('cannot be deleted');
  });

  it('creates a login later for a student without one', async () => {
    await student('s2');
    await click('Create a login');
    await fill('Email (they sign in with it)', 'diya@demo.test');
    await submit();
    expect(db.read(c('students/s2'))).toMatchObject({ uid: 'new1', email: 'diya@demo.test' });
    expect(db.read('users/new1')).toMatchObject({ role: 'STUDENT', studentId: 's2' });
    expect(text()).not.toContain('This student has no login.');
  });

  it('reuses the blocked login of a deleted student, and says why another role cannot', async () => {
    auth.accounts.set('back@demo.test', { uid: 'old' });
    auth.accounts.set('staff@demo.test', { uid: 'oldf' });
    db.seed({ 'users/old': { institutionId: IID, role: 'STUDENT', email: 'back@demo.test', deleted: true }, 'users/oldf': { institutionId: IID, role: 'FACULTY', email: 'staff@demo.test', deleted: true } });
    await student('s2');
    await click('Create a login');
    await fill('Email (they sign in with it)', 'staff@demo.test');
    await submit();
    expect(text()).toContain('belonged to a deleted faculty login');
    await fill('Email (they sign in with it)', 'back@demo.test');
    await submit();
    expect(db.read(c('students/s2')).uid).toBe('old');
  });

  it('enrolls, completes and withdraws', async () => {
    await student('s2');
    await tab('Enrollments');
    await click('Mark completed');
    await confirm('Mark completed');
    expect(db.read(c('enrollments/s2_sem1')).status).toBe('COMPLETED');
    await click('Enroll / change section');
    await fill('Semester', 'sem2');
    await fill('Section', 'sec3');
    await submit();
    expect(db.read(c('enrollments/s2_sem2'))).toMatchObject({ status: 'ACTIVE', sectionId: 'sec3', studentName: 'Diya Patel' });
    await click('Withdraw', row('Semester 2'));
    await confirm('Withdraw');
    expect(db.read(c('enrollments/s2_sem2')).status).toBe('WITHDRAWN');
    await click('Enroll / change section');
    await click('Cancel', dialog());
  });

  it('adds, blocks and unblocks a parent login', async () => {
    await student('s2');
    await tab('Parent login');
    expect(text()).toContain('No parent login yet.');
    await fill("Parent's name", 'Mr Patel');
    await fill("Parent's email", 'mr@demo.test');
    await submit(document.body);
    expect(db.read('users/new1')).toMatchObject({ role: 'PARENT', studentId: 's2' });
    await click('Block', row('Mr Patel'));
    expect(db.read('users/new1').active).toBe(false);
    await click('Unblock', row('Mr Patel'));
    expect(db.read('users/new1').active).toBe(true);
    expect(audits()).toEqual(expect.arrayContaining(['PARENT_CREATED', 'USER_DEACTIVATED', 'USER_REACTIVATED']));
  });

  it('prints a report card with attendance, results and CGPA', async () => {
    const result = (marks) => ({ total: marks, maxTotal: 100, percentage: marks, passed: marks >= 40, subjects: [{ name: 'Algebra', marks, maxMarks: 100, passMarks: 40 }, { name: 'Physics', absent: true, marks: 0, maxMarks: 100, passMarks: 40 }] });
    db.seed({ [c('exams/x1')]: { name: 'Mid term', semesterId: 'sem1', status: 'PUBLISHED' }, [c('exams/x2')]: { name: 'End term', semesterId: 'sem1', status: 'PUBLISHED' }, [c('results/x1_s1')]: result(92), [c('results/x2_s1')]: result(30) });
    window.print = vi.fn();
    await student();
    await tab('Report card');
    expect(row('Algebra').textContent).toContain('50%');
    expect(text()).toContain('overall 50%');
    expect(text()).toContain('CGPA');
    expect(text()).toContain('Absent');
    expect(text()).toContain('FAIL');
    await click('Print / save as PDF');
    expect(window.print).toHaveBeenCalled();
  });

  it('shows an empty report card, and documents', async () => {
    await student('s2');
    await tab('Report card');
    expect(text()).toContain('No attendance recorded yet.');
    expect(text()).toContain('No results have been published');
    await tab('Documents');
    expect(text()).toContain('No files yet.');
  });

  it('says when the student does not exist or cannot be read', async () => {
    await student('nobody');
    expect(text()).toContain('Student not found.');
  });

  it.each([
    ['the profile', /students\/s1$/, 'get', null],
    ['the enrollments', /enrollments$/, 'list', 'Enrollments'],
    ['the report card', /studentAttendance$/, 'list', 'Report card'],
  ])('shows a read error for %s', async (what, path, op, open) => {
    db.failOn({ op, path, message: `no ${what}` });
    await student();
    if (open) await tab(open);
    expect(text()).toContain(`no ${what}`);
  });
});


describe('faculty list', () => {
  const list = () => show(h(Faculty));
  const add = async (values) => { await click('Add faculty'); for (const [k, v] of Object.entries(values)) await fill(k, v); await submit(); };
  const person = { 'Employee code': 'e10', 'Full name': 'Sara Khan', 'Email (used to sign in)': 'sara@demo.test', Department: 'Mathematics', Designation: 'Professor' };

  it('adds a faculty member with a login, and refuses a used code', async () => {
    await list();
    await add({ ...person, 'Employee code': 'e01' });
    expect(text()).toContain('already belongs to Meera Rao');
    expect(auth.createUserWithEmailAndPassword).not.toHaveBeenCalled();
    await fill('Employee code', 'e10');
    await submit();
    const f = db.under(c('faculty')).find((x) => x.name === 'Sara Khan');
    expect(f).toMatchObject({ employeeCode: 'E10', status: 'ACTIVE', uid: 'new1' });
    expect(db.read('users/new1')).toMatchObject({ role: 'FACULTY', facultyId: f.id });
    expect(row('Sara Khan')).toBeTruthy();
    await click('Add faculty');
    await click('Cancel', dialog());
  });

  it('imports, searches, exports and edits', async () => {
    const names = downloads();
    await list();
    await click('Import CSV');
    await fill('Department (for every row)', 'Mathematics');
    await csv('employeeCode,name,email,phone,designation\nE20,Uma Das,uma@demo.test,,Lecturer\n,Nobody,,,');
    await click('Import', dialog());
    await settle(20);
    expect(text()).toContain('1 imported, 1 not imported.');
    await click('Close', dialog());
    await fill('Search by name (start of the name)', 'uma');
    await afterTyping();
    expect(rows()).toHaveLength(1);
    await click('Export CSV');
    expect(names).toEqual(['faculty.csv']);
    await click('Edit', row('Uma Das'));
    await fill('Designation', 'Reader');
    await submit();
    expect(db.under(c('faculty')).find((x) => x.name === 'Uma Das').designation).toBe('Reader');
    await click('Edit', row('Uma Das'));
    await click('Cancel', dialog());
    await click('Delete', row('Uma Das'));
    await confirm('Delete');
    expect(db.under(c('faculty')).some((x) => x.name === 'Uma Das')).toBe(false);
  });

  it('says when the list cannot be read', async () => {
    db.failOn({ op: 'list', path: /faculty$/, message: 'cannot list' });
    await list();
    expect(text()).toContain('cannot list');
  });
});

describe('a faculty profile', () => {
  it('deactivates, showing "No teacher" on their classes, and reactivates', async () => {
    await faculty();
    await click('Deactivate');
    await confirm('Deactivate');
    expect(db.read(c('faculty/f1')).status).toBe('INACTIVE');
    expect(db.read('users/teacher').active).toBe(false);
    expect(db.read(c('teachingAssignments/a1'))).toMatchObject({ facultyName: 'No teacher', teacherInactive: true });
    expect(db.read(c('timetableSlots/t1')).facultyName).toBe('No teacher');
    await click('Reactivate');
    await confirm('Reactivate');
    expect(db.read(c('teachingAssignments/a1'))).toMatchObject({ facultyName: 'Meera Rao', teacherInactive: false });
    await click('Delete');
    await confirm('Delete');
    expect(text()).toContain('cannot be deleted');
  });

  it('edits the name everywhere and records the old employee code', async () => {
    await faculty();
    await click('Edit details');
    await fill('Full name', 'Meera R.');
    await fill('Employee code', 'e02');
    await submit();
    expect(text()).toContain('already belongs to Ravi Iyer');
    await fill('Employee code', 'e31');
    await submit();
    expect(db.read(c('faculty/f1'))).toMatchObject({ name: 'Meera R.', employeeCode: 'E31' });
    expect(db.read(c('timetableSlots/t1')).facultyName).toBe('Meera R.');
    expect(db.read('users/teacher').displayName).toBe('Meera R.');
    expect(db.under(c('auditLogs')).find((a) => a.action === 'FACULTY_RENAMED').metadata).toMatchObject({ old: 'Meera Rao', oldCode: 'E01', newCode: 'E31' });
  });

  it('says when the classes cannot be read, not that there are none', async () => {
    await faculty();
    db.failOn({ op: 'list', path: /teachingAssignments/, message: 'classes blocked' });
    await tab('Classes');
    expect(text()).toContain('classes blocked');
    expect(text()).not.toContain('No classes assigned');
  });

  it('shows classes, the attendance history and documents', async () => {
    db.seed({ [c('facultyAttendance/a')]: { facultyId: 'f1', date: '2026-09-01', status: 'PRESENT' }, [c('facultyAttendance/b')]: { facultyId: 'f1', date: '2026-09-02', status: 'ABSENT' }, [c('facultyAttendance/c')]: { facultyId: 'f1', date: '2026-09-03', status: 'LEAVE' } });
    await faculty();
    await tab('Classes');
    expect(row('Algebra').textContent).toContain('Section A');
    await tab('Attendance');
    expect(rows()[0]).toContain('2026-09-03');
    await tab('Documents');
    expect(text()).toContain('No files yet.');
  });

  it('says when they do not exist', async () => {
    await faculty('nobody');
    expect(text()).toContain('Faculty member not found.');
  });

  it.each([
    ['profile', /faculty\/f1$/, 'get', null],
    ['history', /facultyAttendance$/, 'list', 'Attendance'],
  ])('shows a read error for the %s', async (what, path, op, open) => {
    db.failOn({ op, path, message: `no ${what}` });
    await faculty();
    if (open) await tab(open);
    expect(text()).toContain(`no ${what}`);
  });
});
