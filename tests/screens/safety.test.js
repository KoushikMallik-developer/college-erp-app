// @vitest-environment jsdom
// Cases found by a code audit: logins that must not be shared or left behind, exports of every row,
// double bookings by clock time, long saves split into small ones, and history that must be written.
import { describe, expect, it } from 'vitest';
import { IID, act, auth, buttons, click, db, dialog, field, fileOf, fill, h, options, pickFile, row, rows, settle, setup, show, submit, text } from '../helpers/app.js';
import { sendPasswordResetEmail } from '../helpers/auth.js';

const { default: Students } = await import('../../src/features/students/Students.jsx');
const { default: StudentDetail } = await import('../../src/features/students/StudentDetail.jsx');
const { default: Academics } = await import('../../src/features/academics/Academics.jsx');
const { default: Timetable } = await import('../../src/features/academics/Timetable.jsx');
const { default: Assignments } = await import('../../src/features/assignments/Assignments.jsx');
const { default: Colleges } = await import('../../src/features/platform/Colleges.jsx');

setup();
const c = (path) => `institutions/${IID}/${path}`;
const audit = (action) => db.paths().some((p) => p.startsWith(c('auditLogs/')) && db.read(p).action === action);
const HEAD = 'enrollmentNumber,name,email,phone,admissionDate,academicYear';

const newStudent = async () => {
  await click('Add student');
  await fill('Enrollment number', 'N1');
  await fill('Full name', 'Nina');
  await fill('Email', 'nina@demo.test');
  await fill('Admission date', '2026-07-01');
  await fill('Academic year', '2026-2030');
  await fill('Course', 'B.Sc.');
  await fill('Department', 'Mathematics');
};

describe('logins', () => {
  it('never gives two CSV rows with one email the same account', async () => {
    await show(h(Students));
    await click('Import CSV');
    await fill('Course (for every row)', 'B.Sc.');
    await fill('Department (for every row)', 'Mathematics');
    await pickFile(dialog().querySelector('input[type=file]'), fileOf(`${HEAD}\nN1,One,same@demo.test,,2026-07-01,2026-2030\nN2,Two,same@demo.test,,2026-07-01,2026-2030`, 's.csv'));
    await click('Import', dialog());
    await settle(20);
    expect(text()).toContain('1 imported, 1 not imported.');
  });

  it('removes the new account when its records cannot be saved, so the email works again', async () => {
    await show(h(Students));
    await newStudent();
    db.failOn({ op: 'set', path: /\/students\//, code: 'unavailable', message: 'offline', times: 1 });
    await submit();
    expect(text()).toContain('offline');
    expect(auth.accounts.has('nina@demo.test')).toBe(false);
    await submit();
    expect(auth.accounts.has('nina@demo.test')).toBe(true);
  });

  it('says the college was created when only the email failed', async () => {
    await show(h(Colleges), { as: 'platform' });
    await click('Create college');
    await fill('College name', 'New College');
    await fill('Code', 'newc');
    await fill('First Super Admin name', 'Nina');
    await fill('First Super Admin email', 'nina@demo.test');
    sendPasswordResetEmail.mockRejectedValueOnce(new Error('quota'));
    await submit();
    expect(db.read('institutions/newc')).toBeTruthy();
    expect(dialog()).toBeNull();
    expect(text()).toContain('the email did not go');
  });
});

describe('a password email that does not go', () => {
  it('is said for one new login', async () => {
    await show(h(StudentDetail), { path: '/students/s1', route: '/students/:id' });
    await click('Parent login');
    await fill("Parent's name", 'Pia');
    await fill("Parent's email", 'pia@demo.test');
    sendPasswordResetEmail.mockRejectedValueOnce(new Error('quota'));
    await submit();
    expect(text()).toContain('the email did not go to pia@demo.test');
  });

  it('is listed by row after an import, and the row still counts as imported', async () => {
    await show(h(Students));
    await click('Import CSV');
    await fill('Course (for every row)', 'B.Sc.');
    await fill('Department (for every row)', 'Mathematics');
    expect(text()).toContain('150 password emails a day');
    await pickFile(dialog().querySelector('input[type=file]'), fileOf(`${HEAD}\nN1,One,one@demo.test,,2026-07-01,2026-2030\nN2,Two,two@demo.test,,2026-07-01,2026-2030`, 's.csv'));
    sendPasswordResetEmail.mockResolvedValueOnce().mockRejectedValueOnce(new Error('quota'));
    await click('Import', dialog());
    await settle(20);
    expect(text()).toContain('2 imported, 0 not imported.');
    expect(text()).toContain('Row 3: Saved, but the email did not go to two@demo.test.');
    expect(text()).not.toContain('Row 2:');
  });
});

describe('long lists and long saves', () => {
  it('exports every student, not only the loaded page', async () => {
    db.seed(Object.fromEntries(Array.from({ length: 30 }, (_, i) => [c(`students/x${i}`), { name: `Extra ${i}`, enrollmentNumber: `X${i}`, enrollmentKey: `X${String(i).padStart(2, '0')}`, status: 'ACTIVE' }])));
    let csv = '';
    const Real = window.Blob;
    window.Blob = class extends Real { constructor(parts, o) { super(parts, o); csv = parts.join(''); } };
    window.HTMLAnchorElement.prototype.click = () => {};
    URL.createObjectURL = () => 'blob:x';
    URL.revokeObjectURL = () => {};
    await show(h(Students));
    expect(rows().length).toBeLessThan(30);
    await click('Export CSV');
    window.Blob = Real;
    expect(csv.trim().split('\n')).toHaveLength(33);
  });

  const periods = (n) => Object.fromEntries(Array.from({ length: n }, (_, i) => [c(`timetableSlots/p${i}`), {
    assignmentId: 'a1', facultyId: 'f1', sectionId: 'sec1', dayOfWeek: 2 + (i % 5), period: 3 + Math.floor(i / 5), startTime: '12:00', endTime: '12:50',
  }]));
  const replace = async () => {
    await show(h(Academics));
    await click('Teaching assignments');
    await click('Replace teacher', row('Algebra'));
    await fill('Teacher', 'f2');
    await submit();
    await settle(20);
  };

  it('moves more periods than one save can hold', async () => {
    db.seed(periods(12));
    await replace();
    expect(Array.from({ length: 12 }, (_, i) => db.read(c(`timetableSlots/p${i}`)).facultyId)).toEqual(Array(12).fill('f2'));
  });

  it('changes nothing when the new teacher is busy at that time', async () => {
    db.seed({ [c('timetableSlots/busy')]: { facultyId: 'f2', sectionId: 'sec2', dayOfWeek: 1, period: 4, startTime: '10:30', endTime: '11:00' } });
    await replace();
    expect(text()).toContain('already booked in one of the timetable periods');
    expect(db.read(c('teachingAssignments/a1')).active).toBe(true);
  });

  it('says how many periods stayed behind when a later save fails', async () => {
    db.seed(periods(7));
    db.failOn({ op: 'update', path: /timetableSlots\/p6$/, times: 1 });
    await replace();
    expect(text()).toContain('3 timetable periods did not move');
    await click('Cancel', dialog()); // the teacher was replaced, so the list must show the new one
    await settle();
    expect(row('Algebra').textContent).toContain('Ravi Iyer');
  });
});

describe('clock time clashes', () => {
  it('refuses a teacher who is busy at that time under another period number', async () => {
    db.seed({ [c('timetableSlots/x')]: { facultyId: 'f1', roomKey: 'r9', sectionId: 'sec2', dayOfWeek: 1, period: 5, startTime: '12:00', endTime: '12:50' } });
    await show(h(Timetable));
    await fill('Section', 'sec1');
    await click('Add slot Mon period 3');
    await fill('Subject and teacher', 'a1');
    await fill('Room', 'R102');
    await fill('Period starts', '12:30');
    await fill('Period ends', '13:20');
    await submit();
    expect(dialog().textContent).toContain('The teacher is already booked from 12:00 to 12:50');
  });

  it('refuses a second class for the section at that time, with another teacher and room', async () => {
    await show(h(Timetable));
    await fill('Section', 'sec1');
    await click('Add slot Mon period 6');
    await fill('Subject and teacher', 'a2');
    await fill('Room', 'Lab 9');
    await fill('Period starts', '10:30');
    await fill('Period ends', '10:55');
    await submit();
    expect(dialog().textContent).toContain('The section is already booked from 10:00 to 10:50');
  });
});

describe('moving a period that has a one-day change', () => {
  const change = (date) => db.seed({ [c(`timetableChanges/${date}_t2`)]: { date, slotId: 't2', type: 'SUBSTITUTE', facultyId: 'f2', substituteFacultyId: 'f1' } });
  const move = async () => { await show(h(Timetable)); await fill('Section', 'sec1'); await click('Physics'); await fill('Day', '4'); await submit(); };

  it('is refused while the change is still to come', async () => {
    change('2026-09-14');
    await move();
    expect(dialog().textContent).toContain('This class has a one-day change on 2026-09-14.');
    expect(db.read(c('timetableSlots/t2')).dayOfWeek).toBe(1);
  });

  it('works when the change is in the past', async () => {
    change('2026-08-31');
    await move();
    expect(db.read(c('timetableSlots/t2')).dayOfWeek).toBe(4);
  });
});

describe('failures that must be said', () => {
  it('when the timetable cannot read its sections', async () => {
    db.failOn({ op: 'list', path: /\/sections$/, code: 'unavailable', message: 'offline' });
    await show(h(Timetable));
    expect(text()).toContain('offline');
  });

  it('when a posted assignment is not deleted', async () => {
    db.seed({ [c('tasks/k1')]: { title: 'Essay', facultyId: 'f1', dueDate: '2026-09-20' } });
    db.failOn({ op: 'delete', path: /\/tasks\//, code: 'unavailable', message: 'offline' });
    await show(h(Assignments), { as: 'teacher' });
    await click('Delete');
    await click('Delete', dialog());
    expect(text()).toContain('offline');
  });
});

describe('generating a week', () => {
  it('keeps a busy teacher out of a period that overlaps in clock time', async () => {
    // f1 teaches Mon 12:00-12:50 as period 5 in another section; the generated day has one period, 12:00-12:45.
    db.seed({ [c('timetableSlots/x')]: { facultyId: 'f1', roomKey: 'r9', sectionId: 'sec2', dayOfWeek: 1, period: 5, startTime: '12:00', endTime: '12:50' } });
    await show(h(Timetable));
    await fill('Section', 'sec1');
    await click('Generate automatically');
    await fill('Rooms', 'R105');
    await fill('College starts', '12:00');
    await fill('College ends', '12:50');
    await fill('Classes per week for Algebra', '5');
    await fill('Classes per week for Physics', '0');
    await fill(/Remove this section's current timetable/, true); // or period 1 would keep the section's own 10:00
    await submit();
    expect(dialog().textContent).toContain('Only 4 of 5 classes could be placed');
  });

  it('gives a period the time the section already uses for it, and refuses periods that would overlap', async () => {
    await show(h(Timetable));
    await fill('Section', 'sec1'); // Monday has period 1 at 10:00-10:50 and period 2 at 11:00-11:50
    await click('Generate automatically');
    await fill('Rooms', 'R105');
    await submit();
    expect(dialog().textContent).toContain('Period 3 (10:30–11:15) would start before period 2 (11:00–11:50) ends');
    await fill('College ends', '10:30');
    await submit();
    await click('Save timetable', dialog());
    await settle(20);
    const times = (period) => new Set(db.under(c('timetableSlots')).filter((s) => s.period === period).map((s) => `${s.startTime}-${s.endTime}`));
    expect(db.under(c('timetableSlots')).length).toBeGreaterThan(2);
    expect([...times(1), ...times(2)]).toEqual(['10:00-10:50', '11:00-11:50']);
  });
});

describe('logins kept for a retry', () => {
  it('reuses the earlier login only for the same password', async () => {
    const { createAuthUser } = await import('../../src/lib/data.js');
    const first = await createAuthUser('retry@demo.test', 'first-pass-1');
    expect(await createAuthUser('retry@demo.test', 'first-pass-1')).toBe(first);
    expect(await createAuthUser('retry@demo.test')).toBe(first); // no password typed: any kept login will do
    await expect(createAuthUser('retry@demo.test', 'other-pass-2')).rejects.toMatchObject({ code: 'auth/email-already-in-use' });
  });
});

describe('editing a student', () => {
  it('lets an admin correct the course and department', async () => {
    db.seed({
      [c('courses/c2')]: { name: 'B.A.', code: 'BA', duration: 6, status: 'ACTIVE' },
      [c('departments/d2')]: { name: 'History', code: 'HIS', courseId: 'c2', status: 'ACTIVE' },
    });
    await show(h(Students));
    await click('Edit', row('Aarav Sharma'));
    await fill('Course', 'B.A.');
    await fill('Department', 'History');
    await submit();
    expect(db.read(c('students/s1'))).toMatchObject({ courseId: 'c2', departmentId: 'd2' });
  });

  it('withdraws the old class when a student moves to another course', async () => {
    db.seed({
      [c('courses/c2')]: { name: 'B.A.', code: 'BA', duration: 6, status: 'ACTIVE' },
      [c('departments/d2')]: { name: 'History', code: 'HIS', courseId: 'c2', status: 'ACTIVE' },
      [c('students/s1')]: { ...db.read(c('students/s1')), courseId: 'c1', departmentId: 'd1' },
    });
    await show(h(Students));
    await click('Edit', row('Aarav Sharma'));
    await fill('Course', 'B.A.');
    await fill('Department', 'History');
    await submit();
    expect(db.read(c('enrollments/s1_sem1')).status).toBe('WITHDRAWN');
    expect(db.read(c('enrollments/s2_sem1')).status).toBe('ACTIVE');
    expect(db.paths().some((p) => p.startsWith(c('auditLogs/')) && db.read(p).metadata?.oldCourseId === 'c1')).toBe(true);
  });

  it('withdraws the old class when only the department changes, but not one that serves every department', async () => {
    db.seed({
      [c('departments/d2')]: { name: 'History', code: 'HIS', courseId: 'c1', status: 'ACTIVE' },
      [c('students/s1')]: { ...db.read(c('students/s1')), courseId: 'c1', departmentId: 'd1' },
      [c('semesters/shared')]: { name: 'Shared', courseId: 'c1', number: 3, status: 'ACTIVE' },
      [c('enrollments/s1_shared')]: { studentId: 's1', studentName: 'Aarav Sharma', semesterId: 'shared', sectionId: 'x', status: 'ACTIVE' },
    });
    await show(h(Students));
    await click('Edit', row('Aarav Sharma'));
    await fill('Department', 'History');
    await submit();
    expect(db.read(c('students/s1')).departmentId).toBe('d2');
    expect(db.read(c('enrollments/s1_sem1')).status).toBe('WITHDRAWN');
    expect(db.read(c('enrollments/s1_shared')).status).toBe('ACTIVE');
  });

  it('asks for a department when only the course was changed', async () => {
    db.seed({ [c('courses/c2')]: { name: 'B.A.', code: 'BA', duration: 6, status: 'ACTIVE' } });
    await show(h(Students));
    await click('Edit', row('Aarav Sharma'));
    await fill('Course', 'B.A.');
    await submit();
    expect(dialog().textContent).toContain('Choose a department for the new course.');
  });
});

describe('enrolling', () => {
  const student = async () => { await show(h(StudentDetail), { path: '/students/s1', route: '/students/:id' }); await click('Enrollments'); };

  it('offers only the student’s own course and department, and records it', async () => {
    db.seed({
      [c('courses/c2')]: { name: 'B.A.', code: 'BA', duration: 6, status: 'ACTIVE' },
      [c('semesters/other')]: { name: 'Semester 9', courseId: 'c2', departmentId: 'd9', number: 9, status: 'ACTIVE' },
      [c('students/s1')]: { ...db.read(c('students/s1')), courseId: 'c1', departmentId: 'd1' },
    });
    await student();
    await click('Enroll / change section');
    expect(options('Semester').join()).not.toContain('Semester 9');
    await fill('Semester', 'sem1');
    await fill('Section', 'sec2');
    await submit();
    expect(db.read(c('enrollments/s1_sem1')).sectionId).toBe('sec2');
    expect(audit('STUDENT_ENROLLED')).toBe(true);
  });

  it('is not offered for an inactive student', async () => {
    db.seed({ [c('students/s1')]: { ...db.read(c('students/s1')), status: 'INACTIVE' } });
    await student();
    expect(buttons('Enroll / change section')).toHaveLength(0);
    expect(text()).toContain('Reactivate this student');
  });
});
