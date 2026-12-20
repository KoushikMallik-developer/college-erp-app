import { expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ count: 0, updated: null }));
const snap = () => ({ data: () => ({ n: state.count }) });
vi.mock('firebase/firestore', () => ({
  getDoc: async () => snap(),
  runTransaction: async (_, run) => run({ get: async () => snap(), update: (ref, data) => { state.updated = data; } }),
}));
vi.mock('firebase/auth', () => ({}));
vi.mock('../src/lib/firebase', () => ({ db: {} }));

it('writes only if nobody else saved since the counter was read', async () => {
  const { onlyOnce } = await import('../src/lib/data.js');
  const write = vi.fn();
  await (await onlyOnce('ref', 'n'))(write);
  expect(write).toHaveBeenCalledOnce();
  expect(state.updated).toEqual({ n: 1 });
  const late = await onlyOnce('ref', 'n');
  state.count = 1; // another admin got there first
  await expect(late(write)).rejects.toThrow('Someone else');
  expect(write).toHaveBeenCalledOnce();
});
