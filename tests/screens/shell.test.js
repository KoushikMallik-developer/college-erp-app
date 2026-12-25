// @vitest-environment jsdom
// Sign-in, the app frame each role gets, live refresh, and the things on every page.
import { describe, expect, it, vi } from 'vitest';
import { IID, TODAY, act, all, auth, button, buttons, click, db, dialog, field, fill, h, settle, setup, show, submit, text, unmount } from '../helpers/app.js';
import App from '../../src/app/App.jsx';

setup();
const app = async (as, path = '/dashboard') => { const r = await show(h(App), { as, path, gate: false }); await vi.waitFor(async () => { await settle(20); expect(text()).not.toContain('Loading…'); }, 10000); return r; }; // pages load on demand, slowly on a busy machine
const menu = () => all('aside nav a').map((a) => a.textContent);

describe('sign-in', () => {
  it('sends a visitor to the sign-in page and signs them in', async () => {
    auth.accounts.set('principal@demo.test', { uid: 'admin', password: 'Passw0rd!' });
    const { where } = await app(null);
    expect(where.current).toBe('/login');
    await fill('Email or username', 'principal@demo.test');
    await fill('Password', 'wrong');
    await submit();
    expect(text()).toContain('Wrong email or password.');
    await fill('Password', 'Passw0rd!');
    await submit();
    await settle(20);
    expect(where.current).toBe('/dashboard');
    expect(text()).toContain('Hello, Priya Principal');
  });

  it('turns a bare username into the fixed address and sends a reset link to it', async () => {
    await app(null, '/login');
    await fill('Email or username', 'Admin');
    await click('Forgot password? Email me a reset link');
    expect(auth.sendPasswordResetEmail).toHaveBeenCalledWith(expect.anything(), 'admin@techomato.local');
    expect(text()).toContain('a reset link is on its way');
  });

  it.each([
    ['a blocked account', 'office', (d) => d.seed({ 'users/office': { active: false } }), 'This account is not active'],
    ['an account with no record', 'ghost', () => {}, 'This account is not active'],
    ['a college that cannot be read', 'admin', (d) => d.failOn({ op: 'get', path: /^institutions\/demo$/ }), 'This college is suspended or unavailable'],
    ['an account that cannot be read', 'admin', (d) => d.failOn({ op: 'get', path: /^users\// }), 'Could not load your account'],
    ['a parent while parent access is off', 'parent', (d) => d.seed({ [`institutions/${IID}`]: { name: 'Demo College', status: 'ACTIVE', off: ['parents'] } }), 'This kind of access is switched off'],
    ['a librarian while the library is off', 'librarian', (d) => d.seed({ [`institutions/${IID}`]: { name: 'Demo College', status: 'ACTIVE', off: ['library'] } }), 'This kind of access is switched off'],
  ])('refuses %s', async (label, as, arrange, message) => {
    arrange(db);
    const { where } = await app(as, '/login');
    expect(where.current).toBe('/login');
    expect(text()).toContain(message);
    expect(auth.signOut).toHaveBeenCalled();
  });
});

describe('a dropped network', () => {
  it('does not sign the person out', async () => {
    db.failOn({ op: 'get', path: /^users\//, code: 'unavailable', message: 'offline' });
    await app('admin', '/login');
    expect(text()).toContain('Could not reach the server');
    expect(auth.signOut).not.toHaveBeenCalled();
    expect([...document.querySelectorAll('button')].some((b) => b.textContent === 'Try again')).toBe(true);
  });
});

describe('each role gets its own menu', () => {
  it.each([
    ['admin', ['Dashboard', 'Students', 'Faculty', 'Academics', 'Users & audit', 'College settings']],
    ['office', ['Dashboard', 'Students', 'Users & audit']],
    ['teacher', ['Dashboard', 'Attendance', 'Marks entry', 'My timetable', 'My profile']],
    ['student', ['My attendance', 'My results', 'My fees', 'My profile']],
    ['parent', ['Attendance', 'Results', 'Timetable', 'Fees', 'My profile']],
    ['librarian', ['Dashboard', 'Library', 'Calendar', 'My profile']],
    ['platform', ['Colleges', 'Platform admins']],
  ])('%s', async (as, expected) => {
    await app(as);
    expect(menu()).toEqual(expect.arrayContaining(expected));
    if (as === 'office') expect(menu()).not.toContain('College settings');
    if (as === 'teacher') expect(menu()).not.toContain('Students');
    if (as === 'parent') expect(menu()).not.toContain('Library');
    if (as === 'student') expect(text()).toContain('Mathematics · 1st year · Section A');
    if (as === 'platform') expect(button('Toggle navigation')).toBeTruthy();
  });

  it('leaves out a switched-off feature and sends its address to the dashboard', async () => {
    db.seed({ [`institutions/${IID}`]: { name: 'Demo College', status: 'ACTIVE', off: ['fees', 'library', 'search', 'notifications'] } });
    const { where } = await app('admin', '/fees');
    expect(where.current).toBe('/dashboard');
    expect(menu()).not.toContain('Fees');
    expect(buttons('Search')).toHaveLength(0);
    expect(buttons(/^Notifications/)).toHaveLength(0);
  });

  it('says so for an address that does not exist', async () => {
    await app('admin', '/nowhere');
    expect(text()).toContain('That page does not exist.');
    await click('Go to the dashboard');
    expect(text()).toContain('Hello, Priya Principal');
  });

  it('opens the public home page without waiting for sign-in', async () => {
    await app(null, '/');
    expect(text()).toContain('Techomato');
    expect(auth.signOut).not.toHaveBeenCalled();
  });

  it('collapses the sidebar, remembers it, and signs out', async () => {
    await app('admin');
    await click('Toggle navigation');
    expect(localStorage.getItem('sidebar')).toBe('collapsed');
    await click('Toggle navigation');
    expect(localStorage.getItem('sidebar')).toBe('open');
    await click('Sign out');
    await settle(20);
    expect(field('Email or username')).toBeTruthy();
  });

  it('opens the menu as a drawer on a phone', async () => {
    const wide = window.matchMedia;
    window.matchMedia = () => ({ matches: true });
    await app('admin');
    await click('More pages');
    expect(button('Close navigation')).toBeTruthy();
    await click('Close navigation');
    expect(buttons('Close navigation')).toHaveLength(0);
    await click('Toggle navigation');
    await click(all('aside nav a').find((a) => a.textContent === 'Students'));
    expect(buttons('Close navigation')).toHaveLength(0);
    window.matchMedia = wide;
  });

  it('keeps a remembered collapsed sidebar, and works when storage is blocked', async () => {
    localStorage.setItem('sidebar', 'collapsed');
    await app('admin');
    expect(button('Toggle navigation').getAttribute('aria-expanded')).toBe('false');
    await unmount();
    document.body.innerHTML = '';
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
    await app('admin');
    await click('Toggle navigation');
    expect(button('Toggle navigation').getAttribute('aria-expanded')).toBe('false');
    await click('Switch to the dark theme');
    expect(document.documentElement.dataset.theme).toBe('dark');
    await click('Switch to the light theme');
    expect(document.documentElement.dataset.theme).toBe('light');
  });

  it('warns while offline', async () => {
    await app('admin');
    await act(async () => { window.dispatchEvent(new window.Event('offline')); });
    expect(text()).toContain('You are offline.');
    await act(async () => { window.dispatchEvent(new window.Event('online')); });
    expect(text()).not.toContain('You are offline.');
  });
});

describe('live refresh', () => {
  // Signs in and reports the refresh counter a page would see; `change` is someone else saving.
  const probe = async (who) => {
    vi.useRealTimers(); // a second useFakeTimers call would keep the first call's list
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'], now: new Date(`${TODAY}T10:00:00Z`) });
    const tick = async (ms = 1) => { for (let i = 0; i < 25; i++) await act(async () => { await vi.advanceTimersByTimeAsync(i ? 0 : ms); }); };
    auth.signInAs(who);
    const { AuthProvider, useCtx } = await import('../../src/app/AuthProvider.jsx');
    const { default: LiveProvider } = await import('../../src/app/LiveProvider.jsx');
    const { useLive } = await import('../../src/lib/liveContext.js');
    const { createRoot } = await import('react-dom/client');
    let seen = -1;
    const Probe = () => { seen = useLive(); return null; };
    const Gate = () => (useCtx().profile ? h(LiveProvider, null, h(Probe)) : null);
    const root = createRoot(document.body.appendChild(document.createElement('div')));
    await act(async () => root.render(h(AuthProvider, null, h(Gate))));
    await tick();
    const { setDoc } = await import('firebase/firestore');
    const { tdoc } = await import('../../src/lib/tenant.js');
    const change = (at) => act(async () => { await setDoc(tdoc(IID, 'meta', 'live'), { at, by: 'someone' }); });
    return { seen: () => seen, tick, change, done: () => act(async () => root.unmount()) };
  };

  it('reloads the page data after someone else changes the college', async () => {
    const p = await probe('office');
    expect(p.seen()).toBe(0); // the first snapshot only sets the baseline
    await p.change(1);
    await p.tick(1000);
    expect(p.seen()).toBe(1);
    // The next change waits ten minutes, to spare the free read quota.
    await p.change(2);
    await p.tick(590_000);
    expect(p.seen()).toBe(1);
    await p.tick(11_000);
    expect(p.seen()).toBe(2);
    await p.done();
  });

  it('does not reload a student page, so students do not use up the read quota', async () => {
    const p = await probe('student');
    await p.change(1);
    await p.tick(601_000);
    expect(p.seen()).toBe(0);
    await p.done();
  });

  it('stays quiet when the college cannot be listened to', async () => {
    db.failOn({ op: 'listen', path: /meta\/live/ });
    await app('admin');
    expect(text()).toContain('Hello, Priya Principal');
  });
});

describe('notifications', () => {
  const bell = () => all('header button').find((b) => b.getAttribute('aria-label')?.startsWith('Notifications'));
  it('counts what is new, marks it seen and remembers the sound choice', async () => {
    db.seed({
      [`institutions/${IID}/requests/r1`]: { kind: 'LEAVE', status: 'PENDING', requesterRole: 'STUDENT', studentId: 's1', fromDate: TODAY, toDate: TODAY, reason: 'Fever', createdAt: db.Timestamp.now() },
      [`institutions/${IID}/calendarEvents/e1`]: { title: 'Sports day', date: '2026-09-20', createdAt: db.Timestamp.now() },
    });
    await app('admin');
    expect(bell().getAttribute('aria-label')).toBe('Notifications, 3 new');
    await click(bell());
    expect(text()).toContain('1 new announcement');
    expect(text()).toContain('1 new calendar event');
    expect(text()).toContain('1 request waiting for you');
    await click(/Sound on/);
    expect(localStorage.getItem('bellSound')).toBe('off');
    await click(/Sound off/);
    expect(localStorage.getItem('bellSound')).toBe('on');
    await click('Mark all as read');
    expect(db.read(`institutions/${IID}/readState/admin`)).toHaveProperty('announcementsSeenAt');
    expect(dialog().textContent).not.toContain('new announcement');
    expect(dialog().textContent).toContain('1 request waiting for you'); // still to be done, so it stays
    await click('Close');
    expect(dialog()).toBeNull();
  });

  it('counts a notice for this role behind newer ones for others', async () => {
    const note = (i, role) => [`institutions/${IID}/announcements/x${i}`, { title: `N${i}`, status: 'PUBLISHED', audienceRoles: [role], publishedAt: db.Timestamp.fromMillis(Date.now() - 1000 * (10 - i)) }];
    db.seed(Object.fromEntries([1, 2, 3, 4, 5].map((i) => note(i, 'FACULTY'))));
    await app('student');
    await click(bell());
    expect(text()).toContain('1 new announcement');
  });

  it('follows one notice and clears only that one', async () => {
    await app('office');
    await click(bell());
    await click('1 new announcement', dialog());
    expect(db.read(`institutions/${IID}/readState/office`)).toHaveProperty('announcementsSeenAt');
  });

  it('tells a student about decided requests and new results of their semester', async () => {
    db.seed({
      [`institutions/${IID}/requests/r1`]: { studentId: 's1', status: 'APPROVED', decidedAt: db.Timestamp.now() },
      [`institutions/${IID}/exams/x1`]: { semesterId: 'sem1', status: 'PUBLISHED', publishedAt: db.Timestamp.now() },
      [`institutions/${IID}/exams/x2`]: { semesterId: 'sem2', status: 'PUBLISHED', publishedAt: db.Timestamp.now() },
    });
    await app('student');
    await click(bell());
    expect(dialog().textContent).toContain('1 request answered');
    expect(dialog().textContent).toContain('1 new result published');
  });

  it('says when the news cannot be checked, and when there is none', async () => {
    db.failOn({ path: /readState/, op: 'get' });
    await app('teacher');
    await click(bell());
    expect(dialog().textContent).toContain('Could not check for news.');
    await click('Close');
    await unmount();
    document.body.innerHTML = '';
    db.reset();
    db.seed({ 'users/office': { institutionId: IID, role: 'COLLEGE_ADMIN', displayName: 'Om Office', active: true }, [`institutions/${IID}`]: { name: 'Demo College', status: 'ACTIVE' } });
    await app('office');
    await click(bell());
    expect(dialog().textContent).toContain('You are all caught up.');
  });

  it('asks again when the tab comes back, at most every 30 seconds, and chimes for something new', async () => {
    const played = [];
    const gain = { gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect: () => ({}) };
    window.AudioContext = class { currentTime = 0; destination = {}; resume() {} createGain() { return gain; } createOscillator() { return { frequency: {}, connect: (g) => g, start: (t) => played.push(t), stop() {} }; } };
    await app('office');
    db.seed({ [`institutions/${IID}/calendarEvents/e9`]: { title: 'New', date: TODAY, createdAt: db.Timestamp.now() } });
    await act(async () => { window.dispatchEvent(new window.Event('focus')); });
    await settle(10);
    expect(bell().getAttribute('aria-label')).toBe('Notifications, 1 new'); // too soon to ask again
    vi.setSystemTime(new Date(`${TODAY}T10:05:00Z`));
    await act(async () => { window.dispatchEvent(new window.Event('focus')); });
    await settle(10);
    expect(bell().getAttribute('aria-label')).toBe('Notifications, 2 new');
    expect(played).toHaveLength(2);
    delete window.AudioContext;
  });
});

describe('search', () => {
  const open = () => click('Search');
  const type = async (value) => { await fill('Pages, students and faculty', value, dialog()); await act(async () => { await new Promise((r) => setTimeout(r, 400)); }); await settle(); };

  it('finds pages, students by name or enrollment number, and faculty', async () => {
    await app('admin');
    await open();
    await type('sharma');
    expect(dialog().textContent).toContain('Aarav Sharma');
    await type('en002');
    expect(dialog().textContent).toContain('Diya Patel');
    await type('Meera');
    expect(dialog().textContent).toContain('Lecturer');
    await type('timetab');
    expect(all('a', dialog()).map((a) => a.textContent)).toContain('Timetable');
    await type('zzzz');
    expect(dialog().textContent).toContain('Nothing found for “zzzz”.');
    await click('Close', dialog());
    expect(dialog()).toBeNull();
  });

  it('opens from the keyboard, and reports a failed search', async () => {
    await app('office');
    const key = (k, extra) => act(async () => { window.dispatchEvent(new window.KeyboardEvent('keydown', { key: k, bubbles: true, ...extra })); });
    await key('k', { ctrlKey: true });
    expect(dialog()).not.toBeNull();
    await key('/'); // already open
    db.failOn({ op: 'list', path: /students$/ });
    await type('qq');
    expect(dialog().textContent).toContain('The search failed.');
  });

  it('offers only pages to a student', async () => {
    await app('student');
    await open();
    await fill('Pages', 'fees', dialog());
    expect(all('a', dialog()).map((a) => a.textContent)).toEqual(['My fees']);
  });
});
