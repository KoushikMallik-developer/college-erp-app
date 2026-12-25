// @vitest-environment jsdom
// The timetable (by hand, one-day changes, automatic) and attendance (register, faculty, reports, a student's own).
import { describe, expect, it, vi } from 'vitest';
import { IID, TODAY, all, button, buttons, click, db, dialog, field, fill, h, options, row, rows, settle, setup, show, submit, text, act } from '../helpers/app.js';
import Timetable from '../../src/features/academics/Timetable.jsx';
import Attendance from '../../src/features/attendance/Attendance.jsx';

setup();
const c = (p) => `institutions/${IID}/${p}`;
const audits = () => db.under(c('auditLogs')).map((a) => a.action);
const cancel = () => click('Cancel', dialog());
const tick = (label) => click(field(label, dialog()));
const admin = async () => { await show(h(Timetable)); await fill('Section', 'sec1'); };

describe('timetable, by an admin', () => {
  it('shows the section week and adds a period with its locks', async () => {
    await admin();
    expect(text()).toContain('Algebra');
    await click('Add slot Tue period 3');
    await fill('Subject and teacher', 'a1');
    await fill('Room', 'R101');
    await fill('Period starts', '12:00');
    await fill('Period ends', '11:00');
    await submit();
    expect(text()).toContain('end time after it');
    await fill('Period ends', '12:50');
    await fill('Room', 'a/b');
    await submit();
    expect(text()).toContain('cannot contain "/"');
    await fill('Room', 'R101');
    await submit();
    const made = db.under(c('timetableSlots')).find((s) => s.period === 3);
    expect(made).toMatchObject({ dayOfWeek: 2, facultyId: 'f1', subjectName: 'Algebra', startTime: '12:00', room: 'R101' });
    expect(db.read(c('timetableLocks/room_r101_2_3')).slotId).toBe(made.id);
    expect(audits()).toContain('SLOT_CREATED');
  });

  it('says when the place is already booked, and passes other errors on', async () => {
    await admin();
    await click('Add slot Tue period 1');
    await fill('Subject and teacher', 'a1');
    await fill('Room', 'R101');
    db.failOn({ path: /timetableLocks/, times: 1 });
    await submit();
    expect(text()).toContain('already booked in this period');
    db.failOn({ path: /timetableLocks/, times: 1, code: 'unavailable', message: 'offline' });
    await submit();
    expect(text()).toContain('offline');
    await cancel();
  });

  it('moves a period and deletes it', async () => {
    db.seed({ [c('timetableLocks/room_r101_1_1')]: { slotId: 't1' } });
    await admin();
    await click('Algebra');
    await fill('Day', '3');
    await submit();
    expect(db.read(c('timetableSlots/t1')).dayOfWeek).toBe(3);
    expect(db.read(c('timetableLocks/room_r101_1_1'))).toBeUndefined();
    await click('Algebra');
    await click('Delete slot', dialog());
    await click('Keep it', dialog());
    await click('Delete slot', dialog());
    await click('Delete slot', dialog());
    expect(db.read(c('timetableSlots/t1'))).toBeUndefined();
    expect(audits()).toEqual(expect.arrayContaining(['SLOT_UPDATED', 'SLOT_DELETED']));
  });

  it('changes one day: cancel, substitute, and back to normal', async () => {
    await admin();
    await click('Algebra');
    await click('Change for one day', dialog());
    await fill('Date', '2026-09-08');
    await submit();
    expect(text()).toContain('This class is on Mon.');
    await fill('Date', '2026-09-14');
    await fill('What happens', 'SUBSTITUTE');
    await act(async () => { dialog().querySelector('form').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true })); });
    await settle();
    expect(text()).toContain('Choose the substitute teacher.');
    await fill('Substitute teacher', 'f2');
    await fill('Reason (optional)', 'Leave');
    await submit();
    expect(db.read(c('timetableChanges/2026-09-14_t1'))).toMatchObject({ type: 'SUBSTITUTE', substituteFacultyName: 'Ravi Iyer', reason: 'Leave' });
    await click('Algebra');
    await click('Change for one day', dialog());
    await fill('Date', '2026-09-14');
    await click('Back to normal for this date', dialog());
    expect(db.read(c('timetableChanges/2026-09-14_t1'))).toBeUndefined();
    await click('Algebra');
    await click('Change for one day', dialog());
    await cancel();
    await cancel();
  });

  it('keeps inactive teachers out, and hides old sections until asked', async () => {
    db.seed({ [c('faculty/f2')]: { name: 'Ravi Iyer', status: 'INACTIVE' }, [c('sections/sec9')]: { name: 'Old Section', semesterId: 'sem1', status: 'INACTIVE' } });
    await show(h(Timetable));
    expect(options('Section').join()).not.toContain('Old Section');
    await click(document.querySelector('input[type=checkbox]'));
    expect(options('Section').join()).toContain('Old Section');
    await fill('Section', 'sec1');
    await click('Add slot Tue period 1');
    expect(dialog().textContent).toContain('No teacher, so not offered: Physics');
  });

  it('says when a section has no assignments or its week cannot be read', async () => {
    await show(h(Timetable));
    await fill('Section', 'sec3');
    await click('Add slot Mon period 1');
    expect(dialog().textContent).toContain('No active teaching assignments');
    await cancel();
    await click('Generate automatically');
    expect(dialog().textContent).toContain('no active teaching assignments yet');
    await cancel();
    db.failOn({ op: 'list', path: /timetableSlots/, message: 'no slots' });
    await fill('Section', 'sec2');
    expect(text()).toContain('no slots');
  });

  it('generates a week, checking the inputs first, and replaces the old one', async () => {
    await admin();
    await click('Generate automatically');
    const generate = async () => { await act(async () => { dialog().querySelector('form').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true })); }); await settle(); };
    await generate();
    expect(text()).toContain('Enter at least one room.');
    await fill('Rooms', 'a/b');
    await generate();
    expect(text()).toContain('cannot contain "/"');
    await fill('Rooms', 'R101, R102');
    for (const d of ['Mon', 'Tue', 'Wed', 'Thu', 'Fri']) await tick(new RegExp(`^ ?${d}$`));
    await generate();
    expect(text()).toContain('Choose at least one day.');
    await tick(/Sat/);
    await tick(/Mon/);
    await fill('College ends', '09:10');
    await generate();
    expect(text()).toContain('The college must end after it starts');
    await fill('College ends', '15:00');
    await fill('Classes per week for Algebra', '0');
    await fill('Classes per week for Physics', '0');
    await generate();
    expect(text()).toContain('Give at least one subject');
    await fill('Classes per week for Algebra', '3');
    await fill('Classes per week for Physics', '2');
    await tick(/Remove this section's current timetable/);
    await generate();
    expect(dialog().textContent).toContain('5 classes will be added, after removing');
    await click('Back', dialog());
    await generate();
    await click('Replace the timetable', dialog());
    await settle(30);
    const week = db.under(c('timetableSlots'));
    expect(week).toHaveLength(5);
    expect(db.read(c('timetableSlots/t1'))).toBeUndefined();
    expect(week.every((s) => s.startTime && s.room)).toBe(true);
    const logged = db.under(c('auditLogs')).filter((a) => a.action === 'TIMETABLE_GENERATED');
    expect(logged).toHaveLength(1);
    expect(logged[0]).toMatchObject({ entityId: 'sec1', metadata: { removed: 2, planned: 5 } });
    expect(logged[0].metadata.name).toContain('Section A');
    expect(db.paths(c('timetableLocks')).length).toBeGreaterThanOrEqual(15);
  });

  it('fills only empty periods, and says what could not be placed', async () => {
    await admin();
    await click('Generate automatically');
    await fill('Rooms', 'R101');
    await fill('College starts', '09:00');
    await fill('College ends', '09:50');
    for (const d of ['Tue', 'Wed', 'Thu', 'Fri']) await tick(new RegExp(d));
    await fill('Classes per week for Algebra', '4');
    await submit();
    expect(dialog().textContent).toMatch(/Only \d+ of \d+ classes could be placed/);
    expect(dialog().textContent).toContain('left out.');
    await click('Back', dialog());
    await cancel();
  });

  it('reports a clash met while saving', async () => {
    await admin();
    await click('Generate automatically');
    await fill('Rooms', 'R101');
    await fill('College ends', '10:30'); // two periods, both already timed by the section
    await submit();
    db.failOn({ path: /timetableLocks/, times: 1 });
    await click('Save timetable', dialog());
    expect(text()).toContain('Saved 0 of 6 classes, then a room or teacher was booked by someone else.');
    db.failOn({ path: /timetableLocks/, times: 1, code: 'unavailable', message: 'offline now' });
    await click('Save timetable', dialog());
    expect(text()).toContain('offline now');
  });
});

describe('timetable, for teachers and students', () => {
  it('shows a teacher their own week', async () => {
    await show(h(Timetable), { as: 'teacher' });
    expect(text()).toContain('Algebra');
    expect(text()).not.toContain('Physics');
  });
  it('shows each class at its own time, with its section, when sections keep different times', async () => {
    db.seed({ [c('timetableSlots/t9')]: { facultyId: 'f1', subjectName: 'Geometry', sectionId: 'sec2', dayOfWeek: 2, period: 1, startTime: '14:00', endTime: '14:50', room: 'R9' } });
    await show(h(Timetable), { as: 'teacher' });
    const [head, mon, tue] = [...all('tbody tr')[0].children].map((x) => x.textContent);
    expect(head).toBe('1');
    expect(mon).toMatch(/Algebra.*Section A.*10:00–10:50/);
    expect(tue).toMatch(/Geometry.*Section B.*14:00–14:50/);
  });
  it('shows a student their section week', async () => {
    await show(h(Timetable), { as: 'student' });
    expect(text()).toContain('Physics');
  });
  it('tells a student without a class', async () => {
    db.seed({ [c('enrollments/s1_sem1')]: { studentId: 's1', status: 'WITHDRAWN' } });
    await show(h(Timetable), { as: 'student' });
    expect(text()).toContain('not enrolled in a class yet');
  });
  it('shows a read error', async () => {
    db.failOn({ op: 'list', path: /timetableSlots/, message: 'no week' });
    await show(h(Timetable), { as: 'teacher' });
    expect(text()).toContain('no week');
  });
});

describe('class register', () => {
  const open = async () => { await show(h(Attendance), { as: 'teacher' }); await fill('Class', 'a1'); };

  it('saves a new period for the class, all present by default', async () => {
    await open();
    expect(field('Period').value).toBe('1');
    await click(all('button', row('Diya Patel')).find((b) => b.textContent === 'Absent'));
    await click('Save attendance');
    const key = `d${TODAY.replaceAll('-', '')}_1`;
    expect(db.read(c('studentAttendance/s1_a1')).records[key]).toBe('PRESENT');
    expect(db.read(c('studentAttendance/s2_a1'))).toMatchObject({ records: { [key]: 'ABSENT' }, facultyId: 'f1', sectionId: 'sec1' });
    expect(db.read(c(`classSessions/a1_${TODAY}_1`))).toMatchObject({ presentCount: 1, absentCount: 1 });
    expect(text()).toContain('saved');
    await click('Save attendance'); // nothing changed: only the session is written
    expect(audits()).not.toContain('ATTENDANCE_EDIT');
  });

  it('is not offered for a day that has not come', async () => {
    await open();
    await fill('Date', '2027-09-01');
    expect(text()).toContain('Attendance cannot be taken for a future date.');
    expect(buttons('Save attendance')).toHaveLength(0);
  });

  it('can be saved again after a save that stopped part way', async () => {
    db.seed(Object.fromEntries(Array.from({ length: 18 }, (_, i) => [c(`enrollments/n${i}_sem1`), { studentId: `n${i}`, studentName: `New ${i}`, enrollmentNumber: `N${i}`, semesterId: 'sem1', sectionId: 'sec1', status: 'ACTIVE' }])));
    await open();
    db.failOn({ op: 'set', path: /classSessions/, times: 1 }); // the last group is refused, the first is saved
    await click('Save attendance');
    expect(text()).toContain('You are not allowed to do that');
    const key = `d${TODAY.replaceAll('-', '')}_1`;
    const saved = db.under(c('studentAttendance')).filter((d) => d.records[key]).map((d) => d.id);
    expect(saved.length).toBeGreaterThan(0);
    expect(saved.length).toBeLessThan(20);
    const before = db.log.length;
    await click('Save attendance');
    // The rules refuse to create a record that exists, so the second try must leave those alone.
    expect(db.log.slice(before).filter((w) => w.op === 'set' && saved.some((id) => w.path.endsWith(`/${id}`)))).toEqual([]);
    expect(db.under(c('studentAttendance')).filter((d) => d.records[key])).toHaveLength(20);
    expect(text()).toContain('Attendance saved.');
  });

  it('audits a corrected mark', async () => {
    await open();
    await fill('Date', '2026-08-31');
    await click(all('button', row('Aarav Sharma')).find((b) => b.textContent === 'Leave'));
    await click('Save attendance');
    expect(db.read(c('studentAttendance/s1_a1')).records.d20260831_1).toBe('LEAVE');
    expect(db.under(c('auditLogs')).find((a) => a.action === 'ATTENDANCE_EDIT').metadata).toMatchObject({ name: expect.any(String), old: 'PRESENT', new: 'LEAVE' });
    await click('All present');
  });

  it('offers periods 1 to 8 without a timetable, and says when there is no class or student', async () => {
    db.failOn({ op: 'list', path: /timetableSlots/ });
    await open();
    expect(options('Period').filter((o) => /^\d$/.test(o))).toHaveLength(8);
    await fill('Period', '4');
    db.seed({ [c('enrollments/s1_sem1')]: { studentId: 's1', semesterId: 'x' }, [c('enrollments/s2_sem1')]: { studentId: 's2', semesterId: 'x' } });
    await fill('Period', '5');
    expect(text()).toContain('No active students are enrolled');
  });

  it('tells a teacher with no classes', async () => {
    db.seed({ [c('teachingAssignments/a1')]: { facultyId: 'f1', active: false } });
    await show(h(Attendance), { as: 'teacher' });
    expect(text()).toContain('You have no active classes.');
  });

  it('shows read and save errors', async () => {
    await open();
    db.failOn({ path: /studentAttendance|classSessions/, op: 'set', message: 'x' });
    await click('Save attendance');
    expect(text()).toContain('You are not allowed to do that');
    db.failOn({ op: 'list', path: /enrollments$/, message: 'no roster' });
    await fill('Date', '2026-09-01');
    expect(text()).toContain('no roster');
  });
});

describe('faculty attendance', () => {
  const open = async () => { await show(h(Attendance)); await click(all('[role=tab]')[2]); };
  const mark = (name, status) => click(all('button', row(name)).find((b) => b.textContent === status));

  it('marks, saves and clears', async () => {
    await open();
    await mark('Meera Rao', 'Present');
    await mark('Ravi Iyer', 'Absent');
    await click('Save faculty attendance');
    expect(db.read(c(`facultyAttendance/f1_${TODAY}`))).toMatchObject({ status: 'PRESENT', markedBy: 'admin' });
    await mark('Meera Rao', 'Present'); // pressing the saved mark again clears it
    await click('Save faculty attendance');
    expect(db.read(c(`facultyAttendance/f1_${TODAY}`))).toBeUndefined();
    expect(audits()).toContain('FACULTY_ATTENDANCE_SAVED');
    await fill('Date', '2026-09-01');
    expect(button('Save faculty attendance').disabled).toBe(true);
    await fill('Date', '2027-09-01'); // a day that has not come
    expect(buttons('Save faculty attendance')).toHaveLength(0);
  });

  it('shows a read error', async () => {
    db.failOn({ op: 'list', path: /facultyAttendance/, message: 'no marks' });
    await open();
    expect(text()).toContain('no marks');
  });
});

describe('class reports', () => {
  it('counts a class over a time range, filters, exports and prints', async () => {
    const names = [];
    vi.spyOn(window.HTMLAnchorElement.prototype, 'click').mockImplementation(function () { names.push(this.download); });
    URL.createObjectURL = vi.fn(() => 'blob:x'); URL.revokeObjectURL = vi.fn();
    window.print = vi.fn();
    await show(h(Attendance));
    expect(text()).toContain('Choose a class to see its report.');
    await fill('Class (subject and section)', 'a1');
    expect(row('Aarav Sharma').textContent).toContain('—'); // both marks are older than 7 days
    await fill('Time range', '30');
    expect(row('Aarav Sharma').textContent).toContain('50%');
    await fill('Time range', 'custom');
    await fill('From', '2026-08-01');
    await fill('To', '2026-08-25');
    expect(row('Aarav Sharma').textContent).toContain('0%');
    await fill('Time range', '');
    await click('Under 75% only');
    expect(rows()).toHaveLength(1);
    await click('Under 75% only');
    await fill('Find student', 'diya');
    expect(rows()).toHaveLength(1);
    await click('Export CSV');
    await click('Print');
    expect(names).toEqual(['attendance.csv']);
    expect(window.print).toHaveBeenCalled();
  });

  it("leaves out last year's students of the section, but keeps anyone marked in this class", async () => {
    const left = (id, name) => ({ studentId: id, studentName: name, enrollmentNumber: id, semesterId: 'sem1', sectionId: 'sec1', status: 'COMPLETED' });
    db.seed({ [c('enrollments/p1_sem1')]: left('p1', 'Last Year'), [c('enrollments/p2_sem1')]: left('p2', 'Moved Up'),
      [c('studentAttendance/p2_a1')]: { studentId: 'p2', assignmentId: 'a1', subjectId: 'sub1', semesterId: 'sem1', records: { d20260901_1: 'PRESENT' } },
      [c('teachingAssignments/a9')]: { facultyId: 'f1', facultyName: 'Meera Rao', subjectId: 'sub1', subjectName: 'Old Algebra', sectionId: 'sec1', semesterId: 'sem1', active: false } });
    await show(h(Attendance));
    await fill('Class (subject and section)', 'a1');
    expect(rows().map((r) => ['Aarav', 'Diya', 'Moved Up', 'Last Year'].find((n) => r.includes(n))).sort()).toEqual(['Aarav', 'Diya', 'Moved Up']);
    await click(document.querySelector('[role=switch]')); // include ended classes
    await fill('Class (subject and section)', 'a9');
    expect(text()).toContain('No attendance in this time range.');
  });

  it('shows a read error', async () => {
    await show(h(Attendance));
    db.failOn({ op: 'list', path: /studentAttendance/, message: 'no report' });
    await fill('Class (subject and section)', 'a1');
    expect(text()).toContain('no report');
  });
});

describe('looking up one student', () => {
  const open = async () => { await show(h(Attendance)); await click(all('[role=tab]')[1]); };
  const search = async (q) => { await fill('Student name or enrollment number', q); await submit(document.body); };

  it('finds them and shows every subject', async () => {
    await open();
    await search('zzz');
    expect(text()).toContain('No student found.');
    await search('Aarav');
    await click(all('button', document.body).find((b) => b.textContent.startsWith('Aarav')));
    expect(text()).toContain('Overall attendance');
    expect(text()).toContain('No attendance recorded for this student in this time range.');
    await fill('Time range', '30');
    expect(row('Algebra').textContent).toContain('50%');
    await click('Change student');
  });
});

describe('my attendance', () => {
  it('shows a card per subject with advice, then date by date', async () => {
    db.seed({ [c('studentAttendance/s1_a2')]: { studentId: 's1', assignmentId: 'a2', subjectId: 'sub2', semesterId: 'sem1', records: { d20260901_2: 'PRESENT', d20260902_2: 'PRESENT', d20260903_2: 'PRESENT', d20260904_2: 'PRESENT', d20260905_2: 'LEAVE' } } });
    await show(h(Attendance), { as: 'student' });
    expect(text()).toContain('Attend the next 2 classes in a row to get back to 75%');
    expect(text()).toContain('You can miss 1 more class and stay above 75%');
    await click(all('button').find((b) => b.getAttribute('aria-label')?.startsWith('Algebra')));
    expect(text()).toContain('1 present · 1 absent · 0 leave');
    expect(rows()[0]).toContain('31 Aug 2026');
    await click('All subjects');
  });

  it('keeps earlier semesters listed, but the number on top and the advice are about this one', async () => {
    db.seed({ [c('studentAttendance/s1_old')]: { studentId: 's1', assignmentId: 'old', subjectId: 'sub2', semesterId: 'sem0', records: { d20260301_1: 'ABSENT', d20260302_1: 'ABSENT' } } });
    await show(h(Attendance), { as: 'student' });
    expect(text()).toContain('50%This semester');
    expect(text()).toContain('Earlier semester');
    expect(text().match(/in a row to get back/g)).toHaveLength(1);
    await click(all('button').find((b) => b.getAttribute('aria-label')?.startsWith('Physics')));
    expect(text()).toContain('0 present · 2 absent');
    expect(text()).not.toContain('in a row to get back');
  });

  it('says when nothing is recorded, when a subject only has leave, and on the last allowed class', async () => {
    db.seed({ [c('studentAttendance/s1_a1')]: { studentId: 's1', subjectId: 'sub1', semesterId: 'sem1', records: { d20260901_1: 'PRESENT', d20260902_1: 'PRESENT', d20260903_1: 'PRESENT', d20260904_1: 'ABSENT' } }, [c('studentAttendance/s1_a2')]: { studentId: 's1', subjectId: 'gone', semesterId: 'sem1', records: { d20260901_2: 'LEAVE' } } });
    await show(h(Attendance), { as: 'parent' });
    expect(text()).toContain('Do not miss the next class');
    await click(all('button').find((b) => b.getAttribute('aria-label')?.startsWith('gone')));
    expect(text()).toContain('No percentage yet');
  });

  it('shows an empty and a failed state', async () => {
    db.seed({ [c('studentAttendance/s1_a1')]: { studentId: 'other' } });
    await show(h(Attendance), { as: 'student' });
    expect(text()).toContain('No attendance recorded yet.');
  });

  it('shows the read error', async () => {
    db.failOn({ op: 'list', path: /studentAttendance/, message: 'cannot read mine' });
    await show(h(Attendance), { as: 'student' });
    expect(text()).toContain('cannot read mine');
  });
});
