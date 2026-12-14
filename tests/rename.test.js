import { expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ writes: [], reads: [] }));
const rows = {
  teachingAssignments: [{ id: 'a1', subjectName: 'Maths' }], timetableSlots: [{ id: 's1', subjectName: 'Maths' }],
  timetableChanges: [{ id: 'mine', slotId: 's1', subjectName: 'Maths' }, { id: 'other', slotId: 's9', subjectName: 'Physics' }],
  examSubjects: [{ id: 'p1', examId: 'draft', subjectName: 'Maths' }, { id: 'p2', examId: 'published', subjectName: 'Maths' }],
  exams: [{ id: 'draft' }], tasks: [{ id: 't1', subjectName: 'Maths' }, { id: 't2', subjectName: 'Mathematics' }],
};
vi.mock('firebase/firestore', () => ({
  collection: () => 0, query: (name) => name, where: () => 0, serverTimestamp: () => 'now',
  getDocs: async (name) => ({ docs: rows[name].map(({ id, ...d }) => ({ id, data: () => d })) }),
  getDoc: async (path) => {
    state.reads.push(path);
    if (path === 'students/closed') throw new Error('permission-denied');
    return { data: () => ({ 'students/s1': { name: 'New name' } })[path] };
  },
  writeBatch: () => ({ update: (ref, data) => state.writes.push([ref, data.subjectName]), commit: async () => {} }),
}));
vi.mock('firebase/auth', () => ({}));
vi.mock('../src/lib/firebase', () => ({ db: {}, auth: {} }));
vi.mock('../src/lib/tenant', () => ({ tcol: (_, name) => name, tdoc: (_, name, id) => `${name}/${id}` }));

const { setSubjectNameOnClasses, withCurrentNames } = await import('../src/lib/data');

it('renaming a subject updates the stale copies, and leaves published exam papers alone', async () => {
  await setSubjectNameOnClasses('i', 'sub1', 'Mathematics', '2026-12-14');
  expect(state.writes).toEqual(['timetableSlots/s1', 'timetableChanges/mine', 'examSubjects/p1', 'tasks/t1', 'teachingAssignments/a1'].map((ref) => [ref, 'Mathematics']));
});

it('shows the current name, reads each record once, and keeps the written name when the record is gone', async () => {
  const out = await withCurrentNames('i', [{ studentId: 's1', studentName: 'Old' }, { studentId: 's1', studentName: 'Old' }, { studentId: 'gone', studentName: 'Kept' }, { facultyName: 'F' }], 'students', 'studentId', 'studentName');
  expect(out.map((r) => r.studentName ?? r.facultyName)).toEqual(['New name', 'New name', 'Kept', 'F']);
  expect(state.reads).toEqual(['students/s1', 'students/gone']);
});

it('keeps the list when a name cannot be read, and reads each name again only after 10 minutes', async () => {
  vi.useFakeTimers();
  const look = () => withCurrentNames('j', [{ studentId: 's1', studentName: 'Old' }, { studentId: 'closed', studentName: 'Written' }], 'students', 'studentId', 'studentName');
  state.reads = [];
  expect((await look()).map((r) => r.studentName)).toEqual(['New name', 'Written']);
  await look();
  expect(state.reads).toHaveLength(2);
  vi.advanceTimersByTime(10 * 60_000);
  await look();
  expect(state.reads).toHaveLength(4);
  vi.useRealTimers();
});
