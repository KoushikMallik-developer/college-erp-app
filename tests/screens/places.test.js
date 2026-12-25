// @vitest-environment jsdom
// The library, the college calendar, and the platform admin's pages (colleges and admins).
import { describe, expect, it, vi } from 'vitest';
import { IID, act, afterTyping, all, auth, buttons, click, db, dialog, fill, h, row, setup, show, settle, submit, text } from '../helpers/app.js';
import { demoCollege } from '../helpers/college.js';
import Library from '../../src/features/library/Library.jsx';
import Calendar, { UpcomingEvents } from '../../src/features/calendar/Calendar.jsx';
import Colleges from '../../src/features/platform/Colleges.jsx';
import PlatformAdmins from '../../src/features/platform/PlatformAdmins.jsx';

setup();
const c = (p) => `institutions/${IID}/${p}`;
const audits = () => db.under(c('auditLogs')).map((a) => a.action);
const platformAudits = () => db.under('platformAuditLogs').map((a) => a.action);
const at = (iso) => db.Timestamp.fromDate(new Date(`${iso}T09:00:00Z`));
const confirmWith = (label) => click(label, dialog());
const spyDownload = () => {
  URL.createObjectURL ??= () => 'blob:x';
  URL.revokeObjectURL ??= () => {};
  return vi.spyOn(window.HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
};

/* ---------------- library ---------------- */

const book = (title, extra) => ({ libraryId: 'lib1', title, author: 'Someone', isbn: '0001', category: 'Maths', copies: 1, available: 1, status: 'ACTIVE', ...extra });
const loan = (extra) => ({ libraryId: 'lib1', copyId: 'C1', bookId: 'b1', bookTitle: 'Old title', studentId: 's1', studentName: 'Old name', issuedAt: at('2026-08-01'), dueDate: '2026-09-01', status: 'ACTIVE', ...extra });
const stock = () => db.seed({ [c('books/b1')]: book('Calculus'), [c('books/b2')]: book('Zoology', { status: 'ARCHIVED' }), [c('bookCopies/C1')]: { libraryId: 'lib1', bookId: 'b1', status: 'AVAILABLE' } });

describe('library, set up by an admin', () => {
  it('creates the first library with its librarian', async () => {
    db.reset();
    const seed = demoCollege();
    delete seed[c('libraries/lib1')];
    db.seed(seed);
    await show(h(Library));
    await click('Not now', dialog());
    expect(text()).toContain('does not have a library yet');
    await click('Create the library');
    await fill('Library name', 'Main');
    await fill("Librarian's email", ' Books@Demo.test ');
    await submit();
    expect(db.under(c('libraries'))[0]).toMatchObject({ name: 'Main', librarianEmail: 'books@demo.test', librarianUid: 'new1' });
    expect(db.read('users/new1')).toMatchObject({ role: 'LIBRARIAN' });
    expect(auth.sendPasswordResetEmail).toHaveBeenCalled();
    expect(audits()).toContain('LIBRARY_CREATED');
  });

  it('turns a library off and on, replaces the librarian and adds another library', async () => {
    db.seed({ [c('libraries/lib2')]: { name: 'Annexe', librarianEmail: 'x@demo.test', librarianUid: 'x', status: 'ACTIVE' } });
    await show(h(Library));
    await fill('Library', 'lib1');
    await click('Turn off');
    await confirmWith('Turn off');
    expect(db.read(c('libraries/lib1')).status).toBe('OFF');
    expect(text()).toContain('This library is turned off.');
    await click('Turn on');
    expect(db.read(c('libraries/lib1')).status).toBe('ACTIVE');
    await click('Replace librarian');
    await fill("New librarian's email", 'librarian@demo.test');
    await submit();
    expect(text()).toContain('already the librarian');
    await fill("New librarian's email", 'new@demo.test');
    await submit();
    expect(db.read(c('libraries/lib1')).librarianEmail).toBe('new@demo.test');
    expect(db.read('users/librarian').active).toBe(false);
    await click('Replace librarian');
    await click('Cancel', dialog());
    await click('New library');
    await click('Not now', dialog());
  });

  it('shows a failed read', async () => {
    db.failOn({ op: 'list', path: /libraries/, message: 'library blocked' });
    await show(h(Library));
    expect(text()).toContain('library blocked');
  });

  it('tells a student when there is none', async () => {
    db.seed({ [c('libraries/lib1')]: { name: 'Demo library', status: 'OFF' } });
    await show(h(Library), { as: 'student' });
    expect(text()).toContain('not set up for your college yet');
  });
});

describe('library, run by the librarian', () => {
  const as = { as: 'librarian' };

  it('adds, edits, archives and restores books, and adds copies', async () => {
    stock();
    await show(h(Library), as);
    await fill('Search by title (start of the title)', 'nothing like it');
    await afterTyping();
    expect(text()).toContain('No book matches.');
    await fill('Search by title (start of the title)', 'cal'); // lower case still finds "Calculus"
    await afterTyping();
    expect(text()).toContain('Calculus');
    await fill('Search by title (start of the title)', '');
    await afterTyping();
    await click('Add book');
    await fill('Title', 'algebra basics'); // saved with a capital, or the search could never find it
    await submit();
    expect(db.under(c('books')).find((b) => b.title === 'Algebra basics')).toMatchObject({ copies: 0, libraryId: 'lib1' });
    await click('Edit', row('Calculus'));
    await fill('Author', 'Newton');
    await submit();
    expect(db.read(c('books/b1')).author).toBe('Newton');
    await click('Add book');
    await click('Cancel', dialog());
    await click('Archive', row('Calculus'));
    await confirmWith('Archive');
    expect(db.read(c('books/b1')).status).toBe('ARCHIVED');
    await click('Restore', row('Calculus'));
    expect(db.read(c('books/b1')).status).toBe('ACTIVE');

    await click('Add copies', row('Calculus'));
    await fill('Accession codes, one per line', '   ');
    await submit();
    expect(text()).toContain('at least one accession code');
    await fill('Accession codes, one per line', Array.from({ length: 51 }, (_, i) => `n${i}`).join('\n'));
    await submit();
    expect(text()).toContain('at most 50');
    await fill('Accession codes, one per line', 'a/1');
    await submit();
    expect(text()).toContain('not a valid code');
    await fill('Accession codes, one per line', 'n1\nN1\nn2');
    db.failOn({ path: /bookCopies/, times: 1 });
    await submit();
    expect(text()).toContain('may already exist');
    db.failOn({ path: /bookCopies/, times: 1, code: 'unavailable', message: 'offline' });
    await submit();
    expect(text()).toContain('offline');
    await submit();
    expect(db.read(c('bookCopies/N2'))).toMatchObject({ bookId: 'b1', status: 'AVAILABLE' });
    expect(db.read(c('books/b1')).copies).toBe(3);
    await click('Add copies', row('Calculus'));
    await click('Cancel', dialog());
  });

  it('issues a copy after checking the copy, the student and the limit', async () => {
    stock();
    db.seed({
      [c('bookCopies/OUT')]: { libraryId: 'lib1', bookId: 'b1', status: 'ON_LOAN' },
      [c('bookCopies/GONE')]: { libraryId: 'lib1', bookId: 'b1', status: 'LOST' },
      [c('bookCopies/FAR')]: { libraryId: 'lib2', bookId: 'b1', status: 'AVAILABLE' },
    });
    await show(h(Library), as);
    await click('Loans');
    expect(text()).toContain('Nothing is out on loan.');
    await click('Issue a book');
    const issue = async (code, number) => {
      await fill('Accession code of the copy', code);
      await fill("Student's enrollment number", number);
      await submit();
    };
    for (const [code, number, message] of [['nope', 'EN001', 'No copy has that'], ['a/1', 'EN001', 'No copy has that'], ['far', 'EN001', 'another library'], ['out', 'EN001', 'already on loan'], ['gone', 'EN001', 'is lost'], ['c1', 'EN999', 'No student has that']]) {
      await issue(code, number);
      expect(text()).toContain(message);
    }
    db.seed({ [c('students/s1')]: { name: 'Aarav Sharma', status: 'INACTIVE' } });
    await issue('c1', 'EN001');
    expect(text()).toContain('not active');
    db.seed({ [c('students/s1')]: { name: 'Aarav Sharma', status: 'ACTIVE' }, [c('loans/x1')]: loan(), [c('loans/x2')]: loan(), [c('loans/x3')]: loan() });
    await issue('c1', 'EN001');
    expect(text()).toContain('The limit is 3');
    db.failOn({ path: /loans/, op: 'set', times: 1 });
    await issue('c1', 'EN002');
    expect(text()).toContain('just issued somewhere else');
    db.failOn({ path: /loans/, op: 'set', times: 1, code: 'unavailable', message: 'offline' });
    await issue('c1', 'EN002');
    expect(text()).toContain('offline');
    await issue('c1', 'EN002');
    expect(db.read(c('bookCopies/C1')).status).toBe('ON_LOAN');
    expect(db.read(c('books/b1')).available).toBe(0);
    expect(db.under(c('loans')).find((l) => l.studentId === 's2')).toMatchObject({ dueDate: '2026-09-21' });
    await click('Issue a book');
    await click('Cancel', dialog());
  });

  it('takes a book back, and copes with a loan already closed', async () => {
    stock();
    db.seed({ [c('loans/x1')]: loan(), [c('loans/x2')]: loan({ studentId: 's2', dueDate: '2026-09-06', issuedAt: at('2026-08-02') }) });
    await show(h(Library), as);
    await click('Loans');
    expect(text()).toContain('6 days overdue');
    expect(text()).toContain('1 day overdue');
    expect(text()).toContain('Calculus');
    const giveBack = async () => { await click('Returned', row('Aarav Sharma')); await confirmWith('Returned'); };
    db.failOn({ path: /bookCopies/, times: 1 });
    await giveBack();
    expect(text()).toContain('may already be closed');
    db.failOn({ path: /bookCopies/, times: 1, code: 'unavailable', message: 'offline' });
    await giveBack();
    expect(text()).toContain('offline');
    await giveBack();
    expect(db.read(c('loans/x1')).status).toBe('RETURNED');
    expect(text()).toContain('Book returned.');
    expect(audits()).toContain('BOOK_RETURNED');
  });

  it('takes a book back by its accession code, however far down the list its loan is', async () => {
    stock();
    const newer = Array.from({ length: 20 }, (_, i) => [c(`loans/n${i}`), loan({ copyId: `N${i}`, issuedAt: at('2026-09-01') })]);
    db.seed({ ...Object.fromEntries(newer), [c('loans/x1')]: loan(), [c('bookCopies/C1')]: { libraryId: 'lib1', bookId: 'b1', status: 'ON_LOAN', loanId: 'x1' }, [c('bookCopies/IN')]: { libraryId: 'lib1', bookId: 'b1', status: 'AVAILABLE' } });
    await show(h(Library), as);
    await click('Loans');
    expect(all('td').map((t) => t.textContent)).not.toContain('C1');
    const bring = async (code) => { await fill('Accession code of a returned copy', code); await submit(); };
    await bring('nope');
    expect(text()).toContain('No copy has that');
    await bring('in');
    expect(text()).toContain('not on loan');
    await bring(' c1 ');
    expect(dialog().textContent).toContain('Calculus (C1) from Aarav Sharma.');
    await confirmWith('Returned');
    expect(db.read(c('loans/x1')).status).toBe('RETURNED');
    expect(db.read(c('bookCopies/C1')).status).toBe('AVAILABLE');
    expect(text()).toContain('Book returned.');
  });

  it('shows failed reads of books and loans', async () => {
    db.failOn({ op: 'list', path: /books|loans/, message: 'shelf blocked' });
    await show(h(Library), as);
    expect(text()).toContain('shelf blocked');
    await click('Loans');
    expect(text()).toContain('shelf blocked');
  });
});

describe('library, seen by others', () => {
  it('shows a student the books and their own loans', async () => {
    stock();
    db.seed({ [c('loans/x1')]: loan({ status: 'RETURNED', returnedAt: at('2026-08-10') }), [c('loans/x2')]: loan({ dueDate: '2026-09-30', issuedAt: at('2026-09-01') }) });
    await show(h(Library), { as: 'student' });
    expect(text()).toContain('1 of 1');
    expect(text()).not.toContain('Zoology');
    await click('My loans');
    expect(text()).toContain('returned');
    expect(text()).toContain('on loan');
  });

  it('gives a teacher the catalog only', async () => {
    stock();
    await show(h(Library), { as: 'teacher' });
    expect(text()).toContain('Calculus');
    expect(buttons('My loans')).toHaveLength(0);
  });
});

/* ---------------- calendar ---------------- */

const event = (title, extra) => ({ title, type: 'EVENT', startDate: '2026-09-10', endDate: '2026-09-10', description: '', rsvp: false, ...extra });

describe('calendar', () => {
  it('lets an admin add, edit and delete events', async () => {
    await show(h(Calendar));
    expect(text()).toContain('Nothing planned this month.');
    await click('Add event');
    await fill('Title', 'Sports day');
    await fill('Last day', '2026-09-01');
    await submit();
    expect(text()).toContain('cannot be before the first day');
    await fill('Last day', '2026-09-08');
    await click(all('input[type=checkbox]', dialog())[0]);
    await submit();
    expect(db.under(c('calendarEvents'))[0]).toMatchObject({ title: 'Sports day', rsvp: true, createdBy: 'admin' });
    await click('Sports day');
    expect(dialog().textContent).toContain('0 going');
    await click('I’m going', dialog());
    expect(dialog().textContent).toContain('1 going: Priya Principal');
    await click('I can’t make it', dialog());
    expect(dialog().textContent).toContain('0 going');
    await click('Edit', dialog());
    await fill('Title', 'Sports week');
    await submit();
    await click('Sports week');
    await click('Delete', dialog());
    await click('Delete event', dialog());
    expect(db.under(c('calendarEvents'))).toHaveLength(0);
    expect(audits()).toEqual(expect.arrayContaining(['EVENT_CREATED', 'EVENT_UPDATED', 'EVENT_DELETED']));
    await click('Add event');
    await click('Cancel', dialog());
  });

  it('counts every sign-up, also beyond the names it lists', async () => {
    db.seed({ [c('calendarEvents/e1')]: event('Fest', { rsvp: true }), ...Object.fromEntries(Array.from({ length: 203 }, (_, i) => [c(`calendarEvents/e1/rsvps/u${i}`), { name: `P${i}` }])) });
    await show(h(Calendar));
    await click('Fest');
    expect(dialog().textContent).toContain('203 going: P0');
    expect(dialog().textContent).toContain('and 3 more');
  });

  it('moves between months and lists a crowded day', async () => {
    db.seed({
      [c('calendarEvents/e1')]: event('One', { type: 'HOLIDAY' }), [c('calendarEvents/e2')]: event('Two', { type: 'EXAM' }),
      [c('calendarEvents/e3')]: event('Three', { type: 'OTHER', description: 'Bring ID', endDate: '2026-09-11' }),
      [c('calendarEvents/e4')]: event('Later', { startDate: '2026-10-02', endDate: '2026-10-02' }),
    });
    await show(h(Calendar), { as: 'student' });
    expect(text()).toContain('2026-09-10 to 2026-09-11');
    expect(text()).not.toContain('Later');
    await click('+1 more');
    await click('Three', dialog());
    expect(dialog().textContent).toContain('Bring ID');
    expect(buttons('Delete', dialog())).toHaveLength(0);
    await click('Close', dialog());
    await click('+1 more');
    await click('Close', dialog());
    await click('One');
    await click('Close', dialog());
    await click('Next month');
    expect(text()).toContain('October 2026');
    await click('Previous month');
    await click('Previous month');
    expect(text()).toContain('August 2026');
    await click('Today');
    expect(text()).toContain('September 2026');
  });

  it('shows a failed read instead of crashing', async () => {
    db.failOn({ op: 'list', path: /calendarEvents/, message: 'calendar blocked' });
    await show(h(Calendar));
    expect(text()).toContain('calendar blocked');
  });

  it('lists what is coming up on a dashboard', async () => {
    db.seed({ [c('calendarEvents/e1')]: event('Fest') });
    await show(h(UpcomingEvents));
    expect(text()).toContain('Fest');
    expect(text()).toContain('Open the calendar');
  });

  it('says when nothing is coming', async () => {
    await show(h(UpcomingEvents));
    expect(text()).toContain('Nothing coming up.');
  });

  it('shows the error on a dashboard', async () => {
    db.failOn({ op: 'list', path: /calendarEvents/, message: 'no events for you' });
    await show(h(UpcomingEvents));
    expect(text()).toContain('no events for you');
  });
});

/* ---------------- platform ---------------- */

const platform = { as: 'platform' };

describe('platform: colleges', () => {
  it('creates a college and its first admin, refusing bad or taken codes', async () => {
    db.seed({ 'retiredCodes/old': { at: at('2026-01-01') } });
    await show(h(Colleges), platform);
    await click('Create college');
    await fill('College name', 'New College');
    await fill('First Super Admin name', 'Asha');
    await fill('First Super Admin email', 'asha@new.test');
    for (const [code, zone, message] of [['x', 'Mars/Base', 'not a valid time zone'], ['!!!', 'UTC', 'letters or numbers'], ['platform', 'UTC', 'reserved'], ['demo', 'UTC', 'already taken'], ['old', 'UTC', 'deleted college']]) {
      await fill('Code', code);
      await fill('Time zone', zone);
      await submit();
      expect(text()).toContain(message);
    }
    await fill('Code', 'New College');
    await submit();
    expect(db.read('institutions/new-college')).toMatchObject({ status: 'ACTIVE', timezone: 'UTC' });
    expect(db.read('users/new1')).toMatchObject({ role: 'SUPER_ADMIN', institutionId: 'new-college' });
    expect(platformAudits()).toContain('COLLEGE_CREATED');
    await click('Create college');
    await click('Cancel', dialog());
  });

  it('suspends, reactivates and switches features', async () => {
    await show(h(Colleges), platform);
    await click('Suspend');
    await confirmWith('Suspend');
    expect(db.read(`institutions/${IID}`).status).toBe('SUSPENDED');
    await click('Reactivate');
    await confirmWith('Reactivate');
    expect(db.read(`institutions/${IID}`).status).toBe('ACTIVE');
    await click('Features');
    await click(all('input[type=checkbox]', dialog())[0]);
    await submit();
    expect(db.read(`institutions/${IID}`).off).toHaveLength(1);
    await click('Features');
    await click(all('input[type=checkbox]', dialog())[0]);
    await submit();
    expect(db.read(`institutions/${IID}`).off).toHaveLength(0);
    await click('Features');
    await click('Cancel', dialog());
  });

  it('deletes a college and everything in it', async () => {
    db.seed({
      [c('students/s1/documents/d1')]: { name: 'x' }, [c('students/s1/documents/d1/content/data')]: { bytes: 'x' },
      [c('auditLogs/dead')]: { action: 'EVENT_DELETED', entityId: 'gone' }, [c('calendarEvents/gone/rsvps/admin')]: { name: 'x' },
    });
    const save = spyDownload();
    await show(h(Colleges), platform);
    await click('Delete');
    await click('Cancel', dialog());
    await click('Delete');
    await fill(`Type the college code (${IID}) to confirm`, 'wrong');
    await submit();
    expect(text()).toContain('to confirm');
    expect(db.read(c('students/s1'))).toBeDefined();
    await fill(`Type the college code (${IID}) to confirm`, IID);
    await submit();
    await settle(30);
    expect(text()).toContain('Demo College has been deleted.');
    expect(db.paths().filter((p) => p.startsWith(`institutions/${IID}`))).toEqual([]);
    expect(db.read('users/admin')).toBeUndefined();
    expect(db.read('users/platform')).toBeDefined();
    expect(db.read(`retiredCodes/${IID}`)).toBeDefined();
    expect(save).toHaveBeenCalled();
    await click('Close', dialog());
  });

  it('offers to finish a half-done delete', async () => {
    db.seed({ [`institutions/${IID}`]: { name: 'Demo College', status: 'DELETING', code: IID } });
    await show(h(Colleges), platform);
    spyDownload();
    await click('Finish deleting');
    await fill('Type the college code (demo) to confirm', 'demo');
    await submit();
    expect(text()).toContain('has been deleted');
    expect(db.read(`institutions/${IID}`)).toBeUndefined();
    expect(db.under(c('students'))).toEqual([]);
  });

  it('shows a failed read', async () => {
    db.failOn({ op: 'list', path: /^institutions$/, message: 'colleges blocked' });
    await show(h(Colleges), platform);
    expect(text()).toContain('colleges blocked');
  });
});

describe('platform: admins', () => {
  it('lists admins, adds one and changes a password', async () => {
    await show(h(PlatformAdmins), platform);
    expect(text()).toContain('Platform Admin');
    await click('Add platform admin');
    await fill('Full name', 'Ravi');
    await fill('Email or username', 'ravi');
    await fill('Password', '123');
    await submit();
    expect(text()).toContain('at least 6 characters');
    await fill('Password', 'secret1');
    await submit();
    expect(db.read('users/new1')).toMatchObject({ email: 'ravi@techomato.local', role: 'PLATFORM_ADMIN' });
    expect(platformAudits()).toContain('PLATFORM_ADMIN_CREATED');
    await click('Add platform admin');
    await click('Cancel', dialog());

    await click('Change my password');
    await click('Cancel', dialog());
    await click('Change my password');
    await fill('Current password', 'old-one');
    await fill('New password', '1');
    await fill('New password again', '2');
    await submit();
    expect(text()).toContain('at least 6 characters');
    await fill('New password', 'secret1');
    await submit();
    expect(text()).toContain('two new passwords are different');
    await fill('New password again', 'secret1');
    await submit();
    expect(auth.updatePassword).toHaveBeenCalled();
    expect(text()).toContain('Password changed.');
  });

  it('shows a failed read', async () => {
    db.failOn({ op: 'list', path: /^users/, message: 'admins blocked' });
    await show(h(PlatformAdmins), platform);
    expect(text()).toContain('admins blocked');
  });
});
