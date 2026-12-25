// @vitest-environment jsdom
// Each role's home page, the "Your classes today" card and the class-time pop-ups.
import { describe, expect, it, vi } from 'vitest';
import { IID, TODAY, db, h, setup, show, text } from '../helpers/app.js';
import { demoCollege } from '../helpers/college.js';
import Dashboard from '../../src/features/dashboard/Dashboard.jsx';
import ClassNow, { ClassWatcher } from '../../src/features/dashboard/ClassNow.jsx';

setup();
const c = (p) => `institutions/${IID}/${p}`;
const at = (iso) => db.Timestamp.fromDate(new Date(`${iso}T09:00:00Z`));
const clock = (hhmm) => vi.setSystemTime(new Date(`${TODAY}T${hhmm}:00Z`));
const feature = (...off) => db.seed({ [`institutions/${IID}`]: { name: 'Demo College', status: 'ACTIVE', timezone: 'UTC', off } });
const attendance = (records) => db.seed({ [c('studentAttendance/s1_a1')]: { studentId: 's1', assignmentId: 'a1', subjectId: 'sub1', semesterId: 'sem1', records } });
const lastYear = () => db.seed({ [c('studentAttendance/s1_old')]: { studentId: 's1', assignmentId: 'old', subjectId: 'sub2', semesterId: 'sem0', records: marks('PRESENT', 7) } });
const marks = (value, n) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`d202609${String(7 - i).padStart(2, '0')}_1`, value]));

describe('an admin', () => {
  it('sees counts, the week, the queue and recent activity', async () => {
    db.seed({
      [c('classSessions/x1')]: { date: TODAY, presentCount: 3, absentCount: 1 },
      [c('requests/r1')]: { status: 'PENDING', kind: 'LEAVE' }, [c('requests/r2')]: { status: 'PENDING', kind: 'GRIEVANCE' },
      [c('exams/e1')]: { status: 'DRAFT' },
      [c('auditLogs/l2')]: { actorUid: 'ghost', action: 'EVENT_CREATED', metadata: { title: 'Fest' }, timestamp: at('2026-09-06') },
    });
    await show(h(Dashboard));
    expect(text()).toContain('Hello, Priya Principal');
    expect(text()).toContain('Active students');
    expect(text()).toContain('average 75%');
    expect(text()).toContain('Leave requests to decide1');
    expect(text()).toContain('Someone');
    expect(text()).toContain(': Fest');
  });

  it('sees only the parts that are switched on', async () => {
    db.reset();
    const seed = demoCollege();
    delete seed[c('auditLogs/l1')];
    db.seed(seed);
    feature('attendance', 'requests', 'exams', 'announcements', 'calendar');
    await show(h(Dashboard), { as: 'office' });
    expect(text()).not.toContain('Attendance overview');
    expect(text()).not.toContain('Review queue');
    expect(text()).toContain('Nothing has happened yet.');
  });

  it('sees failed reads', async () => {
    db.failOn({ op: 'count', message: 'counts blocked' });
    db.failOn({ op: 'list', path: /auditLogs/, message: 'log blocked' });
    await show(h(Dashboard));
    expect(text()).toContain('counts blocked');
    expect(text()).toContain('log blocked');
  });

  it('sees a failed overview read', async () => {
    db.failOn({ path: /classSessions/, message: 'sessions blocked' });
    await show(h(Dashboard));
    expect(text()).toContain('sessions blocked');
  });
});

describe('a teacher', () => {
  const as = { as: 'teacher' };

  it('sees classes, own attendance, leave and the week in class', async () => {
    db.seed({
      [c('facultyAttendance/f1_1')]: { facultyId: 'f1', date: '2026-09-01', status: 'PRESENT' },
      [c('facultyAttendance/f1_2')]: { facultyId: 'f1', date: '2026-09-02', status: 'LEAVE' },
      [c('requests/r1')]: { facultyId: 'f1', kind: 'LEAVE', status: 'APPROVED', fromDate: '2026-09-09', toDate: '2026-09-09' },
      [c('requests/r2')]: { facultyId: 'f1', kind: 'LEAVE', status: 'PENDING', fromDate: '2026-09-10', toDate: '2026-09-12' },
      [c('classSessions/x1')]: { facultyId: 'f1', date: TODAY, presentCount: 9, absentCount: 1 },
    });
    await show(h(Dashboard), as);
    expect(text()).toContain('Classes you teach');
    expect(text()).toContain('B.Sc. · Mathematics · Semester 1');
    expect(text()).toContain('2026-09-10 to 2026-09-12');
    expect(text()).toContain('Marked by the office this month');
  });

  it('reads only this month of their own attendance', async () => {
    const mark = (date) => ({ [c(`facultyAttendance/f1_${date}`)]: { facultyId: 'f1', date, status: 'PRESENT' } });
    db.seed({ ...mark('2026-08-31'), ...mark('2026-09-01') });
    await show(h(Dashboard), { as: 'teacher' });
    expect(db.reads.filter((p) => p.includes('facultyAttendance'))).toEqual([c('facultyAttendance/f1_2026-09-01')]);
  });

  it('still sees the page when the optional chart cannot load', async () => {
    db.seed({ [c('teachingAssignments/a1')]: { facultyId: 'f1', active: false } });
    db.failOn({ path: /classSessions/, message: 'index building' });
    db.failOn({ path: /facultyAttendance|requests/, message: 'nope' });
    await show(h(Dashboard), as);
    expect(text()).toContain('index building');
    expect(text()).toContain('No classes are assigned to you yet.');
    expect(text()).toContain('No leave waiting or coming up.');
  });

  it('titles the card by what is switched on', async () => {
    feature('requests');
    await show(h(Dashboard), as);
    expect(text()).toContain('My attendance');
    expect(text()).not.toContain('Ask for leave');
  });

  it('shows leave alone when attendance is off', async () => {
    feature('attendance');
    await show(h(Dashboard), as);
    expect(text()).toContain('My leave');
  });

  it('shows a failed read', async () => {
    db.failOn({ path: /sections/, message: 'sections blocked' });
    await show(h(Dashboard), as);
    expect(text()).toContain('sections blocked');
  });
});

describe('a student', () => {
  const as = { as: 'student' };

  it('is praised for high attendance and a streak', async () => {
    attendance(marks('PRESENT', 7));
    await show(h(Dashboard), as);
    expect(text()).toContain('Superstar!');
    expect(text()).toContain('7 days present in a row');
    expect(text()).toContain('Attendance by subject');
  });

  it('is told they are on track', async () => {
    attendance({ ...marks('PRESENT', 4), d20260801_1: 'ABSENT' });
    await show(h(Dashboard), as);
    expect(text()).toContain('You are on track.');
  });

  it('is warned under the line', async () => {
    attendance({ d20260907_1: 'ABSENT' });
    await show(h(Dashboard), as);
    expect(text()).toContain('Careful: you are under 75%');
    expect(text()).toContain('classes in a row');
  });

  it('is not told a good earlier semester makes up for this one, but sees it while in no class', async () => {
    attendance({ d20260907_1: 'ABSENT' });
    lastYear();
    await show(h(Dashboard), as);
    expect(text()).toContain('Careful: you are under 75%');
    db.seed({ [c('enrollments/s1_sem1')]: { studentId: 's1', semesterId: 'sem1', status: 'COMPLETED' } });
    await show(h(Dashboard), as);
    expect(text()).toContain('You are on track.');
  });

  it('is told to wait when nothing is recorded', async () => {
    db.seed({ [c('studentAttendance/s1_a1')]: { studentId: 'other' } });
    await show(h(Dashboard), as);
    expect(text()).toContain('once your teachers take their first register');
    expect(text()).toContain('Locked:');
  });

  it('sees a failed read', async () => {
    db.failOn({ path: /subjects/, message: 'subjects blocked' });
    await show(h(Dashboard), as);
    expect(text()).toContain('subjects blocked');
  });
});

describe('a parent', () => {
  const as = { as: 'parent' };

  it('sees whether the child is on track', async () => {
    attendance(marks('PRESENT', 3));
    await show(h(Dashboard), as);
    expect(text()).toContain("viewing Aarav Sharma's records");
    expect(text()).toContain('Attendance is on track.');
  });

  it('sees how many classes are needed this semester', async () => {
    attendance({ d20260907_1: 'ABSENT' });
    lastYear();
    await show(h(Dashboard), as);
    expect(text()).toContain('needs to attend the next');
  });

  it('sees that nothing is recorded', async () => {
    db.seed({ [c('studentAttendance/s1_a1')]: { studentId: 'other' } });
    await show(h(Dashboard), as);
    expect(text()).toContain('No attendance has been recorded this semester yet.');
  });

  it('sees a failed read', async () => {
    db.failOn({ path: /studentAttendance/, message: 'records blocked' });
    await show(h(Dashboard), as);
    expect(text()).toContain('records blocked');
  });
});

describe('classes today', () => {
  const as = { as: 'student' };

  it('shows the class on now with its progress', async () => {
    clock('10:25');
    await show(h(ClassNow), as);
    expect(text()).toContain('In class now');
    expect(text()).toContain('25 min left');
    expect(document.querySelector('[role=progressbar]').getAttribute('aria-valuenow')).toBe('50');
  });

  it('shows what is next, with a long wait in hours', async () => {
    clock('08:30');
    await show(h(ClassNow), as);
    expect(text()).toContain('Next up · in 1 h 30 min');
  });

  it('says when the day is over', async () => {
    clock('15:00');
    await show(h(ClassNow), { as: 'parent' });
    expect(text()).toContain('All 2 classes are done for today.');
  });

  it('shows cancelled and substituted classes', async () => {
    db.seed({
      [c('timetableChanges/t1_x')]: { slotId: 't1', date: TODAY, type: 'CANCELLED', reason: 'ill' },
      [c('timetableChanges/t2_x')]: { slotId: 't2', date: TODAY, type: 'SUBSTITUTE', substituteFacultyId: 'f1', substituteFacultyName: 'Meera Rao' },
    });
    clock('09:55');
    await show(h(ClassNow), as);
    expect(text()).toContain('Cancelled');
    expect(text()).toContain('Substitute teacher');
  });

  it('says when nothing is running, and shows a teacher who covers them', async () => {
    db.seed({ [c('timetableChanges/t1_x')]: { slotId: 't1', date: TODAY, type: 'SUBSTITUTE', substituteFacultyId: 'f2', substituteFacultyName: 'Ravi Iyer' } });
    await show(h(ClassNow), { as: 'teacher' });
    expect(text()).toContain('Covered by Ravi Iyer');
    expect(text()).toContain('No classes are running today.');
  });

  it('adds a class a teacher covers for someone else', async () => {
    db.seed({ [c('timetableChanges/t2_x')]: { slotId: 't2', date: TODAY, type: 'SUBSTITUTE', substituteFacultyId: 'f1', substituteFacultyName: 'Meera Rao', dayOfWeek: 1, startTime: '11:00', endTime: '11:50', subjectName: 'Physics', room: 'R101' } });
    await show(h(ClassNow), { as: 'teacher' });
    expect(text()).toContain('Physics');
    expect(text()).toContain('Substitute');
  });

  it('stays hidden when the read fails', async () => {
    db.failOn({ path: /timetableSlots/, message: 'x' });
    await show(h(ClassNow), as);
    expect(text()).toBe('');
  });

  it('stays hidden when the timetable is switched off', async () => {
    feature('timetable');
    await show(h(ClassNow), as);
    expect(text()).toBe('');
  });

  it('stays hidden on a day without classes', async () => {
    vi.setSystemTime(new Date('2026-09-08T10:00:00Z'));
    db.failOn({ path: /timetableChanges/, message: 'x' });
    await show(h(ClassNow), as);
    expect(text()).toBe('');
  });

  it('pops a message as a class starts, once', async () => {
    clock('10:00');
    await show(h(ClassWatcher), as);
    expect(text()).toContain('Started: Algebra, room R101, until 10:50');
    expect(sessionStorage.getItem(`alert:${TODAY}_t1_started`)).toBe('1');
  });

  it('warns ahead and reports changes of the day', async () => {
    db.seed({ [c('timetableChanges/t2_x')]: { slotId: 't2', date: TODAY, type: 'CANCELLED', reason: 'ill' } });
    clock('09:55');
    await show(h(ClassWatcher), as);
    expect(text()).toContain('Upcoming: Algebra at 10:00, room R101');
    expect(text()).toContain('Cancelled today: Physics at 11:00 (ill)');
  });

  it('reports cover to a teacher and the end of a class', async () => {
    db.seed({ [c('timetableChanges/t2_x')]: { slotId: 't2', date: TODAY, type: 'SUBSTITUTE', substituteFacultyId: 'f1', substituteFacultyName: 'Meera Rao', dayOfWeek: 1, startTime: '11:00', endTime: '11:50', subjectName: 'Physics' } });
    clock('10:50');
    await show(h(ClassWatcher), { as: 'teacher' });
    expect(text()).toContain('Ended: Algebra');
    expect(text()).toContain('Physics at 11:00 is taken by Meera Rao today');
  });
});

describe('a student home page', () => {
  it('shows a notice for students behind five newer ones for staff', async () => {
    db.seed(Object.fromEntries([1, 2, 3, 4, 5].map((i) => [c(`announcements/x${i}`), { title: `Staff ${i}`, body: 'x', status: 'PUBLISHED', audienceRoles: ['FACULTY'], publishedAt: at('2026-09-06') }])));
    await show(h(Dashboard), { as: 'student' });
    expect(text()).toContain('Welcome to the new term');
    expect(text()).not.toContain('Staff 1');
  });

  it('names its subjects without reading every subject of the college', async () => {
    db.seed({ [c('subjects/sub9')]: { name: 'Not theirs', code: 'X9' } });
    attendance(marks('PRESENT', 2));
    await show(h(Dashboard), { as: 'student' });
    expect(text()).toContain('Algebra');
    expect(db.reads).toContain(c('subjects/sub1'));
    expect(db.reads).not.toContain(c('subjects/sub9'));
  });
});
