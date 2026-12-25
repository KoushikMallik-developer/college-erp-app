// @vitest-environment jsdom
// Users and the audit log, college settings and backup, profile, announcements, class materials and files.
import { describe, expect, it, vi } from 'vitest';
import { IID, TODAY, act, all, auth, button, buttons, click, db, dialog, field, fileOf, fill, h, options, pickFile, row, rows, settle, setup, show, submit, text } from '../helpers/app.js';
import Users from '../../src/features/users/Users.jsx';
import Settings from '../../src/features/users/Settings.jsx';
import Profile from '../../src/features/users/Profile.jsx';
import Announcements from '../../src/features/announcements/Announcements.jsx';
import Materials from '../../src/features/materials/Materials.jsx';

setup();
const c = (p) => `institutions/${IID}/${p}`;
const audits = () => db.under(c('auditLogs')).map((a) => a.action);
const downloads = () => {
  const names = [];
  vi.spyOn(window.HTMLAnchorElement.prototype, 'click').mockImplementation(function () { names.push(this.download); });
  URL.createObjectURL = vi.fn(() => 'blob:x');
  URL.revokeObjectURL = vi.fn();
  return names;
};

describe('users and audit', () => {
  it('adds a college admin, emails them, and blocks and unblocks them', async () => {
    await show(h(Users));
    await click('Add College Admin');
    await fill('Full name', 'Nina New');
    await fill('Email', 'Nina@demo.test');
    await submit();
    expect(db.read('users/new1')).toMatchObject({ role: 'COLLEGE_ADMIN', email: 'nina@demo.test', active: true, institutionId: IID });
    expect(auth.sendPasswordResetEmail).toHaveBeenCalledWith(expect.anything(), 'nina@demo.test');
    expect(rows().join()).toContain('Nina New');
    await click('Block', row('Nina New'));
    await click('Block', dialog());
    expect(db.read('users/new1').active).toBe(false);
    await click('Unblock', row('Nina New'));
    expect(db.read('users/new1').active).toBe(true);
    expect(audits()).toEqual(expect.arrayContaining(['USER_CREATED', 'USER_DEACTIVATED', 'USER_REACTIVATED']));
    await click(all('[role=tab]')[1]);
    expect(row('blocked a user').textContent).toContain('User: Nina New');
  });

  it('shows why a login could not be made, and can be closed', async () => {
    auth.accounts.set('taken@demo.test', { uid: 'x' });
    await show(h(Users));
    await click('Add College Admin');
    await fill('Full name', 'Dup');
    await fill('Email', 'taken@demo.test');
    await submit();
    expect(text()).toContain('That email already has an account.');
    await click('Cancel', dialog());
    expect(dialog()).toBeNull();
    await click('Add College Admin');
    await click('Cancel', dialog());
  });

  it('lets a college admin manage librarians only, and nobody themselves', async () => {
    await show(h(Users), { as: 'office' });
    expect(buttons('Add College Admin')).toHaveLength(0);
    expect(buttons('Block', row('Lata Library'))).toHaveLength(1);
    expect(buttons('Block', row('Om Office'))).toHaveLength(0);
  });

  it('shows the audit log with names instead of ids', async () => {
    db.seed({ [c('auditLogs/l2')]: { actorUid: 'gone', action: 'FACULTY_DELETED', entityType: 'faculty', entityId: 'f2', metadata: { name: 'Ravi Iyer', count: 2, note: '' }, timestamp: db.Timestamp.now() },
      [c('auditLogs/l3')]: { actorUid: 'office', action: 'ASSIGNMENT_CREATED', entityType: 'teachingAssignments', entityId: 'a1', metadata: { facultyId: 'f1' }, timestamp: db.Timestamp.now() } });
    await show(h(Users));
    await click(all('[role=tab]')[1]);
    expect(row('Priya Principal').textContent).toContain('published results');
    expect(row('Someone else').textContent).toMatch(/Faculty: Ravi Iyer.*count: 2/);
    expect(row('Om Office').textContent).toContain('Teaching assignment: Meera Rao');
    await click(all('th button').find((b) => b.textContent.startsWith('When')));
  });

  it('reaches audit entries older than the newest 100', async () => {
    const entry = (n) => ({ actorUid: 'admin', action: 'STUDENT_CREATED', entityType: 'students', entityId: 'x', metadata: { name: `N${n}` }, timestamp: db.Timestamp.fromMillis(Date.now() - n) });
    db.seed(Object.fromEntries(Array.from({ length: 100 }, (_, n) => [c(`auditLogs/n${n}`), entry(n)])));
    await show(h(Users));
    await click(all('[role=tab]')[1]);
    await fill('Filter rows', 'published results'); // the seeded entry, older than all of these
    expect(text()).toContain('Nothing matches');
    await click('Next');
    expect(rows()).toHaveLength(1);
    expect(rows()[0]).toContain('published results');
  });

  it('says when a list cannot be read', async () => {
    db.failOn({ op: 'list', path: /auditLogs|^users$/, code: 'unavailable', message: 'offline' });
    await show(h(Users));
    expect(text()).toContain('offline');
    await click(all('[role=tab]')[1]);
    expect(text()).toContain('offline');
  });
});

describe('college settings', () => {
  it('saves new details with an audit entry, after checking time zone and grade points', async () => {
    await show(h(Settings));
    expect(text()).toContain('(default)');
    await click('Edit settings');
    await fill('College name', '  New Name ');
    await fill('Time zone', 'Mars/Base');
    await submit();
    expect(text()).toContain('not a valid time zone');
    await fill('Time zone', 'Asia/Kolkata');
    await fill('Grade points', 'top marks');
    await submit();
    expect(text()).toContain('Grade points look like');
    await fill('Grade points', '80:9, 40:5');
    await fill('Address', 'Main road');
    await fill('Contact', '99');
    await submit();
    expect(db.read(`institutions/${IID}`)).toMatchObject({ name: 'New Name', timezone: 'Asia/Kolkata', academicSettings: { gradeScale: '80:9, 40:5' } });
    expect(audits()).toContain('SETTINGS_UPDATED');
    expect(text()).toContain('80:9, 40:5');
    await click('Edit settings');
    await click('Cancel', dialog());
    await click('Edit settings');
    await click(document.querySelector('[role=dialog]').parentElement); // a click on the backdrop keeps nothing
  });

  it('downloads one file or the whole backup', async () => {
    const names = downloads();
    await show(h(Settings));
    await click('Students');
    expect(names).toEqual([`students-${TODAY}.csv`]);
    expect(text()).toContain('Downloaded Students.');
    await click('Download everything');
    await settle(20);
    expect(names.length).toBeGreaterThan(20);
    expect(text()).toContain(`Downloaded ${names.length - 1} files.`);
  });

  it('asks before a download that would use much of the shared daily reads', async () => {
    const names = downloads();
    db.seed(Object.fromEntries(Array.from({ length: 10001 }, (_, i) => [c(`studentMarks/big${i}`), { marks: 1 }])));
    await show(h(Settings));
    const before = db.reads.length;
    await click('Download everything');
    expect(dialog().textContent).toContain('one at a time');
    await click('Cancel');
    await click('Marks');
    expect(dialog().textContent).toMatch(/This reads 10.?0\d\d records/);
    expect(dialog().textContent).not.toContain('one at a time');
    expect(db.reads.length).toBe(before);
    expect(names).toEqual([]);
    await click('Download anyway');
    expect(names).toEqual([`studentMarks-${TODAY}.csv`]);
  });

  it('hides what belongs to switched-off features and reports a failed download', async () => {
    db.seed({ [`institutions/${IID}`]: { name: 'Demo College', status: 'ACTIVE', timezone: 'UTC', off: ['exams', 'fees'] } });
    db.failOn({ op: 'list', path: /students$/ });
    await show(h(Settings));
    expect(text()).not.toContain('Grade points');
    expect(buttons('Fees')).toHaveLength(0);
    await click('Students');
    expect(text()).toContain('You are not allowed to do that');
  });
});

describe('profile', () => {
  const change = async (current, next, again) => {
    await fill('Current password', current);
    await fill('New password', next);
    await fill('New password again', again);
    await act(async () => { dialog().querySelector('form').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true })); });
    await settle();
  };

  it('changes the password after checking the current one', async () => {
    await show(h(Profile), { as: 'teacher' });
    expect(text()).toContain('My documents');
    await click('Change password');
    await change('old', 'short', 'short');
    expect(text()).toContain('at least 8 characters');
    await change('old', 'longenough1', 'different1');
    expect(text()).toContain('not the same');
    await change('old', 'longenough1', 'longenough1');
    expect(auth.reauthenticateWithCredential).toHaveBeenCalled();
    expect(auth.updatePassword).toHaveBeenCalledWith(expect.anything(), 'longenough1');
    expect(text()).toContain('Your password was changed.');
    await click('Close', dialog());
    expect(dialog()).toBeNull();
  });

  it('emails a reset link, and students can only download their documents', async () => {
    await show(h(Profile), { as: 'student' });
    await click('Email me a password reset link');
    expect(auth.sendPasswordResetEmail).toHaveBeenCalledWith(expect.anything(), 's1@demo.test');
    expect(text()).toContain('Your college uploads these.');
    expect(buttons('Upload file')).toHaveLength(0);
  });

  it('shows a parent no documents', async () => {
    await show(h(Profile), { as: 'parent' });
    expect(text()).not.toContain('My documents');
  });
});

describe('files', () => {
  const open = async () => show(h(Profile), { as: 'teacher' });
  const pdf = () => fileOf('%PDF-1.4 hello', 'cert.pdf', 'application/pdf');
  const upload = async (file, title = '') => {
    await click('Upload file');
    if (title) await fill('Title', title);
    await pickFile(dialog().querySelector('input[type=file]'), file);
    await act(async () => { dialog().querySelector('form').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true })); });
    await settle(10);
  };

  it('uploads into the next free slot, downloads with an extension, and removes', async () => {
    const names = downloads();
    await open();
    await upload(pdf(), 'My certificate');
    expect(db.read(c('faculty/f1/documents/f01'))).toMatchObject({ name: 'My certificate', status: 'READY', uploadedBy: 'teacher' });
    expect(db.read(c('faculty/f1/documents/f01/content/data')).bytes.toUint8Array().length).toBeGreaterThan(5);
    await upload(pdf());
    expect(db.read(c('faculty/f1/documents/f02')).name).toBe('cert.pdf');
    await click('Download', row('My certificate'));
    expect(names).toContain('My certificate.pdf');
    await click('Remove', row('My certificate'));
    await click('Remove', dialog());
    expect(db.read(c('faculty/f1/documents/f01'))).toBeUndefined();
    expect(db.read(c('faculty/f1/documents/f01/content/data'))).toBeUndefined();
  });

  it('refuses the wrong type, too big a file and a full folder', async () => {
    await open();
    await upload(fileOf('x', 'a.txt', 'text/plain'));
    expect(text()).toContain('Only PDF, JPEG or PNG');
    await click('Cancel', dialog());
    await upload(fileOf('x'.repeat(930000), 'big.pdf', 'application/pdf'));
    expect(text()).toContain('too large');
    await click('Cancel', dialog());
  });

  it('stops at a full folder', async () => {
    db.seed(Object.fromEntries([1, 2, 3, 4, 5].map((n) => [c(`faculty/f1/documents/f0${n}`), { name: `d${n}`, size: 10, status: 'READY', contentType: 'application/pdf', createdAt: db.Timestamp.now() }])));
    await open();
    await upload(pdf());
    expect(text()).toContain('This folder is full.');
  });

  it('shrinks a large photo before saving it', async () => {
    window.createImageBitmap = globalThis.createImageBitmap = async () => ({ width: 4000, height: 2000 });
    const sizes = [];
    vi.spyOn(window.HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: (...a) => sizes.push(a.slice(3)) });
    window.HTMLCanvasElement.prototype.toBlob = function (done, type) { const blob = new window.Blob(['small'], { type }); blob.arrayBuffer = async () => new TextEncoder().encode('small').buffer; done(blob); };
    await open();
    await upload(fileOf('j'.repeat(700000), 'photo.jpg', 'image/jpeg'));
    expect(sizes).toEqual([[1600, 800]]);
    expect(db.read(c('faculty/f1/documents/f01'))).toMatchObject({ contentType: 'image/jpeg', size: 5 });
  });

  it('explains a file with no content, and marks an unfinished upload', async () => {
    db.seed({ [c('faculty/f1/documents/f01')]: { name: 'ghost.pdf', size: 2048, status: 'READY', contentType: 'application/pdf', createdAt: db.Timestamp.now() },
      [c('faculty/f1/documents/f02')]: { name: 'half.pdf', size: 1, status: 'PENDING', contentType: 'application/pdf', createdAt: db.Timestamp.now() },
      [c('faculty/f1/documents/f03')]: { name: 'gone', size: 1, status: 'DELETED', contentType: 'image/png', createdAt: db.Timestamp.now() } });
    await open();
    expect(row('half.pdf').textContent).toContain('PENDING');
    await click('Download', row('ghost.pdf'));
    expect(text()).toContain('This file has no content.');
    await click('Remove', row('gone'));
    await click('Remove', dialog());
    expect(db.read(c('faculty/f1/documents/f03'))).toBeUndefined();
  });
});

describe('announcements', () => {
  it('publishes, edits, archives, republishes and deletes, each with an audit entry', async () => {
    await show(h(Announcements));
    await click('New announcement');
    await fill('Title', 'Holiday');
    await fill('Message', '   ');
    await submit();
    expect(text()).toContain('not only spaces');
    await fill('Message', 'Friday is off.');
    const faculty = all('input[type=checkbox]', dialog())[1];
    await click(faculty);
    await click(faculty);
    await click(faculty);
    await submit();
    const made = db.under(c('announcements')).find((a) => a.title === 'Holiday');
    expect(made).toMatchObject({ body: 'Friday is off.', status: 'PUBLISHED', audienceRoles: ['FACULTY'], createdBy: 'admin' });
    const card = () => all('.card').find((x) => x.textContent.includes('Holiday'));
    expect(card().textContent).toContain('For: Faculty');
    await click('Edit', card());
    await fill('Message', 'Monday is off.');
    await submit();
    expect(db.read(c(`announcements/${made.id}`)).body).toBe('Monday is off.');
    await click('Archive', card());
    await click('Archive', dialog());
    expect(db.read(c(`announcements/${made.id}`)).status).toBe('ARCHIVED');
    await click('Publish again', card());
    expect(db.read(c(`announcements/${made.id}`)).status).toBe('PUBLISHED');
    await click('Delete', card());
    await click('Delete', dialog());
    expect(db.read(c(`announcements/${made.id}`))).toBeUndefined();
    expect(audits()).toEqual(expect.arrayContaining(['ANNOUNCEMENT_PUBLISHED', 'ANNOUNCEMENT_UPDATED', 'ANNOUNCEMENT_ARCHIVED', 'ANNOUNCEMENT_DELETED']));
    await click('New announcement');
    await click('Cancel', dialog());
  });

  it('lets an admin reach announcements older than the newest 50', async () => {
    db.seed(Object.fromEntries(Array.from({ length: 52 }, (_, i) => [c(`announcements/o${i}`), { title: `Notice-${i}.`, body: 'x', status: 'PUBLISHED', audienceRoles: [], publishedAt: db.Timestamp.fromMillis(1e12 + i * 1000) }])));
    await show(h(Announcements));
    expect(text()).not.toContain('Notice-0.');
    await click('Show older');
    expect(text()).toContain('Notice-0.');
    expect(buttons('Show older')).toHaveLength(0);
  });

  it('shows an admin the read error', async () => {
    db.failOn({ op: 'list', path: /announcements/, message: 'no access' });
    await show(h(Announcements));
    expect(text()).toContain('no access');
    expect(text()).not.toContain('No announcements yet.');
  });

  it('shows each role only what is meant for it', async () => {
    db.seed({ [c('announcements/n2')]: { title: 'Staff meeting', body: 'x', status: 'PUBLISHED', audienceRoles: ['FACULTY'], publishedAt: db.Timestamp.now() },
      [c('announcements/n3')]: { title: 'Exam forms', body: 'y', status: 'PUBLISHED', audienceRoles: ['STUDENT'], publishedAt: db.Timestamp.now() } });
    await show(h(Announcements), { as: 'parent' });
    expect(text()).toContain('Exam forms');
    expect(text()).not.toContain('Staff meeting');
  });

  it('says when there are none, or they cannot be read', async () => {
    db.reset();
    db.seed({ 'users/admin': { institutionId: IID, role: 'SUPER_ADMIN', displayName: 'A', active: true }, 'users/teacher': { institutionId: IID, role: 'FACULTY', displayName: 'T', active: true }, [`institutions/${IID}`]: {} });
    await show(h(Announcements));
    expect(text()).toContain('No announcements yet.');
  });

  it('says there is nothing for a teacher, and shows a read error', async () => {
    db.seed({ [c('announcements/n1')]: { title: 'S', status: 'PUBLISHED', audienceRoles: ['STUDENT'], publishedAt: db.Timestamp.now() } });
    await show(h(Announcements), { as: 'teacher' });
    expect(text()).toContain('No announcements.');
  });

  it('shows the read error to a teacher', async () => {
    db.failOn({ op: 'list', path: /announcements/, message: 'no access' });
    await show(h(Announcements), { as: 'teacher' });
    expect(text()).toContain('no access');
  });
});

describe('class materials', () => {
  it('lets a teacher upload to their own running class only', async () => {
    db.seed({ [c('teachingAssignments/a9')]: { facultyId: 'f1', facultyName: 'Meera Rao', subjectName: 'Old', sectionId: 'sec2', semesterId: 'sem1', active: false } });
    await show(h(Materials), { as: 'teacher' });
    expect(options('Class').filter((o) => o.includes('Old'))).toHaveLength(0);
    await fill('Class', 'a1');
    expect(buttons('Upload file')).toHaveLength(1);
  });

  it('lets an admin ask for ended classes and upload to them', async () => {
    db.seed({ [c('teachingAssignments/a9')]: { facultyId: 'f1', facultyName: 'Meera Rao', subjectName: 'Old', sectionId: 'sec2', semesterId: 'sem1', active: false } });
    await show(h(Materials));
    expect(db.reads.some((p) => p.endsWith('/a9'))).toBe(false);
    await click(document.querySelector('[role=switch]'));
    await fill('Class', 'a9');
    expect(options('Class').join()).toContain('(ended)');
    expect(buttons('Upload file')).toHaveLength(1);
  });

  it('shows a student the materials of their section, read only', async () => {
    db.seed({ [c('teachingAssignments/a1/documents/m01')]: { name: 'Notes', size: 100, status: 'READY', contentType: 'application/pdf', uploadedBy: 'teacher', createdAt: db.Timestamp.now() } });
    await show(h(Materials), { as: 'student' });
    await fill('Class', 'a1');
    expect(row('Notes')).toBeTruthy();
    expect(buttons('Upload file')).toHaveLength(0);
    expect(buttons('Remove')).toHaveLength(0);
  });

  it('says when there are no classes or they cannot be read', async () => {
    db.seed({ 'users/student': { institutionId: IID, role: 'STUDENT', studentId: 'none', displayName: 'N', active: true } });
    await show(h(Materials), { as: 'student' });
    expect(text()).toContain('No classes found.');
  });

  it('shows a read error', async () => {
    db.failOn({ op: 'list', path: /teachingAssignments/, message: 'no classes for you' });
    await show(h(Materials));
    expect(text()).toContain('no classes for you');
  });
});
