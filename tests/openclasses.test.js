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
vi.mock('firebase/firestore', () => ({ getDoc: async (path) => ({ data: () => docs[path] }) }));
vi.mock('firebase/auth', () => ({}));
vi.mock('../src/lib/firebase', () => ({ db: {}, auth: {} }));
vi.mock('../src/lib/tenant', () => ({ tdoc: (_, name, id) => `${name}/${id}` }));

const { openClasses } = await import('../src/lib/data');

it('hides classes under an inactive course or department, whatever year an older record names', async () => {
  const classes = ['now', 'offCourse', 'offDepartment', 'oldYear'].map((id) => ({ id, semesterId: id, active: true }));
  expect((await openClasses('i', classes, '2026-12-14')).map((c) => c.id)).toEqual(['now', 'oldYear']);
});
