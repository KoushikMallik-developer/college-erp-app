import { expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ writes: [] }));
const rows = {
  teachingAssignments: [{ id: 'a1' }], timetableSlots: [{ id: 's1' }], tasks: [{ id: 't1' }],
  timetableChanges: [{ id: 'old', date: '2026-01-01' }, { id: 'next', date: '2027-01-01' }],
};
vi.mock('firebase/firestore', () => ({
  collection: () => 0, query: (name) => name, where: () => 0, serverTimestamp: () => 'now',
  getDocs: async (name) => ({ docs: rows[name].map(({ id, ...d }) => ({ id, data: () => d })) }),
  writeBatch: () => ({ update: (ref, data) => state.writes.push([ref, data]), commit: async () => {} }),
}));
vi.mock('firebase/auth', () => ({}));
vi.mock('../src/lib/firebase', () => ({ db: {}, auth: {} }));
vi.mock('../src/lib/tenant', () => ({ tcol: (_, name) => name, tdoc: (_, name, id) => `${name}/${id}` }));

const { setTeacherOnClasses } = await import('../src/lib/data');

it('an inactive teacher shows as "No teacher" on classes, periods, assignments and coming substitute days', async () => {
  await setTeacherOnClasses('i', 'f1', 'Meera', true, '2026-12-14');
  expect(state.writes).toEqual([
    ['timetableSlots/s1', { facultyName: 'No teacher', updatedAt: 'now' }],
    ['timetableChanges/next', { substituteFacultyName: 'No teacher', updatedAt: 'now' }],
    ['tasks/t1', { facultyName: 'No teacher', updatedAt: 'now' }],
    ['teachingAssignments/a1', { facultyName: 'No teacher', teacherInactive: true, updatedAt: 'now' }],
  ]);
  state.writes = [];
  await setTeacherOnClasses('i', 'f1', 'Meera', false, '2026-12-14');
  expect(state.writes.at(-1)[1]).toMatchObject({ facultyName: 'Meera', teacherInactive: false });
});
