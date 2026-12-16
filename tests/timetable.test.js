import { expect, it, vi } from 'vitest';

const gone = vi.hoisted(() => []);
const data = vi.hoisted(() => ({
  timetableSlots: [
    { id: 'mine', assignmentId: 'a1', sectionId: 'sec', facultyId: 'f1', roomKey: 'r', dayOfWeek: 1, period: 2 },
    { id: 'other', assignmentId: 'a2', sectionId: 'sec', facultyId: 'f2', roomKey: 'r', dayOfWeek: 1, period: 3 },
  ],
  timetableChanges: [{ id: 'coming', slotId: 'mine', date: '2026-12-20' }, { id: 'past', slotId: 'mine', date: '2026-01-05' }, { id: 'theirs', slotId: 'other', date: '2026-12-20' }],
  teachingAssignments: [{ id: 'a1', assignmentId: 'a1', sectionId: 'sec', facultyId: 'f1', active: true }, { id: 'a2', sectionId: 'sec', facultyId: 'f2', active: true }],
  faculty: [{ id: 'f1', status: 'INACTIVE' }, { id: 'f2', status: 'ACTIVE' }],
}));
// A query is the collection name and its filters, applied to the rows above.
vi.mock('firebase/firestore', () => ({
  where: (field, op, value) => (r) => (op === '>=' ? r[field] >= value : r[field] === value),
  query: (name, ...tests) => ({ name, tests }),
  getDocs: async (q) => {
    const { name, tests = [] } = typeof q === 'string' ? { name: q } : q;
    return { docs: data[name].filter((r) => tests.every((t) => t(r))).map((r) => ({ id: r.id, data: () => r })) };
  },
  writeBatch: () => ({ delete: (path) => gone.push(path), commit: async () => {} }),
  collection: () => 0, getDoc: () => 0, serverTimestamp: () => 0,
}));
vi.mock('firebase/auth', () => ({}));
vi.mock('../src/lib/firebase', () => ({ db: {} }));
vi.mock('../src/lib/tenant', () => ({ tcol: (_, n) => n, tdoc: (_, n, id) => `${n}/${id}` }));

it('ending a class removes only its own periods, locks and coming bookings', async () => {
  const { removeFromTimetable } = await import('../src/lib/data.js');
  await removeFromTimetable('i', 'a1', '2026-12-16');
  expect(gone).toEqual(['timetableChanges/coming', 'timetableLocks/room_r_1_2', 'timetableLocks/faculty_f1_1_2', 'timetableLocks/section_sec_1_2', 'timetableSlots/mine']);
});

it('deleting one period takes its coming booking and writes its log entry with it', async () => {
  const { removeSlots } = await import('../src/lib/data.js');
  gone.length = 0;
  await removeSlots('i', [data.timetableSlots[1]], '2026-12-16', () => gone.push('log'));
  expect(gone).toEqual(['timetableChanges/theirs', 'log', 'timetableLocks/room_r_1_3', 'timetableLocks/faculty_f2_1_3', 'timetableLocks/section_sec_1_3', 'timetableSlots/other']);
});

it('a class of an inactive teacher is marked, even without the saved flag', async () => {
  const { sectionClasses } = await import('../src/lib/data.js');
  expect((await sectionClasses('i', 'sec')).map((a) => [a.id, a.teacherInactive])).toEqual([['a1', true], ['a2', false]]);
});
