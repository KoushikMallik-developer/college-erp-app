import { expect, it, vi } from 'vitest';

// The prefix queries find nothing here, so only the read of everyone can.
const people = { students: [{ id: 's1', name: 'Koushik Mallik', status: 'ACTIVE' }, { id: 's2', name: 'Asha Rao', status: 'ACTIVE' }], faculty: [{ id: 'f1', name: 'Dr. K.Mallik', status: 'ACTIVE' }] };
vi.mock('firebase/firestore', () => ({ query: () => 'prefix', where: () => 0, limit: () => 0 }));
vi.mock('../src/lib/firebase', () => ({ db: {} }));
vi.mock('../src/app/AuthProvider', () => ({ useCtx: () => ({}) }));
vi.mock('../src/lib/tenant', () => ({ tcol: (_, n) => n, isAdminRole: () => true }));
vi.mock('../src/lib/data', () => ({ list: async (q) => people[q] ?? [] }));

it('a surname in the middle of a name is found', async () => {
  const { searchPeople } = await import('../src/components/SearchPalette.jsx');
  const found = await searchPeople('i', 'mallik');
  expect(found.students.map((r) => r.id)).toEqual(['s1']);
  expect(found.faculty.map((r) => r.id)).toEqual(['f1']);
});

it('a fresh result wins over the remembered copy, so a deactivated student drops out', async () => {
  const { searchPeople } = await import('../src/components/SearchPalette.jsx');
  people.prefix = [{ id: 's1', name: 'Koushik Mallik', status: 'INACTIVE' }];
  expect((await searchPeople('i', 'Koushik')).students).toEqual([]);
  people.prefix = [];
});

it('an old audit entry names the teacher, not their id', async () => {
  const { withTeacherName } = await import('../src/lib/audit.js');
  expect(withTeacherName({ facultyId: 'f1', replaced: null }, { f1: 'Meera' })).toEqual({ name: 'Meera' });
  expect(withTeacherName({ facultyId: 'gone', replaced: 'a9' }, {})).toEqual({ name: 'a teacher since removed' });
  expect(withTeacherName({ name: 'Maths — Meera' }, {})).toEqual({ name: 'Maths — Meera' });
});

it.each([1, 2, 5])('does not read all students when the start of the name already gives %i hit(s)', async (n) => {
  const { searchPeople } = await import('../src/components/SearchPalette.jsx');
  people.prefix = Array.from({ length: n }, (_, i) => ({ id: `p${i}`, name: `Mallik ${i}`, status: 'ACTIVE' }));
  people.students.push({ id: 'late', name: 'Zed Mallik', status: 'ACTIVE' }); // only a full read could find this one
  const found = await searchPeople(`i${n}`, 'mallik');
  expect(found.students.map((r) => r.id)).toEqual(Array.from({ length: n }, (_, i) => `p${i}`));
  people.prefix = [];
  people.students.pop();
});

it('once everyone is remembered, a surname also finds people whose name does not start with it', async () => {
  const { searchPeople } = await import('../src/components/SearchPalette.jsx');
  await searchPeople('j', 'mallik'); // nothing starts with it, so everyone is read and remembered
  people.prefix = [{ id: 'p9', name: 'Mallik Rao', status: 'ACTIVE' }];
  expect((await searchPeople('j', 'mallik')).students.map((r) => r.id).sort()).toEqual(['p9', 's1']);
  people.prefix = [];
});
