// @vitest-environment jsdom
// Promoting a class, the app entry point, crash reporting, Firebase start-up, paging and the landing page's variants.
import { describe, expect, it, vi } from 'vitest';
import { IID, act, afterTyping, auth, click, db, dialog, fill, h, options, setup, settle, show, text } from '../helpers/app.js';
import Students from '../../src/features/students/Students.jsx';
import { useState } from 'react';
import { usePaged, PAGE } from '../../src/lib/paged.js';
import { LiveCtx } from '../../src/lib/liveContext.js';

const rendered = vi.fn();
vi.mock('react-dom/client', async (original) => {
  const real = await original();
  // main.jsx mounts on #root; record that call, and leave every other root alone.
  return { ...real, createRoot: (el) => (el?.id === 'root' ? { render: rendered } : real.createRoot(el)) };
});

setup();
const c = (p) => `institutions/${IID}/${p}`;

describe('promoting a class', () => {
  const open = async () => {
    await show(h(Students));
    await click('Promote a class');
  };
  const pick = async () => { await fill('From', 'sec1'); await fill('To', 'sec3'); };

  it('completes this semester and enrolls everyone in the next', async () => {
    await open();
    await pick();
    expect(options('To').join()).not.toContain('Section A');
    expect(text()).toContain('2 active students will move.');
    await click('Promote', dialog());
    expect(db.read(c('enrollments/s1_sem1')).status).toBe('COMPLETED');
    expect(db.read(c('enrollments/s1_sem2'))).toMatchObject({ sectionId: 'sec3', status: 'ACTIVE', courseId: 'c1' });
    expect(db.under(c('auditLogs')).map((a) => a.action)).toContain('CLASS_PROMOTED');
    expect(text()).toContain('The class has been promoted.');
    await click('Close', dialog());
    expect(dialog()).toBeNull();
  });

  it('leaves students already placed in the target semester', async () => {
    db.seed({ [c('enrollments/s1_sem2')]: { studentId: 's1', semesterId: 'sem2', sectionId: 'sec3', status: 'ACTIVE' } });
    await open();
    await pick();
    await click('Promote', dialog());
    expect(text()).toContain('1 already had an enrollment');
    expect(db.read(c('enrollments/s1_sem1')).status).toBe('ACTIVE');
  });

  it('warns when the next section still has its own class, and mixes the two only when told again', async () => {
    db.seed({ [c('enrollments/s9_sem2')]: { studentId: 's9', semesterId: 'sem2', sectionId: 'sec3', status: 'ACTIVE' } });
    await open();
    await pick();
    await click('Promote', dialog());
    expect(text()).toContain('still has 1 active student. If that is another class, promote it first.');
    expect(db.read(c('enrollments/s1_sem1')).status).toBe('ACTIVE');
    db.seed({ [c('enrollments/s8_sem2')]: { studentId: 's8', semesterId: 'sem2', sectionId: 'sec3', status: 'ACTIVE' } });
    await fill('To', 'sec2');
    await click('Promote', dialog());
    await pick();
    await click('Promote', dialog());
    expect(db.read(c('enrollments/s1_sem1')).status).toBe('COMPLETED');
  });

  it('refuses a section of the same semester, or when all are placed', async () => {
    await open();
    await fill('From', 'sec1');
    await fill('To', 'sec2');
    await click('Promote', dialog());
    expect(text()).toContain('different semester');
    db.seed({ [c('enrollments/s1_sem2')]: { studentId: 's1', semesterId: 'sem2' }, [c('enrollments/s2_sem2')]: { studentId: 's2', semesterId: 'sem2' } });
    await fill('To', 'sec3');
    await click('Promote', dialog());
    expect(text()).toContain('already has an enrollment in the target semester');
    await fill('From', '');
    expect(text()).not.toContain('will move');
  });

  it('counts one student, and says when there is nowhere to go', async () => {
    db.seed({ [c('enrollments/s2_sem1')]: { studentId: 's2', semesterId: 'sem1', sectionId: 'sec1', status: 'COMPLETED' } });
    await open();
    await fill('From', 'sec1');
    expect(text()).toContain('1 active student will move.');
    for (const id of ['sec2', 'sec3']) db.seed({ [c(`sections/${id}`)]: { name: id, courseId: 'c1', semesterId: 'sem1', status: 'INACTIVE' } });
    await click('Close', dialog());
    await click('Promote a class');
    await fill('From', 'sec1');
    expect(text()).toContain('no other open section');
  });

  it('says when the students of a section cannot be read', async () => {
    await open();
    db.failOn({ op: 'list', path: /enrollments/, message: 'x', code: 'unavailable', times: 1 });
    await fill('From', 'sec1');
    expect(dialog().querySelector('[role=alert]')).not.toBeNull();
    await fill('From', 'sec2');
    await fill('From', 'sec1');
    expect(dialog().querySelector('[role=alert]')).toBeNull();
    expect(text()).toContain('2 active students will move.');
  });

  it('shows a failed read', async () => {
    await show(h(Students));
    db.failOn({ op: 'list', path: /sections/, message: 'sections blocked' });
    await click('Promote a class');
    expect(dialog().textContent).toContain('sections blocked');
  });
});

describe('paging a long list', () => {
  const seed = (n) => db.seed(Object.fromEntries(Array.from({ length: n }, (_, i) => [c(`things/t${String(i).padStart(2, '0')}`), { name: `n${i}` }])));
  let api;
  const Probe = () => {
    api = usePaged(() => db.collection(db.getFirestore(), 'institutions', IID, 'things'), []);
    return h('p', null, `${api.rows.length} ${api.more ? 'more' : 'end'} ${api.error?.message ?? ''}`);
  };
  let bump;
  const Live = () => {
    const [n, setN] = useState(0);
    bump = () => setN((v) => v + 1);
    return h(LiveCtx.Provider, { value: n }, h(Probe));
  };

  it('loads a page, then more, and refreshes only the first page when the college changes', async () => {
    seed(PAGE - 1);
    await show(h(Live));
    expect(text()).toBe(`${PAGE - 1} end`);
    seed(PAGE);
    await act(async () => bump());
    await settle();
    expect(text()).toBe(`${PAGE} more`);
    seed(PAGE + 2);
    await act(async () => { await api.loadMore(); });
    expect(text()).toBe(`${PAGE + 2} end`);
    seed(PAGE + 3);
    await act(async () => bump());
    await settle();
    expect(text()).toBe(`${PAGE + 2} end`);
    await act(async () => api.reload());
    await settle();
    expect(text()).toBe(`${PAGE} more`);
  });

  it('reads once after a pause in the typing, not once a letter', async () => {
    seed(PAGE);
    let type;
    const Search = () => {
      const [q, setQ] = useState('');
      type = setQ;
      const page = usePaged(() => db.query(db.collection(db.getFirestore(), 'institutions', IID, 'things'), db.where('name', '>=', q)), [q]);
      return h('p', null, page.rows.length);
    };
    await show(h(Search));
    const before = db.reads.length;
    for (const q of ['n', 'n1', 'n14']) await act(async () => type(q));
    expect(db.reads.length).toBe(before);
    await afterTyping();
    expect(db.reads.length - before).toBe(9); // n14 and n2 to n9, read once
  });

  it('drops the next part of a list that changed while it was loading', async () => {
    seed(PAGE + 2);
    await show(h(Probe));
    await act(async () => { const more = api.loadMore; api.reload(); await settle(); await more(); });
    expect(text()).toBe(`${PAGE} more`);
  });

  it('reports a failed read', async () => {
    db.failOn({ path: /things/, message: 'paging blocked' });
    await show(h(Probe));
    expect(text()).toContain('paging blocked');
  });
});

describe('start-up', () => {
  it('mounts the app, reloads once for a missing page file, and registers the service worker in production', async () => {
    const register = vi.fn(async () => {});
    Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: { register } });
    vi.stubEnv('PROD', true);
    vi.spyOn(console, 'error').mockImplementation(() => {}); // jsdom cannot really reload
    document.body.innerHTML = '<div id="root"></div>';
    await import('../../src/main.jsx');
    expect(rendered).toHaveBeenCalled();
    window.dispatchEvent(new window.Event('load'));
    expect(register).toHaveBeenCalledWith('/sw.js');

    const fail = () => window.dispatchEvent(new window.Event('vite:preloadError'));
    fail();
    const first = sessionStorage.getItem('reloadedAt');
    expect(first).not.toBeNull();
    vi.setSystemTime(Date.now() + 1000);
    fail();
    expect(sessionStorage.getItem('reloadedAt')).toBe(first);
    vi.spyOn(window.Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
    expect(fail).not.toThrow();
    vi.unstubAllEnvs();
    delete navigator.serviceWorker;
  });

  it('sends at most five crash reports, without browser noise', async () => {
    vi.stubEnv('VITE_ERROR_URL', 'https://errors.example');
    vi.resetModules();
    const beacon = vi.fn();
    Object.defineProperty(navigator, 'sendBeacon', { configurable: true, value: beacon });
    const { report, watchErrors } = await import('../../src/lib/report.js');
    report('ResizeObserver loop limit exceeded');
    report(new Error('boom'), '/here');
    report({});
    watchErrors();
    window.dispatchEvent(Object.assign(new window.Event('error'), { message: 'plain message' }));
    window.dispatchEvent(Object.assign(new window.Event('unhandledrejection'), { reason: 'rejected' }));
    beacon.mockImplementationOnce(() => { throw new Error('no network'); });
    expect(() => report('fifth')).not.toThrow();
    report('sixth');
    expect(beacon).toHaveBeenCalledTimes(5);
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it('connects to the emulators, once for the second app too', async () => {
    vi.stubEnv('VITE_USE_EMULATOR', 'true');
    vi.stubEnv('VITE_APPCHECK_SITE_KEY', 'key');
    vi.resetModules();
    const firebaseAuth = await import('firebase/auth');
    const lib = await import('../../src/lib/firebase.js');
    expect(lib.appCheck).toBeNull();
    const first = lib.secondaryAuth();
    expect(lib.secondaryAuth()).toBe(first);
    expect(firebaseAuth.connectAuthEmulator).toHaveBeenCalledTimes(2);
    vi.stubEnv('VITE_USE_EMULATOR', 'false');
    vi.resetModules();
    expect((await import('../../src/lib/firebase.js')).appCheck).not.toBeNull();
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it('shows the landing page with a contact address and to someone already signed in', async () => {
    vi.stubEnv('VITE_CONTACT_EMAIL', 'hello@college.test');
    vi.resetModules();
    const { default: Landing } = await import('../../src/features/landing/Landing.jsx');
    await show(h(Landing), { as: 'admin' });
    expect(document.querySelector('a[href="mailto:hello@college.test"]')).not.toBeNull();
    expect(text()).toContain('Open dashboard');
    expect(auth.currentUser().uid).toBe('admin');
    vi.unstubAllEnvs();
    vi.resetModules();
  });
});
