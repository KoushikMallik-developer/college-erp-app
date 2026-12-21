// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';

const spy = vi.hoisted(() => ({ createLogin: vi.fn(async () => 'uid1'), commit: vi.fn() }));
vi.mock('firebase/firestore', () => ({
  doc: (...a) => a.join('/'), getDoc: async () => ({ exists: () => false }), serverTimestamp: () => 'now',
  writeBatch: () => ({ set: vi.fn(), update: vi.fn(), commit: spy.commit }),
}));
vi.mock('../src/lib/firebase', () => ({ db: {} }));
vi.mock('../src/lib/tenant', () => ({ tcol: (_, n) => n, tdoc: (_, n, id) => `${n}/${id}` }));
vi.mock('../src/lib/audit', () => ({ audit: () => 'a1' }));
vi.mock('../src/lib/data', () => ({ createLogin: spy.createLogin, commitLogin: (batch) => batch.commit(), list: async () => [], openFilter: async () => () => true, sendSetPasswordEmail: async () => {} }));
vi.mock('../src/app/AuthProvider', () => ({ useCtx: () => ({}) }));

const row = { enrollmentNumber: 'A1', name: 'Asha', email: 'a@x.com', phone: '', admissionDate: '2026-07-01', departmentId: 'd', courseId: 'c', login: true };

it('a bad academic year is refused before any login account is created', async () => {
  const { saveStudent } = await import('../src/features/students/Students.jsx');
  for (const academicYear of ['', '2026-27', '2029-2025']) {
    await expect(saveStudent({ iid: 'i', uid: 'u' }, { ...row, academicYear })).rejects.toThrow('Academic year');
  }
  expect(spy.createLogin).not.toHaveBeenCalled();
  await saveStudent({ iid: 'i', uid: 'u' }, { ...row, academicYear: '2026 - 2030' });
  expect(spy.createLogin).toHaveBeenCalledOnce();
  expect(spy.commit).toHaveBeenCalledOnce();
});

it('a CSV year error names the column and every other error keeps its code', async () => {
  const { csvYearHint } = await import('../src/features/students/Students.jsx');
  expect(csvYearHint(new Error('Academic year must look like 2025-2029.')).message).toContain('academicYear column');
  const other = Object.assign(new Error('boom'), { code: 'auth/email-already-in-use' });
  expect(csvYearHint(other)).toBe(other);
});
