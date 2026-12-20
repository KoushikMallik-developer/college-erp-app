// @vitest-environment jsdom
// Every dialog in the app closes on Escape without saving anything.
import { describe, expect, it } from 'vitest';
import { IID, act, all, click, db, dialog, fill, h, row, setup, settle, show, text } from '../helpers/app.js';
import Academics from '../../src/features/academics/Academics.jsx';
import Timetable from '../../src/features/academics/Timetable.jsx';
import Announcements from '../../src/features/announcements/Announcements.jsx';
import Assignments from '../../src/features/assignments/Assignments.jsx';
import Calendar from '../../src/features/calendar/Calendar.jsx';
import Exams from '../../src/features/exams/Exams.jsx';
import Faculty from '../../src/features/faculty/Faculty.jsx';
import FacultyDetail from '../../src/features/faculty/FacultyDetail.jsx';
import Fees from '../../src/features/fees/Fees.jsx';
import Library from '../../src/features/library/Library.jsx';
import Colleges from '../../src/features/platform/Colleges.jsx';
import PlatformAdmins from '../../src/features/platform/PlatformAdmins.jsx';
import Requests from '../../src/features/requests/Requests.jsx';
import Students from '../../src/features/students/Students.jsx';
import StudentDetail from '../../src/features/students/StudentDetail.jsx';
import Profile from '../../src/features/users/Profile.jsx';
import Settings from '../../src/features/users/Settings.jsx';
import Users from '../../src/features/users/Users.jsx';
import Bell from '../../src/components/Bell.jsx';
import { ClassWatcher } from '../../src/features/dashboard/ClassNow.jsx';

setup();
const c = (p) => `institutions/${IID}/${p}`;
const escape = async () => { await act(async () => { window.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape' })); }); await settle(); };
const student = { path: '/students/s1', route: '/students/:id' };
const teacher = { path: '/faculty/f1', route: '/faculty/:id' };
const timetable = async () => { await fill('Section', 'sec1'); };
const tab = (name) => async () => { await click(name); };
const book = () => db.seed({ [c('books/b1')]: { libraryId: 'lib1', title: 'Calculus', copies: 1, available: 1, status: 'ACTIVE' } });

// [what, screen, clicks that open the dialog, { as, path, route, seed, before }]
const DIALOGS = [
  ['add course', Academics, ['Add course']],
  ['import subjects', Academics, ['Import CSV'], { before: tab('Subjects') }],
  ['add sections', Academics, ['Add section'], { before: tab('Sections') }],
  ['semester review', Academics, ['Semesters'], { within: 'B.Sc.' }],
  ['assign a teacher', Academics, ['Assign a teacher'], { before: tab('Teaching assignments') }],
  ['timetable slot', Timetable, ['Algebra'], { before: timetable }],
  ['delete slot', Timetable, ['Algebra', 'Delete slot'], { before: timetable }],
  ['one-day change', Timetable, ['Algebra', 'Change for one day'], { before: timetable }],
  ['generate timetable', Timetable, ['Generate automatically'], { before: timetable }],
  ['announcement', Announcements, ['New announcement']],
  ['new assignment', Assignments, ['New assignment'], { as: 'teacher' }],
  ['hand in', Assignments, ['Open'], { as: 'student', seed: () => db.seed({ [c('tasks/k1')]: { sectionId: 'sec1', title: 'Sheet', dueDate: '2026-09-20' } }) }],
  ['event form', Calendar, ['Add event']],
  ['a crowded day', Calendar, ['+1 more'], { seed: () => db.seed(Object.fromEntries(['a', 'b', 'c'].map((id) => [c(`calendarEvents/${id}`), { title: id, type: 'EVENT', startDate: '2026-09-10', endDate: '2026-09-10' }]))) }],
  ['create exam', Exams, ['Create exam']],
  ['unpublish', Exams, ['Manage', 'Unpublish to correct marks'], { seed: () => db.seed({ [c('exams/e1')]: { name: 'Mid', courseId: 'c1', semesterId: 'sem1', startDate: '2026-10-01', status: 'PUBLISHED' } }) }],
  ['add faculty', Faculty, ['Add faculty']],
  ['import faculty', Faculty, ['Import CSV']],
  ['edit faculty', FacultyDetail, ['Edit details'], teacher],
  ['fee entry', Fees, [/^Aarav Sharma/, 'Add a charge'], { before: async () => { await fill('Student name or enrollment number', 'Aarav'); await click('Search'); } }],
  ['create library', Library, ['New library']],
  ['replace librarian', Library, ['Replace librarian']],
  ['add book', Library, ['Add book'], { as: 'librarian' }],
  ['add copies', Library, ['Add copies'], { as: 'librarian', seed: book }],
  ['issue a book', Library, ['Loans', 'Issue a book'], { as: 'librarian' }],
  ['create college', Colleges, ['Create college'], { as: 'platform' }],
  ['delete college', Colleges, ['Delete'], { as: 'platform' }],
  ['college features', Colleges, ['Features'], { as: 'platform' }],
  ['platform password', PlatformAdmins, ['Change my password'], { as: 'platform' }],
  ['platform admin', PlatformAdmins, ['Add platform admin'], { as: 'platform' }],
  ['new request', Requests, ['Ask for leave'], { as: 'student' }],
  ['review request', Requests, ['Review'], { seed: () => db.seed({ [c('requests/r1')]: { kind: 'GRIEVANCE', studentName: 'A', subject: 's', message: 'm', status: 'PENDING', createdAt: db.Timestamp.now() } }) }],
  ['add student', Students, ['Add student']],
  ['promote a class', Students, ['Promote a class']],
  ['edit student', StudentDetail, ['Edit details'], student],
  ['enroll', StudentDetail, ['Enroll / change section'], { ...student, before: tab('Enrollments') }],
  ['student login', StudentDetail, ['Create a login'], { path: '/students/s2', route: '/students/:id' }],
  ['my password', Profile, ['Change password']],
  ['college settings', Settings, ['Edit settings']],
  ['college admin', Users, ['Add College Admin']],
];

describe('Escape closes the dialog', () => {
  it.each(DIALOGS)('%s', async (name, Screen, clicks, opts = {}) => {
    opts.seed?.();
    await show(h(Screen), opts);
    await opts.before?.();
    for (const label of clicks) await click(label, opts.within ? row(opts.within) : undefined);
    expect(dialog()).not.toBeNull();
    const writes = db.log.length;
    // A confirmation can sit on top of another dialog; one Escape per open dialog.
    for (let i = 0; i < clicks.length && dialog(); i++) await escape();
    expect(dialog()).toBeNull();
    expect(db.log.length).toBe(writes);
  });
});

describe('other ways to dismiss', () => {
  it('closes a dialog by pressing the backdrop, not the box', async () => {
    await show(h(Users));
    await click('Add College Admin');
    const press = async (el) => { await act(async () => { el.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true })); }); };
    await press(dialog());
    expect(dialog()).not.toBeNull();
    await press(dialog().parentElement);
    expect(dialog()).toBeNull();
  });

  it('closes the notifications list', async () => {
    await show(h(Bell));
    await click(all('button')[0]);
    await escape();
    expect(dialog()).toBeNull();
  });

  it('lets a pop-up message be dismissed', async () => {
    await show(h(ClassWatcher), { as: 'student' });
    expect(text()).toContain('Started: Algebra');
    await click(document.querySelector('[aria-label=Dismiss]'));
    expect(text()).not.toContain('Started: Algebra');
  });

  it('shows more rows per page', async () => {
    db.seed(Object.fromEntries(Array.from({ length: 20 }, (_, i) => [c(`courses/x${i}`), { name: `Course ${i}`, code: `C${i}`, duration: 2, status: 'ACTIVE' }])));
    await show(h(Academics));
    expect(all('tbody tr')).toHaveLength(15);
    const size = all('select').find((s) => [...s.options].some((o) => o.value === '30' || o.value === '50'));
    await fill(size, size.options[1].value);
    expect(all('tbody tr').length).toBeGreaterThan(15);
    expect(text()).toContain('Course 19');
  });

  it('shows a student the files their college uploaded, with no way to remove them', async () => {
    db.seed({ [c('students/s1/documents/d1')]: { name: 'marksheet.pdf', type: 'application/pdf', size: 10, createdAt: db.Timestamp.now() } });
    await show(h(Profile), { as: 'student' });
    expect(text()).toContain('marksheet.pdf');
    expect(text()).not.toContain('Remove');
  });
});
