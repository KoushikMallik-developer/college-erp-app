// @vitest-environment jsdom
// Exams: creating, papers, publishing and unpublishing, marks entry, a student's results and hall ticket.
import { describe, expect, it, vi } from 'vitest';
import { IID, TODAY, button, buttons, click, db, dialog, field, fill, h, options, setup, show, submit, text } from '../helpers/app.js';
import Exams from '../../src/features/exams/Exams.jsx';

setup();
const c = (p) => `institutions/${IID}/${p}`;
const audits = () => db.under(c('auditLogs')).map((a) => a.action);
const exam = (extra) => ({ name: 'Mid-term', type: 'Mid', courseId: 'c1', semesterId: 'sem1', startDate: '2026-10-01', endDate: '2026-10-05', status: 'DRAFT', ...extra });
const paper = (extra) => ({ examId: 'e1', subjectId: 'sub1', subjectName: 'Algebra', maxMarks: 100, passMarks: 40, date: '2026-10-01', startTime: '10:00', endTime: '11:00', room: 'Hall', ...extra });
const mark = (studentId, marks, extra) => ({ examId: 'e1', examSubjectId: 'e1_sub1', studentId, marks, absent: false, enteredBy: 'teacher', sectionId: 'sec1', assignmentId: 'a1', ...extra });
const seedExam = (more = {}) => db.seed({ [c('exams/e1')]: exam(), [c('examSubjects/e1_sub1')]: paper(), ...more });
const manage = async () => { await show(h(Exams)); await click('Manage'); };
const confirmWith = async (label) => click(label, dialog());

describe('exams, by an admin', () => {
  it('creates and edits an exam', async () => {
    await show(h(Exams));
    expect(text()).toContain('No exams yet.');
    await click('Create exam');
    await click('Cancel', dialog());
    await click('Create exam');
    await fill('Name', ' Final ');
    await fill('Type', 'Final');
    await fill('Semester', 'sem1');
    await fill('Start date', '2026-11-01');
    await fill('End date', '2026-11-09');
    await submit();
    const [made] = db.under(c('exams'));
    expect(made).toMatchObject({ name: 'Final', semesterId: 'sem1', courseId: 'c1', status: 'DRAFT' });
    await click('Manage');
    await click('Edit exam');
    await fill('Name', 'Finals');
    await submit();
    expect(db.under(c('exams'))[0].name).toBe('Finals');
    await click('Edit exam');
    await click('Cancel', dialog());
    await click('Close');
    expect(buttons('Edit exam')).toHaveLength(0);
  });

  it('adds a paper, removes it with its marks, then deletes the exam', async () => {
    db.seed({ [c('exams/e1')]: exam() });
    await manage();
    expect(text()).toContain('No papers yet.');
    await click('Add paper');
    await click('Cancel', dialog());
    await click('Add paper');
    await fill('Subject', 'sub1');
    await submit();
    expect(db.read(c('examSubjects/e1_sub1'))).toMatchObject({ maxMarks: 100, passMarks: 40, date: null, room: null });
    expect(button('Delete exam').disabled).toBe(true);
    db.seed({ [c('studentMarks/e1_sub1_s1')]: mark('s1', 50) });
    await click('Remove paper and its marks');
    expect(dialog().textContent).toContain('the 1 marks already entered');
    await confirmWith('Remove paper');
    expect(db.read(c('examSubjects/e1_sub1'))).toBeUndefined();
    expect(db.read(c('studentMarks/e1_sub1_s1'))).toBeUndefined();
    expect(audits()).toContain('PAPER_REMOVED');
    await click('Delete exam');
    await confirmWith('Delete');
    expect(db.read(c('exams/e1'))).toBeUndefined();
  });

  it('lists what is missing before it allows publishing', async () => {
    const students = {};
    for (let i = 3; i <= 14; i++) students[c(`enrollments/s${i}_sem1`)] = { studentId: `s${i}`, studentName: `Student ${i}`, semesterId: 'sem1', sectionId: 'sec1', status: 'ACTIVE' };
    seedExam(students);
    await manage();
    expect(text()).toContain('0 of 14 marks entered');
    expect(button('Publish results').disabled).toBe(true);
    await click('Check for missing marks');
    expect(text()).toContain('14 marks are missing');
    expect(text()).toContain('and 4 more');
  });

  it('removes a record entered for the wrong section', async () => {
    seedExam({ [c('studentMarks/e1_sub1_s1')]: mark('s1', 50, { sectionId: 'sec2' }), [c('studentMarks/e1_sub1_s2')]: mark('s2', 60) });
    await manage();
    await click('Check for missing marks');
    expect(text()).toContain('entered for a different section');
    await click('Remove record');
    await confirmWith('Remove record');
    expect(db.read(c('studentMarks/e1_sub1_s1'))).toBeUndefined();
    expect(audits()).toContain('MARKS_RECORD_REMOVED');
  });

  it('refuses a paper whose pass marks are above its maximum', async () => {
    db.seed({ [c('exams/e1')]: exam() });
    await manage();
    await click('Add paper');
    await fill('Subject', 'sub1');
    await fill('Max marks', '50');
    await fill('Pass marks', '60');
    await submit();
    expect(dialog().textContent).toContain('pass marks from 0 up to the max marks');
    expect(db.read(c('examSubjects/e1_sub1'))).toBeUndefined();
  });

  it('lets an admin remove marks left by a replaced teacher', async () => {
    seedExam({
      [c('examSubjects/e1_sub1')]: paper(),
      [c('teachingAssignments/a1')]: { subjectId: 'sub1', sectionId: 'sec1', semesterId: 'sem1', facultyId: 'f1', active: false },
      [c('teachingAssignments/a9')]: { subjectId: 'sub1', sectionId: 'sec1', semesterId: 'sem1', facultyId: 'f2', active: true },
      [c('studentMarks/e1_sub1_s1')]: mark('s1', 50),
      [c('studentMarks/e1_sub1_s2')]: mark('s2', 60, { assignmentId: 'a9' }),
    });
    await manage();
    await click('Check for missing marks');
    expect(text()).toContain('1 marks were entered before the teacher of the class changed');
    expect(button('Publish results').disabled).toBe(false);
    await click('Remove record');
    await confirmWith('Remove record');
    expect(db.read(c('studentMarks/e1_sub1_s1'))).toBeUndefined();
  });

  it('drops the old result of a student who is no longer in the class when publishing again', async () => {
    seedExam({
      [c('studentMarks/e1_sub1_s1')]: mark('s1', 80), [c('studentMarks/e1_sub1_s2')]: mark('s2', 70),
      [c('results/e1_gone')]: { examId: 'e1', studentId: 'gone', total: 10 },
    });
    await manage();
    await click('Publish results');
    await confirmWith('Publish');
    expect(db.read(c('results/e1_gone'))).toBeUndefined();
    expect(db.read(c('results/e1_s1'))).toMatchObject({ total: 80 });
  });

  it('publishes results, exports them, and unpublishes with a reason', async () => {
    seedExam({ [c('studentMarks/e1_sub1_s1')]: mark('s1', 80), [c('studentMarks/e1_sub1_s2')]: mark('s2', 0, { absent: true }) });
    await manage();
    await click('Publish results');
    await confirmWith('Publish');
    expect(db.read(c('results/e1_s1'))).toMatchObject({ total: 80, passed: true });
    expect(db.read(c('results/e1_s2'))).toMatchObject({ total: 0, passed: false });
    expect(db.read(c('exams/e1')).status).toBe('PUBLISHED');
    const save = vi.spyOn(window.HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    URL.createObjectURL ??= () => 'blob:x';
    URL.revokeObjectURL ??= () => {};
    await click('Export results CSV');
    expect(save).toHaveBeenCalled();
    save.mockRestore();
    await click('Unpublish to correct marks');
    await click('Cancel', dialog());
    await click('Unpublish to correct marks');
    await fill('Why are the marks being corrected?', 'wrong total');
    await click('Unpublish', dialog());
    expect(db.read(c('exams/e1')).status).toBe('DRAFT');
    expect(audits()).toEqual(expect.arrayContaining(['RESULTS_PUBLISHED', 'RESULTS_UNPUBLISHED']));
  });

  it('checks the marks again at the moment of publishing', async () => {
    seedExam({ [c('studentMarks/e1_sub1_s1')]: mark('s1', 80), [c('studentMarks/e1_sub1_s2')]: mark('s2', 70) });
    await manage();
    await click('Publish results');
    db.seed({ [c('studentMarks/e1_sub1_s2')]: mark('s2', 70, { sectionId: 'sec2' }) });
    await confirmWith('Publish');
    expect(text()).toContain('1 are in the wrong section');
    expect(db.read(c('exams/e1')).status).toBe('DRAFT');
  });

  it('shows a failed read', async () => {
    db.failOn({ op: 'list', path: /exams$/, message: 'no exams for you' });
    await show(h(Exams));
    expect(text()).toContain('no exams for you');
  });

  it('shows a failed summary read', async () => {
    seedExam();
    db.failOn({ op: 'list', path: /examSubjects/, message: 'summary failed' });
    await manage();
    expect(text()).toContain('summary failed');
  });
});

describe('marks entry, by a teacher', () => {
  const open = async () => { await show(h(Exams), { as: 'teacher' }); await fill('Exam (open for marks)', 'e1'); };

  it('offers only the teacher own papers and saves marks', async () => {
    seedExam({ [c('examSubjects/e1_sub2')]: paper({ subjectId: 'sub2', subjectName: 'Physics' }) });
    await open();
    expect(options('Paper').join()).not.toContain('Physics');
    await fill('Paper', 'e1_sub1|a1');
    await click('Save marks');
    expect(text()).toContain('Nothing changed.');
    await fill('Marks for Aarav Sharma', '101');
    await click('Save marks');
    expect(text()).toContain('enter marks from 0 to 100');
    await fill('Marks for Aarav Sharma', '75');
    await fill('Diya Patel absent', true);
    await click('Save marks');
    expect(db.read(c('studentMarks/e1_sub1_s1'))).toMatchObject({ marks: 75, enteredBy: 'teacher', assignmentId: 'a1' });
    expect(db.read(c('studentMarks/e1_sub1_s2'))).toMatchObject({ marks: 0, absent: true });
    expect(field('Marks for Diya Patel').disabled).toBe(true);
    await fill('Marks for Aarav Sharma', '76');
    await click('Save marks');
    expect(db.read(c('studentMarks/e1_sub1_s1')).marks).toBe(76);
    db.failOn({ op: 'update', path: /studentMarks/ });
    await fill('Marks for Aarav Sharma', '77');
    await click('Save marks');
    expect(text()).toContain('an admin can remove those under Exams');
  });

  it('offers every section the teacher takes for the subject', async () => {
    seedExam({
      [c('teachingAssignments/a9')]: { facultyId: 'f1', subjectId: 'sub1', sectionId: 'sec2', semesterId: 'sem1', active: true },
      [c('enrollments/s3_sem1')]: { studentId: 's3', studentName: 'Kabir Das', enrollmentNumber: 'EN003', semesterId: 'sem1', sectionId: 'sec2', status: 'ACTIVE' },
    });
    await open();
    expect(options('Paper').join()).toContain('Section A');
    expect(options('Paper').join()).toContain('Section B');
    await fill('Paper', 'e1_sub1|a9');
    await fill('Marks for Kabir Das', '66');
    await click('Save marks');
    expect(db.read(c('studentMarks/e1_sub1_s3'))).toMatchObject({ marks: 66, sectionId: 'sec2', assignmentId: 'a9' });
  });

  it('says when there is no paper for their classes', async () => {
    db.seed({ [c('exams/e1')]: exam() });
    await open();
    expect(text()).toContain('no paper for a class you teach');
  });

  it('shows failed reads instead of crashing', async () => {
    db.failOn({ op: 'list', path: /exams$/, message: 'cannot read exams' });
    await show(h(Exams), { as: 'teacher' });
    expect(text()).toContain('cannot read exams');
  });

  it('shows a failed roster read', async () => {
    seedExam();
    await open();
    db.failOn({ op: 'list', path: /enrollments/, message: 'no roster' });
    await fill('Paper', 'e1_sub1|a1');
    expect(text()).toContain('no roster');
  });
});

describe('a student', () => {
  const result = { examId: 'p1', studentId: 's1', total: 80, maxTotal: 100, percentage: 80, passed: true, subjects: [{ name: 'Algebra', marks: 80, maxMarks: 100, passMarks: 40, absent: false }, { name: 'Physics', marks: 0, maxMarks: 100, passMarks: 40, absent: true }] };

  it('sees upcoming papers and prints the hall ticket', async () => {
    seedExam({ [c('examSubjects/e1_sub2')]: paper({ subjectName: 'Physics', date: '2026-10-01', startTime: null, endTime: null, room: null }), [c('examSubjects/e1_old')]: paper({ subjectName: 'History', date: '2026-01-01' }) });
    await show(h(Exams), { as: 'student' });
    expect(text()).toContain('Upcoming exams');
    expect(text()).toContain('10:00–11:00');
    expect(text()).not.toContain('History');
    expect(text()).toContain('Enrollment EN001');
    const print = vi.fn(() => expect(document.body.dataset.print).toBe('ticket'));
    window.print = print;
    await click('Print hall ticket');
    expect(print).toHaveBeenCalled();
    expect(document.body.dataset.print).toBeUndefined();
  });

  it('sees published results with SGPA and CGPA, also as a parent', async () => {
    db.seed({
      [c('exams/p1')]: exam({ name: 'Finals', status: 'PUBLISHED' }), [c('results/p1_s1')]: result,
      [c('exams/p2')]: exam({ name: 'Unit test', status: 'PUBLISHED' }), [c('results/p2_s1')]: { ...result, examId: 'p2', passed: false },
      [c('exams/p3')]: exam({ name: 'Not mine', status: 'PUBLISHED' }),
    });
    await show(h(Exams), { as: 'parent' });
    expect(text()).toContain('across 2 exams');
    expect(text()).toContain('Absent');
    expect(text()).toContain('FAIL');
    expect(text()).not.toContain('Not mine');
    window.print = vi.fn();
    await click('Print / save as PDF');
    expect(window.print).toHaveBeenCalled();
  });

  it('is told when nothing is published, and when a read fails', async () => {
    await show(h(Exams), { as: 'student' });
    expect(text()).toContain('No results have been published yet.');
  });

  it('shows failed reads', async () => {
    db.failOn({ op: 'list', path: /enrollments|exams$/, message: 'blocked' });
    await show(h(Exams), { as: 'student' });
    expect(text()).toContain('blocked');
  });
});
