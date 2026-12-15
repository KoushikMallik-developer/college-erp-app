import { expect, it, vi } from 'vitest';

vi.mock('firebase/firestore', () => ({ doc: () => 0, collection: () => 0, serverTimestamp: () => 'now' }));
vi.mock('../src/lib/firebase', () => ({ db: {} }));
vi.mock('../src/lib/tenant', () => ({ tcol: () => 0 }));

const { describeAction } = await import('../src/lib/audit');

it('says what happened in plain words, for any action, so the log never shows a raw key', () => {
  expect(describeAction('FACULTY_CREATED')).toBe('added a faculty member');
  expect(describeAction('ACADEMIC_YEAR_DELETED')).toBe('deleted an academic year');
  expect(describeAction('DEPARTMENT_UPDATED')).toBe('edited a department');
  expect(describeAction('RESULTS_PUBLISHED')).toBe('published results');
  expect(describeAction('SOMETHING_ODD')).toBe('something odd');
});
