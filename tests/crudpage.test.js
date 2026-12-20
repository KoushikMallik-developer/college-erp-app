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
  query: (name) => name, limit: () => 0, orderBy: () => 0, where: () => 0, serverTimestamp: () => 'now', deleteField: () => 'DELETE', doc: (name) => `${name}/new`,
  writeBatch: () => ({ update: state.updated, delete: state.deleted, set: vi.fn(), commit: state.committed }),
}));
vi.mock('../src/lib/firebase', () => ({ db: {} }));
vi.mock('../src/lib/tenant', () => ({ tcol: (_, name) => name, tdoc: (_, name, id) => `${name}/${id}` }));
vi.mock('../src/lib/data', () => ({
  byId: (rows = []) => Object.fromEntries(rows.map((r) => [r.id, r])),
  openFilter: async () => () => true,
  list: async (name) => (name === 'departments' ? [{ id: 'd1', name: 'Science', code: 'SCI', groupId: 'g1', status: state.status }, { id: 'd2', name: 'Sciences', code: 'sci', groupId: 'g2', status: state.status }] : name === 'groups' ? [{ id: 'g1', name: 'North', tag: 'N' }, { id: 'g2', name: 'South' }] : name === 'towns' ? [{ id: 't1', name: 'Alpha', groupId: 'g1' }, { id: 't2', name: 'Beta', groupId: 'g2' }] : state.linked.includes(name) ? [{ id: 'x' }] : []),
}));

const config = {
  collection: 'departments', singular: 'department', columns: ['name'], fields: [{ name: 'name', label: 'Name' }],
  usedBy: [['courses', 'departmentId'], ['exams', 'departmentId']],
};

// Renders the page for `config`, runs `use(el)`, then removes it and returns what `use` returned.
async function withPage(config, use) {
  const { default: CrudPage } = await import('../src/features/academics/CrudPage.jsx');
  const el = document.body.appendChild(document.createElement('div'));
  const root = createRoot(el);
  await act(async () => root.render(h(CrudPage, { config })));
  try {
    return await use(el);
  } finally {
    await act(() => root.unmount());
    el.remove();
  }
}
const click = (scope, text, nth = 0) => act(async () => [...scope.querySelectorAll('button')].filter((b) => b.textContent === text)[nth].click());
const setValue = (node, proto, value, event) => act(async () => { Object.getOwnPropertyDescriptor(proto, 'value').set.call(node, value); node.dispatchEvent(new Event(event, { bubbles: true })); });
const submitForm = () => act(async () => document.querySelector('[role=dialog] form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
const rowsShown = (el) => [...el.querySelectorAll('tbody tr td:first-child')].map((td) => td.textContent);

async function pressDelete(linked, cfg = config) {
  state.linked = linked;
  state.deleted.mockClear();
  return withPage(cfg, async (el) => {
    if (el.querySelector('[role=switch]')) await act(async () => el.querySelector('[role=switch]').click()); // Show inactive
    await click(el, 'Delete');
    await click(document.querySelector('[role=dialog]'), 'Delete');
    return el.textContent;
  });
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
  const text = await pressDelete(['courses'], { ...config, fields: [...config.fields, { name: 'status', label: 'Status', options: ['ACTIVE', 'INACTIVE'] }] });
  state.status = undefined;
  expect(text).toContain('already inactive');
  expect(text).not.toContain('Make it inactive instead');
});

it('says ended teaching assignments count too, when they are what holds the record', async () => {
  const text = await pressDelete(['teachingAssignments'], { ...config, usedBy: [['teachingAssignments', 'subjectId']] });
  expect(text).toContain('used by teaching assignments');
  expect(text).toContain('end and delete them under Teaching assignments');
});

it('search narrows the list by what is shown', async () => {
  state.linked = [];
  await withPage(config, async (el) => {
    expect(rowsShown(el)).toEqual(['Science', 'Sciences']);
    await setValue(el.querySelector('input[type=search]'), HTMLInputElement.prototype, 'sciences', 'input');
    expect(rowsShown(el)).toEqual(['Sciences']);
  });
});

it('a dropdown filter keeps only the rows that point at the chosen record', async () => {
  state.linked = [];
  const grouped = { ...config, columns: ['name', 'groupId'], fields: [...config.fields, { name: 'groupId', label: 'Group', ref: { collection: 'groups', label: 'name' } }] };
  await withPage(grouped, async (el) => {
    expect(rowsShown(el)).toEqual(['Science', 'Sciences']);
    const select = el.querySelector('select[aria-label="Filter by group"]');
    expect([...select.options].map((o) => o.textContent)).toEqual(['All groups', 'North', 'South']);
    await setValue(select, HTMLSelectElement.prototype, 'g2', 'change');
    expect(rowsShown(el)).toEqual(['Sciences']);
  });
});

it('moving a semester to another year moves the copy its sections hold', async () => {
  state.linked = ['sections'];
  const semesters = {
    collection: 'departments', singular: 'semester', columns: ['name'], usedBy: [],
    fields: [{ name: 'name', label: 'Name' }, { name: 'academicYearId', label: 'Year', default: 'y2' }],
    copiedTo: { collection: 'sections', by: 'semesterId', fields: ['academicYearId'] },
  };
  await withPage(semesters, async (el) => { await click(el, 'Edit'); await submitForm(); });
  expect(state.updated).toHaveBeenCalledWith('sections/x', { academicYearId: 'y2', updatedAt: 'now' });
  expect(state.committed).toHaveBeenCalled();
});

async function saveSecondRow(cfg) {
  state.linked = [];
  state.committed.mockClear();
  return withPage(cfg, async (el) => {
    await click(el, 'Edit', 1);
    await submitForm();
    return document.querySelector('[role=dialog]').textContent;
  });
}

it('refuses a code another record already has, ignoring capitals', async () => {
  const text = await saveSecondRow({ ...config, columns: ['name'], unique: ['code'], fields: [{ name: 'name', label: 'Name' }, { name: 'code', label: 'Code' }] });
  expect(text).toContain('Another department (Science) already has the code sci');
  expect(state.committed).not.toHaveBeenCalled();
});

it('lets another course use the same code', async () => {
  const scoped = { ...config, columns: ['name'], unique: ['code'], scope: 'groupId', fields: [{ name: 'name', label: 'Name' }, { name: 'code', label: 'Code' }, { name: 'groupId', label: 'Group', ref: { collection: 'groups', label: 'name' } }] };
  state.linked = [];
  state.committed.mockClear();
  await withPage(scoped, async (el) => { await click(el, 'Edit', 1); await submitForm(); }); // rows hold code SCI in g1 and sci in g2
  expect(state.committed).toHaveBeenCalled(); // the same config without `scope` is refused by the test above
});

const group = { name: 'groupId', label: 'Group', ref: { collection: 'groups', label: 'name' } };

it('does not copy a value the source record lacks, which the database would refuse', async () => {
  state.linked = [];
  state.updated.mockClear();
  await withPage({ ...config, fields: [...config.fields, { ...group, copy: { tag: 'tag' } }] }, async (el) => { await click(el, 'Edit', 1); await submitForm(); }); // g2 has no tag
  expect(state.updated).toHaveBeenCalled();
  expect('tag' in state.updated.mock.calls.at(-1)[1]).toBe(false);
});

it('choices follow the parent field, and changing the parent clears the child', async () => {
  state.linked = [];
  const towns = { ...config, fields: [...config.fields, group, { name: 'townId', label: 'Town', ref: { collection: 'towns', label: 'name' }, within: 'groupId' }] };
  await withPage(towns, async (el) => {
    await click(el, 'Edit');
    const [groupSelect, townSelect] = [...document.querySelectorAll('[role=dialog] select')];
    expect([...townSelect.options].map((o) => o.textContent)).toEqual(['Select…', 'Alpha']); // the first row is in g1
    await setValue(townSelect, HTMLSelectElement.prototype, 't1', 'change');
    await setValue(groupSelect, HTMLSelectElement.prototype, 'g2', 'change');
    const after = document.querySelectorAll('[role=dialog] select')[1];
    expect(after.value).toBe('');
    expect([...after.options].map((o) => o.textContent)).toEqual(['Select…', 'Beta']);
  });
});

it('removes the old fields a record no longer has when it is saved', async () => {
  state.linked = [];
  state.updated.mockClear();
  await withPage({ ...config, drop: ['departmentId'] }, async (el) => { await click(el, 'Edit'); await submitForm(); });
  expect(state.updated.mock.calls.at(-1)[1]).toMatchObject({ departmentId: 'DELETE' });
});

it('the list filters narrow the same way as the form', async () => {
  state.linked = [];
  const towns = { ...config, columns: ['name', 'townId'], fields: [...config.fields, group, { name: 'townId', label: 'Town', ref: { collection: 'towns', label: 'name' }, within: 'groupId' }] };
  await withPage(towns, async (el) => {
    const [g, t] = [...el.querySelectorAll('select')];
    await setValue(g, HTMLSelectElement.prototype, 'g2', 'change');
    expect([...t.options].map((o) => o.textContent)).toEqual(['All towns', 'Beta']);
  });
});

it('refuses values that do not make sense together', async () => {
  const text = await saveSecondRow({ ...config, check: () => 'Pass marks cannot be more than the maximum marks.' });
  expect(text).toContain('Pass marks cannot be more than the maximum marks.');
  expect(state.committed).not.toHaveBeenCalled();
});

it('a number below the lowest allowed is refused even when the browser lets it through', async () => {
  const numbers = { ...config, fields: [{ name: 'duration', label: 'Duration', type: 'number', min: 1, default: -3 }] };
  state.updated.mockClear();
  await withPage(numbers, async (el) => {
    await click(el, 'Edit');
    await submitForm();
    expect(document.body.textContent).toContain('Duration cannot be less than 1.');
  });
  expect(state.updated).not.toHaveBeenCalled();
});

it('writes nothing when a record may not become inactive', async () => {
  state.linked = [];
  state.updated.mockClear();
  const guarded = { ...config, fields: [...config.fields, { name: 'status', label: 'Status', options: [], default: 'ACTIVE' }], toggle: true, beforeInactive: async () => { throw new Error('has a running class'); } };
  const text = await withPage(guarded, async (el) => {
    await click(el, 'Deactivate');
    await click(document.querySelector('[role=dialog]'), 'Deactivate');
    return el.textContent;
  });
  expect(text).toContain('has a running class');
  expect(state.updated).not.toHaveBeenCalled();
});

it('refuses to move a record that something points at', async () => {
  state.linked = ['enrollments'];
  state.updated.mockClear();
  const rows = [{ name: 'Science', groupId: 'g1' }];
  const locked = { ...config, fill: (r) => ({ ...r, groupId: rows[0].groupId }), fields: [...config.fields, { ...group, default: 'g1' }], lockedWhenUsed: { fields: ['groupId'], by: ['enrollments'], key: 'sectionId' } };
  await withPage(locked, async (el) => {
    await click(el, 'Edit');
    await setValue(document.querySelector('[role=dialog] select'), HTMLSelectElement.prototype, 'g2', 'change');
    await submitForm();
    expect(document.body.textContent).toContain('cannot be moved');
  });
  expect(state.updated).not.toHaveBeenCalled();
});
