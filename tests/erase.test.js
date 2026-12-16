import { expect, it, vi } from 'vitest';

// A tiny store: path -> data. Listing a collection returns its direct documents.
const store = vi.hoisted(() => new Map());
const gone = vi.hoisted(() => []);
const made = vi.hoisted(() => []);
const batches = vi.hoisted(() => []);
vi.mock('firebase/firestore', () => ({
  collection: (_, ...p) => p.join('/'), doc: (_, ...p) => p.join('/'), limit: () => 0, where: (f, _, v) => ({ f, v }),
  query: (path, ...rest) => ({ path, rest }),
  getDocs: async (q) => {
    const path = q.path ?? q;
    const wanted = q.rest?.find((r) => r?.f);
    return { docs: [...store].filter(([k, d]) => k.startsWith(`${path}/`) && !k.slice(path.length + 1).includes('/') && (!wanted || d[wanted.f] === wanted.v))
      .map(([k, d]) => ({ id: k.slice(path.length + 1), data: () => d })) };
  },
  writeBatch: () => { const paths = []; return { delete: (p) => paths.push(p), set: (p) => made.push(p), commit: async () => batches.push(paths) && paths.forEach((p) => { store.delete(p); gone.push(p); }) }; },
  getDoc: () => 0, serverTimestamp: () => 0,
}));
vi.mock('firebase/auth', () => ({}));
vi.mock('../src/lib/firebase', () => ({ db: {} }));
vi.mock('../src/lib/tenant', () => ({ tcol: (iid, ...p) => ['institutions', iid, ...p].join('/'), tdoc: (iid, ...p) => ['institutions', iid, ...p].join('/') }));

it('removes every record of one college, children first, and leaves the others', async () => {
  const mine = ['institutions/c1', 'institutions/c1/students/s1', 'institutions/c1/students/s1/documents/f01', 'institutions/c1/students/s1/documents/f01/content/data',
    'institutions/c1/calendarEvents/e1', 'institutions/c1/calendarEvents/e1/rsvps/u1', 'institutions/c1/meta/live', 'institutions/c1/timetableLocks/k', 'institutions/c1/auditLogs/a', 'institutions/c1/calendarEvents/dead/rsvps/u9'];
  mine.forEach((p) => store.set(p, {}));
  store.set('institutions/c1/auditLogs/b', { action: 'EVENT_DELETED', entityId: 'dead' }); // its event is gone, the reply is not
  store.set('users/u1', { institutionId: 'c1', email: 'a@x' });
  store.set('users/u2', { institutionId: 'c2' });
  store.set('institutions/c2/students/x', {});
  const logins = vi.fn();
  const { eraseCollege } = await import('../src/lib/erase.js');
  await eraseCollege('c1', { onStep: () => {}, onLogins: logins, last: () => {} });
  expect([...store.keys()].sort()).toEqual(['institutions/c2/students/x', 'users/u2']);
  expect(logins).toHaveBeenCalledWith([expect.objectContaining({ id: 'u1', email: 'a@x' })]);
  expect(gone.indexOf('institutions/c1/students/s1/documents/f01/content/data')).toBeLessThan(gone.indexOf('institutions/c1/students/s1'));
  expect(gone.at(-1)).toBe('institutions/c1'); // the college goes last, so a run that stops can be finished
  expect(made).toEqual(['retiredCodes/c1']);
});

// Firestore refuses a batch over 10 MiB and counts the size of what is deleted; the emulator does not.
it('never puts more than 8 files of bytes in one batch', async () => {
  const bytes = [];
  for (const who of ['students/s1', 'students/s2', 'teachingAssignments/t1']) {
    store.set(`institutions/c3/${who}`, {});
    for (let i = 0; i < 20; i++) {
      store.set(`institutions/c3/${who}/documents/m${i}`, {});
      bytes.push(`institutions/c3/${who}/documents/m${i}/content/data`);
      store.set(bytes.at(-1), {});
    }
  }
  batches.length = 0;
  const { eraseCollege } = await import('../src/lib/erase.js');
  await eraseCollege('c3', { onStep: () => {}, onLogins: () => {}, last: () => {} });
  expect(Math.max(...batches.map((b) => b.filter((p) => p.endsWith('/content/data')).length))).toBe(8);
  expect(bytes.filter((p) => store.has(p))).toEqual([]);
});
