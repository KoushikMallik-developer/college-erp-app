import { expect, it, vi } from 'vitest';

const docs = {
  'semesters/now': { courseId: 'c1' },
  'semesters/offCourse': { courseId: 'c2' },
  'semesters/offDepartment': { courseId: 'c3' },
  'semesters/oldYear': { courseId: 'c1', academicYearId: 'y0' }, // an older record that still names an academic year: the year no longer matters
  'courses/c1': { departmentId: 'd1' }, 'courses/c2': { departmentId: 'd1', status: 'INACTIVE' }, 'courses/c3': { departmentId: 'd2' },
  'departments/d1': {}, 'departments/d2': { status: 'INACTIVE' },
  'academicYears/y0': { active: false, endDate: '2025-05-31' },
};
const asked = [];
vi.mock('firebase/firestore', () => ({
  documentId: () => 'id', where: (_, op, ids) => ids, query: (name, ids) => ({ name, ids }),
  getDocs: async ({ name, ids }) => {
    asked.push(ids.length);
    return { docs: ids.filter((id) => docs[`${name}/${id}`]).map((id) => ({ id, data: () => docs[`${name}/${id}`] })) };
  },
}));
vi.mock('firebase/auth', () => ({}));
vi.mock('../src/lib/firebase', () => ({ db: {}, auth: {} }));
vi.mock('../src/lib/tenant', () => ({ tcol: (_, name) => name }));

const { loadByIds, namedClasses } = await import('../src/lib/data');

it('hides classes under an inactive course or department, whatever year an older record names', async () => {
  const classes = ['now', 'offCourse', 'offDepartment', 'oldYear'].map((id) => ({ id, semesterId: id, active: true }));
  expect((await namedClasses('i', classes, true)).map((c) => c.id)).toEqual(['now', 'oldYear']);
});

it('asks for names 30 at a time, each once, and leaves out what is gone', async () => {
  asked.length = 0;
  const ids = Array.from({ length: 30 }, (_, i) => `gone${i}`);
  expect(await loadByIds('i', 'courses', ['c1', undefined, ...ids, ...ids, 'c1'])).toEqual({ c1: { id: 'c1', departmentId: 'd1' } });
  expect(asked).toEqual([30, 1]);
});
