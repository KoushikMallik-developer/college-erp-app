// @vitest-environment jsdom
// Fees, leave requests and concerns, and homework assignments, for each role that uses them.
import { describe, expect, it, vi } from 'vitest';
import { IID, TODAY, act, all, button, buttons, click, db, dialog, field, fill, h, options, row, settle, setup, show, submit, text } from '../helpers/app.js';
import Fees from '../../src/features/fees/Fees.jsx';
import Requests from '../../src/features/requests/Requests.jsx';
import Assignments from '../../src/features/assignments/Assignments.jsx';

setup();
const c = (p) => `institutions/${IID}/${p}`;
const audits = () => db.under(c('auditLogs')).map((a) => a.action);
const at = (iso) => db.Timestamp.fromDate(new Date(`${iso}T09:00:00Z`));
// Past the browser's own checks, to reach the app's.
const forceSubmit = async () => { await act(async () => { dialog().querySelector('form').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true })); }); await settle(); };
const spyDownload = () => {
  URL.createObjectURL ??= () => 'blob:x';
  URL.revokeObjectURL ??= () => {};
  return vi.spyOn(window.HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
};

const fee = (type, amount, extra) => ({ studentId: 's1', studentName: 'Aarav Sharma', type, amount, title: `${type} ${amount}`, date: '2026-09-01', ...extra });

describe('fees', () => {
  const search = async (words) => {
    await fill('Student name or enrollment number', words);
    await click('Search');
  };

  it('records charges and payments that keep a running balance', async () => {
    await show(h(Fees));
    await search('nobody');
    expect(text()).toContain('No student found');
    await search('Aarav');
    await click(/^Aarav Sharma/);
    expect(text()).toContain('No fee entries yet.');
    await click('Add a charge');
    await fill('Charge for', 'Tuition');
    await fill('Amount', '1.234');
    await submit();
    expect(text()).toContain('at most two decimals');
    await fill('Amount', '1200.50');
    await submit();
    await click('Record a payment');
    await fill('Amount', '200');
    await submit();
    expect(db.under(c('fees')).map((f) => f.type).sort()).toEqual(['CHARGE', 'PAYMENT']);
    expect(audits()).toEqual(expect.arrayContaining(['FEE_CHARGED', 'FEE_PAYMENT_RECORDED']));
    expect(db.under(c('auditLogs')).find((a) => a.action === 'FEE_CHARGED').metadata).toEqual({ name: 'Aarav Sharma', enrollmentNumber: 'EN001', amount: 1200.5 });
    expect(text()).toContain('1,000.50');
    await click('Add a charge');
    await click('Cancel', dialog());
    await click('Change student');
    expect(buttons('Add a charge')).toHaveLength(0);
  });

  it('saving again after a failed save makes one entry, not two', async () => {
    await show(h(Fees));
    await search('Aarav');
    await click(/^Aarav Sharma/);
    await click('Record a payment');
    await fill('Amount', '200');
    db.failOn({ op: 'set', path: /\/fees\//, code: 'unavailable', message: 'offline', times: 1 });
    await submit();
    expect(text()).toContain('offline');
    await submit();
    expect(db.under(c('fees'))).toHaveLength(1);
  });

  it('lists who owes money and exports it', async () => {
    await show(h(Fees));
    await click('Who owes fees');
    expect(text()).toContain('Nobody owes anything.');
    db.seed({ [c('fees/x1')]: fee('CHARGE', 500), [c('fees/x2')]: fee('PAYMENT', 100) });
    await click('Who owes fees');
    expect(text()).toContain('400');
    expect(text()).toContain('EN001'); // two students can share a name
    const save = spyDownload();
    await click('Export CSV');
    expect(save).toHaveBeenCalled();
    await click('Close');
    expect(text()).not.toContain('Outstanding fees');
  });

  it('shows failed reads instead of crashing', async () => {
    await show(h(Fees));
    await search('Aarav');
    db.failOn({ op: 'list', path: /fees/, message: 'ledger blocked' });
    await click(/^Aarav Sharma/);
    expect(text()).toContain('ledger blocked');
  });

  it('shows a failed read of who owes fees', async () => {
    await show(h(Fees));
    db.failOn({ op: 'list', path: /fees/ });
    await click('Who owes fees');
    expect(text()).toContain('You are not allowed to do that');
  });

  it('lets a student read and print their own entries', async () => {
    db.seed({ [c('fees/x1')]: fee('PAYMENT', 900), [c('fees/x2')]: fee('CHARGE', 500), [c('fees/x3')]: { ...fee('CHARGE', 7), studentId: 's2' } });
    await show(h(Fees), { as: 'student' });
    expect(text()).toContain('Paid ahead');
    expect(text()).not.toContain('CHARGE 7');
    window.print = vi.fn();
    await click('Print');
    expect(window.print).toHaveBeenCalled();
  });

  it('shows a student a failed read', async () => {
    db.failOn({ op: 'list', path: /fees/, message: 'not allowed' });
    await show(h(Fees), { as: 'parent' });
    expect(text()).toContain('not allowed');
  });
});

const request = (extra) => ({ kind: 'LEAVE', studentId: 's1', studentName: 'Aarav Sharma', subject: 'Family visit', message: 'Going home for a few days', fromDate: '2026-09-10', toDate: '2026-09-12', status: 'PENDING', createdAt: at('2026-09-02'), ...extra });

describe('requests, filed by a student or teacher', () => {
  it('asks for leave with its checks, then cancels it', async () => {
    await show(h(Requests), { as: 'student' });
    expect(text()).toContain('Nothing yet.');
    await click('Ask for leave');
    await click('Cancel', dialog());
    await click('Ask for leave');
    await fill('Reason in a few words', 'Fever');
    await fill('First day', '2026-09-06');
    await fill('Last day', '2026-09-05');
    await fill('Anything else we should know?', 'I have a high fever today');
    expect(text()).toContain('already started or passed');
    await submit();
    expect(text()).toContain('cannot be before the first day');
    await fill('Last day', '2026-09-08');
    await fill('Anything else we should know?', '         x');
    await forceSubmit();
    expect(text()).toContain('at least 10 characters');
    await fill('Anything else we should know?', 'I have a high fever today');
    await submit();
    expect(db.under(c('requests'))[0]).toMatchObject({ studentName: 'Aarav Sharma', status: 'PENDING', fromDate: '2026-09-06' });
    await click('Ask for leave');
    await fill('Reason in a few words', 'Again');
    await fill('First day', '2026-09-07');
    await fill('Last day', '2026-09-07');
    await fill('Anything else we should know?', 'Still the same fever');
    await submit();
    expect(text()).toContain('already have a waiting or approved leave');
    await click('Cancel', dialog());
    await click('Cancel');
    await click('Cancel request', dialog());
    expect(db.under(c('requests'))[0].status).toBe('CANCELLED');
  });

  it('files a concern as a teacher', async () => {
    await show(h(Requests), { as: 'teacher' });
    await click('Share a concern');
    await fill('What is it about?', 'Projector');
    await fill('Tell us what happened', 'The projector is broken');
    await submit();
    expect(db.under(c('requests'))[0]).toMatchObject({ kind: 'GRIEVANCE', facultyName: 'Meera Rao' });
  });
});

describe('requests, answered by an admin', () => {
  const seed = () => db.seed({
    [c('requests/r1')]: request(),
    [c('requests/r2')]: request({ kind: 'GRIEVANCE', studentId: undefined, studentName: undefined, facultyId: 'f1', facultyName: 'Old name', fromDate: undefined, toDate: undefined, subject: 'Broken fan', createdAt: at('2026-09-03') }),
    [c('requests/r3')]: request({ status: 'APPROVED', response: 'ok', fromDate: '2026-09-20', toDate: '2026-09-20', subject: 'Wedding', createdAt: at('2026-09-01') }),
  });

  it('rejects only with a reason, resolves concerns, and exports', async () => {
    seed();
    await show(h(Requests));
    expect(text()).toContain('Meera Rao (faculty)');
    expect(text()).toContain('3 days');
    const save = spyDownload();
    await click('Export CSV');
    expect(save).toHaveBeenCalled();
    await click('Review');
    await click('Mark as resolved', dialog());
    expect(db.read(c('requests/r2')).status).toBe('RESOLVED');
    await click('Review');
    await click('Reject', dialog());
    expect(text()).toContain('Please give a reason.');
    await click('Close', dialog());
    await click('Review');
    await click('Approve', dialog());
    expect(db.read(c('requests/r1'))).toMatchObject({ status: 'APPROVED', decidedBy: 'admin' });
  });

  it('revokes an approved leave from the full list', async () => {
    seed();
    await show(h(Requests));
    await click('Everything');
    expect(text()).toContain('1 day');
    await click('View');
    await click('Revoke leave', dialog());
    expect(text()).toContain('Please give a reason.');
    await fill('Reason for revoking (the person sees this)', 'exams moved');
    await click('Revoke leave', dialog());
    expect(db.read(c('requests/r3')).status).toBe('REVOKED');
  });

  it('shows a failed read', async () => {
    db.failOn({ op: 'list', path: /requests/, message: 'inbox blocked' });
    await show(h(Requests));
    expect(text()).toContain('inbox blocked');
    expect(button('Export CSV').disabled).toBe(true);
  });
});

const task = (extra) => ({ assignmentId: 'a1', sectionId: 'sec1', semesterId: 'sem1', subjectName: 'Algebra', facultyId: 'f1', facultyName: 'Meera Rao', title: 'Sheet 1', details: 'Do all questions', dueDate: '2026-09-20', linkUrl: 'https://drive.example/q', createdAt: at('2026-09-01'), ...extra });

describe('assignments, set by a teacher or admin', () => {
  it('posts an assignment with its checks, then deletes it', async () => {
    await show(h(Assignments), { as: 'teacher' });
    expect(text()).toContain('No assignments yet.');
    await click('New assignment');
    await click('Cancel', dialog());
    await click('New assignment');
    expect(options('Class').join()).toContain('Algebra · Section A');
    expect(options('Class').join()).not.toContain('Physics');
    await fill('Title', ' Sheet 2 ');
    await fill('Due date', '2026-09-01');
    await forceSubmit();
    expect(text()).toContain('Choose the class.');
    await fill('Class', 'a1');
    await forceSubmit();
    expect(text()).toContain('cannot be in the past');
    await fill('Due date', TODAY);
    await fill('Attached material (optional)', 'http://plain.example');
    await forceSubmit();
    expect(text()).toContain('must start with https://');
    await fill('Attached material (optional)', '');
    await submit();
    expect(db.under(c('tasks'))[0]).toMatchObject({ title: 'Sheet 2', linkUrl: null, sectionId: 'sec1' });
    await click('Delete');
    await click('Delete', dialog());
    expect(db.under(c('tasks'))).toHaveLength(0);
  });

  it('shows who handed in and who did not', async () => {
    db.seed({
      [c('tasks/k1')]: task(),
      [c('tasks/k2')]: task({ title: 'Sheet 0', dueDate: '2026-09-02' }),
      [c('tasks/k3')]: task({ title: 'Last year', dueDate: '2026-02-02' }),
      [c('submissions/k1_s1')]: { taskId: 'k1', studentId: 's1', studentName: 'Old name', url: 'https://drive.example/a', note: '' },
    });
    await show(h(Assignments));
    expect(text()).toContain('Meera Rao');
    await click('Hand-ins');
    expect(dialog().textContent).toContain('1 handed in, 1 not yet');
    expect(dialog().textContent).toContain('Aarav Sharma');
    expect(dialog().textContent).toContain('Diya Patel');
    await click('Close', dialog());
    await click('Hand-ins', row('Last year'));
    expect(dialog().textContent).toContain('0 handed in. Due 2026-02-02.'); // nobody of this class was there then
    await click('Close', dialog());
    db.failOn({ op: 'list', path: /submissions/, message: 'hand-ins blocked' });
    await click('Hand-ins');
    expect(dialog().textContent).toContain('hand-ins blocked');
  });

  it('shows a failed read', async () => {
    db.failOn({ op: 'list', path: /tasks/, message: 'tasks blocked' });
    await show(h(Assignments));
    expect(text()).toContain('tasks blocked');
  });
});

describe('assignments, handed in by a student', () => {
  const as = { as: 'student' };

  it('hands in a link and replaces it', async () => {
    db.seed({ [c('tasks/k1')]: task(), [c('tasks/k2')]: task({ title: 'Old sheet', dueDate: '2026-09-02', linkUrl: null, details: '' }), [c('tasks/k3')]: task({ title: 'Last year', dueDate: '2026-02-02' }) });
    await show(h(Assignments), as);
    expect(text()).toContain('Overdue');
    expect(text()).not.toContain('Last year'); // due before they joined the section
    await click(all('tbody tr')[1].querySelector('button'));
    await fill('Link to your work', 'http://no.example');
    await forceSubmit();
    expect(text()).toContain('starts with https://');
    await fill('Link to your work', 'https://drive.example/me');
    await submit();
    expect(db.read(c('submissions/k1_s1'))).toMatchObject({ studentName: 'Aarav Sharma', url: 'https://drive.example/me' });
    expect(text()).toContain('Handed in');
    await click('View');
    expect(dialog().textContent).toContain('Saving again replaces it.');
    await click('Close', dialog());
    await click('Open');
    expect(field('Link to your work').disabled).toBe(true);
    await forceSubmit();
    expect(text()).toContain('The due date has passed.');
  });

  it('explains an empty list, no class, and a failed read', async () => {
    await show(h(Assignments), as);
    expect(text()).toContain('No assignments yet.');
  });

  it('says when not enrolled', async () => {
    db.seed({ [c('enrollments/s1_sem1')]: { studentId: 's1', status: 'COMPLETED' } });
    await show(h(Assignments), as);
    expect(text()).toContain('not enrolled in a class yet');
  });

  it('shows a failed read', async () => {
    db.failOn({ op: 'list', path: /enrollments/, message: 'blocked for you' });
    await show(h(Assignments), as);
    expect(text()).toContain('blocked for you');
  });
});
