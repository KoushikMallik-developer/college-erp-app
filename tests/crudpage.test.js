// @vitest-environment jsdom
import { createElement as h, act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

// One department on screen; `linked` names the collections that point at it.
const state = vi.hoisted(() => ({ status: undefined, linked: [], deleted: vi.fn(), updated: vi.fn(), committed: vi.fn() }));
vi.mock('../src/lib/audit', () => ({ audit: () => 'a1' }));
vi.mock('../src/app/AuthProvider', () => ({ useCtx: () => ({ iid: 'i', uid: 'u', today: () => '2026-11-02', has: (f) => f !== 'exams' }) }));
vi.mock('firebase/firestore', () => ({
  query: (name) => name, limit: () => 0, orderBy: () => 0, where: () => 0, serverTimestamp: () => 'now', doc: (name) => `${name}/new`,
  writeBatch: () => ({ update: state.updated, delete: state.deleted, set: vi.fn(), commit: state.committed }),
}));
vi.mock('../src/lib/firebase', () => ({ db: {} }));
vi.mock('../src/lib/tenant', () => ({ tcol: (_, name) => name, tdoc: (_, name, id) => `${name}/${id}` }));
vi.mock('../src/lib/data', () => ({
  byId: () => ({}),
  openFilter: async () => () => true,
  list: async (name) => (name === 'departments' ? [{ id: 'd1', name: 'Science', code: 'SCI', status: state.status }, { id: 'd2', name: 'Sciences', code: 'sci', status: state.status }] : state.linked.includes(name) ? [{ id: 'x' }] : []),
}));

const config = {
  collection: 'departments', singular: 'department', columns: ['name'], fields: [{ name: 'name', label: 'Name' }],
  usedBy: [['courses', 'departmentId'], ['exams', 'departmentId']],
};

async function pressDelete(linked) {
  state.linked = linked;
  state.deleted.mockClear();
  const { default: CrudPage } = await import('../src/features/academics/CrudPage.jsx');
  const el = document.body.appendChild(document.createElement('div'));
  const root = createRoot(el);
  await act(async () => root.render(h(CrudPage, { config })));
  const press = (scope) => act(async () => [...scope.querySelectorAll('button')].find((b) => b.textContent === 'Delete').click());
  await press(el);
  await press(document.querySelector('[role=dialog]'));
  const text = el.textContent;
  await act(() => root.unmount());
  el.remove();
  return text;
}

it('deletes a record that nothing uses', async () => {
  await pressDelete([]);
  expect(state.deleted).toHaveBeenCalledWith('departments/d1');
});

it('keeps a record that is in use, and does not name a switched-off feature', async () => {
  const text = await pressDelete(['courses', 'exams']);
  expect(state.deleted).not.toHaveBeenCalled();
  expect(text).toContain('used by courses, other records, so it cannot be deleted');
});

it('tells an already inactive record what still holds it, not to make it inactive again', async () => {
  state.status = 'INACTIVE';
  state.linked = ['courses'];
  const { default: CrudPage } = await import('../src/features/academics/CrudPage.jsx');
  const el = document.body.appendChild(document.createElement('div'));
  const root = createRoot(el);
  const withStatus = { ...config, fields: [...config.fields, { name: 'status', label: 'Status', options: ['ACTIVE', 'INACTIVE'] }] };
  await act(async () => root.render(h(CrudPage, { config: withStatus })));
  await act(async () => el.querySelector('input[type=checkbox]').click()); // Show inactive
  const press = (scope) => act(async () => [...scope.querySelectorAll('button')].find((b) => b.textContent === 'Delete').click());
  await press(el);
  await press(document.querySelector('[role=dialog]'));
  const text = el.textContent;
  await act(() => root.unmount());
  el.remove();
  state.status = undefined;
  expect(text).toContain('already inactive');
  expect(text).not.toContain('Make it inactive instead');
});

it('moving a semester to another year moves the copy its sections hold', async () => {
  state.linked = ['sections'];
  const { default: CrudPage } = await import('../src/features/academics/CrudPage.jsx');
  const el = document.body.appendChild(document.createElement('div'));
  const root = createRoot(el);
  const semesters = {
    collection: 'departments', singular: 'semester', columns: ['name'], usedBy: [],
    fields: [{ name: 'name', label: 'Name' }, { name: 'academicYearId', label: 'Year', default: 'y2' }],
    copiedTo: { collection: 'sections', by: 'semesterId', fields: ['academicYearId'] },
  };
  await act(async () => root.render(h(CrudPage, { config: semesters })));
  await act(async () => [...el.querySelectorAll('button')].find((b) => b.textContent === 'Edit').click());
  await act(async () => document.querySelector('[role=dialog] form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
  expect(state.updated).toHaveBeenCalledWith('sections/x', { academicYearId: 'y2', updatedAt: 'now' });
  expect(state.committed).toHaveBeenCalled();
  await act(() => root.unmount());
  el.remove();
});

async function saveSecondRow(config) {
  state.linked = [];
  state.committed.mockClear();
  const { default: CrudPage } = await import('../src/features/academics/CrudPage.jsx');
  const el = document.body.appendChild(document.createElement('div'));
  const root = createRoot(el);
  await act(async () => root.render(h(CrudPage, { config })));
  await act(async () => [...el.querySelectorAll('button')].filter((b) => b.textContent === 'Edit')[1].click());
  await act(async () => document.querySelector('[role=dialog] form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
  const text = document.querySelector('[role=dialog]').textContent;
  await act(() => root.unmount());
  el.remove();
  return text;
}

it('refuses a code another record already has, ignoring capitals', async () => {
  const text = await saveSecondRow({ ...config, columns: ['name'], unique: ['code'], fields: [{ name: 'name', label: 'Name' }, { name: 'code', label: 'Code' }] });
  expect(text).toContain('Another department (Science) already has the code sci');
  expect(state.committed).not.toHaveBeenCalled();
});

it('refuses values that do not make sense together', async () => {
  const text = await saveSecondRow({ ...config, check: () => 'Pass marks cannot be more than the maximum marks.' });
  expect(text).toContain('Pass marks cannot be more than the maximum marks.');
  expect(state.committed).not.toHaveBeenCalled();
});
