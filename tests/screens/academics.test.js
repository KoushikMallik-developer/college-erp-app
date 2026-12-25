// @vitest-environment jsdom
// Courses, departments, semesters, sections, subjects and teaching assignments, including the semester review.
import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { IID, act, all, button, buttons, click, db, dialog, field, fileOf, fill, h, options, pickFile, row, rows, settle, setup, show, submit, text } from '../helpers/app.js';
import Academics from '../../src/features/academics/Academics.jsx';
import SemesterReview from '../../src/features/academics/SemesterReview.jsx';
import { LiveCtx } from '../../src/lib/liveContext.js';

setup();
const c = (p) => `institutions/${IID}/${p}`;
const audits = () => db.under(c('auditLogs')).map((a) => a.action);
const find = (name, where) => db.under(c(name)).find(where);
const open = async (tab) => {
  await show(h(Academics));
  if (tab && tab !== 'Courses') await click(all('[role=tab]').find((t) => t.textContent === tab));
};
const confirm = (label) => click(label, dialog());
const fillAll = async (values) => { for (const [k, v] of Object.entries(values)) await fill(k, v); };
const add = async (button_, values) => { await click(button_); await fillAll(values); await submit(); };
const cancel = () => click('Cancel', dialog());

describe('courses', () => {
  it('adds a course with departments and then proposes its semesters', async () => {
    await open();
    await add('Add course', { Name: 'BBA', Code: 'BBA', 'Duration (semesters)': '2', 'Departments (optional)': 'Management, MGT\nFinance, FIN' });
    const course = find('courses', (x) => x.code === 'BBA');
    expect(course).toMatchObject({ name: 'BBA', duration: 2, status: 'ACTIVE' });
    expect(db.under(c('departments')).filter((d) => d.courseId === course.id).map((d) => d.code).sort()).toEqual(['FIN', 'MGT']);
    expect(dialog().textContent).toContain('Semesters of BBA');
    expect(rows().length).toBeGreaterThanOrEqual(4);
    await fill('Include MGT Semester 2', false);
    await fill('Name of semester 1', 'First term');
    await fill('Status of MGT Semester 2', 'INACTIVE');
    await fill('Number of MGT Semester 2', '2');
    await submit();
    const made = db.under(c('semesters')).filter((s) => s.courseId === course.id);
    expect(made).toHaveLength(3);
    expect(made.map((s) => s.name)).toContain('First term');
    expect(audits()).toContain('SEMESTERS_UPDATED');
  });

  it('refuses bad input', async () => {
    await open();
    await click('Add course');
    await fillAll({ Name: 'X', Code: 'bsc', 'Duration (semesters)': '2' });
    await submit();
    expect(text()).toContain('already has the code bsc');
    await fill('Code', 'XX');
    field('Duration (semesters)').removeAttribute('min');
    await fill('Duration (semesters)', '0');
    await submit();
    expect(text()).toContain('cannot be less than 1');
    field('Duration (semesters)').removeAttribute('max');
    await fill('Duration (semesters)', '30');
    await submit();
    expect(text()).toContain('cannot be more than 20');
    await fill('Duration (semesters)', '2');
    await fill('Departments (optional)', 'No code here');
    await submit();
    expect(text()).toContain('Write each department as Name, CODE');
    await cancel();
  });

  it('will not delete or deactivate a course in use', async () => {
    await open();
    await click('Delete', row('B.Sc.'));
    await confirm('Delete');
    expect(text()).toContain('This course is used by departments, subjects, semesters');
    expect(text()).toContain('Make it inactive instead.');
    await click('Deactivate', row('B.Sc.'));
    await confirm('Deactivate');
    expect(text()).toContain('has a running class, so it cannot be made inactive');
    await click('Edit', row('B.Sc.'));
    await fill('Status', 'INACTIVE');
    await submit();
    expect(dialog().textContent).toContain('running class');
  });

  it('deactivates, shows inactive ones, reactivates and deletes an unused course', async () => {
    db.seed({ [c('courses/c9')]: { name: 'MCA', code: 'MCA', duration: 4, status: 'ACTIVE' } });
    await open();
    await click('Deactivate', row('MCA'));
    await confirm('Deactivate');
    expect(db.read(c('courses/c9')).status).toBe('INACTIVE');
    expect(rows().join()).not.toContain('MCA');
    await click(document.querySelector('[role=switch]'));
    expect(rows().join()).toContain('MCA');
    await click('Activate', row('MCA'));
    expect(db.read(c('courses/c9')).status).toBe('ACTIVE');
    await click('Delete', row('MCA'));
    await confirm('Delete');
    expect(db.read(c('courses/c9'))).toBeUndefined();
    expect(audits()).toEqual(expect.arrayContaining(['COURSE_DEACTIVATED', 'COURSE_REACTIVATED', 'COURSE_DELETED']));
  });

  it('searches the list', async () => {
    await open();
    await fill('Search this list', 'nothing like it');
    expect(text()).toContain('Nothing matches your search or filters.');
  });

  it('opens the semester review on request and retires extra semesters', async () => {
    db.seed({ [c('courses/c1')]: { name: 'B.Sc.', code: 'BSC', duration: 1, status: 'ACTIVE' }, [c('teachingAssignments/a1')]: { active: false }, [c('teachingAssignments/a2')]: { active: false } });
    await open();
    await click('Semesters', row('B.Sc.'));
    expect(dialog().textContent).toContain('Retire');
    await submit();
    expect(db.read(c('semesters/sem2'))).toMatchObject({ name: 'Semester 2_old', status: 'INACTIVE' });
    // Raising the duration again brings the old one back.
    await click('Edit', row('B.Sc.'));
    await fill('Duration (semesters)', '2');
    await submit();
    expect(dialog().textContent).toContain('Bring back');
    await submit();
    expect(db.read(c('semesters/sem2'))).toMatchObject({ name: 'Semester 2', status: 'ACTIVE' });
  });

  it('stops an approval that no longer fits', async () => {
    db.seed({ [c('courses/c1')]: { name: 'B.Sc.', code: 'BSC', duration: 1, status: 'ACTIVE' } });
    db.seed({ [c('teachingAssignments/a5')]: { semesterId: 'sem2', active: true } });
    await open();
    await click('Semesters', row('B.Sc.'));
    await submit();
    expect(dialog().textContent).toContain('Semester 2 has a running class');
    expect(db.read(c('semesters/sem2')).status).toBe('ACTIVE');
  });

  it('checks names, numbers, clashes and changes made meanwhile', async () => {
    db.seed({ [c('courses/c1')]: { name: 'B.Sc.', code: 'BSC', duration: 4, status: 'ACTIVE' } });
    await open();
    await click('Semesters', row('B.Sc.'));
    const boxes = () => all('input[type=checkbox]', dialog());
    for (const box of boxes()) await click(box);
    await submit();
    expect(text()).toContain('Tick at least one change');
    for (const box of boxes()) await click(box);
    await fill('Name of semester 3', '  ');
    await submit();
    expect(text()).toContain('Every semester needs a name.');
    await fill('Name of semester 3', 'Third');
    const number = field('Number of MAT Semester 4');
    await fill(number, '3');
    await submit();
    expect(text()).toContain('already semester 3');
    number.removeAttribute('min');
    await fill(number, '0');
    await submit();
    expect(text()).toContain('the number must be from 1 to 4');
    db.seed({ [c('semesters/x3')]: { name: 'Sneaked in', courseId: 'c1', departmentId: 'd1', number: 3, status: 'ACTIVE' } });
    await fill(number, '4');
    await submit();
    expect(text()).toContain('The semesters changed while you were reviewing.');
    await cancel();
  });

  it('says when there is nothing to propose, and when it cannot read', async () => {
    db.seed({ [c('courses/c1')]: { name: 'B.Sc.', code: 'BSC', duration: 2, status: 'ACTIVE' } });
    await open();
    await click('Semesters', row('B.Sc.'));
    expect(dialog().textContent).toContain('Nothing to propose.');
    await click('Close', dialog());
    db.failOn({ op: 'get', path: /courses\/c1$/, message: 'cannot read course' });
    await click('Semesters', row('B.Sc.'));
    expect(dialog().textContent).toContain('cannot read course');
  });
});

describe('departments', () => {
  it('adds one to a course; the code may repeat in another course only', async () => {
    db.seed({ [c('courses/c2')]: { name: 'MCA', code: 'MCA', status: 'ACTIVE' } });
    await open('Departments');
    await add('Add department', { Course: 'B.Sc.', Name: 'Maths again', Code: 'mat' });
    expect(text()).toContain('already has the code mat');
    await fill('Course', 'MCA');
    await submit();
    expect(find('departments', (x) => x.name === 'Maths again')).toMatchObject({ courseId: 'c2', code: 'mat' });
  });

  it('cannot move a used department to another course, and cannot be deleted', async () => {
    db.seed({ [c('courses/c2')]: { name: 'MCA', code: 'MCA', status: 'ACTIVE' } });
    await open('Departments');
    await click('Edit', row('Mathematics'));
    await fill('Course', 'MCA');
    await submit();
    expect(text()).toContain('cannot move to another course');
    await cancel();
    await click('Delete', row('Mathematics'));
    await confirm('Delete');
    expect(text()).toContain('This department is used by semesters, subjects, faculty');
  });

  it('tells apart an inactive one that is still used', async () => {
    db.seed({ [c('departments/d9')]: { name: 'Old', code: 'OLD', courseId: 'c1', status: 'INACTIVE' }, [c('faculty/f9')]: { departmentId: 'd9' } });
    await open('Departments');
    await click(document.querySelector('[role=switch]'));
    await click('Delete', row('Old'));
    await confirm('Delete');
    expect(text()).toContain('It is already inactive and hidden from new records.');
  });

  it('says when the list cannot be read', async () => {
    db.failOn({ op: 'list', path: /departments$/, message: 'no departments' });
    await open('Departments');
    expect(text()).toContain('no departments');
  });
});

describe('semesters', () => {
  it('refuses a duplicate number and one past the course length', async () => {
    await open('Semesters');
    await add('Add semester', { Name: 'Dup', Course: 'B.Sc.', Department: 'Mathematics', 'Semester number': '1' });
    expect(text()).toContain('Semester 1 is already semester 1 of this department.');
    await fill('Semester number', '9');
    await submit();
    expect(text()).toContain('B.Sc. has only 6 semesters.');
    await fill('Semester number', '3');
    await submit();
    expect(find('semesters', (x) => x.name === 'Dup')).toMatchObject({ number: 3, courseId: 'c1' });
  });

  it('locks the place of a used semester, and passes a move down to its sections', async () => {
    await open('Semesters');
    await click('Edit', row('Semester 1'));
    await fill('Semester number', '4');
    await submit();
    expect(text()).toContain('cannot be moved');
    await cancel();
    await click('Edit', row('Semester 2'));
    await fill('Semester number', '5');
    await submit();
    expect(db.read(c('semesters/sem2')).number).toBe(5);
    expect(db.read(c('sections/sec3')).departmentId).toBe('d1');
  });

  it('clears the department when the course changes, and filters by both', async () => {
    db.seed({ [c('courses/c2')]: { name: 'MCA', code: 'MCA', status: 'ACTIVE' } });
    await open('Semesters');
    await fill('Filter by course', 'MCA');
    expect(rows()[0] ?? text()).toContain('Nothing matches');
    await fill('Filter by course', '');
    await fill('Filter by department', 'd1');
    expect(rows()).toHaveLength(2);
    await click('Add semester');
    await fill('Course', 'B.Sc.');
    await fill('Department', 'Mathematics');
    await fill('Course', 'MCA');
    expect(field('Department').value).toBe('');
  });
});

describe('sections', () => {
  it('creates several at once with the next free letters', async () => {
    await open('Sections');
    await add('Add section', { Course: 'B.Sc.', Department: 'Mathematics', Semester: 'Semester 1', 'Number of sections': '2' });
    expect(db.under(c('sections')).filter((s) => s.semesterId === 'sem1').map((s) => s.name).sort()).toEqual(['Section A', 'Section B', 'Section C', 'Section D']);
    expect(db.read(c('semesters/sem1')).sectionsAdded).toBe(1);
    await click('Add section');
    await cancel();
  });

  it('reports more sections than there are letters', async () => {
    await open('Sections');
    await click('Add section');
    await fillAll({ Course: 'B.Sc.', Department: 'Mathematics', Semester: 'Semester 1' });
    field('Number of sections').removeAttribute('max');
    await fill('Number of sections', '40');
    await submit();
    expect(text()).toContain('Choose from 1 to 24 sections.');
  });

  it('edits the room, locks a used section and deletes an empty one', async () => {
    await open('Sections');
    await click('Edit', row('Section C'));
    await fill('Default room', 'R303');
    await submit();
    expect(db.read(c('sections/sec3')).room).toBe('R303');
    await click('Edit', row('Section A'));
    await fill('Semester', 'sem2');
    await submit();
    expect(text()).toContain('cannot be moved');
    await cancel();
    await click('Delete', row('Section C'));
    await confirm('Delete');
    expect(db.read(c('sections/sec3'))).toBeUndefined();
    await click('Delete', row('Section A'));
    await confirm('Delete');
    expect(text()).toContain('This section is used by enrollments, teaching assignments, timetable');
    expect(text()).toContain('Ended teaching assignments count too');
  });
});

describe('subjects', () => {
  const NEW = { Name: 'Geometry', Code: 'MA102', Course: 'B.Sc.', Department: 'Mathematics', 'Semester number': '1', 'Default max marks': '100', 'Default pass marks': '40' };

  it('adds one after checking marks and semester', async () => {
    await open('Subjects');
    await add('Add subject', { ...NEW, 'Default pass marks': '120' });
    expect(text()).toContain('Pass marks cannot be more than the maximum marks.');
    await fill('Default pass marks', '40');
    await fill('Semester number', '9');
    await submit();
    expect(text()).toContain('B.Sc. has only 6 semesters.');
    await fill('Semester number', '1');
    await submit();
    expect(find('subjects', (s) => s.code === 'MA102')).toMatchObject({ maxMarks: 100, passMarks: 40 });
  });

  it('refuses the same name and code twice in one department and semester', async () => {
    await open('Subjects');
    await add('Add subject', { ...NEW, Name: 'algebra', Code: 'ma101' });
    expect(text()).toContain('This subject already exists in this department and semester.');
    await fill('Semester number', '2');
    await submit();
    expect(db.under(c('subjects')).filter((s) => s.code.toLowerCase() === 'ma101')).toHaveLength(2);
  });

  it('cannot move a subject that is taught to another semester', async () => {
    await open('Subjects');
    await click('Edit', row('Algebra'));
    await fill('Semester number', '2');
    await submit();
    expect(text()).toContain('cannot move to another course, department or semester');
    expect(db.read(c('subjects/sub1')).semesterNumber).toBe(1);
  });

  it('renames a subject on its classes and timetable', async () => {
    await open('Subjects');
    await click('Edit', row('Algebra'));
    await fill('Name', 'Linear Algebra');
    await submit();
    expect(db.read(c('teachingAssignments/a1')).subjectName).toBe('Linear Algebra');
    expect(db.read(c('timetableSlots/t1')).subjectName).toBe('Linear Algebra');
  });

  it('imports from CSV, skipping bad and repeated rows', async () => {
    await open('Subjects');
    await click('Import CSV');
    await pickFile(dialog().querySelector('input[type=file]'), fileOf('courseCode,departmentCode,semester,name,code,maxMarks,passMarks\nBSC,MAT,1,Stats,MA110,100,40\nBSC,MAT,1,Stats,MA110,100,40\nNOPE,MAT,1,X,X1,100,40', 's.csv'));
    await click('Import', dialog());
    await settle(20);
    expect(text()).toContain('1 imported, 2 not imported.');
    expect(text()).toContain('This subject already exists.');
    await click('Close', dialog());
    expect(row('Stats')).toBeTruthy();
  });

  it('says when the import cannot read what exists', async () => {
    await open('Subjects');
    db.failOn({ op: 'list', path: /subjects$/, message: 'cannot read subjects' });
    await click('Import CSV');
    expect(dialog().textContent).toContain('cannot read subjects');
    await click('Close', dialog());
  });
});

describe('teaching assignments', () => {
  const assign = async (values) => { await click('Assign a teacher'); await fillAll(values); await submit(); };

  it('assigns a teacher, one per subject and section', async () => {
    await open('Teaching assignments');
    await assign({ Teacher: 'f2', Section: 'sec1', Subject: 'sub1' });
    expect(text()).toContain('Meera Rao already teaches this subject in this section.');
    await fill('Section', 'sec2');
    await fill('Subject', 'sub1');
    await submit();
    expect(find('teachingAssignments', (a) => a.sectionId === 'sec2')).toMatchObject({ facultyId: 'f2', subjectName: 'Algebra', active: true, semesterId: 'sem1' });
    expect(audits()).toContain('ASSIGNMENT_CREATED');
  });

  it('replaces a teacher and moves the timetable to them', async () => {
    await open('Teaching assignments');
    await click('Replace teacher', row('Algebra'));
    await fill('Teacher', 'f1');
    await submit();
    expect(text()).toContain('Choose a different teacher.');
    await fill('Teacher', 'f2');
    await submit();
    expect(db.read(c('teachingAssignments/a1')).active).toBe(false);
    const next = find('teachingAssignments', (a) => a.active && a.subjectId === 'sub1');
    expect(db.read(c('timetableSlots/t1'))).toMatchObject({ facultyId: 'f2', assignmentId: next.id });
    expect(db.read(c('timetableLocks/faculty_f2_1_1')).slotId).toBe('t1');
    expect(audits()).toContain('ASSIGNMENT_REPLACED');
  });

  it('explains a clash in the new teacher timetable, and other errors', async () => {
    await open('Teaching assignments');
    db.failOn({ path: /timetableLocks/, times: 1 });
    await click('Replace teacher', row('Algebra'));
    await fill('Teacher', 'f2');
    await submit();
    expect(text()).toContain('already booked in one of this class timetable periods');
    db.failOn({ op: 'set', path: /teachingAssignments/, code: 'unavailable', message: 'offline', times: 1 });
    await submit();
    expect(text()).toContain('offline');
  });

  it('refuses to replace an assignment that has already ended', async () => {
    await open('Teaching assignments');
    await click('Replace teacher', row('Algebra'));
    db.seed({ [c('teachingAssignments/a1')]: { facultyId: 'f1', sectionId: 'sec1', semesterId: 'sem1', subjectId: 'sub1', active: false } });
    await fill('Teacher', 'f2');
    await submit();
    expect(text()).toContain('already ended or replaced');
  });

  it('ends an assignment, removing its periods, then deletes it', async () => {
    await open('Teaching assignments');
    await click('End', row('Physics'));
    await confirm('End assignment');
    expect(db.read(c('teachingAssignments/a2')).active).toBe(false);
    expect(db.read(c('timetableSlots/t2'))).toBeUndefined();
    expect(text()).not.toContain('Replaced / ended');
    await click(document.querySelector('[role=switch]')); // ended assignments are read only on request
    await click('Delete', row('Physics'));
    await confirm('Delete');
    expect(db.read(c('teachingAssignments/a2'))).toBeUndefined();
    expect(audits()).toEqual(expect.arrayContaining(['ASSIGNMENT_DEACTIVATED', 'ASSIGNMENT_DELETED']));
  });

  it('keeps an ended assignment that has records', async () => {
    db.seed({ [c('teachingAssignments/a1')]: { facultyId: 'f1', facultyName: 'Meera Rao', subjectId: 'sub1', sectionId: 'sec1', semesterId: 'sem1', active: false, createdAt: db.Timestamp.now(), endedAt: db.Timestamp.now() } });
    await open('Teaching assignments');
    await click(document.querySelector('[role=switch]')); // ended assignments are read only on request
    await click('Delete', row('Algebra'));
    await confirm('Delete');
    expect(text()).toContain('This assignment has attendance, so it cannot be deleted.');
  });

  it('marks a class whose teacher is inactive, filters and searches', async () => {
    db.seed({ [c('faculty/f2')]: { name: 'Ravi Iyer', status: 'INACTIVE' } });
    await open('Teaching assignments');
    expect(row('Physics').textContent).toContain('Needs a teacher');
    await click('End', row('Physics'));
    expect(dialog().textContent).toContain('is closed');
    await cancel();
    await fill('Filter by section', 'sec2');
    expect(text()).toContain('Nothing matches your search or filters.');
    await fill('Filter by section', '');
    await fill('Filter by semester', 'sem1');
    await fill('Search this list', 'ravi');
    expect(rows()).toHaveLength(1);
    await click('Assign a teacher');
    await cancel();
  });

  it('says when assignments cannot be read', async () => {
    db.failOn({ op: 'list', path: /teachingAssignments$/, message: 'no assignments' });
    await open('Teaching assignments');
    expect(text()).toContain('no assignments');
  });
});

describe('making semesters with students inactive', () => {
  it('keeps unticked rows and typed names when the college changes underneath', async () => {
    db.seed({ [c('courses/bba')]: { name: 'BBA', code: 'BBA', duration: 2, status: 'ACTIVE' }, [c('departments/fin')]: { name: 'Finance', code: 'FIN', courseId: 'bba', status: 'ACTIVE' } });
    let change;
    const Changing = () => {
      const [version, setVersion] = React.useState(0);
      change = () => setVersion((v) => v + 1);
      return h(LiveCtx.Provider, { value: version }, h(SemesterReview, { courseId: 'bba', onClose: () => {} }));
    };
    await show(h(Changing));
    await fill('Include FIN Semester 2', false);
    await fill('Name of semester 1', 'First term');
    await act(async () => change());
    await settle();
    expect(field('Include FIN Semester 2').checked).toBe(false);
    expect(field('Name of semester 1').value).toBe('First term');
  });

  const enrolled = () => db.seed({ [c('enrollments/late')]: { studentId: 's9', semesterId: 'sem2', sectionId: 'x', status: 'ACTIVE' } });
  const semester2 = () => db.read(c('semesters/sem2'));

  it('warns in the review before it retires them', async () => {
    db.seed({ [c('courses/two')]: { name: 'Two', code: 'TWO', duration: 1, status: 'ACTIVE' }, [c('semesters/sem2')]: { name: 'Second', courseId: 'two', number: 2, status: 'ACTIVE' } });
    enrolled();
    await show(h(SemesterReview, { courseId: 'two', onClose: () => {} }));
    await submit();
    expect(text()).toContain('Students are still enrolled (Second: 1)');
    expect(semester2().status).toBe('ACTIVE');
    await submit();
    expect(semester2().status).toBe('INACTIVE');
  });

  it('says how many are enrolled when deactivating from the list', async () => {
    enrolled();
    await open('Semesters');
    await click('Deactivate', row('Semester 2'));
    expect(dialog().textContent).toContain('Students still enrolled there: 1.');
    await confirm('Deactivate');
    expect(semester2().status).toBe('INACTIVE');
  });

  it('asks again when the edit form makes it inactive', async () => {
    enrolled();
    await open('Semesters');
    await click('Edit', row('Semester 2'));
    await fill('Status', 'INACTIVE');
    await submit();
    expect(dialog().textContent).toContain('Press Save again to make it inactive.');
    expect(semester2().status).toBe('ACTIVE');
    await submit();
    expect(semester2().status).toBe('INACTIVE');
  });
});

