// @vitest-environment jsdom
import { createElement as h, act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const state = vi.hoisted(() => ({ classes: vi.fn() }));
vi.mock('../src/lib/audit', () => ({ audit: () => 'a1' }));
vi.mock('../src/app/AuthProvider', () => ({ useCtx: () => ({ iid: 'i', uid: 'u', today: () => '2026-12-14' }) }));
vi.mock('firebase/firestore', () => ({
  getDoc: async () => ({ data: () => ({ status: 'INACTIVE' }) }), serverTimestamp: () => 'now', doc: () => 0,
  writeBatch: () => ({ update: () => {}, commit: async () => {} }),
}));
vi.mock('../src/lib/firebase', () => ({ db: {} }));
vi.mock('../src/lib/tenant', () => ({ tcol: (_, name) => name, tdoc: (_, name, id) => `${name}/${id}` }));
vi.mock('../src/lib/data', () => ({ setTeacherOnClasses: state.classes, list: async () => [], assertCodeFree: async () => {}, employeeCode: (c) => c.trim().toUpperCase() }));
vi.mock('../src/lib/remove', () => ({}));
vi.mock('../src/components/FilePanel', () => ({ default: () => null }));

it('saving a teacher who was deactivated after the form opened writes "No teacher" on their classes', async () => {
  const { EditFaculty } = await import('../src/features/faculty/FacultyDetail.jsx');
  const el = document.body.appendChild(document.createElement('div'));
  const root = createRoot(el);
  await act(async () => root.render(h(EditFaculty, { f: { id: 'f1', name: 'Meera', employeeCode: 'E1', status: 'ACTIVE' }, onClose: () => {} })));
  // Nothing is changed in the form.
  await act(async () => document.querySelector('[role=dialog] form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
  expect(state.classes).toHaveBeenCalledWith('i', 'f1', 'Meera', true, '2026-12-14');
  await act(() => root.unmount());
  el.remove();
});
