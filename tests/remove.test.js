import { beforeEach, expect, it, vi } from 'vitest';

// `rows` holds what each collection returns; `writes` records the batch.
const state = vi.hoisted(() => ({ rows: {}, writes: [] }));
vi.mock('firebase/firestore', () => ({
  collection: (_, name) => name, query: (name) => name, limit: () => 0, where: () => 0, serverTimestamp: () => 'now',
  doc: (_, name, id) => `${name}/${id}`,
  writeBatch: () => ({
    update: (ref, data) => state.writes.push(['update', ref, data.deleted]),
    delete: (ref) => state.writes.push(['delete', ref]),
    commit: async () => state.writes.push(['commit']),
  }),
}));
vi.mock('../src/lib/firebase', () => ({ db: {} }));
vi.mock('../src/lib/tenant', () => ({ tcol: (_, ...p) => p.join('/'), tdoc: (_, ...p) => p.join('/') }));
vi.mock('../src/lib/audit', () => ({ audit: () => 'a1' }));
vi.mock('../src/lib/data', () => ({ list: async (name) => state.rows[name] ?? [] }));
vi.mock('../src/app/AuthProvider', () => ({ useCtx: () => ({}) }));
vi.mock('../src/components/ui', () => ({ useAction: () => ({}), useConfirm: () => ({}) }));

const { removePerson } = await import('../src/lib/remove');
const ctx = { iid: 'i', uid: 'me', has: (f) => f !== 'fees' };
const student = { id: 's1', uid: 'u1', name: 'Asha', enrollmentKey: 'A1' };

beforeEach(() => { state.rows = {}; state.writes = []; });

it('deletes a student with no history, frees the number and blocks their login and their parent', async () => {
  state.rows = { users: [{ id: 'p1' }] };
  await removePerson(ctx, 'students', student);
  expect(state.writes).toEqual([['update', 'users/u1', true], ['update', 'users/p1', true], ['delete', 'students/s1'], ['delete', 'enrollmentNumberIndex/A1'], ['commit']]);
});

it('deletes a deactivated student whose only record is a withdrawn enrollment, together with it', async () => {
  state.rows = { enrollments: [{ id: 'e1', status: 'WITHDRAWN' }] };
  await removePerson(ctx, 'students', { ...student, uid: undefined });
  expect(state.writes).toEqual([['delete', 'enrollments/e1'], ['delete', 'students/s1'], ['delete', 'enrollmentNumberIndex/A1'], ['commit']]);
});

it('keeps anyone with history, without naming a switched-off feature', async () => {
  state.rows = { enrollments: [{ status: 'ACTIVE' }], fees: [{}], 'students/s1/documents': [{}] };
  await expect(removePerson(ctx, 'students', student)).rejects.toThrow('Asha has enrollments, other records, documents, so they cannot be deleted');
  expect(state.writes).toEqual([]);
});

it('keeps a faculty member who only ever stood in as a substitute', async () => {
  state.rows = { timetableChanges: [{}] };
  await expect(removePerson(ctx, 'faculty', { id: 'f1', name: 'Meera' })).rejects.toThrow('timetable changes');
  expect(state.writes).toEqual([]);
});
